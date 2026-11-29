// VEXMORA — проверка геометрии компактного HUD.
// jsdom не считает layout, поэтому раскладку считаем сами: разбираем CSS,
// применяем media-запросы по порядку и сводим размеры к числам. Тест ловит
// именно то, что просил игрок: кнопки не наезжают друг на друга и не занимают
// пол-экрана ни на одном типичном Android-разрешении.
import fs from 'fs';

// ── Мини-разбор CSS: базовые правила + правила внутри @media ──────────────
export function parseCss(text) {
  const rules = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const mediaRe = /@media([^{]+)\{/g;
  let mediaCursor = 0;
  // Собираем позиции media-блоков, чтобы вырезать их из базового слоя
  const mediaBlocks = [];
  let m;
  while ((m = mediaRe.exec(clean))) {
    const startBody = mediaRe.lastIndex;
    let depth = 1, i = startBody;
    while (i < clean.length && depth > 0) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') depth--;
      i++;
    }
    mediaBlocks.push({ cond: m[1].trim(), body: clean.slice(startBody, i - 1), index: m.index, end: i });
    mediaCursor = i;
  }
  const base = clean.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  const pushRules = (src, cond) => {
    const re = /([^{}@]+)\{([^{}]*)\}/g;
    let r;
    while ((r = re.exec(src))) {
      const decls = parseDecls(r[2]);
      // Селекторы через запятую — отдельные правила (иначе не находятся)
      for (const one of r[1].split(',')) {
        const sel = one.trim().replace(/\s+/g, ' ');
        if (sel) rules.push({ cond, sel, decls });
      }
    }
  };
  pushRules(base, null);
  for (const b of mediaBlocks) pushRules(b.body, b.cond);
  return rules;
}

function parseDecls(body) {
  const out = {};
  for (const part of body.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

// Применяет ли media-условие к окну w×h (поддерживаем max-width / max-height)
export function mediaMatches(cond, w, h) {
  if (!cond) return true;
  const parts = cond.split(/\s+and\s+|,\s*/).map(s => s.trim()).filter(Boolean);
  return parts.every((p) => {
    const mw = /max-width:\s*(\d+)px/.exec(p);
    if (mw) return w <= Number(mw[1]);
    const mh = /max-height:\s*(\d+)px/.exec(p);
    if (mh) return h <= Number(mh[1]);
    const nw = /min-width:\s*(\d+)px/.exec(p);
    if (nw) return w >= Number(nw[1]);
    const nh = /min-height:\s*(\d+)px/.exec(p);
    if (nh) return h >= Number(nh[1]);
    // Соотношение сторон — на нём держится смена компоновки (горизонталь/портрет)
    const r = /(min|max)-aspect-ratio:\s*(\d+)\s*\/\s*(\d+)/.exec(p);
    if (r) {
      const ratio = w / h, lim = Number(r[2]) / Number(r[3]);
      return r[1] === 'min' ? ratio >= lim : ratio <= lim;
    }
    return false;
  });
}

const px = (v, fallback = 0) => {
  if (v == null) return fallback;
  const m = /(-?\d+(?:\.\d+)?)px/.exec(String(v));
  return m ? Number(m[1]) : fallback;
};

// Итоговые значения: базовые объявления, затем подходящие media-блоки по порядку
export function resolveValue(rules, selectors, prop, w, h, fallback) {
  let value = fallback;
  const sels = Array.isArray(selectors) ? selectors : [selectors];
  for (const r of rules) {
    if (!mediaMatches(r.cond, w, h)) continue;
    if (!sels.includes(r.sel)) continue;
    if (r.decls[prop] !== undefined) value = r.decls[prop];
  }
  return value;
}

// Переменная темы (--sk3) с учётом media
function resolveVar(rules, name, w, h, fallback) {
  let value = fallback;
  for (const r of rules) {
    if (!mediaMatches(r.cond, w, h)) continue;
    if (!r.sel.includes(':root')) continue;
    if (r.decls[name] !== undefined) value = r.decls[name];
  }
  return value;
}

/**
 * Геометрия HUD для окна w×h (CSS px).
 *
 * ВАЖНО — почему эта модель переписана. Прежняя версия считала каждый блок
 * отдельным absolute-элементом со своим top/right и НЕ знала про
 * .interact-btn, .combo-badge, .toast-stack и оверрайды body.mode3d. Поэтому
 * тест был зелёным, хотя на 915×412 колонка разделов лежала прямо на кнопке
 * взаимодействия. Теперь HUD — CSS Grid из четырёх областей, и модель
 * повторяет эту сетку: считаются прямоугольники ВСЕХ блоков, какие есть на
 * экране, включая кнопку взаимодействия, комбо и тосты.
 *
 * Размеры берутся из CSS как есть: clamp(min, calc(N * var(--hud-u)), max).
 */
export function layout(rules, w, h, errors = []) {
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));

  // ── Единица масштаба HUD из CSS: --hud-u: 0.1316vh ────────────────────
  // ВАЖНО: прежняя версия модели считала масштаб САМА
  // (clamp(h/760, 0.68, 1.1)) и поэтому не замечала, что в CSS стоит
  // невалидное выражение clamp(0.68, calc(100vh / 760), 1.1), где число
  // смешано с длиной. Браузер отбрасывал всё объявление, у мини-карты
  // пропадали width/height — и она растягивалась на весь экран, а тест
  // оставался зелёным. Теперь выражение ЧИТАЕТСЯ из CSS и вычисляется.
  // --hud-u объявлена в :root (нужна и 2D-слою), поэтому читаем оттуда;
  // запасной путь — .hud3d, если переменную когда-нибудь вернут туда.
  const uRaw = String(resolveValue(rules, [':root', '.hud3d'], '--hud-u', w, h, ''));
  const uMatch = /^\s*([\d.]+)vh\s*$/.exec(uRaw);
  if (!uMatch) {
    throw new Error(`--hud-u в CSS не найдена или неверна: "${uRaw}"`);
  }
  const u = Number(uMatch[1]) * h / 100;   // одна единица HUD в пикселях

  // Вычисление CSS-длины: px | clamp(min, calc(N * var(--hud-u)), max)
  const evalLen = (expr, fb) => {
    if (expr == null) return fb;
    const str = String(expr).trim();
    const plain = /^(-?[\d.]+)px$/.exec(str);
    if (plain) return Number(plain[1]);
    const cl2 = /^clamp\(\s*(-?[\d.]+)px\s*,\s*(.+?)\s*,\s*(-?[\d.]+)px\s*\)$/.exec(str);
    if (cl2) {
      const lo = Number(cl2[1]), hi = Number(cl2[3]);
      const mid = evalMid(cl2[2]);
      return cl(mid, Math.min(lo, hi), Math.max(lo, hi));
    }
    return fb;
  };
  const evalMid = (expr) => {
    const m2 = /^calc\(\s*(-?[\d.]+)\s*\*\s*var\(--hud-u\)\s*\)$/.exec(String(expr).trim());
    if (m2) return Number(m2[1]) * u;
    const p2 = /^(-?[\d.]+)px$/.exec(String(expr).trim());
    if (p2) return Number(p2[1]);
    return NaN;
  };

  // ── Safe-area: система подставляет env(), в модели — обычные отступы ──
  const safeT = 8, safeB = 10, safeL = 10, safeR = 10;

  const portrait = w / h <= 1;
  const compact = h <= 480 && w / h >= 1.5;   // горизонталь «на боку»

  // ── Размеры берутся из CSS КАК ЕСТЬ (clamp с --hud-u) ──
  // Никаких собственных формул: если CSS-выражение невалидно, evalLen
  // вернёт запасное значение, а проверка ниже сообщит об этом.
  const sizeOrFail = (selectors, prop, fallback, label) => {
    const rawVal = resolveValue(rules, selectors, prop, w, h, null);
    const v = evalLen(rawVal, NaN);
    if (Number.isNaN(v)) {
      errors.push(`${label}: в CSS не удалось вычислить ${prop} ("${rawVal}")`);
      return fallback;
    }
    return v;
  };
  const xs = sizeOrFail('.a3d.xs', 'width', 38, '.a3d.xs');
  const sm = sizeOrFail('.a3d.sm', 'width', 44, '.a3d.sm');
  const med = sizeOrFail('.a3d.med', 'width', 58, '.a3d.med');
  const atk = sizeOrFail('.a3d.atk', 'width', 74, '.a3d.atk');
  const sk = sizeOrFail('.a3d-skill', 'width', 36, '.a3d-skill');
  const icon = sizeOrFail('.icon-btn3d', 'width', 36, '.icon-btn3d');
  const mm = sizeOrFail('.minimap3d-wrap', 'width', 84, '.minimap3d-wrap');
  const stickZone = sizeOrFail('.stick3d-zone', 'width', 136, '.stick3d-zone');

  const skillGap = evalLen(resolveValue(rules, '.skills3d', 'gap', w, h, null), 5);
  const utilGap = evalLen(resolveValue(rules, '.utility3d', 'gap', w, h, null), 4);
  const combatGap = evalLen(resolveValue(rules, '.combat3d', 'gap', w, h, null), 5);
  const fightGap = evalLen(resolveValue(rules, '.fight3d', 'gap', w, h, null), 8);
  const menuGap = evalLen(resolveValue(rules, '.hud3d-menu', 'gap', w, h, null), 5);
  const areaGap = evalLen(resolveValue(rules, '.hud3d-br', 'gap', w, h, null), 6);

  // ── Верхняя сетка .hud-top: панель героя | квест | пусто ──
  const barsW = Math.min(236, w * 0.42), barsH = 72;
  const barsBox = { left: safeL, right: safeL + barsW, top: safeT, bottom: safeT + barsH };
  const centerW = Math.min(240, w * (portrait ? 0.62 : 0.34));
  const centerW2 = Math.min(centerW, Math.max(0, w - barsW - mm - safeR - 24));
  const cellL = barsBox.right + 8;
  const cellR = w - safeR - mm - 8;
  const midL = cellL + Math.max(0, cellR - cellL - centerW2) / 2;
  const questBox = portrait
    ? { left: safeL, right: safeL + centerW2, top: barsBox.bottom + 4, bottom: barsBox.bottom + 4 + 46 }
    : { left: midL, right: midL + centerW2, top: safeT, bottom: safeT + 46 };

  // ── Правая верхняя область: карта + разделы (+ метрики) ──
  const menuRow = compact;                   // на низком экране — ряд, не колонка
  const menuW = menuRow ? icon * 5 + menuGap * 4 : icon;
  const menuH = menuRow ? icon : icon * 5 + menuGap * 4;
  const metaH = compact ? 0 : Math.round(16 * u);
  const mapL = w - safeR - mm;
  const menuL = menuRow ? mapL - areaGap - menuW : w - safeR - icon;
  const trTop = safeT;
  const trBottom = menuRow ? safeT + Math.max(mm, menuH) : safeT + mm + metaH + menuH;
  const topRight = { left: Math.min(menuL, mapL), right: w - safeR, top: trTop, bottom: trBottom };
  const mmBox = { left: mapL, right: w - safeR, top: safeT, bottom: safeT + mm };
  const menu = {
    left: menuL, right: menuL + menuW,
    top: menuRow ? safeT : safeT + mm + metaH,
    bottom: menuRow ? safeT + menuH : trBottom,
    row: menuRow
  };

  // ── Боевая область: способности + (утилиты | бой) ──
  const skillsWide = compact;                 // 5 в ряд только на низкой горизонтали
  const skillCols = skillsWide ? 5 : 3;
  const skillRows = skillsWide ? 2 : 3;
  const skillsW = skillCols * sk + (skillCols - 1) * skillGap;
  const skillsH = skillRows * sk + (skillRows - 1) * skillGap;

  const utilCols = skillsWide ? 5 : 3;
  const utilRows = skillsWide ? 1 : 2;
  const utilW = utilCols * xs + (utilCols - 1) * utilGap;
  const utilH = utilRows * xs + (utilRows - 1) * utilGap;

  // .combat3d: 2×2 — dodge/jump сверху, heavy/attack снизу
  const combatW = Math.max(sm, med) + combatGap + Math.max(sm, atk);
  const combatH = Math.max(sm, med) + combatGap + Math.max(med, atk);

  // .fight3d: в портрете столбик (утилиты НАД боем), в горизонтали ряд
  const fightW = portrait ? Math.max(utilW, combatW) : utilW + fightGap + combatW;
  const fightH = portrait ? utilH + fightGap + combatH : Math.max(utilH, combatH);
  const clusterW = Math.max(skillsW, fightW);

  const brRight = w - safeR, brBottom = h - safeB;
  const fightBox = { left: brRight - fightW, right: brRight, top: brBottom - fightH, bottom: brBottom };
  const skillsBox = {
    left: brRight - skillsW, right: brRight,
    top: fightBox.top - areaGap - skillsH, bottom: fightBox.top - areaGap
  };
  // Баннер взаимодействия и комбо растут ВВЕРХ в той же области
  const bannerH = Math.round(30 * u), comboH = Math.round(24 * u);
  const bannerBox = {
    left: brRight - Math.min(240, clusterW), right: brRight,
    top: skillsBox.top - areaGap - bannerH, bottom: skillsBox.top - areaGap
  };
  const comboBox = {
    left: brRight - Math.round(120 * u), right: brRight,
    top: bannerBox.top - comboH - 4, bottom: bannerBox.top - 4
  };
  const rightBottom = {
    left: brRight - clusterW, right: brRight,
    top: comboBox.top, bottom: brBottom
  };

  const stick = {
    left: safeL, right: safeL + stickZone,
    top: h - safeB - stickZone, bottom: h - safeB
  };

  // Тосты — левый верхний угол, под панелью героя (не должны лезть на бой)
  // Тосты в 3D: под панелью героя; в портрете — ещё ниже трекера квеста
  const toastTop = safeT + (portrait ? 128 : 78);
  const toastBox = {
    left: safeL, right: safeL + Math.min(w * 0.52, 260),
    top: toastTop, bottom: toastTop + 56
  };

  return {
    sk, xs, sm, med, atk, skillsW, skillsH, utilW, utilH, combatW, combatH,
    fightW, fightH, clusterW, rightBottom, stick, mmBox, menu, barsBox, questBox,
    topRight, bannerBox, comboBox, toastBox, stickZone, mm, u, portrait, compact,
    barsCard: { maxWidth: Math.min(236, w * 0.42) }
  };
}

const rectsOverlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5
  && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

/** Полный набор проверок раскладки для списка разрешений. */
export function checkLayout(cssText, viewports) {
  const rules = parseCss(cssText);
  const problems = [];
  const stats = [];
  for (const [w, h] of viewports) {
    const cssErrors = [];
    const L = layout(rules, w, h, cssErrors);
    const tag = `${w}×${h}`;
    // Ошибка вычисления CSS-размера — критичная: именно из-за неё мини-карта
    // теряла width/height и растягивалась на весь экран.
    for (const e of cssErrors) problems.push(`${tag}: ${e}`);

    // 1) Области не пересекаются (главный критерий игрока)
    if (rectsOverlap(L.topRight, L.rightBottom)) {
      problems.push(`${tag}: правая колонка наезжает на боевую область (низ колонки ${Math.round(L.topRight.bottom)}px, верх боя ${Math.round(L.rightBottom.top)}px)`);
    }
    if (rectsOverlap(L.menu, L.rightBottom)) problems.push(`${tag}: разделы перекрывают боевые кнопки`);
    if (rectsOverlap(L.bannerBox, L.menu)) problems.push(`${tag}: кнопка взаимодействия перекрывает разделы`);
    if (rectsOverlap(L.comboBox, L.menu)) problems.push(`${tag}: комбо перекрывает разделы`);
    if (rectsOverlap(L.comboBox, L.topRight)) problems.push(`${tag}: комбо перекрывает правую колонку`);
    if (rectsOverlap(L.bannerBox, L.mmBox)) problems.push(`${tag}: кнопка взаимодействия перекрывает мини-карту`);
    if (rectsOverlap(L.stick, L.rightBottom)) problems.push(`${tag}: стик перекрывает боевые кнопки`);
    if (rectsOverlap(L.stick, L.topRight)) problems.push(`${tag}: стик перекрывает правую колонку`);
    if (rectsOverlap(L.mmBox, L.barsBox)) problems.push(`${tag}: мини-карта перекрывает панель героя`);
    if (rectsOverlap(L.questBox, L.barsBox)) problems.push(`${tag}: трекер квеста перекрывает панель героя`);
    if (rectsOverlap(L.questBox, L.mmBox)) problems.push(`${tag}: трекер квеста перекрывает мини-карту`);
    if (rectsOverlap(L.toastBox, L.rightBottom)) problems.push(`${tag}: уведомления перекрывают боевые кнопки`);
    if (rectsOverlap(L.toastBox, L.questBox)) problems.push(`${tag}: уведомления перекрывают трекер квеста`);

    // 2) Ничего не выходит за границы экрана
    for (const [name, r] of [['разделы', L.menu], ['мини-карта', L.mmBox], ['бой', L.rightBottom],
      ['стик', L.stick], ['панель героя', L.barsBox], ['квест', L.questBox], ['баннер', L.bannerBox]]) {
      if (r.left < -0.5 || r.top < -0.5 || r.right > w + 0.5 || r.bottom > h + 0.5) {
        problems.push(`${tag}: ${name} выходит за границы экрана`);
      }
    }

    // 3) Кластер не занимает пол-экрана и не лезет в центр обзора
    if (L.clusterW > w * 0.62) problems.push(`${tag}: боевой кластер шире 62% экрана (${Math.round(L.clusterW)}px из ${w})`);
    if (L.rightBottom.top < h * 0.15) problems.push(`${tag}: боевая область поднимается к центру экрана`);
    if (L.mmBox.bottom > h * 0.55) problems.push(`${tag}: мини-карта сползла ниже середины`);

    const controlsArea = (L.stick.right - L.stick.left) * (L.stick.bottom - L.stick.top)
      + L.clusterW * (L.rightBottom.bottom - L.rightBottom.top);
    const frac = controlsArea / (w * h);
    if (frac > 0.34) problems.push(`${tag}: управление занимает ${(frac * 100).toFixed(1)}% экрана`);

    // 4) Зазор между стиком и боевой областью положительный
    if (L.stick.right > L.rightBottom.left) problems.push(`${tag}: зазор между стиком и кнопками отрицательный`);

    stats.push({
      tag, clusterW: Math.round(L.clusterW), clusterH: Math.round(L.rightBottom.bottom - L.rightBottom.top),
      colBottom: Math.round(L.topRight.bottom), fightTop: Math.round(L.rightBottom.top),
      gap: Math.round(L.rightBottom.top - L.topRight.bottom),
      scale: Number((L.atk / 74).toFixed(2)), frac
    });
  }
  return { problems, stats };
}

// CLI: node tools/hudlayout.mjs
if (process.argv[1] && process.argv[1].endsWith('hudlayout.mjs')) {
  const css = fs.readFileSync(new URL('../www/css/style.css', import.meta.url), 'utf8');
  const vps = [[360, 640], [393, 852], [412, 915], [640, 360], [740, 360], [800, 360],
    [854, 400], [915, 412], [1024, 600], [1280, 720], [1920, 1080], [768, 1024]];
  const { problems, stats } = checkLayout(css, vps);
  console.log('Разрешение | масштаб | низ колонки | верх боя | зазор | кластер | занято');
  for (const s of stats) {
    console.log(`${s.tag.padEnd(9)} | ${String(s.scale).padStart(7)} | ${String(s.colBottom).padStart(11)} | ${String(s.fightTop).padStart(8)} | ${String(s.gap).padStart(5)} | ${String(s.clusterW).padStart(7)} | ${(s.frac * 100).toFixed(1)}%`);
  }
  console.log(problems.length ? `\nПРОБЛЕМЫ:\n- ${problems.join('\n- ')}` : '\nРаскладка HUD корректна на всех разрешениях');
  process.exit(problems.length ? 1 : 0);
}
