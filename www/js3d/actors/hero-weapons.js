// VEXMORA 3D — оружие и способы его ношения.
//
// Раньше оружие висело в одной точке кисти с одинаковым поворотом для меча,
// лука и посоха. Из-за этого лук стоял «как меч», а двуручный клинок держался
// одной рукой у самого навершия.
//
// Здесь у каждого типа оружия своя посадка:
//   • клинок — вдоль предплечья, гарда над кулаком, лезвие вперёд;
//   • топор/молот — древко в кулаке, рабочая часть сверху;
//   • копьё — древко проходит сквозь кулак, древко вперёд;
//   • лук — вертикально, тетивой к стрелку, кисть на рукояти;
//   • посох — вертикально, кисть по центру древка.
//
// Двуручное оружие дополнительно «прихватывает» левой рукой: анимация ставит
// левую кисть на древко, поэтому двуручный меч перестаёт быть одноручным.

import * as THREE from 'three';

/** Тип хвата по категории оружия. */
export function gripFor(category = 'melee') {
  switch (category) {
    case 'bow':
      return { rot: [0, 0, Math.PI / 2], pos: [0.0, -0.02, 0.02], twoHanded: false, len: 1.3 };
    case 'magic':
      return { rot: [Math.PI / 2, 0, 0], pos: [0.0, 0.02, 0.0], twoHanded: false, len: 1.35 };
    case 'spear':
      return { rot: [Math.PI / 2, 0, 0], pos: [0.0, 0.0, 0.05], twoHanded: true, len: 2.4 };
    case 'axe':
      return { rot: [-Math.PI / 2.1, 0, -0.10], pos: [0.03, 0.01, 0.02], twoHanded: false, len: 1.0 };
    case 'dagger':
      return { rot: [-Math.PI / 2.0, 0, -0.14], pos: [0.03, 0.00, 0.03], twoHanded: false, len: 0.45 };
    default:
      return { rot: [-Math.PI / 2.05, 0, -0.12], pos: [0.035, 0.01, 0.015], twoHanded: false, len: 1.1 };
  }
}

/**
 * Ножны для клинка, носимые на поясе слева. Возвращают группу, которую
 * ставят на бедро: она не участвует в анимации руки.
 */
export function beltScabbard(THREEref, material, length = 0.72) {
  const group = new THREEref.Group();
  // Ножны слегка наклонены — так носят длинный клинок
  group.rotation.z = 0.22;
  group.rotation.x = -0.10;
  const shell = new THREEref.BoxGeometry(0.055, length, 0.026);
  const throat = new THREEref.TorusGeometry(0.030, 0.010, 3, 8);
  throat.rotateX(Math.PI / 2);
  throat.scale(1, 1, 0.45);
  throat.translate(0, length * 0.46, 0);
  const tip = new THREEref.ConeGeometry(0.028, 0.062, 5);
  tip.rotateX(Math.PI);
  tip.scale(1, 1, 0.45);
  tip.translate(0, -length * 0.52, 0);
  for (const geo of [shell, throat, tip]) {
    const mesh = new THREEref.Mesh(geo, material);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}

/**
 * Позиция левой кисти на древке двуручного оружия (в системе координат
 * правой кисти). Нужна анимации: она подтягивает левую руку к этой точке.
 */
export function twoHandGripOffset(category = 'melee') {
  if (category === 'spear') return { along: 0.42, side: -0.02 };
  if (category === 'melee') return { along: 0.20, side: -0.01 };
  if (category === 'axe') return { along: 0.16, side: -0.02 };
  return null;
}
