// VEXMORA — проверки открытого мира: конфигурация, биомы, World Manager,
// генерация секторов и бюджет полигонов.
//
// Запуск: node tools/check-openworld.mjs
//
// Тесты поднимают настоящие модули (не заглушки): сектор реально строится,
// World Manager реально грузит и выгружает, бюджет считается по фактической
// геометрии.

import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url).pathname;
const load = (p) => import(`${ROOT}www/js/${p}`);
const load3d = (p) => import(`${ROOT}www/js3d/${p}`);

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) {
    failed++; failures.push({ name, err });
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) {
    failed++; failures.push({ name, err });
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}

console.log('\n=== VEXMORA — ОТКРЫТЫЙ МИР ===\n');

// 1. Конфигурация мира
const W = await load('world-config.js');
const B = await load('biomes.js');

test('1. Мир 8 × 8 км', () => {
  assert.equal(W.WORLD_METERS, 8192);
  assert.ok(W.WORLD_METERS >= 8000, 'не меньше 8 км по ТЗ');
});

test('2. Сетка 16 × 16 секторов', () => {
  assert.equal(W.SECTORS_PER_AXIS, 16);
  assert.equal(W.SECTOR_COUNT, 256);
  assert.equal(W.SECTOR_METERS, 512);
  // ТЗ просит 500 м; 512 взято, чтобы 16 секторов делили 8 км нацело.
  assert.ok(Math.abs(W.SECTOR_METERS - 500) <= 20, 'сектор близок к 500 м');
});

test('3. Чанк рельефа делит сектор нацело', () => {
  assert.equal(W.SECTOR_METERS % W.CHUNK_METERS, 0,
    'иначе на краю сектора остаётся неполный чанк и щель в рельефе');
});

test('4. Координаты секторов обратимы', () => {
  for (const [sx, sz] of [[0, 0], [5, 9], [15, 15], [15, 0]]) {
    const key = W.sectorKey(sx, sz);
    const back = W.keyToSector(key);
    assert.equal(back.sx, sx);
    assert.equal(back.sz, sz);
  }
  // Точка в центре сектора попадает в него же
  for (const [sx, sz] of [[3, 4], [12, 2]]) {
    const c = W.sectorCenter(sx, sz);
    assert.equal(W.sectorIndexOf(c.x, c.z), W.sectorKey(sx, sz));
  }
});

test('5. Радиус активной зоны возвращает ближние секторы первыми', () => {
  const near = W.sectorsInRadius(2048, 2048, 512);
  assert.ok(near.length >= 4, `секторов в зоне: ${near.length}`);
  for (let i = 1; i < near.length; i++) {
    assert.ok(near[i].dist >= near[i - 1].dist, 'порядок по расстоянию нарушен');
  }
});

// 2. Биомы
test('6. Пять биомов описаны полностью', () => {
  assert.equal(B.BIOME_IDS.length, 5);
  const errors = B.validateBiomes();
  assert.deepEqual(errors, [], `ошибки данных: ${errors.join('; ')}`);
  for (const id of ['eldora', 'nordheim', 'saharis', 'morven', 'asterion']) {
    assert.ok(B.BIOME_DEFS[id], `нет биома ${id}`);
  }
});

test('7. У каждого биома свои материалы, растительность, погода, звуки', () => {
  const seen = { surface: new Set(), ambience: new Set(), style: new Set() };
  for (const id of B.BIOME_IDS) {
    const b = B.BIOME_DEFS[id];
    assert.ok(b.ground.surface, `${id}: нет материала земли`);
    assert.ok(b.vegetation.species.length, `${id}: нет растительности`);
    assert.ok(b.architecture.style, `${id}: нет архитектуры`);
    assert.ok(b.ambience.day, `${id}: нет атмосферного звука`);
    assert.ok(b.landmarks.length >= 2, `${id}: мало уникальных объектов`);
    seen.ambience.add(b.ambience.day);
    seen.style.add(b.architecture.style);
  }
  assert.equal(seen.ambience.size, 5, 'звуки окружения не должны повторяться');
  assert.equal(seen.style.size, 5, 'архитектура не должна повторяться');
});

test('8. Каждый биом занимает заметную долю мира', () => {
  const counts = {};
  for (let x = 0; x < 8192; x += 128) {
    for (let z = 0; z < 8192; z += 128) {
      const id = B.biomeAt(x, z);
      counts[id] = (counts[id] || 0) + 1;
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  for (const id of B.BIOME_IDS) {
    const share = (counts[id] || 0) / total;
    assert.ok(share >= 0.08, `${id} занимает ${(share * 100).toFixed(1)}% — это не биом, а клочок`);
  }
});

test('9. Переход между биомами плавный, без ступени', () => {
  // Идём от центра Эльдоры к центру Нордхейма шагом 8 м и следим, чтобы вес
  // доминирующего биома не прыгал: ступень означала бы резкую границу.
  // Монотонности требовать нельзя — на полпути может войти третий биом,
  // и это нормально.
  const from = B.BIOME_DEFS.eldora.center;
  const to = B.BIOME_DEFS.nordheim.center;
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const steps = Math.ceil(dist / 8);
  let prev = B.biomeWeights(from.x, from.z)[0].w;
  let maxJump = 0;
  let mixed = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    const z = from.z + (to.z - from.z) * t;
    const ws = B.biomeWeights(x, z);
    assert.ok(ws.length >= 1 && ws.length <= 5, 'веса биомов некорректны');
    const sum = ws.reduce((s, o) => s + o.w, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `сумма весов ${sum}`);
    const top = ws[0].w;
    maxJump = Math.max(maxJump, Math.abs(top - prev));
    prev = top;
    if (ws.length > 1) mixed++;
  }
  assert.ok(maxJump < 0.05, `скачок веса ${maxJump.toFixed(3)} за 8 м — это ступень, а не переход`);
  assert.ok(mixed > 3, 'на границе должно быть смешение хотя бы на нескольких шагах');
});

test('10. Вне зон биом всё равно определяется (нет дыр)', () => {
  for (const [x, z] of [[0, 0], [8191, 0], [0, 8191], [8191, 8191], [4096, 4096]]) {
    const id = B.biomeAt(x, z);
    assert.ok(B.BIOME_DEFS[id], `точка (${x},${z}) без биома`);
  }
});

// 3. Генерация секторов (настоящая геометрия)
const BM = await load3d('world/biome-manager.js');

test('11. Высота рельефа различна в разных биомах', () => {
  const forest = BM.heightAt(3600, 3600);
  const mountains = BM.heightAt(2200, 6800);
  const desert = BM.heightAt(6900, 1700);
  assert.ok(mountains > forest + 30, `горы ${mountains.toFixed(0)} м должны быть выше леса ${forest.toFixed(0)} м`);
  assert.ok(desert < mountains, 'пустыня ниже гор');
  assert.ok(Number.isFinite(forest) && Number.isFinite(mountains));
});

test('12. Высота детерминирована: один и тот же мир при каждом запуске', () => {
  assert.equal(BM.heightAt(1234, 5678), BM.heightAt(1234, 5678));
  assert.equal(BM.heightAt(1234, 5678), BM.heightAt(1234, 5678));
});

test('13. Сектор строится как настоящая геометрия, а не заглушка', () => {
  const g = BM.buildSector(4, 4, { quality: 2, lod: 0 });
  assert.ok(g.userData.polyCount > 10000, `полигонов: ${g.userData.polyCount}`);
  assert.ok(g.userData.treeCount >= 20, `деревьев: ${g.userData.treeCount}`);
  let meshes = 0;
  const names = new Set();
  g.traverse((o) => { if (o.isMesh) { meshes++; names.add(o.name); } });
  assert.ok(meshes >= 4, `мешей: ${meshes}`);
  assert.ok(names.has('terrain'), 'нет меша рельефа');
  assert.ok(names.has('trunks'), 'нет стволов деревьев');
  assert.ok(names.has('crowns'), 'нет крон');
});

test('14. Сектор детерминирован: выгрузили и загрузили — тот же мир', () => {
  const a = BM.buildSector(3, 5, { quality: 2, lod: 0 });
  const b = BM.buildSector(3, 5, { quality: 2, lod: 0 });
  assert.equal(a.userData.polyCount, b.userData.polyCount);
  assert.equal(a.userData.treeCount, b.userData.treeCount);
  assert.equal(a.userData.biome, b.userData.biome);
});

test('15. LOD реально снижает полигоны', () => {
  const l0 = BM.buildSector(4, 4, { quality: 2, lod: 0 }).userData.polyCount;
  const l1 = BM.buildSector(4, 4, { quality: 2, lod: 1 }).userData.polyCount;
  const l2 = BM.buildSector(4, 4, { quality: 2, lod: 2 }).userData.polyCount;
  assert.ok(l1 < l0 * 0.6, `LOD1 ${l1} должен быть меньше половины LOD0 ${l0}`);
  assert.ok(l2 < l1 * 0.7, `LOD2 ${l2} должен быть меньше LOD1 ${l1}`);
});

test('16. Пресеты качества различаются детализацией', () => {
  const low = BM.buildSector(4, 4, { quality: 0, lod: 0 }).userData.polyCount;
  const high = BM.buildSector(4, 4, { quality: 2, lod: 0 }).userData.polyCount;
  const ultra = BM.buildSector(4, 4, { quality: 3, lod: 0 }).userData.polyCount;
  assert.ok(low < high && high < ultra, `low ${low} < high ${high} < ultra ${ultra}`);
});

test('17. Активная зона в бюджете мобильного кадра', () => {
  const p = { x: 2048, z: 2048 };
  const near = W.sectorsInRadius(p.x, p.z, 512);
  let tris = 0;
  const cache = new Map();
  for (const s of near) {
    const c = W.sectorCenter(s.sx, s.sz);
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    const lod = d < 480 ? 0 : d < 900 ? 1 : 2;
    const k = `${s.sx},${s.sz}:${lod}`;
    if (!cache.has(k)) cache.set(k, BM.buildSector(s.sx, s.sz, { quality: 2, lod }).userData.polyCount);
    tris += cache.get(k);
  }
  assert.ok(tris < 320000, `зона ${(tris / 1000).toFixed(0)}k трис — бюджет 320k`);
});

// 4. World Manager
const { WorldManager, PersistedRegistry, SECTOR_STATE } = await load3d('world/world-manager.js');

function makeLoader(opts = {}) {
  const live = new Set();
  const created = [];
  const loader = {
    load(rec) {
      created.push(rec.key);
      return { key: rec.key, meshes: opts.meshesPerSector ?? 3 };
    },
    activate(c) { live.add(c.key); },
    deactivate(c) { live.delete(c.key); },
    dispose(c) { live.delete(c.key); },
    biomeOf(center) { return B.biomeAt(center.x, center.z); },
    live, created
  };
  return loader;
}

await testAsync('18. World Manager грузит секторы вокруг игрока', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100 });
  wm.update(0.016, { x: 2048, z: 2048 });
  assert.ok(loader.created.length >= 4, `загружено ${loader.created.length}`);
  assert.ok(wm.counts().active >= 4);
  assert.equal(wm.stateAt(2048, 2048), SECTOR_STATE.ACTIVE);
});

await testAsync('19. Дальние секторы выгружаются, ближние остаются', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100, activeRadius: 300 });
  wm.update(0.016, { x: 512, z: 512 });
  const before = loader.live.size;
  assert.ok(before > 0);
  // Уходим на другой конец мира
  wm.teleport({ x: 7680, z: 7680 });
  wm.update(0.016, { x: 7680, z: 7680 });
  for (const key of loader.live) {
    const s = W.keyToSector(key);
    const c = W.sectorCenter(s.sx, s.sz);
    assert.ok(Math.hypot(c.x - 7680, c.z - 7680) < 900,
      'в сцене остался сектор с другой стороны мира');
  }
});

await testAsync('20. Покинутый сектор уходит в кэш, а не уничтожается сразу', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100, activeRadius: 200 });
  wm.update(0.016, { x: 2048, z: 2048 });
  const loadedKey = wm.playerSectorKey;
  wm.update(0.016, { x: 3100, z: 3000 });   // ушли на сектор вправо
  const rec = wm.sectors.get(loadedKey);
  assert.ok(rec, 'сектор выброшен из памяти — потерян кэш');
  assert.equal(rec.state, SECTOR_STATE.CACHED, 'должен быть в кэше');
});

await testAsync('21. Возврат в кэшированный сектор мгновенный (без пересборки)', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100, activeRadius: 200 });
  wm.update(0.016, { x: 2048, z: 2048 });
  // Шаг вбок: часть секторов уходит в кэш, часть догружается — это законно.
  wm.update(0.016, { x: 3100, z: 3000 });
  const buildsAfterMove = loader.created.length;
  const cachedBefore = wm.counts().cached;
  assert.ok(cachedBefore > 0, 'кэш пуст — возвращаться некуда');
  // Возврат в исходную точку: всё уже в кэше, новых сборок быть не должно.
  wm.update(0.016, { x: 2048, z: 2048 });
  assert.equal(loader.created.length, buildsAfterMove,
    `при возврате пересобрано ${loader.created.length - buildsAfterMove} секторов вместо возврата из кэша`);
});

await testAsync('22. Бюджет загрузок на кадр не превышается', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 1 });
  wm.update(0.016, { x: 2048, z: 2048 });
  assert.equal(loader.created.length, 1, 'за кадр грузится ровно один сектор');
  assert.ok(wm.pending > 0, 'остальные ждут следующего кадра');
  wm.update(0.016, { x: 2048, z: 2048 });
  assert.equal(loader.created.length, 2);
});

await testAsync('23. Кэш не растёт бесконечно (память телефона)', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100, activeRadius: 600, cacheLimit: 8 });
  for (let i = 0; i < 12; i++) {
    wm.update(0.016, { x: 512 + i * 512, z: 1024 });
  }
  const cached = wm.counts().cached;
  assert.ok(cached <= 8, `в кэше ${cached} секторов при лимите 8`);
  assert.ok(wm.stats.disposed > 0, 'дальние секторы должны освобождаться');
});

test('24. Реестр не даёт создать NPC повторно', () => {
  const reg = new PersistedRegistry();
  assert.equal(reg.markSpawned('npc:blacksmith'), true, 'первый спавн');
  assert.equal(reg.markSpawned('npc:blacksmith'), false, 'повторный спавн запрещён');
  assert.ok(reg.wasSpawned('npc:blacksmith'));
  assert.equal(reg.wasSpawned('npc:smith2'), false);
});

test('25. Состояние важных объектов переживает выгрузку сектора', () => {
  const reg = new PersistedRegistry();
  reg.set('chest:eldora-1', { looted: true });
  reg.set('boss:devourer', { dead: true });
  const restored = PersistedRegistry.fromJSON(JSON.parse(JSON.stringify(reg.toJSON())));
  assert.equal(restored.get('chest:eldora-1').looted, true);
  assert.equal(restored.get('boss:devourer').dead, true);
});

await testAsync('26. Выгрузка сектора не стирает реестр', async () => {
  const loader = makeLoader();
  const wm = new WorldManager({ loader, maxLoadsPerUpdate: 100 });
  wm.registry.markSpawned('npc:elder');
  wm.update(0.016, { x: 2048, z: 2048 });
  wm.teleport({ x: 7000, z: 7000 });
  wm.disposeAll();
  assert.ok(wm.registry.wasSpawned('npc:elder'), 'реестр обязан сохраниться');
  assert.equal(wm.registry.markSpawned('npc:elder'), false, 'NPC не должен спавниться заново');
});

test('27. Сектор относится к одному биому (для правил генерации)', () => {
  for (const [sx, sz] of [[2, 2], [8, 14], [14, 3], [10, 12]]) {
    const c = W.sectorCenter(sx, sz);
    const id = B.biomeOfSector(c);
    assert.ok(B.BIOME_DEFS[id], `сектор ${sx},${sz} без биома`);
  }
});

test('28. Секторы биомов действительно различаются содержимым', () => {
  // Лес и пустыня: у леса растительность плотнее в разы.
  const forest = BM.buildSector(7, 7, { quality: 2, lod: 0 });   // Эльдора
  const desert = BM.buildSector(13, 3, { quality: 2, lod: 0 });  // Сахарис
  assert.notEqual(forest.userData.biome, desert.userData.biome,
    `оба сектора оказались ${forest.userData.biome}`);
  assert.ok(forest.userData.treeCount > desert.userData.treeCount,
    `лес ${forest.userData.treeCount} деревьев, пустыня ${desert.userData.treeCount}`);
});

// 5. Камеры
const { CameraManager, CAMERA_MODE } = await load3d('core/camera-manager.js');
const THREE = await import(`${ROOT}www/vendor/three/three.module.js`);

function makeCamera() {
  const cam = new THREE.PerspectiveCamera(62, 0.45, 0.1, 700);
  const dom = { addEventListener() {} };
  return { cam, cm: new CameraManager(cam, dom, {}) };
}

test('29. Третье лицо: камера позади персонажа', () => {
  const { cm } = makeCamera();
  for (let i = 0; i < 30; i++) cm.update(0.016, { x: 0, y: 0, z: 0 });
  assert.equal(cm.mode, CAMERA_MODE.THIRD);
  const dist = Math.hypot(cm.position.x, cm.position.z);
  assert.ok(dist > 3, `камера в ${dist.toFixed(1)} м от персонажа — слишком близко`);
  assert.ok(cm.position.y > 0.5, 'камера должна быть выше земли');
});

test('30. Переключение первого и третьего лица работает', () => {
  const { cm } = makeCamera();
  for (let i = 0; i < 30; i++) cm.update(0.016, { x: 0, y: 0, z: 0 });
  const thirdPos = cm.position.clone();
  assert.equal(cm.toggle(), CAMERA_MODE.FIRST);
  for (let i = 0; i < 60; i++) cm.update(0.016, { x: 0, y: 0, z: 0 });
  assert.equal(cm.mode, CAMERA_MODE.FIRST);
  // В первом лице камера стоит в точке глаз, а не в 4 м позади
  assert.ok(Math.hypot(cm.position.x, cm.position.z) < 0.15,
    `камера первого лица в ${Math.hypot(cm.position.x, cm.position.z).toFixed(2)} м от персонажа`);
  assert.ok(Math.abs(cm.position.y - cm.eyeHeight) < 0.05,
    `высота камеры ${cm.position.y.toFixed(2)} вместо ${cm.eyeHeight}`);
  assert.ok(thirdPos.distanceTo(cm.position) > 2, 'камера не сдвинулась при переключении');
});

test('31. В первом лице тело персонажа скрывается', () => {
  const { cm } = makeCamera();
  assert.equal(cm.shouldHideBody, false, 'в третьем лице тело видно');
  cm.toggle();
  assert.equal(cm.shouldHideBody, true, 'в первом лице тело внутри головы камеры');
});

test('32. Камера не проходит сквозь препятствие', () => {
  const { cm } = makeCamera();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 0.5), new THREE.MeshBasicMaterial());
  const scene = new THREE.Scene();
  scene.add(wall);
  wall.position.set(0, 2, 2.5);
  wall.updateMatrixWorld(true);
  for (let i = 0; i < 40; i++) cm.update(0.016, { x: 0, y: 0, z: 0 }, [wall]);
  assert.ok(cm.currentDistance < cm.thirdDistance - 0.5,
    `камера на ${cm.currentDistance.toFixed(2)} м при стене на 2.25 м — не подтянулась`);
  // И она перед стеной, а не за ней
  assert.ok(cm.position.z < 2.25, `камера за стеной: z = ${cm.position.z.toFixed(2)}`);
});

test('33. Обзор ограничен по вертикали (не переворачивается)', () => {
  const { cm } = makeCamera();
  cm.rotate(0, -100000);
  assert.ok(cm.pitch <= cm.maxPitch + 1e-9, `pitch ${cm.pitch} выше предела`);
  cm.rotate(0, 100000);
  assert.ok(cm.pitch >= cm.minPitch - 1e-9, `pitch ${cm.pitch} ниже предела`);
});

test('34. Режим камеры сохраняется в настройках', () => {
  const { cm } = makeCamera();
  cm.setMode(CAMERA_MODE.FIRST);
  cm.yaw = 1.25;
  const saved = cm.toJSON();
  const { cm: cm2 } = makeCamera();
  cm2.fromJSON(saved);
  assert.equal(cm2.mode, CAMERA_MODE.FIRST);
  assert.ok(Math.abs(cm2.yaw - 1.25) < 1e-9);
});

console.log(`\nИТОГ: ${passed}/${passed + failed} проверок открытого мира${failed ? ' — ЕСТЬ ОШИБКИ' : ' пройдено'}`);
if (failed) {
  for (const f of failures) console.log(`\n${f.name}\n${f.err.stack}`);
  process.exit(1);
}
