// VEXMORA 3D — герой: полноценная 3D-модель с иерархией костей,
// плавными процедурными анимациями (idle/walk/run/jump/attack/block/hurt/death)
// и сменной экипировкой: оружие в руке, шлем, нагрудник, плащ.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMaterial, colorMaterial, emissiveMaterial } from '../core/materials.js';
import {
  torsoProfile, neckProfile, skullProfile, upperArmProfile, foreArmProfile,
  thighProfile, shinProfile, footGeometry, handGeometry
} from './hero-anatomy.js';
import {
  tunic, sleeve, trouserLeg, boot, bootSole, glove, bracer, cuirass, pauldron,
  fauld, helmet, capeMesh, capeClasp, backStrap
} from './hero-gear.js';
import {
  eyeGeometry, eyelids, noseGeometry, mouthGeometry, earGeometry,
  eyebrowGeometry, hairGeometry, beardGeometry
} from './hero-face.js';
import { gripFor, beltScabbard, twoHandGripOffset } from './hero-weapons.js';

const TAU = Math.PI * 2;
const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));

// ── Оружие в 3D ──────────────────────────────────────────────────────────
export const Weapon3D = {
  build(category = 'melee', rarity = 'common', seed = 1) {
    const group = new THREE.Group();
    const rarityColors = {
      common: 0xb9c2cf, uncommon: 0x6ee7a0, rare: 0x60b8f0,
      epic: 0xc084fc, legendary: 0xffc247, mythic: 0xff6b6b
    };
    const glow = rarityColors[rarity] || 0xb9c2cf;
    const steel = new THREE.MeshStandardMaterial({ color: 0xd8e0ea, metalness: 0.95, roughness: 0.18 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x6b7480, metalness: 0.9, roughness: 0.32 });
    const grip = createMaterial('leather', { repeat: 1 });
    const gold = createMaterial('gold', { repeat: 1 });
    const wood = createMaterial('wood', { repeat: 1 });
    // Обмотка рукояти: кольца из тёмной кожи — деталь, которая читается в руке.
    const wrapMat = colorMaterial(0x2c2218, { roughness: 0.92 });

    const isMagic = category === 'magic';
    const isBow = category === 'bow';
    const isAxe = category === 'axe';
    const isDagger = category === 'dagger';
    const isSpear = category === 'spear';

    if (isBow) {
      // Лук: рекурсивные плечи (двойной изгиб), рожки на концах, обмотка
      // рукояти и тетива с гнёздами. Раньше это была одна трубка-дуга.
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0, 0.62, -0.06),
        new THREE.Vector3(0.10, 0.44, 0.10),
        new THREE.Vector3(0.16, 0.22, 0.22),
        new THREE.Vector3(0.17, 0.0, 0.26),
        new THREE.Vector3(0.16, -0.22, 0.22),
        new THREE.Vector3(0.10, -0.44, 0.10),
        new THREE.Vector3(0.0, -0.62, -0.06)
      ]);
      const limb = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.03, 8, false), wood);
      limb.castShadow = true;
      group.add(limb);
      // Рожки и гнёзда тетивы.
      for (const sy of [-1, 1]) {
        const nock = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, 0.07, 6), gold);
        nock.position.set(0, sy * 0.645, -0.07);
        nock.rotation.x = -sy * 0.25;
        group.add(nock);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 5), gold);
        tip.position.set(0, sy * 0.685, -0.075);
        group.add(tip);
      }
      // Рукоять: утолщение и кожаная обмотка кольцами.
      const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.20, 8), wood);
      riser.position.set(0.155, 0, 0.255);
      riser.rotation.x = Math.PI / 2;
      group.add(riser);
      for (let i = 0; i < 4; i++) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.007, 5, 10), wrapMat);
        band.position.set(0.155, -0.075 + i * 0.05, 0.255);
        band.rotation.y = Math.PI / 2;
        group.add(band);
      }
      // Тетива и «гнездо» стрелы.
      const stringGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.645, -0.07), new THREE.Vector3(0, 0, 0.10),
        new THREE.Vector3(0, -0.645, -0.07)
      ]);
      group.add(new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: 0xe8e8ee })));
      const arrowRest = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, 0.02), gold);
      arrowRest.position.set(0.16, 0.0, 0.15);
      group.add(arrowRest);
    } else if (isMagic) {
      // Посох: витое древко с обмоткой, кованые кольца, кристалл в оправе.
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 1.25, 8), wood);
      shaft.position.y = 0.1;
      shaft.castShadow = true;
      group.add(shaft);
      for (let i = 0; i < 5; i++) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.007, 5, 10), i % 2 ? gold : wrapMat);
        band.position.y = -0.28 + i * 0.16;
        band.rotation.x = Math.PI / 2;
        group.add(band);
      }
      // Оправа: три «когтя», удерживающие кристалл.
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * TAU;
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.16, 5), gold);
        claw.position.set(Math.cos(ang) * 0.075, 0.80, Math.sin(ang) * 0.075);
        claw.rotation.x = Math.sin(ang) * 0.42;
        claw.rotation.z = -Math.cos(ang) * 0.42;
        group.add(claw);
      }
      const cradle = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.022, 6, 14), gold);
      cradle.position.y = 0.72;
      cradle.rotation.x = Math.PI / 2;
      group.add(cradle);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), emissiveMaterial(glow, 2.4, { transparent: true, opacity: 0.9 }));
      crystal.position.y = 0.82;
      group.add(crystal);
      const light = new THREE.PointLight(glow, 1.4, 4, 2);
      light.position.y = 0.82;
      group.add(light);
      group.userData.crystal = crystal;
    } else {
      // Рукоять
      const handleLen = isDagger ? 0.16 : isAxe ? 0.55 : 0.26;
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, handleLen, 8), grip);
      handle.position.y = handleLen / 2;
      handle.castShadow = true;
      group.add(handle);
      // Обмотка рукояти: 3–5 колец тёмной кожи (у топора и копья — длиннее).
      const rings = isAxe || isSpear ? 5 : isDagger ? 2 : 3;
      for (let i = 0; i < rings; i++) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 4, 10), wrapMat);
        band.position.y = handleLen * (0.12 + (i / Math.max(1, rings - 1)) * 0.72);
        band.rotation.x = Math.PI / 2;
        group.add(band);
      }
      // Навершие
      const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), gold);
      pommel.position.y = -0.01;
      group.add(pommel);
      // Гарда
      const guard = new THREE.Mesh(new THREE.BoxGeometry(isDagger ? 0.16 : 0.26, 0.045, 0.06), gold);
      guard.position.y = handleLen;
      group.add(guard);

      if (isAxe) {
        // Топор: обух и лезвие
        const bladeShape = new THREE.Shape();
        bladeShape.moveTo(0, 0);
        bladeShape.lineTo(0.34, -0.12);
        bladeShape.quadraticCurveTo(0.42, 0.12, 0.30, 0.42);
        bladeShape.lineTo(0, 0.44);
        bladeShape.closePath();
        const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.05, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01, bevelSegments: 2 });
        const blade = new THREE.Mesh(bladeGeo, steel);
        blade.position.set(0, handleLen + 0.05, -0.025);
        blade.castShadow = true;
        group.add(blade);
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 6), darkSteel);
        spike.position.set(-0.06, handleLen + 0.25, 0);
        spike.rotation.z = Math.PI / 2;
        group.add(spike);
      } else {
        // Клинок: сужающаяся полоса с долом и бликом
        const bladeLen = isDagger ? 0.38 : isSpear ? 1.5 : 1.05;
        const bladeW = isDagger ? 0.075 : isSpear ? 0.09 : 0.12;
        const shape = new THREE.Shape();
        shape.moveTo(-bladeW / 2, 0);
        shape.lineTo(bladeW / 2, 0);
        shape.lineTo(bladeW * 0.44, bladeLen * 0.86);
        shape.lineTo(0, bladeLen);
        shape.lineTo(-bladeW * 0.44, bladeLen * 0.86);
        shape.closePath();
        const bladeGeo = new THREE.ExtrudeGeometry(shape, {
          depth: 0.028, bevelEnabled: true, bevelSize: 0.014, bevelThickness: 0.012, bevelSegments: 2
        });
        const blade = new THREE.Mesh(bladeGeo, steel);
        blade.position.set(0, handleLen + (isSpear ? 0.0 : 0.01), -0.014);
        blade.castShadow = true;
        group.add(blade);
        // Дол (кровосток) — тёмная канавка по центру
        if (!isDagger) {
          const fuller = new THREE.Mesh(new THREE.BoxGeometry(bladeW * 0.22, bladeLen * 0.7, 0.032), darkSteel);
          fuller.position.set(0, handleLen + bladeLen * 0.42, 0);
          group.add(fuller);
          // Фаски вдоль кромок: две узкие полосы светлее клинка — «заточенное»
          // лезвие ловит блик иначе, чем плоскость.
          for (const side of [-1, 1]) {
            const bevel = new THREE.Mesh(new THREE.BoxGeometry(bladeW * 0.16, bladeLen * 0.82, 0.034), steel);
            bevel.position.set(side * bladeW * 0.3, handleLen + bladeLen * 0.45, 0);
            group.add(bevel);
          }
          // Пятка клинка: утолщение у гарды.
          const ricasso = new THREE.Mesh(new THREE.BoxGeometry(bladeW * 1.08, 0.05, 0.036), darkSteel);
          ricasso.position.set(0, handleLen + 0.03, 0);
          group.add(ricasso);
        }
        // Магическое свечение для редкого оружия
        if (rarity === 'legendary' || rarity === 'epic' || rarity === 'mythic') {
          const aura = new THREE.Mesh(
            new THREE.PlaneGeometry(bladeW * 1.9, bladeLen * 0.92),
            new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
          );
          aura.position.set(0, handleLen + bladeLen * 0.5, 0);
          group.add(aura);
          const l = new THREE.PointLight(glow, 0.9, 3.2, 2);
          l.position.set(0, handleLen + bladeLen * 0.5, 0);
          group.add(l);
        }
      }
    }
    group.userData.category = category;
    group.userData.length = group.userData.length || 1.1;
    return group;
  }
};

// ── Герой ────────────────────────────────────────────────────────────────
export class Hero3D {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();          // позиция в мире (ноги на земле)
    this.root.name = 'hero';
    scene.add(this.root);

    this.parts = {};
    // Внешность задаётся снаружи (рандомайзер персонажа / редактор), но
    // должна существовать до сборки — иначе причёска всегда одна и та же.
    this.hairSeed = (typeof window !== 'undefined' && window.PLAYER_LOOK?.hairSeed) || 1;
    this.hasBeard = !!(typeof window !== 'undefined' && window.PLAYER_LOOK?.beard);
    this.state = 'idle';
    this.stateTime = 0;
    this.speed = 0;
    this.speedNorm = 0;
    this.attackPhase = 0;   // 0..1 во время удара
    this.attacking = false;
    this.blocking = false;
    this.airborne = false;
    this.hurtFlash = 0;

    this._build();
  }

  // ── Сборка модели ──────────────────────────────────────────────────────
  // Порядок: тело → одежда → голова и лицо → броня → оружие на теле.
  // Всё, что двигается анимацией (руки, ноги, голова, плащ), складывается в
  // группы this.parts; остальное остаётся статикой внутри своей группы и
  // склеивается в конце — 6–8 draw call на всю модель.
  _build() {
    const M = this.materials = this._createMaterials();
    this.parts = this.parts || {};

    // ── Корень анимации ──
    // Таз на высоте 0.92: ноги длиной ~0.86 дают рост около 1.78 м
    const hips = new THREE.Group();
    hips.position.y = 0.92;
    this.root.add(hips);
    this.parts.hips = hips;

    const torso = new THREE.Group();
    torso.position.y = 0.02;
    hips.add(torso);
    this.parts.torso = torso;

    // ── Торс: профиль человека, а не цилиндр ──
    const body = new THREE.Mesh(torsoProfile(16), M.skin);
    body.position.y = 0.06;
    body.name = 'torso_body';
    torso.add(body);
    this.parts.chest = body;

    // ── Туника поверх тела ──
    const tunicMesh = new THREE.Mesh(tunic(12), M.tunicCloth);
    tunicMesh.position.y = 0.06;
    tunicMesh.name = 'tunic';
    torso.add(tunicMesh);
    this.parts.tunic = tunicMesh;

    // Ремень с пряжкой и подсумком
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.372, 0.062, 0.268), M.leather);
    belt.position.y = 0.145;
    belt.name = 'belt';
    torso.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.052, 0.022), M.gold);
    buckle.position.set(0, 0.145, 0.140);
    buckle.name = 'belt_buckle';
    torso.add(buckle);
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.098, 0.058), M.leather);
    pouch.position.set(-0.168, 0.108, 0.096);
    pouch.rotation.y = 0.28;
    pouch.name = 'pouch';
    torso.add(pouch);
    const pouchFlap = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.036, 0.062), M.leatherDark);
    pouchFlap.position.set(-0.168, 0.152, 0.096);
    pouchFlap.rotation.y = 0.28;
    pouchFlap.name = 'pouch_flap';
    torso.add(pouchFlap);

    // Складки туники уже в геометрии; здесь добавим поясной шов — ткань
    // «заправлена», а не висит мешком.
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.178, 0.012, 4, 18), M.tunicCloth);
    hem.rotation.x = Math.PI / 2;
    hem.position.y = 0.038;
    hem.name = 'tunic_hem';
    torso.add(hem);

    // ── Шея ──
    const neck = new THREE.Mesh(neckProfile(12), M.skin);
    neck.position.y = 0.700;
    neck.name = 'neck';
    torso.add(neck);

    // ── Голова ──
    const head = new THREE.Group();
    head.position.y = 0.840;
    torso.add(head);
    this.parts.head = head;
    this._buildHead(head, M);

    // ── Броня (нагрудник, наплечники, бармица) ──
    const armorGroup = new THREE.Group();
    armorGroup.name = 'armor';
    armorGroup.visible = false;
    torso.add(armorGroup);
    this.parts.armorGroup = armorGroup;

    const cuirassMesh = new THREE.Mesh(cuirass(), M.steel);
    cuirassMesh.position.y = 0.055;
    cuirassMesh.name = 'cuirass';
    armorGroup.add(cuirassMesh);
    this.parts.armor = cuirassMesh;          // контракт: цвет брони меняется здесь

    const fauldMesh = new THREE.Mesh(fauld(), M.chain);
    fauldMesh.position.y = 0.045;
    fauldMesh.name = 'fauld';
    armorGroup.add(fauldMesh);

    for (const side of [-1, 1]) {
      const pauldronMesh = new THREE.Mesh(pauldron(), M.steel);
      pauldronMesh.position.set(side * 0.238, 0.720, 0.004);
      pauldronMesh.rotation.z = side * -0.16;
      pauldronMesh.name = `pauldron_${side > 0 ? 'R' : 'L'}`;
      armorGroup.add(pauldronMesh);
    }

    // ── Плащ: полотно + ворот на застёжке ──
    const capeGeo = capeMesh(0.58, 1.04, 6, 12);
    const cape = new THREE.Mesh(capeGeo, M.capeCloth);
    cape.position.set(0, 0.40, -0.152);
    cape.rotation.x = -0.05;
    cape.castShadow = true;
    cape.name = 'cape';
    torso.add(cape);
    this.parts.cape = cape;
    this.capeBase = capeGeo.attributes.position.array.slice();

    const clasp = new THREE.Mesh(capeClasp(), M.steel);
    clasp.name = 'cape_clasp';
    torso.add(clasp);

    // ── Руки ──
    const armParts = {};
    for (const side of [-1, 1]) {
      // Плечевой сустав на линии ключиц
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.205, 0.700, 0.004);
      torso.add(shoulder);

      const upper = new THREE.Mesh(upperArmProfile(14), M.skin);
      upper.position.y = -0.335;
      upper.castShadow = true;
      upper.name = `upperArm_${side > 0 ? 'R' : 'L'}`;
      shoulder.add(upper);

      // Рукав — короткий, принадлежит плечу
      const sleeveMesh = new THREE.Mesh(sleeve(), M.tunicCloth);
      sleeveMesh.position.y = -0.300;
      sleeveMesh.name = 'sleeve';
      shoulder.add(sleeveMesh);

      // Дельтовидная мышца: скругление между плечом и рукой
      const delt = new THREE.Mesh(new THREE.SphereGeometry(0.070, 10, 7), M.skin);
      delt.scale.set(1.05, 0.95, 1.0);
      delt.position.y = -0.022;
      delt.name = 'deltoid';
      shoulder.add(delt);

      // Локоть
      const elbow = new THREE.Group();
      elbow.position.y = -0.340;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(foreArmProfile(13), M.skin);
      fore.position.y = -0.272;
      fore.castShadow = true;
      fore.name = `foreArm_${side > 0 ? 'R' : 'L'}`;
      elbow.add(fore);

      // Наруч
      const bracerMesh = new THREE.Mesh(bracer(), M.leather);
      bracerMesh.position.y = -0.150;
      bracerMesh.name = 'bracer';
      elbow.add(bracerMesh);

      // Кисть
      const hand = new THREE.Group();
      hand.position.y = -0.272;
      elbow.add(hand);
      const handMesh = new THREE.Mesh(handGeometry(8), M.skin);
      handMesh.rotation.x = Math.PI;        // пальцами вниз от запястья
      handMesh.name = `hand_${side > 0 ? 'R' : 'L'}`;
      hand.add(handMesh);
      const gloveMesh = new THREE.Mesh(glove(), M.leatherDark);
      gloveMesh.rotation.x = Math.PI;
      gloveMesh.name = 'glove';
      hand.add(gloveMesh);

      armParts[side === 1 ? 'R' : 'L'] = { shoulder, elbow, hand };
    }
    this.parts.armR = armParts.R;
    this.parts.armL = armParts.L;

    // ── Ноги ──
    const legParts = {};
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.104, -0.028, 0);
      hips.add(hip);

      const thigh = new THREE.Mesh(thighProfile(12), M.skin);
      thigh.position.y = -0.460;
      thigh.castShadow = true;
      thigh.name = `thigh_${side > 0 ? 'R' : 'L'}`;
      hip.add(thigh);

      // Штанина поверх бедра
      const trouser = new THREE.Mesh(trouserLeg(), M.trouserCloth);
      trouser.position.y = -0.450;
      trouser.name = 'trouser';
      hip.add(trouser);

      const knee = new THREE.Group();
      knee.position.y = -0.465;
      hip.add(knee);

      const shin = new THREE.Mesh(shinProfile(12), M.skin);
      shin.position.y = -0.380;
      shin.castShadow = true;
      shin.name = `shin_${side > 0 ? 'R' : 'L'}`;
      knee.add(shin);

      // Голенище сапога
      const bootMesh = new THREE.Mesh(boot(), M.leather);
      bootMesh.position.y = -0.375;
      bootMesh.name = 'boot';
      knee.add(bootMesh);

      // Стопа
      const foot = new THREE.Group();
      foot.position.y = -0.380;
      knee.add(foot);
      const footMesh = new THREE.Mesh(footGeometry(), M.leather);
      footMesh.position.y = 0;
      footMesh.name = `foot_${side > 0 ? 'R' : 'L'}`;
      foot.add(footMesh);
      const soleMesh = new THREE.Mesh(bootSole(), M.rubber);
      soleMesh.name = 'boot_sole';
      foot.add(soleMesh);

      legParts[side === 1 ? 'R' : 'L'] = { hip, knee, foot };
    }
    this.parts.legR = legParts.R;
    this.parts.legL = legParts.L;

    // ── Оружие ──
    this.weaponAnchor = new THREE.Group();
    this.weaponAnchor.position.set(0.030, 0.005, 0.012);
    this.parts.armR.hand.add(this.weaponAnchor);
    this.weaponMesh = null;

    // Ножны на левом бедре (для мечей и кинжалов)
    const scabbardHost = new THREE.Group();
    scabbardHost.position.set(-0.128, 0.098, 0.030);
    scabbardHost.name = 'scabbard_host';
    torso.add(scabbardHost);
    this.scabbardGroup = beltScabbard(THREE, M.leatherDark, 0.74);
    scabbardHost.add(this.scabbardGroup);
    this.parts.scabbardHost = scabbardHost;

    // Перевязь через спину (для оружия «за спиной»)
    const strapMesh = new THREE.Mesh(backStrap(), M.leather);
    strapMesh.name = 'back_strap';
    torso.add(strapMesh);
    this.parts.backStrap = strapMesh;
    strapMesh.visible = false;

    // Точка ауры удара и фонарь
    this.hitPoint = new THREE.Object3D();
    this.hitPoint.position.set(0, 1.1, 0.6);
    this.root.add(this.hitPoint);

    this.lantern = new THREE.PointLight(0xffd9a8, 0.0, 9, 2);
    this.lantern.position.set(0, 1.5, 0.3);
    this.root.add(this.lantern);

    this.root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

    // Тень-пятно под героем
    const shadowTex = this._makeBlobShadow();
    if (!shadowTex) { this.blobShadow = null; }
    else {
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.1, 1.1),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.42, depthWrite: false })
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.02;
      this.root.add(shadowPlane);
      this.blobShadow = shadowPlane;
    }

    // Склейка статики: десятки мелких деталей → несколько draw call
    this._mergeStaticParts();
  }

  // Материалы героя. Все — из общей библиотеки, чтобы фактуры совпадали с
  // миром (та же кожа, та же ткань, тот же металл), плюс собственные оттенки.
  _createMaterials() {
    const safe = (name, repeat, fallbackColor, params = {}) => {
      try {
        const m = createMaterial(name, { repeat });
        if (params.color !== undefined) m.color = new THREE.Color(params.color);
        if (params.roughness !== undefined) m.roughness = params.roughness;
        if (params.metalness !== undefined) m.metalness = params.metalness;
        return m;
      } catch {
        return colorMaterial(fallbackColor, { roughness: params.roughness ?? 0.8 });
      }
    };
    const skin = safe('skin', 2, 0xc79a72, { color: 0xc79a72, roughness: 0.62 });
    // Кожа лица чуть темнее тела: так голова не «светится» на фоне шеи
    const faceSkin = safe('skin', 1, 0xbf9070, { color: 0xbf9070, roughness: 0.58 });
    const tunicCloth = safe('cloth', 2, 0x4a4356, { color: 0x4a4356, roughness: 0.92 });
    const trouserCloth = safe('cloth', 2, 0x2f3340, { color: 0x2f3340, roughness: 0.95 });
    const capeCloth = safe('cloth', 3, 0x5a1f24, { color: 0x5a1f24, roughness: 0.9 });
    const leather = safe('leather', 1, 0x5a3f24, { color: 0x5a3f24, roughness: 0.74 });
    const leatherDark = safe('leather', 2, 0x3a2818, { color: 0x3a2818, roughness: 0.8 });
    const steel = safe('metal', 2, 0x9aa4b2, { color: 0x9aa4b2, metalness: 0.92, roughness: 0.32 });
    const chain = safe('iron', 3, 0x6d727c, { color: 0x6d727c, metalness: 0.84, roughness: 0.45 });
    const hair = safe('fur', 2, 0x2a1d14, { color: 0x2a1d14, roughness: 0.86 });
    const gold = safe('gold', 1, 0xb08b3a, { color: 0xb08b3a, metalness: 0.95, roughness: 0.28 });
    const rubber = colorMaterial(0x17151a, { roughness: 0.95 });
    const lip = colorMaterial(0x9c6152, { roughness: 0.55 });
    const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xe8e6e2, roughness: 0.22, metalness: 0.0 });
    const iris = new THREE.MeshStandardMaterial({ color: 0x5d7f8f, roughness: 0.18, metalness: 0.05 });
    const pupil = new THREE.MeshBasicMaterial({ color: 0x0a0d12 });
    const glint = new THREE.MeshBasicMaterial({ color: 0xffffff });
    return {
      skin, faceSkin, tunicCloth, trouserCloth, capeCloth, leather, leatherDark,
      steel, chain, hair, gold, rubber, lip, eyeWhite, iris, pupil, glint
    };
  }

  // Голова: череп, лицо, волосы, шлем (сменная экипировка)
  // Пересборка головы: нужна, когда игрок меняет причёску или бороду в меню.
  // Удаляем только «лицо и волосы» — скелет, тело и броня остаются на месте,
  // поэтому анимация не сбивается.
  rebuildHead() {
    const head = this.parts.head;
    if (!head || !this.materials) return;
    // Состояние шлема переживает пересборку: _buildHead создаёт его заново
    // скрытым, и без этого надетый шлем «слетал» при смене причёски.
    const helmetOn = !!this.parts.helmet?.visible;
    const helmetColor = this.parts.helmet?.userData?.baseColor?.getHex?.() ?? null;
    const drop = [];
    head.traverse((o) => {
      if (o === head) return;
      if (o.isMesh && (o.userData.facePart || o.name === 'hair' || o.name === 'beard')) drop.push(o);
    });
    for (const m of drop) {
      m.parent?.remove(m);
      m.geometry?.dispose?.();
    }
    if (this.parts.hair) this.parts.hair = null;
    if (this.parts.beard) this.parts.beard = null;
    this._buildHead(head, this.materials);
    if (helmetOn) this.setHelmet(true, helmetColor);
  }

  _buildHead(head, M) {
    const skull = new THREE.Mesh(skullProfile(18), M.faceSkin);
    skull.position.y = -0.020;
    skull.castShadow = true;
    skull.name = 'skull';
    skull.userData.facePart = true;
    head.add(skull);

    // Глаза: яблоко + радужка + зрачок + блик; веки поверх
    for (const side of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 0.036, 0.098, 0.062);
      eyeGroup.rotation.y = side * 0.16;
      for (const part of eyeGeometry()) {
        const mat = part.kind === 'sclera' ? M.eyeWhite
          : part.kind === 'iris' ? M.iris
            : part.kind === 'pupil' ? M.pupil : M.glint;
        eyeGroup.add(new THREE.Mesh(part.geo, mat));
      }
      head.add(eyeGroup);

      const lid = new THREE.Mesh(eyelids(), M.faceSkin);
      lid.position.set(side * 0.036, 0.098, 0.062);
      lid.rotation.y = side * 0.16;
      head.add(lid);

      const brow = new THREE.Mesh(eyebrowGeometry(side), M.hair);
      brow.position.set(side * 0.034, 0.124, 0.070);
      head.add(brow);

      const ear = new THREE.Mesh(earGeometry(), M.faceSkin);
      ear.position.set(side * 0.086, 0.098, -0.004);
      head.add(ear);
    }

    const nose = new THREE.Mesh(noseGeometry(), M.faceSkin);
    nose.position.set(0, 0.084, 0.070);
    head.add(nose);

    const mouth = new THREE.Mesh(mouthGeometry(), M.lip);
    mouth.position.set(0, 0.046, 0.076);
    head.add(mouth);

    // Волосы и (опционально) борода
    const hairMesh = new THREE.Mesh(hairGeometry(this.hairSeed || 1), M.hair);
    hairMesh.position.y = 0.116;
    hairMesh.name = 'hair';
    head.add(hairMesh);
    this.parts.hair = hairMesh;

    this.parts.beard = null;
    if (this.hasBeard) {
      const beardMesh = new THREE.Mesh(beardGeometry(), M.hair);
      beardMesh.position.set(0, 0.060, 0.024);
      head.add(beardMesh);
      this.parts.beard = beardMesh;
    }

    // Шлем — сменная экипировка, скрыт по умолчанию
    const helmetMesh = new THREE.Mesh(helmet(), M.steel);
    helmetMesh.position.y = 0.108;
    helmetMesh.visible = false;
    helmetMesh.name = 'helmet';
    head.add(helmetMesh);
    this.parts.helmet = helmetMesh;
    this.parts.hairGroup = hairMesh;

    // Всё, что относится к лицу и волосам, помечаем одним флагом: по нему
    // пересборка головы (смена причёски в меню) удаляет только эти меши и не
    // трогает шлем.
    for (const child of head.children) {
      if (child === helmetMesh) continue;
      child.userData.facePart = true;
      child.traverse?.((o) => { o.userData.facePart = true; });
    }
  }

  // Склейка статических мешей внутри одного родителя с общим материалом.
  // Всё, что лежит в this.parts (анимируемые узлы и сменная экипировка),
  // не трогаем: к нему обращаются анимации и equipArmor/equipWeapon.
  _mergeStaticParts() {
    if (typeof mergeGeometries !== 'function') return;
    const animated = new Set();
    const collect = (v) => {
      if (!v) return;
      if (Array.isArray(v)) { v.forEach(collect); return; }
      if (v.isObject3D) animated.add(v);
    };
    Object.values(this.parts).forEach(collect);

    const buckets = new Map();
    this.root.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.material) return;
      if (animated.has(o) || o.userData.animated) return;
      if (o.material.transparent) return;
      const key = `${o.parent?.uuid}|${o.material.uuid}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
    });
    for (const [, list] of buckets) {
      if (list.length < 2) continue;
      const parent = list[0].parent;
      const geos = [];
      for (const mesh of list) {
        mesh.updateMatrix();
        const g = mesh.geometry.clone();
        g.applyMatrix4(mesh.matrix);
        geos.push(g);
      }
      const merged = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, list[0].material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (const old of list) parent.remove(old);
      parent.add(mesh);
    }
  }

  _makeBlobShadow() {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const size = 64;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    // На мобильных браузер есть лимит 2D-канвасов: при его исчерпании
    // getContext('2d') возвращает null. Без этой проверки падала вся модель
    // героя, а с ней и весь 3D-режим. Тень необязательна.
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0,0,0,0.85)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(cv);
    return tex;
  }

  // ── Экипировка ─────────────────────────────────────────────────────────
  equipWeapon(weapon) {
    if (this.weaponMesh) {
      this.weaponAnchor.remove(this.weaponMesh);
      this.weaponMesh.traverse(o => { if (o.isMesh && o.material && o.material.dispose && o.material.userData?.disposable) o.material.dispose(); });
    }
    if (!weapon) {
      this.weaponMesh = null;
      this.weaponCategory = null;
      this._syncScabbard(null);
      return;
    }
    const category = weapon.category || 'melee';
    this.weaponCategory = category;
    const mesh = Weapon3D.build(category, weapon.rarity || 'common', 1);
    // Посадка в кисти зависит от типа: лук стоит вертикально, копьё проходит
    // сквозь кулак, клинок лежит вдоль предплечья.
    const grip = gripFor(category);
    mesh.scale.setScalar(category === 'spear' ? 1.0 : 1.05);
    mesh.rotation.set(grip.rot[0], grip.rot[1], grip.rot[2]);
    mesh.position.set(grip.pos[0], grip.pos[1], grip.pos[2]);
    mesh.userData.twoHanded = !!grip.twoHanded;
    mesh.userData.twoHandGrip = twoHandGripOffset(category);
    this.weaponAnchor.add(mesh);
    this.weaponMesh = mesh;
    this._syncScabbard(category);
  }

  // Ножны показываем только для клинков: лук или посох в ножнах не носят,
  // а копьё за спиной перекрывало бы весь силуэт.
  _syncScabbard(category) {
    const host = this.parts.scabbardHost;
    if (!host) return;
    const bladed = category === 'melee' || category === 'dagger';
    host.visible = bladed;
  }

  // Оружие за спиной: когда герой убирает клинок, он «уезжает» за плечо.
  setWeaponOnBack(on) {
    if (!this.weaponMesh) return;
    const anchor = this.weaponAnchor;
    if (on) {
      anchor.position.set(-0.16, 0.30, 0.30);
      anchor.rotation.set(0.35, 0, 1.15);
    } else {
      anchor.position.set(0.030, 0.005, 0.012);
      anchor.rotation.set(0, 0, 0);
    }
    if (this.parts.backStrap) this.parts.backStrap.visible = !!on;
    if (this.parts.scabbardHost) this.parts.scabbardHost.visible = !on && (this.weaponCategory === 'melee' || this.weaponCategory === 'dagger');
  }

  // Шлем и нагрудник красим цветом предмета, а НЕ заменяем материал: у
  // металла из библиотеки есть карта нормалей (клёпки, вмятины, прокат), и
  // именно она даёт «сделанную вещь» вместо крашеной пластмассы. Раньше цвет
  // ставился на месте, а у некоторых моделей материал был без карт — броня
  // выбивалась из общего стиля мира.
  setHelmet(on, color = 0x9aa2ad) {
    const helmet = this.parts.helmet;
    if (!helmet) return;
    helmet.visible = !!on;
    // Под шлемом волосы не должны торчать сквозь металл — прячем причёску
    if (this.parts.hair) this.parts.hair.visible = !on;
    if (!on) return;
    if (!helmet.userData.baseColor) helmet.userData.baseColor = helmet.material.color.clone();
    if (color == null) helmet.material.color.copy(helmet.userData.baseColor);
    else helmet.material.color.setHex(color);
  }

  setArmor(on, color = 0x8a9099) {
    const armor = this.parts.armor;
    if (!armor) return;
    // Броня — это целый слой: нагрудник, наплечники и бармица показываются
    // вместе, иначе получался «нагрудник без плеч».
    if (this.parts.armorGroup) this.parts.armorGroup.visible = !!on;
    armor.visible = !!on;
    if (!on) return;
    if (!armor.userData.baseColor) armor.userData.baseColor = armor.material.color.clone();
    if (color == null) armor.material.color.copy(armor.userData.baseColor);
    else armor.material.color.setHex(color);
  }

  setCapeGone(gone) { this.parts.cape.visible = !gone; }

  // ── Анимации ───────────────────────────────────────────────────────────
  // state: idle | walk | run | jump | attack | block | hurt | death
  setState(state) {
    if (this.state === state) return;
    const wasDeath = this.state === 'death';
    this.state = state;
    this.stateTime = 0;
    if (state === 'attack') { this.attacking = true; this.attackPhase = 0; }
    // Возрождение после смерти: убираем «лежачую» позу и возвращаем стойку
    if (wasDeath && state !== 'death') {
      this.root.rotation.x = 0;
      this.root.rotation.z = 0;
      this.deathTime = 0;
      if (typeof this.baseY === 'number') this.root.position.y = this.baseY;
    }
  }

  triggerAttack() {
    this.attacking = true;
    this.attackPhase = 0;
    this.state = 'attack';
    this.comboIndex = ((this.comboIndex || 0) + 1) % 3;
  }

  update(dt, opts = {}) {
    const { position, facing, speed = 0, maxSpeed = 6, airborne = false, blocking = false, dead = false } = opts;
    this.stateTime += dt;

    // Позиция: feet-on-ground. baseY — земля под героем (heightAt3D), сверху
    // добавляется высота прыжка. Раньше смерть «заваливала» root по X, и после
    // возрождения модель оставалась лежать — теперь наклон гасится, как только
    // состояние перестаёт быть death.
    if (position) {
      this.baseY = position.y;
      this.root.position.set(position.x, position.y, position.z);
      this.root.position.y += airborne ? (opts.jumpOffset || 0) : 0;
    }
    if (!dead && this.root.rotation.x !== 0) {
      this.root.rotation.x = damp(this.root.rotation.x, 0, 10, dt);
      if (Math.abs(this.root.rotation.x) < 0.002) this.root.rotation.x = 0;
    }
    if (typeof facing === 'number') {
      const target = facing;
      let cur = this.root.rotation.y;
      let d = target - cur;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      this.root.rotation.y = cur + d * Math.min(1, dt * 14);
    }

    this.speed = speed;
    this.speedNorm = Math.min(1, speed / Math.max(1, maxSpeed));
    this.blocking = blocking;
    this.airborne = airborne;

    if (dead) {
      this.setState('death');
    } else if (this.attacking) {
      this.setState('attack');
    } else if (airborne) {
      this.setState('jump');
    } else if (this.hurtFlash > 0) {
      this.setState('hurt');
    } else if (blocking) {
      this.setState('block');
    } else if (this.speedNorm > 0.62) {
      this.setState('run');
    } else if (this.speedNorm > 0.05) {
      this.setState('walk');
    } else {
      this.setState('idle');
    }

    this._animate(dt, airborne);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
  }

  _animate(dt, airborne) {
    const p = this.parts;
    const t = this.stateTime;
    const run = this.speedNorm;

    // ── Непрерывная фаза шага ────────────────────────────────────────────
    // Раньше фаза считалась как stateTime × скорость, а stateTime сбрасывается
    // в 0 при КАЖДОЙ смене состояния. Переход walk → run (и обратно), прыжок,
    // удар — всё это обнуляло фазу, и ноги мгновенно перескакивали из
    // «вперёд-назад» в «вместе»: тот самый рваный шаг.
    //
    // Теперь фаза интегрируется по dt и не зависит от смены состояния.
    // Физически это и правильнее: угловая скорость шага — это функция
    // скорости движения, а не «время в текущей анимации».
    const strideSpeed = 6.5 + run * 5.5;
    if (run > 0.03 || airborne) {
      this.walkPhase = (this.walkPhase || 0) + dt * strideSpeed;
    } else {
      // Остановились. Здесь важно не «догнать круглую фазу», а привести НОГИ
      // к стойке: при остановке на середине шага одна нога вынесена вперёд,
      // и если просто гасить фазу, к ногам-вместе она придёт через полшага —
      // это и был скачок 0.096 рад. Вместо этого гасим АМПЛИТУДУ: фаза стоит,
      // а размах шага плавно уходит в ноль, и ноги сами опускаются в стойку.
      this.walkAmp = damp(this.walkAmp ?? 1, 0, 7, dt);
    }
    // Амплитуда: при движении возвращается к 1, при остановке гасится выше.
    if (run > 0.03) this.walkAmp = damp(this.walkAmp ?? 1, 1, 9, dt);
    const walkCycle = this.walkPhase || 0;
    const ampScale = this.walkAmp ?? 1;
    const strideAmp = (0.28 + run * 0.55) * ampScale;
    const swing = Math.sin(walkCycle) * strideAmp;
    const swingCos = Math.cos(walkCycle) * strideAmp;

    // Базовые позы
    let hipY = 0, hipTilt = 0, torsoTilt = 0, headTilt = 0;
    let legRSwing = 0, legLSwing = 0, kneeR = 0, kneeL = 0;
    let armRSwing = 0, armLSwing = 0, elbowR = -0.25, elbowL = -0.25;
    let shoulderLift = 0;
    // Запястье и кисть: без них рука с оружием выглядит «на шарнире»
    let wristR = 0, wristL = 0, handR = 0;
    // Скрутка корпуса вокруг вертикали (шаг и замах) и поворот головы
    let torsoTwist = 0, headYaw = 0, headNod = 0;

    if (this.state === 'walk' || this.state === 'run') {
      legRSwing = swing * 1.1;
      legLSwing = -swing * 1.1;
      kneeR = Math.max(0, -swingCos) * 1.1 + run * 0.22;
      kneeL = Math.max(0, swingCos) * 1.1 + run * 0.22;
      armRSwing = -swing * 0.85;
      armLSwing = swing * 0.85;
      elbowR = -0.35 - run * 0.55;
      elbowL = -0.35 - run * 0.55;
      hipY = Math.abs(Math.sin(walkCycle)) * (0.02 + run * 0.05) - run * 0.02;
      hipTilt = Math.sin(walkCycle * 2) * 0.03 * run;
      torsoTilt = 0.06 + run * 0.16;
      headTilt = -torsoTilt * 0.6;
      // Корпус разворачивается ПРОТИВ маха ног — это и есть «живая» походка:
      // плечи работают в противофазе с бёдрами.
      torsoTwist = -Math.sin(walkCycle) * (0.10 + run * 0.12);
      // Голова компенсирует наклон торса и держит взгляд вперёд
      headNod = -torsoTilt * 0.55;
      headYaw = -torsoTwist * 0.35;
      wristR = Math.sin(walkCycle + 0.6) * 0.10 * run;
      wristL = -Math.sin(walkCycle + 0.6) * 0.10 * run;
    } else if (this.state === 'idle') {
      const breathe = Math.sin(t * 1.8) * 0.5 + 0.5;
      hipY = breathe * 0.012;
      torsoTilt = 0.02 + breathe * 0.015;
      armRSwing = Math.sin(t * 1.4) * 0.03;
      armLSwing = -Math.sin(t * 1.4) * 0.03;
      elbowR = -0.28;
      elbowL = -0.28;
      kneeR = kneeL = 0.06;
      // Idle не «стоит столбом»: вес тела медленно переходит с ноги на ногу,
      // корпус дышит, голова лениво осматривается.
      hipTilt = Math.sin(t * 0.62) * 0.022;
      torsoTwist = Math.sin(t * 0.45) * 0.035;
      headYaw = Math.sin(t * 0.41 + 1.2) * 0.20 + torsoTwist * 0.4;
      headNod = Math.sin(t * 0.33) * 0.045 - torsoTilt * 0.5;
      wristR = Math.sin(t * 0.9) * 0.03;
      wristL = -Math.sin(t * 0.9) * 0.03;
    } else if (this.state === 'jump') {
      legRSwing = -0.55;
      legLSwing = 0.35;
      kneeR = 0.95;
      kneeL = 0.55;
      armRSwing = -0.7;
      armLSwing = 0.5;
      elbowR = -0.9;
      elbowL = -0.6;
      torsoTilt = 0.18;
    } else if (this.state === 'block') {
      armRSwing = -0.5;
      armLSwing = -0.75;
      elbowR = -1.75;
      elbowL = -1.85;
      shoulderLift = 0.28;
      torsoTilt = 0.05;
      // Стойка вполоборота: левое плечо вперёд, голова опущена за блок
      torsoTwist = 0.26;
      headYaw = -0.18;
      headNod = 0.12;
      wristR = -0.25;
      wristL = 0.3;
      legRSwing = 0.16;
      legLSwing = -0.22;
      kneeR = 0.3;
      kneeL = 0.24;
      hipY = -0.05;
    } else if (this.state === 'hurt') {
      const k = Math.min(1, this.stateTime * 7);
      torsoTilt = -0.22 * (1 - k);
      headTilt = -0.3 * (1 - k);
      armRSwing = 0.3 * (1 - k);
      armLSwing = 0.3 * (1 - k);
      hipY = -0.04 * (1 - k);
    } else if (this.state === 'death') {
      const k = Math.min(1, this.stateTime * 2.2);
      this.root.rotation.x = -k * Math.PI * 0.48;
      if (typeof this.baseY === 'number') this.root.position.y = this.baseY - k * 0.1;
      hipY = -k * 0.25;
      torsoTilt = 0.3 * k;
      legRSwing = 0.5 * k;
      legLSwing = -0.3 * k;
      kneeR = 0.9 * k;
      kneeL = 0.7 * k;
      armRSwing = 0.5 * k;
      armLSwing = 0.6 * k;
    }

    // ── Атака: трёхударная комбинация (сверху, сбоку, выпад) ──
    if (this.state === 'attack') {
      this.attackPhase += dt * 2.9;
      if (this.attackPhase >= 1) {
        this.attackPhase = 1;
        this.attacking = false;
      }
      const ph = this.attackPhase;
      const combo = this.comboIndex || 0;
      // Кривая: замах (0-0.35), резкий удар (0.35-0.55), возврат (0.55-1)
      const windup = Math.min(1, ph / 0.35);
      const strike = ph < 0.35 ? 0 : Math.min(1, (ph - 0.35) / 0.2);
      const recover = ph < 0.55 ? 0 : Math.min(1, (ph - 0.55) / 0.45);
      const swingK = strike * (1 - recover);

      if (combo === 0) {
        // Вертикальный удар сверху
        armRSwing = -1.5 + windup * -0.5 + swingK * 3.2;
        elbowR = -1.2 + swingK * 0.7;
        torsoTilt = 0.05 + windup * 0.12 - swingK * 0.22;
        this.root.rotation.y += 0;
      } else if (combo === 1) {
        // Диагональный удар слева направо
        armRSwing = -1.7 + windup * -0.4 + swingK * 2.6;
        armRSwing *= 1.0;
        elbowR = -1.3 + swingK * 0.9;
        this.parts.torso.rotation.y = -0.5 * windup + swingK * 1.0;
        torsoTilt = 0.12 - swingK * 0.15;
      } else {
        // Колющий выпад
        armRSwing = -2.0 + windup * -0.3 + swingK * 2.4;
        elbowR = -1.5 + swingK * 1.4;
        torsoTilt = 0.1 + swingK * 0.25;
        hipY = -0.06 + swingK * 0.08;
      }
      // Левая рука балансирует
      armLSwing = 0.4 - swingK * 0.5;
      elbowL = -0.7;
      legRSwing = -0.28 + swingK * 0.36;
      legLSwing = 0.2 - swingK * 0.3;
      kneeR = 0.34;
      kneeL = 0.26;
      // Корпус вкладывается в удар: на замахе уходит назад, на выпаде вперёд.
      // Без этого удар «делается одной рукой», и вес не читается.
      torsoTwist = (combo === 1 ? -0.45 : 0.22) * windup - swingK * (combo === 1 ? 0.85 : 0.35);
      headYaw = -torsoTwist * 0.45;
      headNod = 0.06 + swingK * 0.10;
      wristR = -0.3 * windup + swingK * 0.55;
      handR = swingK * 0.2;
    } else {
      // Плавный возврат торса после атаки
      this.parts.torso.rotation.y = damp(this.parts.torso.rotation.y, 0, 9, dt);
    }

    // ── Применение позы с плавным сглаживанием (нет дёрганья) ──
    //
    // L — скорость сглаживания. 16 при 60 fps проходило 23% пути за кадр:
    // для непрерывного шага это нормально (цель меняется плавно), но в момент
    // СМЕНЫ состояния цель прыгает сразу, и 23% от разницы читаются как рывок.
    // Первые полсекунды после смены сглаживаем мягче (L=9), потом возвращаем
    // жёсткость: так переход размазывается на несколько кадров, а обычная
    // походка не становится вялой.
    const sinceSwitch = this.stateTime;
    const L = sinceSwitch < 0.35 ? 9 : 16;
    p.hips.position.y = damp(p.hips.position.y, 0.92 + hipY, L, dt);
    p.hips.rotation.z = damp(p.hips.rotation.z, hipTilt, L, dt);
    p.torso.rotation.x = damp(p.torso.rotation.x, torsoTilt, L, dt);
    // Скрутка корпуса: при атаке она задаётся напрямую в ветке combo,
    // в остальных состояниях — плавно гасится к целевому значению.
    if (this.state !== 'attack') {
      p.torso.rotation.y = damp(p.torso.rotation.y, torsoTwist, L * 0.6, dt);
    }
    p.head.rotation.x = damp(p.head.rotation.x, headTilt + headNod * 0.5, L, dt);
    p.head.rotation.y = damp(p.head.rotation.y, headYaw, 6, dt);

    p.legR.hip.rotation.x = damp(p.legR.hip.rotation.x, legRSwing, L, dt);
    p.legL.hip.rotation.x = damp(p.legL.hip.rotation.x, legLSwing, L, dt);
    p.legR.knee.rotation.x = damp(p.legR.knee.rotation.x, -kneeR, L, dt);
    p.legL.knee.rotation.x = damp(p.legL.knee.rotation.x, -kneeL, L, dt);

    p.armR.shoulder.rotation.x = damp(p.armR.shoulder.rotation.x, armRSwing, L, dt);
    p.armL.shoulder.rotation.x = damp(p.armL.shoulder.rotation.x, armLSwing, L, dt);
    p.armR.shoulder.rotation.z = damp(p.armR.shoulder.rotation.z, -0.12 - shoulderLift, L, dt);
    p.armL.shoulder.rotation.z = damp(p.armL.shoulder.rotation.z, 0.12 + shoulderLift, L, dt);
    p.armR.elbow.rotation.x = damp(p.armR.elbow.rotation.x, elbowR, L, dt);
    p.armL.elbow.rotation.x = damp(p.armL.elbow.rotation.x, elbowL, L, dt);
    // Запястья: кисть доворачивается вслед за плечом — оружие перестаёт
    // «привариваться» к предплечью под одним углом.
    if (p.armR.hand) {
      p.armR.hand.rotation.x = damp(p.armR.hand.rotation.x, wristR, L * 0.7, dt);
      p.armR.hand.rotation.z = damp(p.armR.hand.rotation.z, handR, L * 0.7, dt);
    }
    if (p.armL.hand) {
      p.armL.hand.rotation.x = damp(p.armL.hand.rotation.x, wristL, L * 0.7, dt);
    }

    // Двуручный хват: левая кисть ложится на древко, а не висит вдоль тела.
    // Цель задаётся в мировых координатах правой кисти и переводится в
    // локальные координаты левого плеча.
    if (this.weaponMesh?.userData?.twoHanded && p.armR.hand) {
      this._applyTwoHandGrip(dt, L);
    } else if (this._twoHandActive) {
      this._twoHandActive = false;
    }

    // Плащ колышется от скорости и ветра
    if (p.cape && this.capeBase) {
      const arr = p.cape.geometry.attributes.position.array;
      const wind = Math.sin(t * 3.1) * 0.035 + this.speedNorm * 0.09;
      for (let i = 0; i < arr.length; i += 3) {
        const baseY = this.capeBase[i + 1];
        const depth = (0.475 - baseY) / 0.95;          // 0 сверху, 1 снизу
        arr[i + 2] = this.capeBase[i + 2] - depth * (0.18 + wind * 3.2) - Math.sin(t * 7 + baseY * 9) * 0.02 * depth;
        arr[i] = this.capeBase[i] + Math.sin(t * 5 + baseY * 11) * 0.02 * depth;
      }
      p.cape.geometry.attributes.position.needsUpdate = true;
      p.cape.geometry.computeVertexNormals();
    }

    // Фонарь: включается ночью (движок ставит intensity)
    if (this.blobShadow) {
      this.blobShadow.position.y = airborne ? -this.root.position.y + 0.02 : 0.02;
      const s = airborne ? 0.7 : 1;
      this.blobShadow.scale.setScalar(s);
      this.blobShadow.material.opacity = airborne ? 0.22 : 0.42;
    }
  }

  // ── Двуручный хват ────────────────────────────────────────────────────
  // Левую кисть ставим на древко: берём точку на оружии в мировых
  // координатах, переводим в локальные координаты левого плеча и доворачиваем
  // плечо/локоть так, чтобы кисть туда пришла. Это дешевле полноценного IK
  // (два угла вместо решателя), но двуручный меч и копьё перестают выглядеть
  // одноручными.
  _applyTwoHandGrip(dt, lambda) {
    const p = this.parts;
    if (!p.armL || !p.armR?.hand || !this.weaponMesh) return;
    const grip = this.weaponMesh.userData.twoHandGrip || { along: 0.2 };

    // Мировые матрицы обновляем вручную: в _animate они ещё не пересчитаны
    // рендером, и matrixWorld оружия был бы единичным.
    p.armR.hand.updateWorldMatrix(true, true);

    const gripLocal = new THREE.Vector3(0, -grip.along, 0);
    const targetWorld = gripLocal.clone().applyMatrix4(this.weaponMesh.matrixWorld);

    p.armL.shoulder.updateWorldMatrix(true, false);
    const localL = this.armLInv || (this.armLInv = new THREE.Matrix4());
    localL.copy(p.armL.shoulder.matrixWorld).invert();
    const target = targetWorld.clone().applyMatrix4(localL);

    // Плечо висит вдоль −Y. Нужный угол = поворот к цели в плоскости XY
    // (вперёд-назад) и по Z (в сторону от корпуса).
    const dx = target.x, dy = target.y, dz = target.z;
    const len = Math.max(1e-4, Math.hypot(dx, dy, dz));
    const forward = Math.atan2(dz, -dy || 1e-4);   // наклон руки вперёд
    const outward = Math.atan2(-dx, -dy || 1e-4);  // отведение/приведение

    // Если цель ближе вытянутой руки — сгибаем локоть, иначе он распрямляется
    const reach = Math.max(-2.2, Math.min(0.05, -(0.62 - len) * 2.6));

    p.armL.shoulder.rotation.x = damp(p.armL.shoulder.rotation.x, forward, lambda, dt);
    p.armL.shoulder.rotation.z = damp(p.armL.shoulder.rotation.z, outward * 0.7 + 0.12, lambda, dt);
    p.armL.elbow.rotation.x = damp(p.armL.elbow.rotation.x, reach, lambda, dt);

    this._twoHandActive = true;
    this._twoHandTarget = target;
  }

  setNightLight(intensity) {
    this.lantern.intensity = intensity;
  }

  dispose() {
    this.scene.remove(this.root);
  }
}
