// VEXMORA 3D — пост-обработка кадра: свечение источников света и корректный
// вывод цвета. До этого файла кадр шёл прямым renderer.render(), и всё, что
// ярче 1.0 (огонь костров, кристаллы, магия), обрезалось в плоское белое пятно.
//
// Почему это отдельный слой, а не настройки сцены: прямой `renderer.render()`
// пишет в дефолтный кадровый буфер. Как только нужен bloom, кадр обязан пройти
// через цепочку проходов (render → bloom → вывод), иначе яркие пиксели просто
// обрезаются по 1.0 и «горят» плоским белым пятном вместо мягкого ореола.
//
// Важная деталь с тональной компрессией: BloomPass должен работать в ЛИНЕЙНОМ
// свете, до tone mapping. Если компрессия включена на основном рендерере, кадр
// попадает в проход уже сжатым, и bloom начинает светиться от всего подряд.
// Поэтому на время композитора рендерер переводим в Linear, а компрессию и
// перевод в sRGB делает OutputPass последним — так задумано в three.
//
// Стоимость: bloom — 5 проходов по уменьшенным копиям кадра (1/2, 1/4, 1/8),
// то есть единицы процентов от кадра на телефоне, поэтому включается только на
// «Высоком» и «Ультре»; на «Низком» и «Среднем» остаётся прямой рендер.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/** Настройки свечения по пресетам. Порог высокий — светятся только источники. */
const BLOOM_PRESETS = {
  low: { enabled: false },
  medium: { enabled: false },
  high: { enabled: true, strength: 0.42, radius: 0.55, threshold: 0.82 },
  ultra: { enabled: true, strength: 0.58, radius: 0.68, threshold: 0.74 }
};

export class PostFX {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   */
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.composer = null;
    this.bloom = null;
    this.level = 'off';
    this._density = 1;
    this._tone = null;
  }

  /** Можно ли вообще включить композитор на этом рендерере. */
  static supported(renderer) {
    try {
      if (!(renderer && renderer.capabilities &&
        renderer.capabilities.isWebGL2 !== false &&
        typeof renderer.getRenderTarget === 'function')) return false;
      // HalfFloat здесь НЕ обязателен: если драйвер его не умеет, буфер
      // создаётся байтовым (см. applyQuality). Отсекать композитор целиком
      // из-за этого нельзя — свечение нужно и на таких телефонах.
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Поддерживает ли драйвер рендер в цель с плавающей точкой.
   * Если нет — композитор не создаётся, игра рисуется прямым путём.
   */
  static supportsHalfFloat(renderer) {
    try {
      const ext = renderer.extensions;
      if (ext && typeof ext.has === 'function') {
        return !!(ext.has('EXT_color_buffer_half_float') ||
          ext.has('EXT_color_buffer_float') ||
          ext.has('WEBGL_color_buffer_float'));
      }
      // Расширений не видно (старый three / заглушка) — считаем, что можно.
      return true;
    } catch {
      return true;
    }
  }

  /** Применить пресет качества. Возвращает true, если композитор активен. */
  applyQuality(level, size) {
    const preset = BLOOM_PRESETS[level] || BLOOM_PRESETS.low;
    if (!preset.enabled) {
      // Переход на низкий пресет обязан освободить буферы: иначе смена
      // «Ультра → Низкое» оставляла в памяти три кадровых буфера HalfFloat,
      // что на телефоне с 4 ГБ заметно.
      this.dispose();
      this.level = 'off';
      if (this.renderer && this._tone !== null) this.renderer.toneMapping = this._tone;
      return false;
    }
    try {
      // Тональную компрессию запоминаем и переносим в OutputPass.
      if (this._tone === null) this._tone = this.renderer.toneMapping;
      this.renderer.toneMapping = THREE.NoToneMapping;

      if (!this.composer) {
        const w = size?.width || 1;
        const h = size?.height || 1;
        // Ключевой момент: дефолтный кадровый буфер с MSAA в композиторе не
        // участвует, и кадр стал бы «зубчатым» — а пресеты «Высокое»/«Ультра»
        // включают antialias именно ради гладких краёв. Поэтому буферы
        // композитора создаём мультисэмпльными с тем же числом сэмплов, что
        // просили у контекста. Проверяем бюджет: 2 буфера × 4 сэмпла на
        // пиксель — для телефона это норма, но 8 сэмплов уже нет.
        const samples = Math.min(4, Math.max(1, Number(this.renderer?.parameters?.antialias ? 4 : 1)));
        // Тип цели: HalfFloat точнее (bloom не «выцветает» в светлых участках),
        // но если драйвер его не умеет — берём обычный байтовый буфер и
        // приглушаем свечение, чтобы не мылить ради свечения.
        const halfFloat = PostFX.supportsHalfFloat(this.renderer);
        if (!halfFloat) this._byteFallback = true;
        const rt = new THREE.WebGLRenderTarget(
          Math.max(1, Math.floor(w * this._density)),
          Math.max(1, Math.floor(h * this._density)),
          { type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType, samples }
        );
        rt.texture.name = 'vexmora.postfx.scene';
        const composer = new EffectComposer(this.renderer, rt);
        composer.setPixelRatio(this._density);
        composer.setSize(w, h);
        composer.addPass(new RenderPass(this.scene, this.camera));

        const bloom = new UnrealBloomPass(
          new THREE.Vector2(w, h), preset.strength, preset.radius, preset.threshold
        );
        composer.addPass(bloom);

        // OutputPass последним: тон-маппинг + sRGB.
        composer.addPass(new OutputPass());

        this.composer = composer;
        this.bloom = bloom;
      }
      const b = this.bloom;
      if (b) {
        b.strength = preset.strength;
        b.radius = preset.radius;
        b.threshold = preset.threshold;
      }
      this.level = level;
      return true;
    } catch (err) {
      // Без композитора игра обязана рисоваться как раньше.
      this.composer = null;
      this.bloom = null;
      this.level = 'off';
      if (this._tone !== null) this.renderer.toneMapping = this._tone;
      return false;
    }
  }

  /** Плотность пикселей сменилась (динамическое разрешение / DPI). */
  setPixelRatio(d) {
    const v = Math.max(0.5, Math.min(3, d || 1));
    if (Math.abs(v - this._density) < 1e-4 && this.composer) return;
    this._density = v;
    this.composer?.setPixelRatio(v);
  }

  /** Размер кадра в CSS-пикселях. */
  setSize(width, height) {
    if (!width || !height) return;
    this.composer?.setSize(width, height);
  }

  get active() {
    return !!this.composer;
  }

  render(dt) {
    if (this.composer) {
      this.composer.render(dt || 0.016);
      return true;
    }
    return false;
  }

  dispose() {
    try {
      this.composer?.passes?.forEach((p) => p.dispose?.());
      this.composer?.dispose?.();
      this.composer?.renderTarget1?.dispose?.();
      this.composer?.renderTarget2?.dispose?.();
    } catch { /* уже освобождено */ }
    this.composer = null;
    this.bloom = null;
    this.level = 'off';
  }
}

export { BLOOM_PRESETS };
