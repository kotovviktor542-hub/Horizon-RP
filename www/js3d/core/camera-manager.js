// VEXMORA — Camera Manager (ТЗ §4).
//
// Две полноценные камеры: от первого лица и от третьего. Переключение —
// не смена цифр в конфиге, а реально другая математика положения и другая
// обработка столкновений.
//
// ── Первое лицо ──────────────────────────────────────────────────────────
// Камера стоит в глазах персонажа (высота головы, не «над макушкой»), смотрит
// туда же, куда повёрнута. Своего тела в кадре нет — иначе камера внутри
// головы показывала бы изнанку черепа. Столкновение: камера не может выйти за
// границу препятствия, потому что она и так внутри персонажа; вместо этого
// проверяется, что персонаж не стоит в стене (это делает контроллер).
//
// ── Третье лицо ──────────────────────────────────────────────────────────
// Камера на орбите вокруг персонажа. Главное — защита от прохода сквозь
// объекты: луч из груди к желаемой позиции камеры, и если он упирается —
// камера подтягивается к точке удара. Без этого игрок в лесу смотрит
// изнутри ствола, а у стены видит только текстуру кладки.
//
// ── Переход ──────────────────────────────────────────────────────────────
// Мгновенная смена режима выглядит как «телепорт». Поэтому между режимами
// есть интерполяция положения (t 0…1), и только после неё камера встаёт
// в целевую точку. Управление при этом не блокируется.

import * as THREE from 'three';

export const CAMERA_MODE = {
  FIRST: 'first',
  THIRD: 'third'
};

/** Линейная интерполяция с экспоненциальным сглаживанием, независимым от FPS. */
function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export class CameraManager {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {HTMLElement} domElement
   * @param {object} [opts]
   * @param {number} [opts.height] высота глаз персонажа, м
   * @param {number} [opts.distance] дистанция третьего лица, м
   * @param {number} [opts.collisionRadius] радиус камеры для столкновений, м
   */
  constructor(camera, domElement, opts = {}) {
    this.camera = camera;
    this.dom = domElement;
    this.mode = opts.mode || CAMERA_MODE.THIRD;

    // Параметры
    this.eyeHeight = opts.eyeHeight ?? 1.68;      // глаза на уровне лица
    this.thirdDistance = opts.distance ?? 4.2;
    this.thirdHeight = opts.thirdHeight ?? 0.55;  // подъём над точкой прицела
    this.collisionRadius = opts.collisionRadius ?? 0.32;
    this.sensitivity = opts.sensitivity ?? 1;
    this.minPitch = -1.35;                        // вниз
    this.maxPitch = 1.25;                         // вверх

    // Углы
    this.yaw = 0;
    this.pitch = -0.12;

    // Состояние
    this.distance = this.thirdDistance;
    this.currentDistance = this.thirdDistance;
    this._blend = 1;                              // 0 — первое лицо, 1 — третье
    this._targetMode = this.mode;
    this.shake = 0;
    this.position = new THREE.Vector3();
    this.lookAt = new THREE.Vector3();

    // Рэйкастер для столкновений (переиспользуется: создание в кадре — мусор)
    this._ray = new THREE.Raycaster();
    this._ray.far = this.thirdDistance + 1;
    // Спрайты (солнце, огонь, частицы) в three.js проверяются рэйкастом только
    // при заданной камере — без неё они пишут console.error на каждый кадр.
    // Второй аргумент конструктора Raycaster и есть эта камера.
    this._ray.camera = camera;
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();

    this._bindInput();
  }

  _bindInput() {
    if (!this.dom) return;
    let dragging = false;
    let lastX = 0, lastY = 0;
    const down = (x, y) => { dragging = true; lastX = x; lastY = y; };
    const move = (x, y) => {
      if (!dragging) return;
      const dx = x - lastX;
      const dy = y - lastY;
      lastX = x; lastY = y;
      this.rotate(dx, dy);
    };
    const up = () => { dragging = false; };

    this.dom.addEventListener('touchstart', (e) => {
      if (!e.touches.length) return;
      down(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    this.dom.addEventListener('touchmove', (e) => {
      if (!e.touches.length) return;
      move(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    this.dom.addEventListener('touchend', up, { passive: true });

    this.dom.addEventListener('mousedown', (e) => down(e.clientX, e.clientY));
    this.dom.addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
    this.dom.addEventListener('mouseup', up);
    this.dom.addEventListener('mouseleave', up);
  }

  /** Поворот обзора. Вызывается и сенсором, и мышью, и программно. */
  rotate(dx, dy) {
    // 0.0028 рад на пиксель — примерно 360° за полтора экрана телефона.
    this.yaw -= dx * 0.0028 * this.sensitivity;
    this.pitch -= dy * 0.0028 * this.sensitivity;
    this.pitch = Math.max(this.minPitch, Math.min(this.maxPitch, this.pitch));
  }

  /** Сменить режим. Возвращает новый режим. */
  toggle() {
    return this.setMode(this.mode === CAMERA_MODE.THIRD ? CAMERA_MODE.FIRST : CAMERA_MODE.THIRD);
  }

  setMode(mode) {
    if (mode !== CAMERA_MODE.FIRST && mode !== CAMERA_MODE.THIRD) return this.mode;
    this.mode = mode;
    this._targetMode = mode;
    return this.mode;
  }

  get isFirstPerson() { return this.mode === CAMERA_MODE.FIRST; }

  /** Должно ли тело персонажа быть скрыто (первое лицо). */
  get shouldHideBody() { return this.isFirstPerson; }

  /**
   * Обновление. Вызывается каждый кадр.
   * @param {number} dt секунды
   * @param {{x:number,y:number,z:number}} bodyPos позиция ног персонажа
   * @param {Array<THREE.Object3D>} obstacles объекты для столкновения камеры
   */
  update(dt, bodyPos, obstacles = null) {
    // Плавный перевод между режимами: 0 — первое лицо, 1 — третье.
    const target = this._targetMode === CAMERA_MODE.FIRST ? 0 : 1;
    this._blend = damp(this._blend, target, 9, dt);
    if (Math.abs(this._blend - target) < 0.002) this._blend = target;

    // Точка, вокруг которой вращается камера: у третьего лица — грудь,
    // у первого — глаза. При переходе точка едет между ними.
    const chestY = bodyPos.y + 1.15;
    const eyeY = bodyPos.y + this.eyeHeight;
    const pivotY = chestY + (eyeY - chestY) * (1 - this._blend);

    const cosP = Math.cos(this.pitch);
    const dirX = Math.sin(this.yaw) * cosP;
    const dirY = Math.sin(this.pitch);
    const dirZ = Math.cos(this.yaw) * cosP;

    // ── Желаемая позиция ─────────────────────────────────────────────────
    // Третье лицо: позади точки обзора вдоль направления взгляда.
    // Первое лицо: в самой точке глаз.
    let wantDist = this.thirdDistance * this._blend;
    let wantX = bodyPos.x + dirX * wantDist;
    let wantY = pivotY - dirY * wantDist * -1 + this.thirdHeight * this._blend;
    let wantZ = bodyPos.z + dirZ * wantDist;

    // ── Столкновение (только третье лицо) ────────────────────────────────
    // Луч из точки обзора к камере. Если на пути объект — подтягиваем камеру
    // к точке удара, оставляя зазор в радиус камеры.
    if (this._blend > 0.05) {
      const hitDist = this._castObstacles(
        { x: bodyPos.x, y: pivotY, z: bodyPos.z },
        { x: dirX, y: Math.max(0.001, dirY), z: dirZ },
        wantDist, obstacles
      );
      if (hitDist < wantDist) {
        const safe = Math.max(0.35, hitDist - this.collisionRadius);
        wantX = bodyPos.x + dirX * safe;
        wantY = pivotY + dirY * safe + this.thirdHeight * this._blend;
        wantZ = bodyPos.z + dirZ * safe;
        wantDist = safe;
      }
    }

    // Сглаживание дистанции: при столкновении камера должна подтягиваться
    // быстро (иначе она «залезает» в стену на полсекунды), а отъезжать
    // обратно — плавно (иначе дёргается при каждом шаге вдоль стены).
    if (wantDist < this.currentDistance) {
      this.currentDistance = damp(this.currentDistance, wantDist, 30, dt);
    } else {
      this.currentDistance = damp(this.currentDistance, wantDist, 4, dt);
    }

    // ── Тряска ───────────────────────────────────────────────────────────
    let shakeX = 0, shakeY = 0, shakeZ = 0;
    if (this.shake > 0.001) {
      const s = this.shake * 0.16;
      shakeX = (Math.random() - 0.5) * s;
      shakeY = (Math.random() - 0.5) * s;
      shakeZ = (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 3.2);
    }

    this.position.set(wantX + shakeX, wantY + shakeY, wantZ + shakeZ);
    this.camera.position.copy(this.position);

    // Куда смотреть: первое лицо смотрит вперёд от глаз, третье — на грудь.
    this.lookAt.set(
      bodyPos.x + dirX * 10 * (1 - this._blend),
      pivotY - dirY * 10 * (1 - this._blend),
      bodyPos.z + dirZ * 10 * (1 - this._blend)
    );
    if (this._blend > 0.001) {
      this.lookAt.lerp(new THREE.Vector3(bodyPos.x, pivotY, bodyPos.z), this._blend);
    }
    this.camera.lookAt(this.lookAt);

    // FOV: в первом лице чуть шире — иначе ощущение «замочной скважины».
    const targetFov = this.isFirstPerson ? 72 : 62;
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov = damp(this.camera.fov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
    }
    return this;
  }

  /**
   * Ближайшее препятствие по лучу от точки взгляда к камере.
   * Возвращает дистанцию до препятствия или желаемую дистанцию, если чисто.
   */
  _castObstacles(origin, dir, maxDist, obstacles) {
    if (!obstacles || !obstacles.length) return maxDist;
    this._origin.set(origin.x, origin.y, origin.z);
    this._dir.set(dir.x, dir.y, dir.z).normalize();
    this._ray.set(this._origin, this._dir);
    this._ray.far = maxDist;
    let best = maxDist;
    try {
      const hits = this._ray.intersectObjects(obstacles, true);
      if (hits.length && hits[0].distance < best) best = hits[0].distance;
    } catch {
      return maxDist;   // объекты без геометрии — не мешаем камере
    }
    return best;
  }

  /** Встряска (удар, взрыв). */
  addShake(amount) {
    this.shake = Math.min(1.5, this.shake + amount);
  }

  /** Направление движения относительно камеры. */
  getForward() {
    return { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
  }

  getRight() {
    return { x: -Math.cos(this.yaw), z: Math.sin(this.yaw) };
  }

  /** Сохранить/восстановить режим (настройки игрока). */
  toJSON() {
    return { mode: this.mode, yaw: this.yaw, pitch: this.pitch, sensitivity: this.sensitivity };
  }

  fromJSON(data = {}) {
    if (data.mode) this.setMode(data.mode);
    if (Number.isFinite(data.yaw)) this.yaw = data.yaw;
    if (Number.isFinite(data.pitch)) this.pitch = data.pitch;
    if (Number.isFinite(data.sensitivity)) this.sensitivity = data.sensitivity;
    return this;
  }
}
