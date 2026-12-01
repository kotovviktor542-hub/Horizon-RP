// VEXMORA STUDIO — стартовая заставка.
//
// Показывается один раз за запуск, сразу поверх всего (z-index выше оверлея
// загрузки). Задача заставки — задать тон, а не задержать игрока:
//   • общая длительность ~4 секунды;
//   • тап/клик в любом месте пропускает её мгновенно;
//   • страховочный таймер снимает её сам, даже если анимации не сработали
//     (старый WebView, отключённые анимации, вкладка была в фоне).
//
// Фон — «пыль в луче света»: несколько десятков медленных частиц на отдельном
// канвасе. Рисуется только пока заставка видима, затем цикл останавливается и
// канвас освобождается — в игре этот код уже не работает.

const INTRO_AUTO_MS = 4200;     // автоматический уход
const INTRO_HARD_MS = 7000;     // страховка: заставка обязана исчезнуть
const REDUCED_MOTION = () => {
  try { return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; }
  catch { return false; }
};

let finished = false;
let timers = [];

function clearTimers() {
  for (const t of timers) clearTimeout(t);
  timers = [];
}

// Фоновые частицы: медленно всплывающая пыль, тёплого серого оттенка.
function startDust(canvas) {
  let ctx = null;
  try { ctx = canvas.getContext('2d'); } catch { return () => {}; }
  if (!ctx) return () => {};

  let raf = 0;
  let stopped = false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let w = 0, h = 0;
  const particles = [];

  const resize = () => {
    w = canvas.clientWidth || window.innerWidth;
    h = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  // Плотность частиц от площади: на большом экране их чуть больше, но с потолком
  const count = Math.min(70, Math.max(26, Math.round((w * h) / 26000)));
  for (let i = 0; i < count; i++) {
    particles.push({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.5 + Math.random() * 1.7,
      vy: -(0.10 + Math.random() * 0.34),      // всплывают вверх
      vx: (Math.random() - 0.5) * 0.12,
      a: 0.10 + Math.random() * 0.34,
      tw: Math.random() * Math.PI * 2          // фаза мерцания
    });
  }

  const draw = (t) => {
    if (stopped) return;
    ctx.clearRect(0, 0, w, h);
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -6) { p.y = h + 6; p.x = Math.random() * w; }
      if (p.x < -6) p.x = w + 6;
      if (p.x > w + 6) p.x = -6;
      const twinkle = 0.72 + Math.sin(t * 0.0011 + p.tw) * 0.28;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(214, 224, 238, ${(p.a * twinkle).toFixed(3)})`;
      ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);

  const onResize = () => { resize(); };
  window.addEventListener('resize', onResize);

  return () => {
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    try { ctx.clearRect(0, 0, w, h); } catch { /* канвас уже отобран */ }
    canvas.width = 1;                        // освобождаем буфер
    canvas.height = 1;
  };
}

/**
 * Запустить заставку и вызвать onDone, когда она уйдёт.
 * @param {(skipped: boolean) => void} onDone — вызывается ровно один раз
 */
export function runStudioIntro(onDone) {
  const el = document.getElementById('studio-intro');
  let stopDust = null;              // объявлено до done(): он его гасит
  let onKey = null;
  const done = (skipped) => {
    if (finished) return;
    finished = true;
    clearTimers();
    stopDust?.();
    stopDust = null;
    if (onKey) window.removeEventListener('keydown', onKey);
    try { onDone?.(skipped); } catch (err) { console.warn('[VEXMORA] после заставки:', err?.message); }
  };

  // Разметки нет (урезанная сборка) или заставка уже показывалась — не мешаем
  if (!el || el.dataset.shown === '1') {
    finished = true;
    try { onDone?.(true); } catch { /* нечего показывать */ }
    return { skip: () => {}, isDone: () => true };
  }
  el.dataset.shown = '1';

  const fx = document.getElementById('studio-fx');
  if (fx && !REDUCED_MOTION()) {
    try { stopDust = startDust(fx); } catch { stopDust = null; }
  }

  const leave = (skipped) => {
    if (finished) return;
    el.classList.add('leaving');
    // Гасим слой анимацией, а после неё убираем из разметки полностью:
    // display:none — самый надёжный способ не оставить невидимый перехват тапов.
    timers.push(setTimeout(() => {
      el.classList.add('done');
      // Дублируем в inline-стиль: даже если CSS не загрузился или не применился,
      // слой обязан исчезнуть и перестать ловить тапы по игровому экрану.
      el.style.display = 'none';
      el.style.pointerEvents = 'none';
      done(skipped);
    }, 900));
  };

  const skip = () => leave(true);
  // Тап в любом месте, клик мышью и Esc — всё пропускает заставку
  el.addEventListener('pointerdown', skip, { passive: true });
  el.addEventListener('click', skip);
  el.querySelector('.studio-skip')?.addEventListener('click', (e) => {
    e.stopPropagation();        // кнопка не должна «проваливаться» в игру под ней
    skip();
  });
  onKey = (e) => { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') skip(); };
  window.addEventListener('keydown', onKey);

  // Автоматический уход и жёсткая страховка
  timers.push(setTimeout(() => leave(false), INTRO_AUTO_MS));
  timers.push(setTimeout(() => {
    // Страховка: снимаем всё принудительно, даже если transition не сработал
    if (!finished) {
      el.classList.add('leaving', 'done');
      el.style.display = 'none';
      el.style.pointerEvents = 'none';
      done(false);
    }
  }, INTRO_HARD_MS));

  return {
    skip,
    isDone: () => finished,
    cleanup: () => {
      window.removeEventListener('keydown', onKey);
      stopDust?.();
    }
  };
}

// Тестам и отладке: сбросить состояние и показать заставку заново
export function resetStudioIntro() {
  finished = false;
  clearTimers();
  const el = document.getElementById('studio-intro');
  if (el) {
    el.classList.remove('leaving', 'done');
    delete el.dataset.shown;
  }
}

export const STUDIO_TIMING = { INTRO_AUTO_MS, INTRO_HARD_MS };
