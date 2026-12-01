// VEXMORA — DPI-слой: единая точка правды о плотности пикселей экрана.
//
// Зачем отдельный модуль. Раньше каждый холст решал сам:
//   • 3D-холст брал min(devicePixelRatio, потолок пресета);
//   • 2D-холст — свою таблицу 1.0/1.5/2.0;
//   • мини-карты были жёстко 94×94 и 108×108 в CSS-пикселях, то есть на
//     Retina-экране (DPR 3) выглядели мылом: 84 CSS-пикселя растягивались
//     из 94 физических.
// В итоге на одном и том же телефоне герой был резким, а мини-карта и полная
// карта — размытыми. Теперь плотность считается в одном месте и применяется
// ко всем холстам одинаково.
//
// Ключевые правила:
//   • итоговая плотность = min(реальный DPR, потолок качества, бюджет пикселей);
//   • бюджет пикселей защищает от «DPR 3 на 1440p» — это 12 Мпикс на кадр;
//   • при смене DPR (перетащили окно на другой монитор, изменили масштаб в
//     системе) холсты обязаны пересобраться — иначе картинка мыльная.

export const DPR_LIMITS = {
  // Потолок плотности для полноэкранного игрового полотна по уровням качества.
  // Это множитель к CSS-пикселям, а не «сколько пикселей рисуем»: 1.0 = нативно.
  //
  // ГЛАВНАЯ ПРИЧИНА «МЫЛА». На Android DPR обычно 2.6–3.5, а потолок «Высокого»
  // стоял 1.5 — то есть игра рисовалась в 1.5–2.3 раза реже, чем физические
  // пиксели экрана, и картинка растягивалась обратно. Никакие текстуры и
  // нормали этого не компенсируют: сначала теряется разрешение, потом всё
  // остальное. Теперь «Высокое» = 1.75×, «Ультра» = 2.5× — на телефоне с DPR 3
  // это 2–4 Мпикс кадра вместо 0.9, при том же бюджете треугольников.
  fullscreen: { low: 0.75, medium: 1.25, high: 1.75, ultra: 2.5 },
  // Мини-карты и иконки — мелкая графика, её всегда рисуем в нативном DPR:
  // экономия тут бессмысленна (всего 84×84 CSS-пикселя), а мыло заметно.
  overlay: { low: 2.0, medium: 2.0, high: 3.0, ultra: 3.0 }
};

// Бюджет физических пикселей кадра. Телефоны с DPR 3 и экраном 1440×3120
// просили бы 13.5 Мпикс на кадр — это гарантированные 20 FPS.
// Бюджет поднят вместе с потолками: на типичном телефоне (1080×2400 CSS ~412×915)
// «Высокое» упирается в потолок 1.75× и даёт ~1.6 Мпикс — с запасом.
export const PIXEL_BUDGET = { low: 1.2e6, medium: 2.8e6, high: 4.6e6, ultra: 7.0e6 };

export function devicePixelRatio() {
  if (typeof window === 'undefined') return 1;
  const dpr = Number(window.devicePixelRatio);
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

// Плотность для полноэкранного полотна (3D и 2D-фолбэк).
// scale — множитель динамического разрешения (адаптивный рендер).
// Режим резкости из настроек: 'auto' | 'max' | 'efficient'.
// Влияет только на полноэкранное полотно; оверлеи всегда остаются резкими.
export const SHARPNESS_MODES = ['auto', 'max', 'efficient'];

export function densityCapFor(quality = 'high', mode = 'auto') {
  const q = DPR_LIMITS.fullscreen[quality] ? quality : 'high';
  const base = DPR_LIMITS.fullscreen[q];
  if (mode === 'max') return 4;                       // каждый физический пиксель (потолок 4×)
  if (mode === 'efficient') return 1;                 // 1× — экономно
  return base;
}

export function screenDensity(quality = 'high', { width, height, scale = 1, dpr, mode = 'auto' } = {}) {
  const raw = dpr ?? devicePixelRatio();
  const q = DPR_LIMITS.fullscreen[quality] ? quality : 'high';
  const winW = typeof window !== 'undefined' ? (window.innerWidth || 1280) : 1280;
  const winH = typeof window !== 'undefined' ? (window.innerHeight || 720) : 720;
  const w = Math.max(1, width || winW);
  const h = Math.max(1, height || winH);
  let density = Math.min(raw, densityCapFor(q, mode));

  // Бюджет: не даём кадру вырасти выше разумного числа физических пикселей.
  // В режиме «Максимум» бюджет увеличен вдвое — игрок сам попросил резкость,
  // но полный отказ от защиты вернул бы 13 Мпикс на кадр.
  const budget = PIXEL_BUDGET[q] * (mode === 'max' ? 2 : 1);
  const maxByBudget = Math.sqrt(budget / (w * h));
  if (density > maxByBudget) density = maxByBudget;

  density *= Math.max(0.25, Math.min(1.5, scale));
  // Ниже 0.5× разрешение становится нечитаемым, выше 3× смысла нет
  return Math.max(0.5, Math.min(3, Number(density.toFixed(3))));
}

// Плотность для мелкой оверлейной графики (мини-карты, полная карта).
export function overlayDensity(quality = 'high', scale = 1) {
  const raw = devicePixelRatio();
  const q = DPR_LIMITS.overlay[quality] ? quality : 'high';
  const d = Math.min(raw, DPR_LIMITS.overlay[q]) * Math.max(0.5, Math.min(2, scale));
  return Math.max(1, Math.min(3, Number(d.toFixed(3))));
}

// Подгоняет размеры холста под DPR: CSS-размер остаётся прежним (его задаёт
// вёрстка), а буфер становится плотнее. Возвращает фактическую плотность.
// Важно: пересоздание буфера обнуляет контекст, поэтому всё, что рисовалось
// на холсте, нужно перерисовать — вызывающий код это делает.
export function sizeCanvasForDpr(canvas, cssW, cssH, density) {
  if (!canvas) return 0;
  const w = Math.max(1, Math.round(cssW * density));
  const h = Math.max(1, Math.round(cssH * density));
  const changed = canvas.width !== w || canvas.height !== h;
  if (changed) {
    canvas.width = w;
    canvas.height = h;
  }
  return density;
}

// Текущий CSS-размер элемента; при отсутствии layout (тесты, jsdom) — фолбэк.
export function cssSizeOf(el, fallbackW = 84, fallbackH = 84) {
  if (!el) return { width: fallbackW, height: fallbackH };
  let w = 0;
  let h = 0;
  try {
    const r = el.getBoundingClientRect?.();
    if (r && r.width > 0 && r.height > 0) { w = r.width; h = r.height; }
  } catch { /* элемент не в документе */ }
  if (!w) w = Number(el.clientWidth) || Number(el.width) || fallbackW;
  if (!h) h = Number(el.clientHeight) || Number(el.height) || fallbackH;
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
}

// Слежение за сменой DPR: matchMedia('(resolution: Xdppx)') перестаёт
// совпадать, как только масштаб системы меняется. Работает на всех
// современных браузерах и в WebView; при отсутствии API — тихий фолбэк
// на событие resize.
export function watchDpr(onChange) {
  if (typeof window === 'undefined') return () => {};
  const cleanups = [];
  let last = devicePixelRatio();

  const check = () => {
    const now = devicePixelRatio();
    if (Math.abs(now - last) > 0.01) {
      const prev = last;
      last = now;
      try { onChange?.(now, prev); } catch { /* подписчик не должен ломать кадр */ }
    }
  };

  if (typeof window.matchMedia === 'function') {
    try {
      const mq = window.matchMedia(`(resolution: ${last}dppx)`);
      const handler = () => { check(); attach(); };
      const attach = () => {
        if (mq.addEventListener) mq.addEventListener('change', handler);
        else if (mq.addListener) mq.addListener(handler);
      };
      attach();
      cleanups.push(() => {
        if (mq.removeEventListener) mq.removeEventListener('change', handler);
        else if (mq.removeListener) mq.removeListener(handler);
      });
    } catch { /* старый WebView */ }
  }

  const onResize = () => check();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  cleanups.push(() => {
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
  });

  return () => { for (const fn of cleanups) { try { fn(); } catch { /* уже снят */ } } };
}

// Человекочитаемое описание текущей плотности — для HUD и настроек.
export function describeDpi(density) {
  const d = Number(density) || 1;
  if (d >= 2.5) return `${d.toFixed(1)}× (очень плотный экран)`;
  if (d >= 1.9) return `${d.toFixed(1)}× (Retina)`;
  if (d >= 1.4) return `${d.toFixed(1)}× (повышенная)`;
  if (d >= 1.05) return `${d.toFixed(1)}× (обычная)`;
  return `${d.toFixed(2)}× (экономия)`;
}
