// VEXMORA — валидация CSS-выражений.
//
// Зачем: браузер МОЛЧА отбрасывает объявление с неверными типами. Так
// случилось с clamp(0.68, calc(100vh / 760), 1.1) — число смешано с длиной,
// --hud-scale стала невалидной, у мини-карты пропали width/height, и она
// растянулась на весь экран. Ни один тест этого не поймал, потому что все
// они проверяли текст, а не типы. Эта проверка считает типы по-настоящему.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = fs.readFileSync(path.join(rootDir, 'www/css/style.css'), 'utf8');
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
const problems = [];

// Извлекаем аргументы функции с учётом вложенных скобок
function argsOf(body) {
  const out = []; let depth = 0, cur = '';
  for (const ch of body) {
    if (ch === '(') { depth++; cur += ch; }
    else if (ch === ')') { depth--; cur += ch; }
    else if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function bodies(fn) {
  const res = [];
  const re = new RegExp(fn + '\\(', 'g');
  let m;
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex, start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === '(') depth++;
      else if (css[i] === ')') depth--;
      i++;
    }
    res.push(css.slice(start, i - 1));
  }
  return res;
}

// 1) clamp(): ровно 3 аргумента, все одного типа
for (const b of bodies('clamp')) {
  const a = argsOf(b);
  if (a.length !== 3) { problems.push(`clamp: ${a.length} аргументов — ${b.slice(0, 60)}`); continue; }
  const kind = (x) => /^-?\d*\.?\d+$/.test(x) ? 'number' : 'length';
  const k = a.map(kind);
  if (new Set(k).size > 1) problems.push(`clamp смешивает число и длину: clamp(${b.slice(0, 70)})`);
}

// 2) calc(): единица измерения не может стоять перед множителем "* var("
for (const b of bodies('calc')) {
  if (/\d+(px|em|rem|vh|vw|%)\s*\*\s*var\(/.test(b)) problems.push(`единица перед var(): calc(${b.slice(0, 60)})`);
  if (/\d+(px|em|rem|vh|vw|%)\s*\*\s*\d+(px|em|rem|vh|vw|%)/.test(b)) problems.push(`длина × длина: calc(${b.slice(0, 60)})`);
}

// 3) Использованные переменные должны быть объявлены (иначе работает только
//    запасное значение или, если его нет, объявление отбрасывается)
const declared = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
for (const m of css.matchAll(/var\((--[\w-]+)\s*([,)])/g)) {
  const [, name, sep] = m;
  if (!declared.has(name) && sep === ')') problems.push(`var(${name}) без объявления и без запасного значения`);
  if (!declared.has(name) && sep === ',') problems.push(`var(${name}) не объявлена — работает только запасное значение`);
}

// 4) Скобки в значениях переменных
for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
  const v = m[2];
  const o = (v.match(/\(/g) || []).length, c = (v.match(/\)/g) || []).length;
  if (o !== c) problems.push(`${m[1]}: несбалансированные скобки`);
}

const uniq = [...new Set(problems)];
if (uniq.length) {
  console.log('CSS-ВАЛИДАЦИЯ: найдены ошибки, которые браузер молча отбрасывает\n- ' + uniq.join('\n- '));
  process.exit(1);
}
console.log('CSS: типы, переменные и скобки корректны');
process.exit(problems.length ? 1 : 0);
