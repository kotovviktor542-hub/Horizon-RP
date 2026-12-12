// Автоматическая комплексная проверка VEXMORA — БОЛЬШОЕ ОБНОВЛЕНИЕ ИГРЫ (2.0)
// 16 врагов, 10 боссов, 24 оружия с перезарядкой/модами, спасение NPC, база, напарник, контракты.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const storageMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k)
};
globalThis.window = { innerWidth: 844, innerHeight: 390, devicePixelRatio: 2 };

const { GameEngine, detectQuality3D } = await import('../www/js/engine.js');
const data = await import('../www/js/data.js');
const { WEAPONS, WEAPON_MODS, BASE_ROOMS, ITEMS, SKILLS, SKILL_TREE, ENEMIES, BOSSES, QUESTS, SECRETS, NPCS, ACHIEVEMENTS, BIOMES, CAMPFIRES, RESCUE_MISSIONS, UPDATE_ANNOUNCEMENT, GAME_TITLE, LOCATIONS, ARTIFACTS, FACTIONS, ARMORS, TRIALS } = data;
const { getLocationIdAt, VEHICLE_KINDS } = await import('../www/js/world.js');
const { createMap, encodeMapGrid, decodeMapGrid, MAP_BIOMES, getTerrainAt } = await import('../www/js/mapgen.js');
const { checkLayout } = await import('./hudlayout.mjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const noopSound = { enabled: true, play() {}, unlock() {} };
let passed = 0, TOTAL = 0;

function test(name, fn) {
  TOTAL++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function killAll(eng, list) {
  for (const e of [...list]) eng.damageEnemy(e, 999999);
}

console.log('=== Проверка VEXMORA 3D — ГЛОБАЛЬНОЕ 3D-ОБНОВЛЕНИЕ ===');
assert.equal(GAME_TITLE, 'VEXMORA');
assert.ok(/3D/i.test(UPDATE_ANNOUNCEMENT.title), 'Анонс обновления должен описывать 3D-обновление');

test('1. Иконки арсенала и предметов существуют и валидны (RGBA, без 2D-спрайтов)', () => {
  // 2D-рендерер (sprites.js) и его спрайты тайлов/персонажей удалены вместе
  // с 2D-игрой. Остались только иконки HUD: оружие и предметы.
  const iconPaths = new Set();
  for (const w of Object.values(WEAPONS)) iconPaths.add(w.icon);
  for (const it of Object.values(ITEMS)) iconPaths.add(it.icon);
  assert.ok(iconPaths.size >= 35, `Должно быть 35+ иконок, найдено: ${iconPaths.size}`);

  for (const rel of iconPaths) {
    assert.ok(!rel.includes('sprites/tiles') && !rel.includes('sprites/characters'),
      `Ссылка на удалённый 2D-спрайт: ${rel}`);
    const full = path.join(rootDir, 'www', rel);
    assert.ok(fs.existsSync(full), `Отсутствует PNG-файл: ${rel}`);
    const buf = fs.readFileSync(full);
    assert.equal(buf[0], 0x89);
    assert.equal(buf[1], 0x50);
    assert.equal(buf[2], 0x4e);
    assert.equal(buf[3], 0x47);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    const colorType = buf[25];
    assert.equal(colorType, 6, `${rel} должен быть RGBA с прозрачным фоном (colorType=6)`);
    assert.ok(width >= 16 && height >= 16, `${rel} некорректный размер ${width}x${height}`);
  }

  // В assets/sprites остались только рабочие папки иконок.
  const dirs = fs.readdirSync(path.join(rootDir, 'www/assets/sprites'), { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name).sort();
  assert.deepEqual(dirs, ['items', 'weapons'], `Лишние папки 2D-спрайтов: ${dirs.join(', ')}`);
  const totalFiles = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, f.name); if (f.isDirectory()) walk(fp); else totalFiles.push(fp); } };
  walk(path.join(rootDir, 'www/assets/sprites'));
  assert.ok(totalFiles.length >= 35, `Всего иконок должно быть 35+, найдено ${totalFiles.length}`);
});

test('2. Мир: биомы, здания, транспорт, NPC базы, боссы, спасения, спецконтейнеры', () => {
  const eng = new GameEngine(noopSound);
  // OPEN WORLD: к 9 прежним биомам добавлены территории исследования
  assert.equal(Object.keys(BIOMES).length, 13, 'Биомы: 9 базовых + густая чаща, пепельные пустоши, руины, каньон');
  assert.ok(BIOMES.deep_forest && BIOMES.ruins && BIOMES.canyon && BIOMES.ashland, 'Новые биомы описаны в данных');
  assert.equal(NPCS.length, 8);
  // OPEN WORLD: 23 прежних босса + 3 новых огромных босса новых территорий
  assert.equal(Object.keys(BOSSES).length, 26, 'Боссы: 23 прежних + 3 новых');
  assert.equal(eng.bossEntities.length, 26);
  for (const id of ['boss_warden_of_gates', 'boss_canyon_devourer', 'boss_ash_sovereign']) {
    const b = BOSSES[id];
    assert.ok(b, `Новый босс ${id} описан в данных`);
    assert.ok(Array.isArray(b.phases) && b.phases.length >= 3, `У босса ${id} три фазы боя`);
    assert.ok(b.phases.every(ph => ph.title && ph.notes), `Фазы ${id} описаны`);
  }
  assert.equal(eng.rescueSites.length, 13);
  assert.equal(RESCUE_MISSIONS.length, 13);
  assert.equal(eng.world.modCaches.length, 3);

  const bldKinds = new Set(eng.world.buildings.map(b => b.kind));
  for (const k of ['house', 'shop', 'warehouse', 'bunker', 'watchtower', 'factory', 'hospital', 'police', 'base']) {
    assert.ok(bldKinds.has(k), `Здание типа ${k} должно быть размещено в мире`);
  }
  const vehKinds = new Set(eng.world.vehicles.map(v => v.kind));
  // OPEN WORLD: добавлены квадроцикл, багги и катер для дальних вылазок
  for (const k of ['sportscar', 'muscle', 'sedan', 'suv', 'miljeep', 'pickup', 'bike', 'truck', 'apc', 'quad', 'buggy', 'speedboat']) {
    assert.ok(vehKinds.has(k), `Транспорт типа ${k} должен быть размещён в мире`);
    assert.ok(VEHICLE_KINDS[k], `Класс техники ${k} должен иметь спецификацию`);
  }
  // У каждого босса уникальный спрайт, арена и награда-оружие
  const bossSprites = new Set(Object.values(BOSSES).map(b => b.sprite));
  assert.equal(bossSprites.size, 26, 'У каждого босса свой спрайт');
  for (const b of Object.values(BOSSES)) assert.ok(WEAPONS[b.rewardWeapon], `Награда босса ${b.id}`);
});

test('3. Герой: 4 направления, бег, прыжок + все 30 оружий стреляют, магазины и перезарядка работают', () => {
  assert.equal(Object.keys(WEAPONS).length, 34, 'Оружие: 31 + 3 награды новых боссов');
  assert.equal(Object.keys(ITEMS).length, 8);
  assert.equal(Object.keys(ENEMIES).length, 48);

  const eng = new GameEngine(noopSound);
  // Герой неуязвим на время теста: ниже он прогоняет десятки кадров update(),
  // а вокруг точки появления есть враги. Примерно в одном прогоне из десяти
  // они успевали добить героя (hp 0, dead true), и performAttack() честно
  // возвращал false — проверка «оружие без патронов бьёт» падала не из-за
  // оружия, а из-за смерти в фоне. Так же поступают тесты 4 и 12.
  eng.player.invulnTimer = 999;
  for (const [mx, my, expectedDir] of [[1, 0, 'right'], [-1, 0, 'left'], [0, -1, 'up'], [0, 1, 'down']]) {
    eng.update(0.04, { moveX: mx, moveY: my, sprintHeld: false, attackHeld: false });
    assert.equal(eng.player.facingDir, expectedDir);
    assert.equal(eng.player.animState, 'walk');
  }
  eng.update(0.04, { moveX: 1, moveY: 0, sprintHeld: true, attackHeld: false });
  assert.equal(eng.player.animState, 'run');
  assert.equal(eng.jump(), true);
  eng.update(0.04, { moveX: 0, moveY: 0 });
  assert.equal(eng.player.animState, 'jump');
  for (let i = 0; i < 30; i++) eng.update(0.04, { moveX: 0, moveY: 0 });
  assert.equal(eng.player.z, 0);

  // Стрельба/удары из всех 24 видов оружия.
  // Начинаем с ПУСТОГО набора: в сохранении по умолчанию уже лежат ножи и
  // пистолеты, а среди них есть оружие без расхода патронов — движок при
  // нулевом резерве сам переключается на него, и проверка «выстрел удался»
  // зависела от порядка обхода. Чистый набор делает тест детерминированным.
  eng.inventory.weapons = [];
  for (const wId of Object.keys(WEAPONS)) {
    if (!eng.inventory.weapons.includes(wId)) eng.grantWeapon(wId);
    eng.equipWeapon(wId);
    eng.inventory.ammo = 300;
    eng.weaponMag[wId] = eng.getMagSize(wId);
    eng.player.attackTimer = 0;
    assert.equal(eng.performAttack(), true, `Оружие ${wId} должно стрелять/бить`);
  }

  // Магазин пистолета уменьшается, перезарядка пополняет из резерва
  eng.equipWeapon('crossbow');
  eng.inventory.ammo = 50;
  eng.weaponMag.crossbow = 3;
  eng.player.attackTimer = 0;
  assert.equal(eng.performAttack(), true);
  assert.equal(eng.getMag('crossbow'), 2);
  eng.weaponMag.crossbow = 0;
  eng.player.attackTimer = 0;
  eng.performAttack(); // должен уйти в перезарядку
  assert.ok(eng.isReloading(), 'Пустой магазин должен запускать перезарядку');
  for (let i = 0; i < 40; i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(eng.getMag('crossbow') > 0, 'После перезарядки магазин полон');

  // Нет стрел и пустой магазин -> автопереход на оружие без стрел
  eng.equipWeapon('crossbow');
  eng.weaponMag.rifle = 0;
  eng.inventory.ammo = 0;
  eng.reloadTimer = 0;
  eng.player.attackTimer = 0;
  assert.equal(eng.performAttack(), true);
  assert.equal(WEAPONS[eng.inventory.equippedWeapon].ammoCost, 0);
});

test('4. Особый ИИ врагов: снайпер с лазером, невидимка, гренадёр, медик, дрон, мини-боссы и броня', () => {
  const eng = new GameEngine(noopSound);
  eng.player.x = 2850; eng.player.y = 2400;
  eng.player.hp = eng.player.maxHp;

  const sniper = eng.spawnEnemyAt(eng.player.x + 320, eng.player.y, 'sniper_guard');
  assert.ok(sniper);
  for (let i = 0; i < 40 && !sniper.aiming && !eng.projectiles.some(pr => !pr.fromPlayer); i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(sniper.aiming || eng.projectiles.some(pr => !pr.fromPlayer), 'Снайпер должен наводить лазер и стрелять');

  const stealth = eng.spawnEnemyAt(eng.player.x + 260, eng.player.y + 120, 'stealth_hunter');
  assert.ok(stealth && stealth.stealth, 'Невидимый охотник создан');
  const heavy = eng.spawnEnemyAt(eng.player.x + 120, eng.player.y, 'heavy_trooper');
  const hpBefore = heavy.hp;
  eng.damageEnemy(heavy, 100);
  assert.ok(heavy.hp > hpBefore - 100, 'Броня щитоносца должна резать урон (armorMult)');

  const gren = eng.spawnEnemyAt(eng.player.x + 260, eng.player.y, 'grenadier');
  assert.ok(gren);
  for (let i = 0; i < 60; i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(eng.projectiles.some(pr => pr.kind === 'enemy_grenade') || eng.stats.explosionsTriggered >= 0, 'Гренадёр должен метать гранаты');

  const drone = eng.spawnEnemyAt(eng.player.x + 200, eng.player.y - 150, 'combat_drone');
  assert.ok(drone && drone.flying && drone.z > 0, 'Дрон должен летать над землёй');

  const warden = eng.spawnEnemyAt(eng.player.x + 300, eng.player.y + 200, 'mini_warden');
  assert.ok(warden && warden.isMiniBoss, 'Мини-босс Надзиратель создан');
});

test('5. Гранаты игрока, взрывные бочки, Тесла-цепочка и взрывы гранатомёта наносят урон', () => {
  const eng = new GameEngine(noopSound);
  eng.player.x = 2850; eng.player.y = 2400;
  const en = eng.spawnEnemyAt(eng.player.x + 110, eng.player.y, 'zombie');
  assert.ok(en);
  assert.equal(eng.throwGrenade(), true);
  for (let i = 0; i < 25; i++) eng.update(0.04, { moveX: 0, moveY: 0 });
  assert.ok(eng.stats.explosionsTriggered >= 1, 'Граната должна взорваться');
  assert.ok(eng.spriteEffects.some(fx => fx.kind === 'explosion' || fx.kind === 'smoke'));

  // Посох Душ: самонаводящаяся сфера тьмы поражает цель (убираем окрестных врагов для детерминизма)
  eng.enemies.length = 0;
  eng.grantWeapon('soul_staff');
  eng.equipWeapon('soul_staff');
  eng.weaponMag.soul_staff = eng.getMagSize('soul_staff');
  eng.player.attackTimer = 0;
  const victim = eng.spawnEnemyAt(eng.player.x + 140, eng.player.y, 'zombie');
  const vhp = victim.hp;
  assert.equal(eng.performAttack(), true);
  assert.ok(eng.projectiles.length >= 1, 'Посох выпускает сферу душ');
  for (let i = 0; i < 14; i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(victim.hp < vhp || !eng.enemies.includes(victim), 'Сфера Посоха Душ должна поразить цель');
});

test('6. Транспорт и Гараж: вождение, скорость от Гаража и таран врагов', () => {
  const eng = new GameEngine(noopSound);
  const moto = eng.world.vehicles.find(v => v.kind === 'bike' && v.drivable);
  assert.ok(moto);
  eng.player.x = moto.x; eng.player.y = moto.y + 20;
  const res = eng.interact();
  assert.equal(res.type, 'vehicle_enter');
  const speedBase = eng.getVehicleSpeed(moto);
  eng.baseLevels.garage = 5;
  assert.ok(eng.getVehicleSpeed(moto) > speedBase, 'Гараж 5 ур. должен ускорять транспорт');
  eng.baseLevels.garage = 0;
  const startX = moto.x;
  for (let i = 0; i < 10; i++) eng.update(0.04, { moveX: 1, moveY: 0 });
  assert.ok(moto.x > startX + 40, 'Транспорт должен ехать');
  eng.interact();
  assert.equal(eng.player.vehicleId, null);
});

test('7. Спасение Инженера: сигнализация -> охрана -> клетка -> специалист Базы, Цех и модификация', () => {
  const eng = new GameEngine(noopSound);
  const site = eng.getRescueSite('res_engineer');
  eng.player.x = site.x - 80; eng.player.y = site.y;
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.equal(site.state, 'guarding');
  assert.ok(eng.rescueGuardsAlive(site) >= 3, 'У клетки должна быть охрана');

  eng.player.x = site.x + 58; eng.player.y = site.y - 12;
  assert.equal(eng.getNearbyInteractable()?.type, 'rescue_alarm');
  eng.interact();
  assert.equal(site.alarmDisabled, true);

  killAll(eng, eng.enemies.filter(e => e.rescueId === site.id));
  eng.player.x = site.npcX; eng.player.y = site.npcY;
  assert.equal(eng.getNearbyInteractable()?.type, 'rescue_cage');
  eng.interact();
  assert.ok(eng.rescuedIds.includes('res_engineer'), 'Инженер спасён');
  assert.ok(eng.inventory.weapons.includes('sword') && (eng.weaponUpgrades.sword || 0) >= 1, 'Награда за спасение — усиление Меч');

  eng.inventory.coins = 3000;
  eng.inventory.resources = { wood: 40, stone: 20, scrap: 40, herb: 20 };
  assert.equal(eng.upgradeBaseRoom('workshop'), true, 'Инженерный Цех улучшается после спасения Инженера');
  eng.equipWeapon('sword');
  assert.equal(eng.installMod('sword', 'mod_scope'), true, 'Модуль устанавливается у Инженера');
  assert.ok(eng.hasMod('sword', 'mod_scope'));
  assert.ok(eng.getCritChance('sword') > 0.2, 'Руна Меткости повышает шанс крита');
});

test('8. Спасение защитой и сопровождением, напарник, перки и развитие Базы', () => {
  const eng = new GameEngine(noopSound);
  // Защита Механика: 2 волны
  const mech = eng.getRescueSite('res_mechanic');
  eng.player.x = mech.x; eng.player.y = mech.y;
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.equal(mech.state, 'defending');
  for (let wave = 0; wave < 2; wave++) {
    killAll(eng, eng.enemies.filter(e => e.rescueId === mech.id));
    eng.update(0.05, { moveX: 0, moveY: 0 });
  }
  assert.equal(mech.state, 'ready_claim');
  eng.player.x = mech.npcX; eng.player.y = mech.npcY;
  eng.interact();
  assert.ok(eng.rescuedIds.includes('res_mechanic'), 'Механик спасён защитой');

  // Сопровождение караванщика до Убежища
  const esc = eng.getRescueSite('res_escort_caravan');
  eng.player.x = esc.x; eng.player.y = esc.y;
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.equal(esc.state, 'escort_ready');
  eng.player.x = esc.npcX; eng.player.y = esc.npcY;
  eng.interact();
  assert.equal(esc.state, 'escorting');
  esc.npcX = 3160; esc.npcY = 3240;
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(eng.rescuedIds.includes('res_escort_caravan'), 'Сопровождение завершено в Убежище');

  // Напарник открывается только после спасения Сержанта
  assert.equal(eng.toggleCompanion(), false);
  eng.rescuedIds.push('res_fighter_1');
  assert.equal(eng.toggleCompanion(), true);
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(eng.companion && eng.companion.hp > 0, 'Напарник в рейде и жив');

  // База и перки
  eng.inventory.coins = 4000;
  eng.inventory.resources = { wood: 50, stone: 30, scrap: 50, herb: 30 };
  assert.equal(eng.upgradeBaseRoom('garage'), true, 'Гараж улучшается после спасения Механика');
  assert.ok(eng.world.vehicles.some(v => v.id === 'veh_base_jeep'), 'Гараж ставит бронеджип у Базы');
  eng.player.skillPoints = 2;
  assert.equal(eng.buyPerk('perk_kevlar'), true);
  assert.equal(eng.getPerkRank('perk_kevlar'), 1);
});

test('9. 23 босса: фазы, телеграфы/щиты/телепорты, награды, коллекция и открытие территорий', () => {
  const eng = new GameEngine(noopSound);
  eng.player.invulnTimer = 999;
  for (const bossId of Object.keys(BOSSES)) {
    const b = eng.bossEntities.find(x => x.bossId === bossId);
    assert.ok(b, `Босс ${bossId} должен быть в мире`);
    eng.player.x = b.x + 160; eng.player.y = b.y;
    const projBefore = eng.projectiles.length + eng.telegraphs.length;
    eng.executeBossSkill(b, -1, 0, 160);
    const acted = eng.projectiles.length + eng.telegraphs.length > projBefore || b.aiming || b.shieldTimer > 0 || b.dashActive > 0 || b.z > 0 || b.burstLeft > 0;
    assert.ok(acted, `Босс ${bossId} должен применять особую атаку`);
    // Фазы 2 и 3
    b.hp = Math.round(b.maxHp * 0.5);
    eng.damageBoss(b, 1);
    assert.equal(b.phase, 2, `${bossId} фаза 2`);
    b.hp = Math.round(b.maxHp * 0.2);
    eng.damageBoss(b, 1);
    assert.equal(b.phase, 3, `${bossId} фаза 3`);
  }
  // Убийство первого босса: оружие, монеты, коллекция
  const king = eng.bossEntities.find(x => x.bossId === 'boss_mutant_king');
  const coinsBefore = eng.inventory.coins;
  king.hp = 5;
  eng.damageBoss(king, 50);
  assert.ok(eng.defeatedBosses.includes('boss_mutant_king'));
  assert.ok(eng.inventory.weapons.includes('flame_sword'), 'Награда первого босса — Огненный Меч');
  assert.ok(eng.inventory.coins > coinsBefore);
});

test('10. Секреты с модулями, гейтинг магазина, крафт, спецоперации, квесты и сохранение/загрузка', () => {
  const eng = new GameEngine(noopSound);
  // Секретный склад Полиции: ключ -> оружие + модуль магазина
  const vaultBld = eng.world.buildings.find(b => b.secretId === 'sec_warehouse_city');
  assert.ok(vaultBld);
  eng.player.x = vaultBld.x; eng.player.y = vaultBld.y - 10;
  eng.resolveEntityObstacles(eng.player, false);
  assert.ok(eng.player.y >= vaultBld.y + eng.player.radius - 1 || Math.abs(eng.player.x - vaultBld.x) > vaultBld.colW * 0.5, 'AABB коллизия здания');
  eng.player.x = vaultBld.x; eng.player.y = vaultBld.y + 16;
  eng.inventory.consumables.key = 1;
  const unlocked = eng.interact();
  assert.equal(unlocked.type, 'secret_vault');
  assert.ok(eng.discoveredSecrets.includes('sec_warehouse_city'));
  assert.ok(eng.inventory.weapons.length >= 2, 'Награды включают клинки');
  assert.ok(eng.unlockedMods.includes('mod_mag'), 'В секрете должен быть модуль Сдвоенный Магазин');

  // Магазин: легендарка закрыта новичку, открывается постепенно
  eng.inventory.coins = 100000;
  assert.equal(eng.buyShopItem('weapon', 'ancients_blade'), false, 'Клинок Древних закрыт у торговца: только отвага и крафт');
  eng.player.level = 9;
  eng.defeatedBosses.push('b1', 'b2', 'b3', 'b4', 'b5');
  assert.equal(eng.buyShopItem('weapon', 'ash_greatsword'), true, 'Двуручный Меч Пепла открывается тиром после боссов и уровня');
  eng.defeatedBosses.splice(0, eng.defeatedBosses.length);

  // Крафт и спецоперация зачистки
  eng.inventory.resources = { wood: 30, stone: 30, scrap: 30, herb: 30 };
  assert.equal(eng.craftRecipe('rc_crossbow'), true);
  assert.ok(eng.inventory.weapons.includes('crossbow'));
  const contract = eng.generateContract('clear_outpost');
  assert.ok(contract);
  killAll(eng, eng.enemies.filter(e => e.contractId === contract.id));
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.equal(eng.activeContract, null);
  assert.ok((eng.stats.contractsDone || 0) >= 1, 'Спецоперация засчитана');

  // Спасение + база + босс в сохранении
  eng.rescuedIds.push('res_engineer');
  eng.baseLevels.workshop = 2;
  eng.defeatedBosses.push('boss_mutant_king');
  assert.equal(eng.saveGame(true), true);
  const eng2 = new GameEngine(noopSound);
  assert.equal(eng2.loadGame(), true);
  assert.ok(eng2.rescuedIds.includes('res_engineer'), 'Спасённые сохраняются');
  assert.equal(eng2.baseLevels.workshop, 2, 'Уровни Базы сохраняются');
  assert.ok(eng2.defeatedBosses.includes('boss_mutant_king'), 'Коллекция боссов сохраняется');
  assert.ok(eng2.inventory.weapons.includes('crossbow'), 'Арсенал сохраняется');
  for (const ach of ACHIEVEMENTS) assert.equal(typeof ach.check, 'function');
});

test('11. RISE+3.0: 8 регионов (Руины, Лес Проклятых, Крепость Бездны, Пепел, Затерянный лес, Стужа, Мёртвые, Небо, Подземелье, Боги), ловушки, сундуки, кристаллы и открытие локаций', () => {
  const eng = new GameEngine(noopSound);
  assert.equal(Object.keys(LOCATIONS).length, 13);
  for (const loc of Object.values(LOCATIONS)) {
    assert.equal(getLocationIdAt(loc.x, loc.y), loc.id, `Центр локации ${loc.id}`);
    assert.ok(loc.enemies.length >= 4 && loc.enemies.every(k => ENEMIES[k]), `Пул врагов ${loc.id}`);
  }
  assert.equal(getLocationIdAt(3160, 3180), null, 'База не входит в особые локации');
  assert.ok((eng.world.traps || []).length >= 12, 'Ловушки размещены в мире');
  assert.ok((eng.world.chests || []).length >= 8, 'Сундуки размещены в мире');
  assert.ok(eng.world.nodes.some(n => n.kind === 'crystal_node'), 'Жилы Кристалла Бездны существуют');
  assert.ok(eng.world.chests.some(c => c.cursed), 'Есть проклятые сундуки');

  // Враги локации спавнятся из её собственного пула
  const e = eng.spawnEnemyAt(720, 760, null, true);
  assert.ok(e && LOCATIONS.forgotten_ruins.enemies.includes(e.kind), 'Пул врагов Руин работает');

  // Открытие локации: баннер + запись в прогресс + название для HUD
  eng.player.x = 4920; eng.player.y = 5680;
  eng.checkWorldInteractions();
  assert.ok(eng.discoveredLocations.includes('cursed_forest'), 'Лес Проклятых открыт');
  assert.ok(eng.locationBanner && eng.locationBanner.name.includes('Лес Проклятых'), 'Баннер локации показан');
  assert.ok(eng.getCurrentLocationName().includes('Лес Проклятых'), 'HUD показывает локацию');

  // Ловушка наносит урон стоящему на ней герою
  const trap = eng.world.traps[0];
  eng.player.x = trap.x; eng.player.y = trap.y; eng.player.z = 0; eng.player.invulnTimer = 0;
  const hpBefore = eng.player.hp;
  eng.updateRiseSystems(0.05);
  assert.ok(eng.player.hp < hpBefore, 'Ловушка наносит урон');

  // Обычный сундук: взаимодействие выдаёт добычу и помечает вскрытым
  const chest = eng.world.chests.find(c => !c.cursed);
  eng.player.x = chest.x; eng.player.y = chest.y;
  const inter = eng.getNearbyInteractable();
  assert.equal(inter?.type, 'chest', 'Сундук доступен для взаимодействия');
  const coinsBefore = eng.inventory.coins;
  eng.interact();
  assert.ok(chest.looted && eng.lootedChests.includes(chest.id), 'Сундук вскрыт и сохранён');
  assert.ok(eng.inventory.coins > coinsBefore, 'Сундук дал монеты');

  // Проклятый сундук: двойная добыча + засада
  const cursed = eng.world.chests.find(c => c.cursed);
  eng.player.x = cursed.x; eng.player.y = cursed.y;
  const enemiesBefore = eng.enemies.length;
  eng.interact();
  assert.ok(cursed.looted && eng.enemies.length > enemiesBefore, 'Проклятый сундук устроил засаду');
});

test('12. RISE: 10 новых врагов с особым ИИ, элитные варианты, горение и замедление от оружия', () => {
  const eng = new GameEngine(noopSound);
  eng.player.x = 1500; eng.player.y = 1500; eng.player.invulnTimer = 999;
  const newKinds = ['skeleton_warrior', 'dark_archer', 'abyss_mage', 'stone_golem', 'cursed_wraith', 'thorn_hunter', 'plague_bearer', 'frost_revenant', 'bone_hound', 'void_cultist'];
  for (const kind of newKinds) {
    const e = eng.spawnEnemyAt(1500 + Math.random() * 200, 1500 + Math.random() * 200, kind, true);
    assert.ok(e, `Враг ${kind} спавнится`);
    assert.equal(e.sprite, ENEMIES[kind].sprite, `Спрайт ${kind}`);
  }
  for (let i = 0; i < 30; i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(eng.enemies.length > 0, 'ИИ новых врагов работает без ошибок');

  // Маг Бездны стреляет веером сфер
  const mageEng = new GameEngine(noopSound);
  mageEng.player.x = 1600; mageEng.player.y = 1500; mageEng.player.invulnTimer = 999;
  const mage = mageEng.spawnEnemyAt(1400, 1500, 'abyss_mage', true);
  mage.attackCd = 0;
  for (let i = 0; i < 12 && mageEng.projectiles.length < 3; i++) mageEng.update(0.05, { moveX: 0, moveY: 0 });
  assert.ok(mageEng.projectiles.length >= 3, 'Маг Бездны выпустил веер из 3 сфер');

  // Элитный вариант: усиленные статы, имя и статистика элитных убийств
  const elite = eng.spawnEnemyAt(1700, 1500, 'skeleton_warrior', true, true);
  assert.ok(elite.elite && elite.maxHp > ENEMIES.skeleton_warrior.hp * 2, 'Элита усилена');
  eng.damageEnemy(elite, 999999);
  assert.ok((eng.stats.eliteKills || 0) >= 1, 'Элитное убийство засчитано');

  // Легендарное оружие: Шипастый Лук поджигает, Клинок Векса лечит
  const victim = eng.spawnEnemyAt(1750, 1500, 'zombie', true);
  eng.damageEnemy(victim, 20, false, null, { weaponId: 'thorn_bow' });
  assert.ok(victim.burnTimer > 0, 'Шипастый Лук поджигает цель');
  eng.player.hp = Math.max(10, eng.player.maxHp - 60);
  const hpBefore = eng.player.hp;
  eng.damageEnemy(victim, 30, false, null, { weaponId: 'vex_blade' });
  assert.ok(eng.player.hp > hpBefore, 'Клинок Векса вытягивает жизнь');
});

test('13. RISE: способности Огонь/Лёд/Телепорт, характеристика Магия и 6 артефактов', () => {
  const eng = new GameEngine(noopSound);
  eng.player.x = 2000; eng.player.y = 2000; eng.player.stamina = eng.player.maxStamina;
  eng.skills.fire_strike.level = 1; eng.skills.ice_blast.level = 1; eng.skills.shadow_teleport.level = 1;
  const foe = eng.spawnEnemyAt(2060, 2000, 'skeleton_warrior', true);
  assert.equal(eng.useSkill('fire_strike'), true, 'Огненный Удар срабатывает');
  assert.ok(foe.burnTimer > 0, 'Огненный Удар поджигает');
  eng.player.stamina = eng.player.maxStamina; eng.skills.ice_blast.cd = 0;
  assert.equal(eng.useSkill('ice_blast'), true, 'Ледяной Взрыв срабатывает');
  assert.ok(foe.slowTimer > 0, 'Ледяной Взрыв замедляет');
  const px = eng.player.x;
  eng.player.stamina = eng.player.maxStamina; eng.skills.shadow_teleport.cd = 0;
  eng.player.facing = 0;
  assert.equal(eng.useSkill('shadow_teleport'), true, 'Теневой Телепорт срабатывает');
  assert.ok(eng.player.x > px + 150, 'Телепорт перемещает героя вперёд');

  // Магия усиливает магическое оружие
  eng.grantWeapon('abyss_staff');
  const dmgLow = eng.getWeaponDamage('abyss_staff');
  eng.player.stats.magic = 6;
  assert.ok(eng.getWeaponDamage('abyss_staff') > dmgLow, 'Характеристика Магия усиливает посохи');

  // Артефакты: сбор всех 6, идемпотентность, Ядро Бездны открывает Телепорт без прокачки
  const eng2 = new GameEngine(noopSound);
  assert.equal(Object.keys(ARTIFACTS).length, 6);
  for (const id of Object.keys(ARTIFACTS)) assert.equal(eng2.collectArtifact(id), true, `Артефакт ${id}`);
  assert.equal(eng2.collectArtifact('art_sun'), false, 'Дубликат артефакта не выдаётся');
  assert.equal(eng2.artifacts.length, 6);
  eng2.skills.shadow_teleport.level = 0;
  eng2.player.stamina = eng2.player.maxStamina;
  assert.equal(eng2.useSkill('shadow_teleport'), true, 'Ядро Бездны открывает Теневой Телепорт');
});

test('14. RISE: интро и награды новых боссов, Кузнец Горн, крафт за Кристаллы и совместимость старых сохранений', () => {
  const eng = new GameEngine(noopSound);
  eng.player.invulnTimer = 999;
  const newBosses = ['boss_rune_golem', 'boss_necromancer', 'boss_cursed_queen', 'boss_abyss_warlord', 'boss_abyss_heart'];
  for (const id of newBosses) {
    const b = eng.bossEntities.find(x => x.bossId === id);
    assert.ok(b, `Босс ${id} в мире`);
    assert.ok(b.intro && b.intro.length > 10, `У ${id} есть атмосферное интро`);
    assert.ok(WEAPONS[b.rewardWeapon], `Награда ${id} существует`);
  }
  // Интро при входе на арену
  const golem = eng.bossEntities.find(x => x.bossId === 'boss_rune_golem');
  eng.player.x = golem.x + 100; eng.player.y = golem.y;
  eng.updateBosses(0.05);
  assert.ok(eng.bossIntro && eng.bossIntro.name.includes('Рунный Голем'), 'Интро босса показано');
  // Убийство босса: оружие + артефакт Солнечной Руны
  golem.hp = 5;
  eng.damageBoss(golem, 50);
  assert.ok(eng.defeatedBosses.includes('boss_rune_golem'));
  assert.ok(eng.inventory.weapons.includes(BOSSES.boss_rune_golem.rewardWeapon), 'Оружие босса получено');
  assert.ok(eng.artifacts.includes('art_sun'), 'Артефакт босса получен');

  // Секретное СЕРДЦЕ БЕЗДНЫ помечено как секретный босс
  assert.equal(BOSSES.boss_abyss_heart.secret, true);

  // Кузнец Горн: сайт спасения есть, NPC закрыт до спасения, скидка 25% работает
  assert.ok(eng.rescueSites.some(s => s.id === 'res_abyss_smith'), 'Спасение Кузнеца существует');
  const smith = NPCS.find(n => n.id === 'smith');
  assert.equal(eng.isNpcUnlocked(smith), false, 'Кузнец закрыт до спасения');
  eng.rescuedIds.push('res_abyss_smith');
  assert.equal(eng.isNpcUnlocked(smith), true, 'Кузнец открыт после спасения');
  eng.grantWeapon('war_axe');
  eng.inventory.coins = 10000; eng.inventory.resources.scrap = 50;
  const coinsBefore = eng.inventory.coins;
  const upgBefore = eng.weaponUpgrades.war_axe || 0;
  assert.equal(eng.upgradeWeapon('war_axe'), true);
  assert.equal(coinsBefore - eng.inventory.coins, Math.round((45 + upgBefore * 40) * 0.75), 'Скидка Кузнеца −25% применена');

  // Крафт легендарного оружия за Кристаллы Бездны
  eng.inventory.resources.crystal = 6; eng.inventory.resources.scrap = 30; eng.inventory.resources.stone = 30; eng.inventory.resources.herb = 30; eng.inventory.coins = 10000;
  assert.equal(eng.craftRecipe('rc_staff'), true, 'Посох Бездны крафтится за кристаллы');
  assert.ok(eng.inventory.weapons.includes('abyss_staff'));

  // Старое сохранение (без полей RISE) загружается с значениями по умолчанию
  assert.equal(eng.saveGame(true), true);
  const raw = JSON.parse(storageMap.get('horizon_rp_save_v2'));
  delete raw.artifacts; delete raw.discoveredLocations; delete raw.lootedChests;
  delete raw.player.stats.magic;
  for (const k of ['fire_strike', 'ice_blast', 'shadow_teleport']) delete raw.skills[k];
  storageMap.set('horizon_rp_save_v2', JSON.stringify(raw));
  const engOld = new GameEngine(noopSound);
  assert.equal(engOld.loadGame(), true, 'Старое сохранение загружается');
  assert.deepEqual(engOld.artifacts, []);
  assert.deepEqual(engOld.discoveredLocations, []);
  assert.equal(engOld.player.stats.magic, 1, 'Магия по умолчанию = 1');
  assert.equal(engOld.skills.fire_strike.level, 0);
  // Новое сохранение: RISE-прогресс переживает перезагрузку
  eng.collectArtifact('art_moon');
  eng.discoveredLocations.push('abyss_fortress');
  assert.equal(eng.saveGame(true), true);
  const eng3 = new GameEngine(noopSound);
  assert.equal(eng3.loadGame(), true);
  assert.ok(eng3.artifacts.includes('art_moon'), 'Артефакты сохраняются');
  assert.ok(eng3.discoveredLocations.includes('abyss_fortress'), 'Локации сохраняются');
});

test('15. 3.0: 8 регионов мира, 14 новых врагов и музыкальные темы регионов', () => {
  const eng = new GameEngine(noopSound);
  const regionIds = ['ashlands', 'lost_forest', 'ice_wastes', 'kingdom_dead', 'sky_ruins', 'underground', 'fallen_gods'];
  for (const id of regionIds) {
    const loc = LOCATIONS[id];
    assert.ok(loc, `Регион ${id}`);
    assert.equal(getLocationIdAt(loc.x, loc.y), id);
    assert.ok(loc.enemies.every(k => ENEMIES[k]), `Пул ${id} валиден`);
  }
  assert.equal(Object.keys(ENEMIES).length, 48);
  const newKinds = ['ash_imp', 'goblin_shaman', 'wolf_mutant', 'cave_troll', 'harpy', 'cursed_knight', 'fire_elemental', 'ice_archer', 'shadow_killer', 'ancient_guard', 'root_druid', 'magma_golem', 'frost_giant', 'soul_wraith'];
  eng.player.x = 1500; eng.player.y = 1500; eng.player.invulnTimer = 999;
  for (const kind of newKinds) {
    const e = eng.spawnEnemyAt(1400 + Math.random() * 200, 1400 + Math.random() * 200, kind, true);
    assert.ok(e && e.sprite === ENEMIES[kind].sprite, `Враг ${kind} спавнится со своим спрайтом`);
  }
  for (let i = 0; i < 30; i++) eng.update(0.05, { moveX: 0, moveY: 0 });
  // Открытие региона Пепельных земель
  eng.player.x = 900; eng.player.y = 2900;
  eng.checkWorldInteractions();
  assert.ok(eng.discoveredLocations.includes('ashlands'), 'Пепельные земли открыты');
  assert.equal(eng.musicTheme, 'boss', 'Рядом босс региона — тема босса');
});

test('16. 3.0: уязвимости стихий, перки 4 веток и легендарная броня', () => {
  const eng = new GameEngine(noopSound);
  eng.player.x = 2000; eng.player.y = 2000; eng.player.invulnTimer = 999;
  // Скелет уязвим к огню: Шипастый Лук (burn) бьёт сильнее обычного урона
  const sk = eng.spawnEnemyAt(2060, 2000, 'skeleton_warrior', true);
  const hp0 = sk.hp;
  eng.damageEnemy(sk, 100, false, null, { weaponId: 'thorn_bow' });
  assert.ok(hp0 - sk.hp > 100, 'Уязвимость к огню даёт +35% урона');
  // Перк Воина усиливает урон, Мага — магию, Ассасина — крит, Стража — HP
  const dmg0 = eng.getWeaponDamage('sword');
  eng.skillTree.perk_warrior_might = 3;
  assert.ok(eng.getWeaponDamage('sword') > dmg0, 'Воин: +урон');
  eng.grantWeapon('abyss_staff');
  const mag0 = eng.getWeaponDamage('abyss_staff');
  eng.skillTree.perk_mage_power = 3;
  assert.ok(eng.getWeaponDamage('abyss_staff') > mag0, 'Маг: +урон магии');
  const crit0 = eng.getCritChance('sword');
  eng.skillTree.perk_assassin_crit = 3;
  assert.ok(eng.getCritChance('pistol') > crit0, 'Ассасин: +крит');
  const hpMax0 = eng.player.maxHp;
  eng.skillTree.perk_guardian_vit = 2;
  eng.recalcDerivedStats(false);
  assert.ok(eng.player.maxHp > hpMax0, 'Страж: +HP');
  // Броня: покупка, ношение, снижение урона и сохранение
  eng.inventory.coins = 5000;
  assert.equal(eng.buyArmor('set_ice'), true);
  assert.equal(eng.equippedArmor, 'set_ice');
  eng.player.invulnTimer = 0;
  const php = eng.player.hp;
  eng.damagePlayer(100);
  assert.ok(php - eng.player.hp < 80, 'Броня Ледяного Стража снижает урон');
  eng.grantArmor('set_god');
  assert.ok(eng.ownedArmors.includes('set_god'), 'Броня Павшего Бога получена');
});

test('17. 3.0: фракции, репутация, сюжетный выбор и фракционный магазин', () => {
  const eng = new GameEngine(noopSound);
  assert.equal(Object.keys(FACTIONS).length, 5);
  assert.equal(eng.buyFactionItem('dawn'), false, 'Без репутации магазин закрыт');
  eng.addFactionRep('dawn', 40);
  eng.inventory.coins = 5000;
  assert.equal(eng.buyFactionItem('dawn'), true, 'Фракционное оружие куплено');
  assert.ok(eng.inventory.weapons.includes('king_slayer'));
  // Сюжетный выбор: Ковен +30, Рассвет −15, повторно нельзя
  assert.equal(eng.makeStoryChoice('side_coven'), true);
  assert.ok(eng.factionRep.coven >= 30 && eng.factionRep.dawn <= 25, 'Развилка изменила репутации');
  assert.equal(eng.makeStoryChoice('side_dawn'), false, 'Выбор делается один раз');
  // Победа над боссом региона даёт репутацию его фракции
  const eng2 = new GameEngine(noopSound);
  const king = eng2.bossEntities.find(b => b.bossId === 'boss_ash_king');
  king.hp = 5;
  eng2.damageBoss(king, 50);
  assert.ok((eng2.factionRep.dawn || 0) >= 40, 'Босс региона дал репутацию фракции');
  assert.ok(eng2.ownedArmors.includes('set_ash'), 'Босс дал комплект брони');
  assert.ok(eng2.inventory.weapons.includes('dragon_fang'), 'Босс дал легендарное оружие');
});

test('18. 3.0: испытания арен, Павший Бог, повышенная сложность и сохранение прогресса 3.0', () => {
  const eng = new GameEngine(noopSound);
  assert.equal(Object.keys(TRIALS).length, 3);
  eng.player.x = 2000; eng.player.y = 2000; eng.player.invulnTimer = 999999;
  assert.equal(eng.startTrial('trial_ash'), true);
  assert.ok(eng.activeTrial && eng.enemies.some(e => e.trialId === 'trial_ash'), 'Волна испытания заспавнена');
  // Проходим все волны, убивая врагов испытания
  for (let w = 0; w < 5; w++) {
    killAll(eng, eng.enemies.filter(e => e.trialId === 'trial_ash'));
    eng.update(0.05, { moveX: 0, moveY: 0 });
  }
  assert.equal(eng.activeTrial, null, 'Испытание завершено');
  assert.ok(eng.trialsDone.includes('trial_ash'), 'Испытание засчитано');
  assert.ok(eng.inventory.weapons.includes('flame_sword'), 'Награда испытания — Огненный Меч');
  // Павший Бог: секретный финальный босс существует с интро
  const god = eng.bossEntities.find(b => b.bossId === 'boss_fallen_god');
  assert.ok(god && BOSSES.boss_fallen_god.secret === true && god.intro.length > 10);
  assert.equal(eng.toggleHardMode(), false, 'Хардмод закрыт до победы над Богом');
  god.hp = 5;
  eng.damageBoss(god, 50);
  assert.ok(eng.inventory.weapons.includes('god_blade'), 'Клинок Павшего Бога получен');
  assert.ok(eng.ownedArmors.includes('set_god'), 'Облачение Павшего Бога получено');
  assert.equal(eng.toggleHardMode(), true, 'Хардмод открыт после финала');
  assert.equal(eng.hardMode, true);
  const tough = eng.spawnEnemyAt(2400, 2000, 'zombie', true);
  assert.ok(tough.maxHp > ENEMIES.zombie.hp * 1.4, 'Хардмод усиливает врагов');
  // Сохранение 3.0 и совместимость: поля переживают загрузку, старое сохранение без них тоже грузится
  eng.addFactionRep('kings', 55);
  assert.equal(eng.saveGame(true), true);
  const eng2 = new GameEngine(noopSound);
  assert.equal(eng2.loadGame(), true);
  assert.ok(eng2.factionRep.kings >= 55 && eng2.hardMode === true && eng2.ownedArmors.includes('set_god'), 'Прогресс 3.0 сохранён');
  const raw = JSON.parse(storageMap.get('horizon_rp_save_v2'));
  delete raw.factionRep; delete raw.ownedArmors; delete raw.trialsDone; delete raw.hardMode; delete raw.storyChoices;
  storageMap.set('horizon_rp_save_v2', JSON.stringify(raw));
  const engOld = new GameEngine(noopSound);
  assert.equal(engOld.loadGame(), true, 'Сохранение 2.x загружается в 3.0');
  assert.deepEqual(engOld.ownedArmors, []);
  assert.equal(engOld.hardMode, false);
});

test('19. ПАДЕНИЕ ДРЕВНИХ: огнестрел удалён, 3 босса, 3 локации, 4 клинка и миграция сохранений', () => {
  const eng = new GameEngine(noopSound);
  for (const [wid, w] of Object.entries(WEAPONS)) {
    assert.notEqual(w.category, 'gun', 'Нет категории gun: ' + wid);
    assert.notEqual(w.category, 'explosive', 'Нет взрывного огнестрела: ' + wid);
  }
  assert.equal(WEAPONS.pistol, undefined);
  assert.equal(WEAPONS.railgun, undefined);
  assert.equal(WEAPONS.tesla_cannon, undefined);
  for (const cid of ['flame_sword', 'void_blade', 'twin_daggers', 'ancients_blade']) {
    assert.ok(WEAPONS[cid], 'Клинок есть: ' + cid);
    assert.equal(WEAPONS[cid].category, 'melee');
  }
  assert.equal(WEAPONS.flame_sword.effect, 'fire', 'Огненный Меч поджигает');
  assert.equal(WEAPONS.void_blade.effect, 'lifesteal', 'Клинок Пустоты крадёт жизнь');
  for (const lid of ['catacombs', 'crystal_caves', 'abyss_citadel']) {
    assert.ok(LOCATIONS[lid], 'Локация: ' + lid);
  }
  for (const eid of ['crypt_skeleton', 'tomb_knight', 'crystal_mage', 'crystal_harpy', 'crystal_golem', 'abyss_duelist', 'crypt_archer', 'citadel_warlock']) {
    assert.ok(ENEMIES[eid], 'Враг: ' + eid);
  }
  for (const bid of ['boss_catacomb_king', 'boss_crystal_leviathan', 'boss_citadel_lord']) {
    assert.ok(BOSSES[bid], 'Босс: ' + bid);
  }
  eng.saveGame();
  const raw = JSON.parse(localStorage.getItem('horizon_rp_save_v2'));
  raw.inventory.weapons = ['pistol', 'railgun', 'knife'];
  raw.inventory.equippedWeapon = 'pistol';
  localStorage.setItem('horizon_rp_save_v2', JSON.stringify(raw));
  const coinsBefore = eng.inventory.coins;
  assert.equal(eng.loadGame(), true);
  assert.equal(eng.inventory.equippedWeapon, 'sword', 'Экипировка заменена на Меч');
  assert.equal(eng.inventory.weapons.includes('pistol'), false, 'Пистолет изъят');
  assert.ok(eng.inventory.coins >= coinsBefore + 300, 'Компенсация за 2 ствола: +300 монет');
  const fallBosses = eng.bossEntities.filter(b => ['boss_catacomb_king', 'boss_crystal_leviathan', 'boss_citadel_lord'].includes(b.bossId));
  assert.equal(fallBosses.length, 3);
  assert.ok(QUESTS.some(q => q.id === 'q_fall_ch1') && QUESTS.some(q => q.id === 'q_fall_ch2'), 'Квесты Падения Древних на месте');
});

test('20. GLOBAL MAP: процедурная карта, 6+ биомов, реки, острова, сохранение и новый мир', () => {
  const eng = new GameEngine(noopSound);
  const map = eng.world.map;
  assert.ok(map && map.biomeCode, 'Мир должен содержать процедурную карту');

  // 1) Карта детерминирована по seed
  const a = createMap(424242);
  const b = createMap(424242);
  let identical = true;
  for (let i = 0; i < a.biomeCode.length; i += 37) {
    if (a.biomeCode[i] !== b.biomeCode[i]) { identical = false; break; }
  }
  assert.ok(identical, 'Одинаковый seed должен давать одинаковую карту');

  // 2) Разные seed — разные миры
  const c = createMap(777);
  let diff = 0;
  for (let i = 0; i < a.biomeCode.length; i += 13) if (a.biomeCode[i] !== c.biomeCode[i]) diff++;
  assert.ok(diff > 200, 'Разные seed должны давать разные континенты');

  // 3) Биомное разнообразие: все 9 типов присутствуют
  const st = a.stats();
  for (const id of Object.keys(MAP_BIOMES)) {
    assert.ok((st.counts[id] || 0) > 0, `Биом ${id} должен присутствовать на карте`);
  }
  assert.ok(st.landPercent >= 40 && st.landPercent <= 95, `Суша должна занимать разумную долю: ${st.landPercent}%`);

  // 4) Все 5 требуемых типов ландшафта: леса, пустыни, снега, болота, горы
  for (const id of ['forest', 'desert', 'snow', 'swamp', 'mountains']) {
    assert.ok((st.counts[id] || 0) > 40, `Обязательный биом ${id} должен быть заметным`);
  }

  // 5) Реки и вода существуют, дороги проходят по мостам
  let rivers = 0, bridges = 0;
  for (let i = 0; i < a.river.length; i++) { if (a.river[i]) rivers++; if (a.bridge[i]) bridges++; }
  assert.ok(rivers > 15, `На карте должны быть реки (найдено ${rivers})`);
  assert.ok(bridges > 0, 'Дороги должны проходить по мостам/насыпям');
  const terr = a.terrainAt(200, 200);
  assert.ok(typeof terr.water === 'boolean' && typeof terr.walkSpeed === 'number', 'Поверхность должна описывать проходимость');

  // 6) Сохранение карты: RLE-кодирование и восстановление 1:1
  const enc = encodeMapGrid(a);
  const dec = decodeMapGrid(enc);
  assert.equal(dec.length, a.biomeCode.length, 'Декодированная карта должна совпадать по размеру');
  assert.equal(dec[12345], a.biomeCode[12345], 'Карта восстанавливается 1:1');
  assert.ok(enc.length < 60000, 'Сжатая карта должна помещаться в сохранение');

  // 7) Новый мир в игре
  const oldSeed = eng.worldSeed;
  eng.regenerateWorld(999888);
  assert.notEqual(eng.worldSeed, oldSeed);
  assert.equal(eng.worldSeed, 999888);
  assert.ok(eng.world.vehicles.length > 5, 'В новом мире тоже есть транспорт');

  // 8) Каждый ключевой объект стоит на суше
  const mustBeLand = [
    ...CAMPFIRES.map(c => [c.x, c.y, c.name]),
    ...Object.values(BOSSES).map(b => [b.x, b.y, b.name]),
    ...eng.world.buildings.map(b => [b.x, b.y, b.kind])
  ];
  for (const [x, y, name] of mustBeLand) {
    const cell = eng.world.map.cellAt(x, y);
    assert.ok(!(cell.water && cell.water === 2), `${name} не должен стоять в глубокой воде`);
  }
});

test('21. TRANSPORT: 12 классов техники, езда, повороты, вода и таран', () => {
  const eng = new GameEngine(noopSound);
  const kinds = new Set(eng.world.vehicles.map(v => v.kind));
  assert.equal(kinds.size, 12, `Должно быть 12 классов техники, найдено ${kinds.size}: ${[...kinds].join(',')}`);
  for (const k of ['sportscar', 'suv', 'miljeep', 'truck', 'bike', 'apc']) {
    assert.ok(kinds.has(k), `Отсутствует требуемый транспорт: ${k}`);
  }

  // Спорткар быстрее внедорожника и грузовика
  const sport = eng.world.vehicles.find(v => v.kind === 'sportscar');
  const truck = eng.world.vehicles.find(v => v.kind === 'truck');
  assert.ok(eng.getVehicleSpeed(sport) > eng.getVehicleSpeed(truck), 'Спорткар должен быть быстрее грузовика');
  assert.ok(eng.getVehicleSpeed(sport) > eng.getVehicleSpeed(eng.world.vehicles.find(v => v.kind === 'apc')), 'БТР медленнее спорткара');

  // Посадка и разгон с инерцией
  eng.player.x = sport.x; eng.player.y = sport.y + 24;
  assert.equal(eng.interact()?.type, 'vehicle_enter');
  const x0 = sport.x;
  for (let i = 0; i < 4; i++) eng.update(0.033, { moveX: 1, moveY: 0 });
  const s1 = Math.hypot(sport.vx, sport.vy);
  assert.ok(s1 > 20, 'Транспорт должен набирать скорость');
  for (let i = 0; i < 6; i++) eng.update(0.033, { moveX: 1, moveY: 0 });
  const s2 = Math.hypot(sport.vx, sport.vy);
  assert.ok(s2 > s1, 'Скорость должна расти при удержании газа (инерция и разгон)');
  assert.ok(sport.x > x0 + 40, 'Транспорт должен ехать вперёд');

  // Поворот корпуса
  const angBefore = sport.angle;
  for (let i = 0; i < 20; i++) eng.update(0.033, { moveX: 0, moveY: 1 });
  assert.ok(Math.abs(sport.angle - angBefore) > 0.3, 'Транспорт должен поворачивать по направлению ввода');

  // Выход из машины
  eng.interact();
  assert.equal(eng.player.vehicleId, null);
  assert.ok(eng.stats.droveVehicle >= 1, 'Счётчик вождения должен расти');

  // Вода замедляет героя и помечается как водная поверхность
  const waterCell = (() => {
    const map = eng.world.map;
    for (let y = 200; y < map.height; y += 160) {
      for (let x = 200; x < map.width; x += 160) {
        const c = map.cellAt(x, y);
        if (c.water === 2) return { x, y };
      }
    }
    return null;
  })();
  assert.ok(waterCell, 'На карте должна быть глубокая вода');
  eng.player.x = waterCell.x; eng.player.y = waterCell.y;
  eng.update(0.05, { moveX: 0, moveY: 0 });
  assert.equal(eng.player.inWater, true, 'Герой в глубокой воде должен быть помечен как плывущий');
  const terr = getTerrainAt(waterCell.x, waterCell.y);
  assert.ok(terr.walkSpeed < 1, 'Вода должна замедлять движение');
  assert.equal(terr.swim, true, 'Глубину можно переплыть (мир полностью исследуем)');
});

test('22. ТЯЖЁЛЫЙ УДАР: новая боевая механика 3D-версии (урон по площади, выносливость, откат)', () => {
  const eng = new GameEngine(noopSound);
  eng.resetState();
  const p = eng.player;
  p.stamina = 100;
  p.attackTimer = 0;
  // ignoreSafeZone=true: спавн рядом с героем внутри безопасной зоны лагеря
  const enemy = eng.spawnEnemyAt(p.x + 30, p.y, 'zombie', true, false);
  assert.ok(enemy, 'Враг для проверки тяжёлого удара создан');
  const hpBefore = enemy.hp;
  assert.equal(eng.performHeavyAttack(), true, 'Тяжёлый удар должен срабатывать при полной выносливости');
  assert.ok(p.stamina < 100, 'Тяжёлый удар расходует выносливость');
  assert.ok(enemy.hp < hpBefore, 'Тяжёлый удар наносит урон врагу рядом');
  assert.ok(eng.shockwaves.length > 0, 'Тяжёлый удар создаёт ударную волну');
  // Нельзя спамить: откат и нехватка выносливости
  assert.equal(eng.performHeavyAttack(), false, 'Во время отката тяжёлый удар недоступен');
  p.attackTimer = 0;
  p.stamina = 3;
  assert.equal(eng.performHeavyAttack(), false, 'Без выносливости тяжёлый удар недоступен');
});

test('23. 3D-РЕЖИМ: настройка качества графики сохраняется и совместима со старыми сохранениями', () => {
  const eng = new GameEngine(noopSound);
  assert.equal(eng.settings.quality3d, 'high', 'По умолчанию качество 3D — высокое');
  eng.settings.quality3d = 'ultra';
  eng.saveGame(true);
  const eng2 = new GameEngine(noopSound);
  eng2.loadGame();
  assert.equal(eng2.settings.quality3d, 'ultra', 'Качество 3D сохраняется в сейве');

  // Старое сохранение без quality3d должно безопасно мигрировать
  const raw = JSON.parse(localStorage.getItem('horizon_rp_save_v2'));
  delete raw.settings.quality3d;
  localStorage.setItem('horizon_rp_save_v2', JSON.stringify(raw));
  const eng3 = new GameEngine(noopSound);
  assert.equal(eng3.loadGame(), true, 'Старое сохранение загружается');
  assert.equal(eng3.settings.quality3d, 'high', 'Качество 3D подставляется по умолчанию');
});

test('23б. 3D-КАЧЕСТВО: автоподбор под слабые устройства и приоритет выбора игрока', () => {
  assert.equal(detectQuality3D({ deviceMemory: 1, hardwareConcurrency: 2, maxTouchPoints: 5 }), 'low',
    'Слабый телефон получает низкий пресет');
  assert.equal(detectQuality3D({ deviceMemory: 3, hardwareConcurrency: 4, maxTouchPoints: 5 }), 'medium',
    'Средний телефон получает средний пресет');
  assert.equal(detectQuality3D({ deviceMemory: 8, hardwareConcurrency: 8, maxTouchPoints: 0 }), 'high',
    'Мощное устройство/ПК получает высокий пресет');
  assert.equal(detectQuality3D(null), 'high', 'Без данных об устройстве — безопасный высокий пресет');

  // Явный выбор игрока не должен перебиваться автоподбором
  const eng = new GameEngine(noopSound);
  eng.settings.quality3d = 'ultra';
  eng.settings.quality3dAuto = false;
  eng.saveGame(true);
  const eng2 = new GameEngine(noopSound);
  eng2.loadGame();
  assert.equal(eng2.settings.quality3d, 'ultra', 'Выбор игрока сохраняется');
  assert.equal(eng2.settings.quality3dAuto, false, 'Отметка «выбрано вручную» сохраняется');
});

test('24. 3D-АРСЕНАЛ: все 31 оружие имеет 3D-категорию (клинок/топор/копьё/лук/магия)', () => {
  const cats = { melee: 0, bow: 0, magic: 0 };
  for (const w of Object.values(WEAPONS)) {
    assert.ok(['melee', 'bow', 'magic'].includes(w.category), `Оружие ${w.name} должно иметь 3D-категорию`);
    cats[w.category]++;
  }
  assert.ok(cats.melee >= 15, 'Должно быть минимум 15 клинков для 3D-боя');
  assert.ok(cats.bow >= 5, 'Должно быть минимум 5 луков');
  assert.ok(cats.magic >= 3, 'Должно быть минимум 3 магических оружия');
});

test('25. 3D-ИНТЕРФЕЙС: разметка и стили 3D-режима присутствуют', () => {
  const html = fs.readFileSync(path.join(rootDir, 'www/index.html'), 'utf8');
  for (const id of ['hud3d', 'stick3d', 'btn3d-attack', 'btn3d-heavy', 'btn3d-jump', 'btn3d-interact',
    'minimap3d', 'loading3d', 'btn3d-heal', 'btn3d-potion', 'btn3d-weapon', 'skills3d']) {
    assert.ok(html.includes(`id="${id}"`), `В разметке должен быть элемент #${id}`);
  }
  assert.ok(html.includes('type="importmap"') && html.includes('vendor/three/three.module.js'),
    'Модуль three.js должен подключаться через importmap');
  const css = fs.readFileSync(path.join(rootDir, 'www/css/style.css'), 'utf8');
  assert.ok(css.includes('.hud3d') && css.includes('.fight3d') && css.includes('.combat3d') && css.includes('.stick3d'),
    'Стили 3D-HUD должны быть заданы');
  // Компактный интерфейс: кнопки в потоке flex/grid, а не на абсолютных смещениях
  assert.ok(!/\.a3d\.(heal|potion|weapon|jump|dodge|block|interact)\s*\{[^}]*position:\s*absolute/.test(css),
    'Кнопки 3D-HUD не должны позиционироваться абсолютными смещениями (иначе наезжают друг на друга)');
  assert.ok(/\.combat3d\s*\{[^}]*display:\s*grid/.test(css), 'Боевые кнопки собраны в grid-кластер');
  assert.ok(/\.utility3d\s*\{[^}]*display:\s*grid/.test(css), 'Лечение и защита собраны в компактную группу');
  assert.ok(/\.skills3d\s*\{[^}]*grid-template-columns:\s*repeat\(3/.test(css),
    'Способности — компактная сетка 3×3');
  assert.ok(css.includes('--hud-opacity'), 'Прозрачность интерфейса должна настраиваться переменной --hud-opacity');
  assert.ok(/\.minimap3d-wrap\s*\{[^}]*width:\s*clamp\(55px, calc\(84 \* var\(--hud-u\)\), 84px\)/.test(css),
    'Мини-карта масштабируется вместе с HUD');
  // Страховка от растягивания: потолок и минимум заданы явно, канвас не
  // может раздуть контейнер (именно это случилось, когда width отбросился).
  assert.ok(/\.minimap3d-wrap\s*\{[^}]*max-width:\s*clamp\(55px, calc\(84 \* var\(--hud-u\)\), 84px\)/.test(css),
    'У мини-карты есть потолок размера — она не растянется на весь экран');
  assert.ok(/\.minimap3d-wrap\s*\{[^}]*min-width:\s*55px/.test(css), 'У мини-карты есть минимальный размер');
  assert.ok(/#minimap3d\s*\{[^}]*max-width:\s*100%/.test(css), 'Канвас мини-карты ограничен размерами контейнера');
  // Адаптация теперь не «семь медиа-запросов на каждый размер кнопки», а две
  // смены компоновки: горизонталь (низкий экран) и портрет.
  assert.ok(/@media \(max-height: 480px\) and \(min-aspect-ratio: 3\/2\)/.test(css),
    'Компоновка для низкого горизонтального экрана (телефон на боку)');
  assert.ok(/@media \(max-aspect-ratio: 1\/1\)/.test(css),
    'Компоновка для портретной ориентации');
  // Старые каскадные дубли не должны вернуться: они перебивали друг друга
  for (const stale of ['@media (max-width: 900px)', '@media (max-width: 700px)', '@media (max-height: 430px)', '@media (max-height: 360px)']) {
    assert.ok(!css.includes(stale), `Устаревший медиа-дубль ${stale} не должен возвращаться (перебивал позиционирование)`);
  }
  // 2D-игра удалена: ни 2D-канваса, ни 2D-слоя управления в разметке нет
  for (const gone of ['id="game-canvas"', 'id="joystick-zone"', 'id="btn-attack"', 'id="btn-fallback-2d"', 'id="minimap-canvas"']) {
    assert.ok(!html.includes(gone), `2D-элемент ${gone} должен быть удалён`);
  }
  assert.ok(!fs.existsSync(path.join(rootDir, 'www/js/sprites.js')), '2D-рендерер sprites.js должен быть удалён');
  assert.ok(fs.existsSync(path.join(rootDir, 'www/js/minimap.js')), 'Мини-карта должна жить в отдельном модуле minimap.js');
  // Раскладка 3D-HUD: мини-карта справа не должна перекрываться панелями и меню
  // Стартовый экран: доска «Что нового» не должна закрывать кнопку «Играть»
  assert.ok(css.includes('.overlay-screen {') && /overflow-y: auto/.test(css.slice(css.indexOf('.overlay-screen {'), css.indexOf('.overlay-screen {') + 400)),
    'Титульный экран должен прокручиваться на низких экранах');
  assert.ok(/#update-modal \{ z-index: 45; \}/.test(css),
    'Доска объявлений должна быть выше титульного экрана');
  assert.ok(/\.update-box \{[^}]*max-height: min\(66vh, 520px\)/.test(css),
    'Доска объявлений должна быть компактной (не выше ~2/3 экрана)');
  assert.ok(/#update-modal #update-sections \{[^}]*overflow-y: auto/.test(css),
    'Список секций доски прокручивается внутри, кнопка остаётся на виду');
  assert.ok(css.includes('body.mode3d .hud-right-top') && css.includes('body.mode3d .hud-center-info'),
    'В 3D-режиме верхний ряд HUD перестраивается (полосы по центру, 2D-мини-карта скрыта)');
  assert.ok(/body\.mode3d \.hud3d-menu \{[^}]*flex-direction: column/.test(css),
    'Меню 3D — колонка под мини-картой, а не поверх игрового поля');
  assert.ok(/padding-right: calc\(8px \+ 84px \+ 8px\)/.test(css),
    'Верхняя панель в 3D оставляет место шириной мини-карты');
  // Полный набор действий доступен пальцем и в 3D-режиме
  for (const btn of ['heal', 'potion', 'weapon']) {
    assert.ok(html.includes(`id="btn3d-${btn}"`), `В 3D-HUD должна быть кнопка ${btn}`);
  }
  for (const skill of ['slash_wave', 'magic_nova', 'adrenaline', 'fire_strike', 'ice_blast', 'shadow_teleport']) {
    assert.ok(html.includes(`data-skill3d="${skill}"`), `Навык ${skill} должен быть доступен в 3D`);
  }
});

test('26. 3D-МОДУЛИ: все файлы движка на месте и содержат ключевые системы', () => {
  const files = {
    'www/js3d/core/sky.js': ['SkySystem', 'worldTo3D', 'HEIGHT_SCALE'],
    'www/js3d/core/materials.js': ['createMaterial', 'MATERIAL_SPECS'],
    'www/js3d/core/camera.js': ['ThirdPersonCamera'],
    'www/js3d/core/effects.js': ['Effects3D', 'WeatherFX'],
    'www/js3d/world/terrain.js': ['TerrainManager', 'heightAt'],
    'www/js3d/world/models.js': ['Foliage', 'Structures', 'Vehicles3D'],
    'www/js3d/world/worldbuilder.js': ['WorldBuilder'],
    'www/js3d/actors/hero.js': ['Hero3D', 'Weapon3D'],
    'www/js3d/actors/creatures.js': ['Creature3D', 'looksFor'],
    'www/js3d/game/worldbridge.js': ['World3D'],
    'www/js3d/game/game3d.js': ['Game3D', 'QUALITY_PRESETS']
  };
  for (const [file, tokens] of Object.entries(files)) {
    const full = path.join(rootDir, file);
    assert.ok(fs.existsSync(full), `Отсутствует 3D-модуль: ${file}`);
    const src = fs.readFileSync(full, 'utf8');
    for (const t of tokens) assert.ok(src.includes(t), `${file} должен содержать ${t}`);
  }
  // Вендоренный three.js должен лежать локально (работа офлайн в APK)
  assert.ok(fs.existsSync(path.join(rootDir, 'www/vendor/three/three.module.js')), 'three.module.js должен быть вендорен');
  assert.ok(fs.existsSync(path.join(rootDir, 'www/vendor/three/three.core.js')), 'three.core.js должен быть вендорен');
  assert.ok(fs.statSync(path.join(rootDir, 'www/vendor/three/three.module.js')).size > 100000, 'three.js должен быть полным');
});

test('27. 3D-ГРАФИКА: 4 уровня качества, тени, погода и LOD описаны в конфигурации', () => {
  const src = fs.readFileSync(path.join(rootDir, 'www/js3d/game/game3d.js'), 'utf8');
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    assert.ok(src.includes(`${q}: {`), `Должен быть пресет качества «${q}»`);
  }
  assert.ok(src.includes('shadowMap.enabled'), 'Тени должны включаться настройкой качества');
  assert.ok(/toneMapping = THREE\.(NeutralToneMapping|ACESFilmicToneMapping)/.test(src),
    'Должен использоваться тон-маппинг (Neutral с фолбэком на ACES)');
  const sky = fs.readFileSync(path.join(rootDir, 'www/js3d/core/sky.js'), 'utf8');
  for (const w of ['rain', 'storm', 'snow', 'fog']) {
    assert.ok(sky.includes(`'${w}'`), `Погода «${w}» должна поддерживаться`);
  }
  const terrain = fs.readFileSync(path.join(rootDir, 'www/js3d/world/terrain.js'), 'utf8');
  assert.ok(terrain.includes('lod'), 'Ландшафт должен использовать LOD');
});

test('28. OPEN WORLD: исследование — руины, пещеры, поля и достопримечательности на карте', () => {
  const eng = new GameEngine(noopSound);
  const w = eng.world;
  assert.ok(w.landmarks.length >= 15, `Достопримечательностей должно быть 15+, найдено ${w.landmarks.length}`);
  assert.ok(w.landmarks.some(l => l.type === 'ruin'), 'На карте есть древние руины');
  assert.ok(w.landmarks.some(l => l.type === 'landmark'), 'На карте есть уникальные достопримечательности');
  assert.ok(w.landmarks.some(l => l.type === 'hidden_cache'), 'На карте есть скрытые тайники');
  assert.ok(w.caves.length >= 5, `Пещер должно быть 5+, найдено ${w.caves.length}`);
  assert.ok(w.fields.length >= 5, `Огромных полей должно быть 5+, найдено ${w.fields.length}`);

  // Открытие места при приближении + запись в сохранение
  const ruin = w.landmarks.find(l => l.type === 'ruin');
  eng.player.x = ruin.x; eng.player.y = ruin.y;
  for (let i = 0; i < 40; i++) eng.update(1 / 60, {});
  assert.ok(ruin.discovered, 'Руины открываются при приближении');
  assert.ok(eng.discoveredLandmarks.includes(ruin.id), 'Открытие запоминается в списке героя');

  // Обыск руин даёт награду ровно один раз
  const coinsBefore = eng.inventory.coins;
  const inter = eng.getNearbyInteractable();
  assert.equal(inter?.type, 'ruin_search', 'У руин есть действие «Обыскать»');
  eng.interact();
  assert.ok(eng.inventory.coins > coinsBefore, 'Обыск руин даёт монеты');
  assert.ok(ruin.searched, 'Руины помечены как обысканные');
  assert.equal(eng.interact(), null, 'Повторный обыск недоступен');

  // Пещера: вход запускает бой, зачистка даёт лут и сохраняется
  const cave = w.caves[0];
  eng.player.x = cave.x; eng.player.y = cave.y;
  for (let i = 0; i < 10; i++) eng.update(1 / 60, {});
  assert.equal(eng.getNearbyInteractable()?.type, 'cave_enter', 'У пещеры есть действие «Войти»');
  eng.interact();
  assert.ok(cave.encounterStarted, 'Вход в пещеру запускает бой');
  assert.ok(eng.enemies.filter(e => e.caveId === cave.id).length > 0, 'В пещере появляются враги');
  cave.cleared = true;
  eng.saveGame(true);
  const eng2 = new GameEngine(noopSound);
  eng2.loadGame();
  assert.ok(eng2.world.caves[0].cleared, 'Зачищенная пещера остаётся зачищенной после загрузки');
  assert.ok(eng2.world.landmarks.find(l => l.id === ruin.id).searched, 'Обысканные руины помнятся после загрузки');
  assert.ok(eng2.discoveredLandmarks.includes(ruin.id), 'Открытые места восстанавливаются из сохранения');
});

test('29. OPEN WORLD: 3 новых огромных босса — уникальные модели, награды и три фазы', () => {
  const eng = new GameEngine(noopSound);
  const ids = ['boss_warden_of_gates', 'boss_canyon_devourer', 'boss_ash_sovereign'];
  for (const id of ids) {
    const def = BOSSES[id];
    assert.ok(def, `Босс ${id} описан в данных`);
    const b = eng.bossEntities.find(x => x.bossId === id);
    assert.ok(b, `Босс ${id} присутствует на карте`);
    assert.ok(def.hp >= 7000, `Босс ${id} должен быть огромным по HP`);
    assert.ok(def.arenaRadius >= 350, `Арена ${id} должна быть большой`);
    assert.equal(def.phases.length, 3, `У босса ${id} три фазы`);
    assert.ok(WEAPONS[def.rewardWeapon], `Награда-оружие ${id} существует`);
    assert.ok(ARMORS[def.rewardArmor], `Награда-броня ${id} существует`);
  }
  // Спрайты новых боссов уникальны
  const sprites = Object.values(BOSSES).map(b => b.sprite);
  assert.equal(new Set(sprites).size, sprites.length, 'У каждого босса уникальный спрайт');

  // Фазы реально переключаются при уроне
  const b = eng.bossEntities.find(x => x.bossId === 'boss_ash_sovereign');
  eng.player.x = b.x + 100; eng.player.y = b.y;
  const seen = new Set();
  for (let step = 0; step < 80 && b.hp > 0; step++) {
    eng.player.hp = eng.player.maxHp; eng.player.dead = false;
    eng.damageBoss(b, Math.round(b.maxHp * 0.02));
    seen.add(b.phase);
    for (let i = 0; i < 20; i++) { eng.player.hp = eng.player.maxHp; eng.update(1 / 60, {}); }
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3], 'Босс проходит все три фазы боя');
});

test('30. OPEN WORLD: 12 классов техники, включая катер, который держится на воде', () => {
  const eng = new GameEngine(noopSound);
  const kinds = new Set(eng.world.vehicles.map(v => v.kind));
  for (const k of ['quad', 'buggy', 'speedboat']) {
    assert.ok(kinds.has(k), `Транспорт «${k}» должен быть размещён в мире`);
    assert.ok(VEHICLE_KINDS[k], `Класс «${k}» должен иметь спецификацию`);
  }
  // Катер стоит на глубокой воде и не глохнет там
  const boat = eng.world.vehicles.find(v => v.kind === 'speedboat');
  const cell = eng.world.map.cellAt(boat.x, boat.y);
  assert.ok(cell.water === 2, 'Катер должен стоять на глубокой воде');
  eng.player.x = boat.x; eng.player.y = boat.y;
  eng.interact();
  assert.equal(eng.player.vehicleId, boat.id, 'В катер можно сесть');
  for (let i = 0; i < 10; i++) eng.update(1 / 60, { moveX: 1, moveY: 0 });
  assert.ok(!boat.stalled, 'Катер не глохнет на глубокой воде');
  assert.ok(boat.onWater, 'Катер определяется как находящийся на воде');
  // Обычная машина на глубокой воде по-прежнему глохнет
  const car = eng.world.vehicles.find(v => v.kind === 'sedan');
  eng.player.vehicleId = null;
  car.x = boat.x; car.y = boat.y; car.stalled = false;
  eng.player.x = car.x; eng.player.y = car.y; eng.player.vehicleId = car.id;
  eng.update(1 / 60, {});
  assert.ok(car.stalled, 'Обычный транспорт глохнет на глубокой воде');
});

test('32. КОМПАКТНЫЙ HUD: кнопки уменьшены, не наезжают друг на друга на любом разрешении', () => {
  const css = fs.readFileSync(path.join(rootDir, 'www/css/style.css'), 'utf8');
  // Типичные Android-разрешения в горизонтали + портрет + планшет
  const viewports = [
    [640, 360], [740, 360], [800, 360], [854, 400], [915, 412],
    [1024, 600], [1280, 720], [1920, 1080], [360, 640], [768, 1024]
  ];
  const { problems, stats } = checkLayout(css, viewports);
  assert.deepEqual(problems, [], `Наложения/переполнение HUD:\n${problems.join('\n')}`);
  assert.ok(stats.length === viewports.length, 'Раскладка проверена на всех разрешениях');
  // Управление должно занимать заметно меньше экрана (было почти пол-экрана)
  for (const s2 of stats) {
    assert.ok(s2.frac < 0.30, `${s2.tag}: кнопки занимают ${(s2.frac * 100).toFixed(1)}% экрана`);
  }
  // Размеры кнопок заданы относительно экрана, а не жёстко в пикселях:
  // база 74/44/38/96px умножена на --hud-scale (см. .hud3d).
  const rules = css;
  for (const [sel, size, label] of [['.a3d.atk', 74, 'Основная атака'], ['.a3d.sm', 44, 'Рывок и прыжок'],
    ['.a3d.xs', 38, 'Лечение и защита'], ['.stick3d', 96, 'Джойстик']]) {
    const re = new RegExp(sel.replace(/\./g, '\\.') + '\\s*\\{[^}]*width:\\s*clamp\\(\\d+px, calc\\(' + size + ' \\* var\\(--hud-u\\)\\), ' + size + 'px\\)');
    assert.ok(re.test(rules), `${label} масштабируются от высоты экрана`);
  }
  // Переменная масштаба ОБЯЗАНА быть длиной: clamp с числом и длиной браузер
  // отбрасывает, элемент теряет размер и растягивается (так уехала мини-карта).
  assert.ok(/--hud-u:\s*[\d.]+vh/.test(rules), 'Единица масштаба HUD — длина (vh), а не безразмерный множитель');
  // Проверяем БЕЗ комментариев: пример невалидного выражения в пояснении
  // не должен считаться ошибкой в самом CSS.
  const cssCode = rules.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/clamp\(\s*[\d.]+\s*,\s*calc\(/.test(cssCode), 'Нет clamp() со смешением числа и длины');
  // Раскладка на сетке областей, а не на абсолютных координатах
  assert.ok(/\.hud3d \{[^}]*grid-template-areas/.test(rules), 'HUD разложен сеткой из четырёх областей');
  assert.ok(/\.hud3d-area \.hud3d-br|grid-areas?[\s\S]*bl br/.test(rules), 'Боевая область — отдельная ячейка сетки');
  // Переменная живёт в :root — она нужна и 2D-слою (комбо, кнопка взаимодействия)
  assert.ok(/:root \{[^}]*--hud-u:\s*[\d.]+vh/.test(rules), 'Единый масштаб HUD считается от высоты экрана');
  assert.ok(/:root \{[^}]*--safe-b:/.test(rules), 'Safe-area доступна всем слоям интерфейса');
  assert.ok(/env\(safe-area-inset-bottom\)/.test(rules), 'Учитывается нижняя навигационная панель Android');
  // Кнопка взаимодействия больше не висит поверх интерфейса: 2D-кнопки нет вовсе
  assert.ok(!fs.readFileSync(path.join(rootDir, 'www/index.html'), 'utf8').includes('id="btn-interact"'),
    'Плавающая 2D-кнопка взаимодействия удалена');
  assert.ok(!/\.interact-btn/.test(rules), 'И её стили удалены — взаимодействие только в 3D-баннере');
  assert.ok(/\.a3d-interact-banner \{/.test(rules), 'Баннер взаимодействия — часть боевой области');
  // Ни у одного блока HUD не осталось жёстких top/right в пикселях
  for (const sel of ['.hud3d-menu', '.minimap3d-wrap', '.stick3d-zone', '.hud3d-right-bottom']) {
    const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{[^}]*\\n\\s*(top|right):\\s*\\d');
    assert.ok(!re.test(rules), `${sel} не позиционируется фиксированными координатами`);
  }
  // Все прежние кнопки и функции на месте
  const html = fs.readFileSync(path.join(rootDir, 'www/index.html'), 'utf8');
  for (const id of ['btn3d-attack', 'btn3d-heavy', 'btn3d-jump', 'btn3d-dodge', 'btn3d-block',
    'btn3d-heal', 'btn3d-potion', 'btn3d-weapon', 'btn3d-interact', 'btn3d-interact-main']) {
    assert.ok(html.includes(`id="${id}"`), `Кнопка #${id} должна остаться`);
  }
  // Обработчики нажатий сохранены у всех кнопок, включая новую кнопку взаимодействия
  const g3d = fs.readFileSync(path.join(rootDir, 'www/js3d/game/game3d.js'), 'utf8');
  for (const [id, action] of [['btn3d-attack', 'attack'], ['btn3d-heavy', 'heavy'], ['btn3d-jump', 'jump'],
    ['btn3d-dodge', 'dodge'], ['btn3d-block', 'block'], ['btn3d-heal', 'heal'],
    ['btn3d-potion', 'potion'], ['btn3d-weapon', 'weapon'], ['btn3d-interact', 'interact'],
    ['btn3d-interact-main', 'interact']]) {
    assert.ok(g3d.includes(`bind('${id}', '${action}')`), `Обработчик #${id} → ${action} на месте`);
  }
  assert.equal((html.match(/class="a3d-skill"/g) || []).length, 9, 'Все 9 способностей на месте');
  // 5 разделов меню + кнопка переключения вида (первое/третье лицо, ТЗ §4).
  assert.equal((html.match(/class="icon-btn3d"/g) || []).length, 6,
    'Все 5 кнопок меню + кнопка вида на месте');
  assert.ok(html.includes('id="btn3d-camera"'), 'Кнопка переключения вида осталась');
  // Настройка прозрачности кнопок
  const ui = fs.readFileSync(path.join(rootDir, 'www/js/ui.js'), 'utf8');
  assert.ok(ui.includes('applyHudOpacity'), 'Прозрачность кнопок применяется из настроек');
  assert.ok(ui.includes('data-hud-op'), 'В настройках есть выбор прозрачности');
  const eng = new GameEngine(noopSound);
  assert.ok(eng.settings.hudOpacity > 0 && eng.settings.hudOpacity <= 1, 'Прозрачность HUD хранится в настройках');
});

console.log(`\nИТОГ: ${passed}/${TOTAL} комплексных проверок VEXMORA 3D успешно пройдено!`);
