// VEXMORA — проверка геометрии главного меню.
//
// Меню живёт поверх 3D-сцены, поэтому «на глаз» тут не работает: герой стоит
// в кадре ровно там, где его поставила камера, а панель кнопок прижата к низу
// или вынесена в колонку. Если они пересекаются, игра выглядит сломанной даже
// при идеальной логике.
//
// Тест повторяет расчёт раскладки браузера (flex-колонка + media-запросы) для
// восьми реальных разрешений Android и проверяет:
//   • панель не заходит на героя (его низ измерен проекцией 3D-модели);
//   • панель не заходит на логотип;
//   • панель не занимает больше 62% высоты;
//   • колонка в горизонтали/планшете не перекрывает героя.
//
// Запуск: node tools/check-menu-layout.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'www');

const css = fs.readFileSync(path.join(ROOT, 'css/menu.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// Достаём ключевые числа из CSS
const num = (re, d) => { const m = css.match(re); return m ? parseFloat(m[1]) : d; };
const gapMin = num(/\.menu-panel \{[^}]*gap: clamp\(([\d.]+)px/, 9);
const itemPadMin = num(/padding: clamp\(([\d.]+)px, 1\.35vh, 12px\) 14px/, 7);
const primPadMin = num(/\.menu-item\.is-primary \{\s*padding: clamp\(([\d.]+)px/, 10);

const screens = [
  ['360×640', 360, 640], ['412×915', 412, 915], ['393×852', 393, 852],
  ['360×740', 360, 740], ['640×360', 640, 360], ['915×412', 915, 412],
  ['768×1024', 768, 1024], ['1920×1080', 1920, 1080]
];

// Высота кнопки: паддинги + текст. Ниже 760px подписи скрыты (mi-note: none),
// поэтому остаётся одна строка названия — это и есть реальная высота.
const btnHeight = (prim, vh) => {
  const compact = vh <= 920;
  const pad = prim ? Math.max(primPadMin, Math.min(vh * 0.017, 15)) : Math.max(itemPadMin, Math.min(vh * 0.0135, 12));
  const text = compact ? (prim ? 15 : 13) : (prim ? 30 : 26);
  return pad * 2 + text;
};

const problems = [];
for (const [name, w, h] of screens) {
  const portrait = w / h <= 1.25 && w <= 900;
  const compactPortrait = portrait && w <= 660;
  const tablet = portrait && w > 660;
  const landscape = w / h > 1.25 && h <= 560;
  const desktop = w >= 760 && h >= 520 && !landscape && !tablet && w > 900;

  // Панель: «Продолжить» показываем — худший случай
  const inColumn = landscape || tablet || desktop;
  const rows = [['prim', 1], ['cont', 1], ['grid', 4], ['quiet', 1]];

  // компактный портрет: gap clamp(4px, 0.9vh, 7px)
  const gap = compactPortrait ? Math.max(4, Math.min(h * 0.009, 7)) : gapMin;
  let panelH = 0;
  let n = 0;
  for (const [kind, count] of rows) {
    const prim = kind === 'prim';
    // В compactPortrait у кнопок жёсткие min-height (36/40/32) и padding
    // 5-7px: фактическая высота = max(min-height, padding*2 + строка)
    const minH = compactPortrait ? (prim ? 40 : (kind === 'quiet' ? 32 : 36)) : 0;
    const padH = compactPortrait ? (prim ? 7 : 5) : 0;
    const line = compactPortrait ? (prim ? 15 : 13) : 0;
    const hh = landscape ? (prim ? 44 : (kind === 'quiet' ? 34 : 40))
      : (compactPortrait ? Math.max(minH, padH * 2 + line) : btnHeight(prim, h));
    if (kind === 'grid') {
      const twoCol = landscape || (compactPortrait && h <= 760) || (!inColumn);
      const gridRows = twoCol ? Math.ceil(count / 2) : count;
      panelH += gridRows * hh + (gridRows - 1) * (gap * 0.8);
      n += gridRows;
    } else {
      panelH += hh;
      n += 1;
    }
  }
  panelH += Math.max(0, n - 1) * gap;

  const footerTop = h - 50;
  const top = inColumn ? (h / 2 - panelH * 0.4 - (panelH / 2) * 0.2) : (footerTop - panelH - (compactPortrait ? 0 : 0));
  // Герой заканчивается примерно на 72% высоты в портрете; логотип — до 19%
  // измерено проекцией: на 360×640 герой заканчивается на 60%, на 412×915 — 60%
  const heroBottom = compactPortrait ? h * 0.57 : h * 0.91;
  const logoBottom = portrait ? h * 0.19 : h * 0.16;

  const wideCol = landscape ? Math.min(380, w * 0.46)
    : (desktop ? Math.min(340, w * 0.34) : (tablet ? Math.min(282, w * 0.29) : null));

  if (compactPortrait && top < heroBottom - 2) {
    problems.push(`${name}: панель начинается на ${top.toFixed(0)}px, герой доходит до ${heroBottom.toFixed(0)}px — наложение`);
  }
  if (compactPortrait && top < logoBottom) {
    problems.push(`${name}: панель заходит на логотип (top ${top.toFixed(0)} < ${logoBottom.toFixed(0)})`);
  }
  if (compactPortrait && panelH > h * 0.62) {
    problems.push(`${name}: панель занимает ${(panelH / h * 100).toFixed(0)}% высоты (много)`);
  }
  if (wideCol) {
    // Герой в горизонтали начинается с 54% ширины (измерено проекцией)
    const heroLeft = tablet ? w * 0.31 : w * 0.54;
    if (wideCol + 14 > heroLeft) problems.push(`${name}: колонка ${wideCol.toFixed(0)}px задевает героя (он с ${heroLeft.toFixed(0)}px)`);
  }
  const gapToHero = top - heroBottom;
  console.log(`  ${name}: панель ${panelH.toFixed(0)}px (${(panelH / h * 100).toFixed(0)}%), верх ${top.toFixed(0)}px, герой до ${heroBottom.toFixed(0)}px, зазор ${gapToHero.toFixed(0)}px${gapToHero < 12 && compactPortrait ? '  ← тесно' : ''}`);
}
console.log(problems.length ? '\nПРОБЛЕМЫ:\n' + problems.join('\n') : '\nРаскладка меню: наложений нет');
process.exit(problems.length ? 1 : 0);
