// UI-менеджер VEXMORA — БОЛЬШОЕ ОБНОВЛЕНИЕ ИГРЫ (2.0)
// Все иконки оружия и предметов берутся из отдельных прозрачных пиксель-арт PNG

import {
  RARITIES, BIOMES, CAMPFIRES, WEAPONS, WEAPON_MODS, BASE_ROOMS, ITEMS, RESOURCES, RECIPES,
  SKILLS, SKILL_TREE, BOSSES, SECRETS, QUESTS, ACHIEVEMENTS, RESCUE_MISSIONS, MISSION_TEMPLATES,
  UPDATE_ANNOUNCEMENT, LOCATIONS, ARTIFACTS, FACTIONS, ARMORS, TRIALS
} from './data.js';
import { getBiomeIdAt, dist2 } from './world.js';
import { MAP_BIOMES } from './mapgen.js';
import { overlayDensity, sizeCanvasForDpr, cssSizeOf, screenDensity, describeDpi } from './dpi.js';
import { renderMinimap } from './minimap.js';

// Версия анонса: смените строку — доска «Что нового» покажется снова один раз
const ANNOUNCE_SEEN_KEY = 'vexmora_announce_seen_3d_v2';

export class UIManager {
  constructor(engine, minimap) {
    this.engine = engine;
    // Мини-карта: отдельный маленький объект (canvas + контекст + кэш атласа).
    // Раньше это был 2D-рендерер целиком — теперь только карта.
    this.minimap = minimap;
    this.activeTab = 'inventory';
    this.hudTick = 0;
    this.fpsValue = 60;

    this.els = {
      titleScreen: document.getElementById('title-screen'),
      btnContinue: document.getElementById('btn-continue-game'),
      btnNewGame: document.getElementById('btn-new-game'),
      hud: document.getElementById('hud'),
      hudLevel: document.getElementById('hud-level'),
      hudBiome: document.getElementById('hud-biome'),
      hudFps: document.getElementById('hud-fps'),
      barHp: document.getElementById('bar-hp'),
      txtHp: document.getElementById('txt-hp'),
      barStamina: document.getElementById('bar-stamina'),
      barHunger: document.getElementById('bar-hunger'),
      barXp: document.getElementById('bar-xp'),
      hudCoins: document.getElementById('hud-coins'),
      hudAmmo: document.getElementById('hud-ammo'),
      hudKeys: document.getElementById('hud-keys'),
      hudWeaponImg: document.getElementById('hud-weapon-img'),
      hudWeaponName: document.getElementById('hud-weapon-name'),
      hudRescued: document.getElementById('hud-rescued'),
      hudMag: document.getElementById('hud-mag'),
      badgeBase: document.getElementById('badge-base'),
      badgeRescue: document.getElementById('badge-rescue'),
      updateModal: document.getElementById('update-modal'),
      updateTitle: document.getElementById('update-title'),
      updateLead: document.getElementById('update-lead'),
      updateSections: document.getElementById('update-sections'),
      hudMedkits: document.getElementById('hud-medkits'),
      hudGrenades: document.getElementById('hud-grenades'),
      questTracker: document.getElementById('quest-tracker'),
      questTitle: document.getElementById('quest-tracker-title'),
      questGoal: document.getElementById('quest-tracker-goal'),
      bossBanner: document.getElementById('boss-banner'),
      bossName: document.getElementById('boss-banner-name'),
      bossBarFill: document.getElementById('boss-bar-fill'),
      toastStack: document.getElementById('toast-stack'),
      comboBadge: document.getElementById('combo-badge'),
      comboBadge3d: document.getElementById('combo-badge3d'),
      btnInteract: document.getElementById('btn-interact'),
      badgeHero: document.getElementById('badge-hero'),
      cdSkill1: document.getElementById('cd-skill-1'),
      cdSkill2: document.getElementById('cd-skill-2'),
      cdSkill3: document.getElementById('cd-skill-3'),
      cdSkill4: document.getElementById('cd-skill-4'),
      cdSkill5: document.getElementById('cd-skill-5'),
      cdSkill6: document.getElementById('cd-skill-6'),
      modalPanel: document.getElementById('modal-panel'),
      modalBody: document.getElementById('modal-body'),
      btnCloseModal: document.getElementById('btn-close-modal'),
      dialogModal: document.getElementById('dialog-modal'),
      dialogName: document.getElementById('dialog-npc-name'),
      dialogText: document.getElementById('dialog-npc-text'),
      dialogActions: document.getElementById('dialog-actions'),
      deathModal: document.getElementById('death-modal'),
      btnRespawn: document.getElementById('btn-respawn')
    };

    this.bindEvents();
    this.refreshTitleScreen();
    this.renderAnnouncement();
    // Первый показ объявления о 3D-обновлении. Ключ привязан к версии анонса,
    // поэтому после «Понятно» доска больше не всплывает поверх титульного экрана.
    try {
      if (!localStorage.getItem(ANNOUNCE_SEEN_KEY)) {
        // Не блокируем титул на первом кадре: даём интерфейсу отрисоваться
        setTimeout(() => { if (this.isTitleVisible()) this.showAnnouncement(); }, 400);
      }
    } catch { /* приватный режим — просто не показываем автоматически */ }
  }

  renderAnnouncement() {
    if (!this.els.updateTitle) return;
    this.els.updateTitle.textContent = UPDATE_ANNOUNCEMENT.title;
    this.els.updateLead.textContent = UPDATE_ANNOUNCEMENT.lead;
    this.els.updateSections.innerHTML = UPDATE_ANNOUNCEMENT.sections.map(sec => `
      <div class="update-section"><b>${sec.icon} ${sec.heading}</b><p>${sec.text}</p></div>
    `).join('');
  }

  isTitleVisible() {
    return !this.els.titleScreen?.classList.contains('hidden');
  }

  showAnnouncement() {
    this.els.updateModal?.classList.remove('hidden');
  }

  hideAnnouncement() {
    this.els.updateModal?.classList.add('hidden');
    try { localStorage.setItem(ANNOUNCE_SEEN_KEY, '1'); } catch {}
  }

  refreshTitleScreen() {
    if (this.engine.hasSave()) {
      this.els.btnContinue.classList.remove('hidden');
    } else {
      this.els.btnContinue.classList.add('hidden');
    }
  }

  bindEvents() {
    document.querySelectorAll('[data-open-tab]').forEach((btn) => {
      // Кнопки 3D-HUD обрабатываются через InputController (переключение вкладки),
      // иначе открытие и закрытие меню происходили бы одним нажатием.
      if (btn.closest('#hud3d')) return;
      btn.addEventListener('click', () => this.openModal(btn.dataset.openTab));
    });

    document.getElementById('btn-open-map')?.addEventListener('click', () => this.openModal('map'));
    this.els.questTracker?.addEventListener('click', () => this.openModal('quests'));

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.engine.sound.play('ui');
        this.openModal(btn.dataset.tab);
      });
    });

    this.els.btnCloseModal?.addEventListener('click', () => this.closeModal());
    this.els.modalPanel?.addEventListener('click', (e) => {
      if (e.target === this.els.modalPanel) this.closeModal();
    });

    this.els.btnRespawn?.addEventListener('click', () => {
      this.engine.respawnPlayer();
      this.els.deathModal.classList.add('hidden');
    });

    document.getElementById('btn-show-update')?.addEventListener('click', () => this.showAnnouncement());
    document.getElementById('btn-close-update')?.addEventListener('click', () => this.hideAnnouncement());
    // Тап по затемнённому фону закрывает доску объявлений
    this.els.updateModal?.addEventListener('click', (e) => {
      if (e.target === this.els.updateModal) this.hideAnnouncement();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.els.updateModal?.classList.contains('hidden')) this.hideAnnouncement();
    });
  }

  startGame(loadSaved) {
    this.engine.sound.unlock();
    if (loadSaved) {
      const ok = this.engine.loadGame();
      if (!ok) this.engine.resetState();
    } else {
      // GLOBAL MAP: новая игра всегда начинается на свежесгенерированном континенте
      this.engine.regenerateWorld();
      this.engine.resetState();
      this.engine.saveGame(true);
    }
    this.engine.sound.enabled = this.engine.settings.sound;

    this.els.titleScreen.classList.add('hidden');
    this.els.hud.classList.remove('hidden');
    this.applyHudOpacity();
    this.engine.paused = false;
    this.updateHud(true);
  }

  openModal(tab) {
    this.activeTab = tab;
    this.engine.paused = true;
    this.els.modalPanel.classList.remove('hidden');
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    this.renderModalTab();
  }

  closeModal() {
    this.els.modalPanel.classList.add('hidden');
    this.els.dialogModal.classList.add('hidden');
    this.engine.paused = false;
  }

  handleInteractionResult(res) {
    if (!res) return;
    if (res.type === 'open_shop') {
      this.openModal('shop');
      return;
    }
    if (res.type === 'open_base') {
      this.openModal('base');
      return;
    }
    if (res.type === 'npc') {
      const npc = res.target;
      this.engine.paused = true;
      this.els.dialogName.textContent = `${npc.name} · ${npc.role}`;
      this.els.dialogText.textContent = npc.greeting;
      this.els.dialogActions.innerHTML = '';

      const addBtn = (label, cls, fn) => {
        const b = document.createElement('button');
        b.className = `action-btn ${cls}`;
        b.textContent = label;
        b.addEventListener('click', fn);
        this.els.dialogActions.appendChild(b);
      };

      if (npc.action === 'open_shop') {
        addBtn('🏪 Открыть Магазин SHOP', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('shop');
        });
        addBtn('🛠️ Ремесло и Арсенал', '', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('craft');
        });
      } else if (npc.action === 'quest_guide') {
        addBtn('📜 Открыть Квесты и Бункеры', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('quests');
        });
        addBtn('🎯 Взять спецоперацию', 'green', () => {
          const c = this.engine.generateContract();
          this.closeModal();
          if (c) this.updateHud(true);
        });
        addBtn('🗺️ Карта мира', '', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('map');
        });
      } else if (npc.action === 'open_forge') {
        addBtn('⚒️ Кузница: Крафт легендарного оружия', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('craft');
        });
        addBtn('⬆️ Улучшить оружие (скидка Горна −25%)', 'green', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('inventory');
        });
      } else if (npc.action === 'open_engineer') {
        addBtn('🔧 Инженерия и Модификации оружия', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('base');
        });
      } else if (npc.action === 'open_garage') {
        addBtn('🚙 Гараж и усиление транспорта', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('base');
        });
      } else if (npc.action === 'toggle_companion') {
        addBtn(this.engine.companionActive ? '🤝 Отправить напарника на Базу' : '🤝 Взять Сержанта Шрама в рейд!', 'green', () => {
          this.engine.toggleCompanion();
          this.closeModal();
        });
        addBtn('🛡️ Казарма и Склад Базы', 'gold', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('base');
        });
      } else if (npc.action === 'heal_medic') {
        addBtn('💊 Купить медикаменты', 'green', () => {
          this.els.dialogModal.classList.add('hidden');
          this.openModal('shop');
        });
      } else if (npc.action === 'farmer_food') {
        addBtn('🍖 Съесть мясной паёк', 'green', () => {
          this.engine.useConsumable('food');
          this.closeModal();
        });
      }

      addBtn('Закрыть', '', () => this.closeModal());
      this.els.dialogModal.classList.remove('hidden');
    }
  }

  // ── VEXMORA 3D: подключение 3D-рендерера (настройки качества) ──
  attach3D(game3d) {
    this.game3d = game3d;
    const level = this.engine.settings.quality3d || 'high';
    try { game3d.applyQuality(level, false); } catch (err) { console.warn('3D quality', err); }
    // Режим резкости подхватываем при подключении 3D-слоя, иначе выбранный
    // в настройках DPI применялся бы только после перезахода в меню.
    try { game3d.applySharpness?.(this.engine.settings.sharpness || 'auto', false); } catch { /* старый движок */ }
    this.applyHudOpacity();
  }

  // Прозрачность интерфейса: значение 0.3…1.0 хранится в настройках.
  // Меняется только прозрачность кнопок — размеры и раскладка не трогаются.
  // DPI: режим резкости влияет на 3D-слой и на мини-карту.
  applySharpness(mode) {
    const m = ['auto', 'max', 'efficient'].includes(mode) ? mode : 'auto';
    this.engine.settings.sharpness = m;
    try { this.game3d?.applySharpness?.(m, false); } catch { /* 3D выключен */ }
    return m;
  }

  applyHudOpacity() {
    const v = Number(this.engine.settings.hudOpacity);
    const opacity = Number.isFinite(v) ? Math.min(1, Math.max(0.3, v)) : 0.85;
    if (typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.style.setProperty('--hud-opacity', String(opacity));
    // В 2D-режиме кнопки управления тоже должны слушаться настройки
    document.body?.style?.setProperty('--hud-opacity', String(opacity));
  }

  updateHud(force = false) {
    this.hudTick++;
    if (!force && this.hudTick % 3 !== 0) return;

    const eng = this.engine;
    const p = eng.player;

    if (p.dead) {
      this.els.deathModal.classList.remove('hidden');
    } else if (!this.els.deathModal.classList.contains('hidden')) {
      this.els.deathModal.classList.add('hidden');
    }

    const biomeId = getBiomeIdAt(p.x, p.y);
    const wDef = WEAPONS[eng.inventory.equippedWeapon] || WEAPONS.knife;
    const upg = eng.weaponUpgrades[wDef.id] || 0;

    this.els.hudLevel.textContent = `Ур. ${p.level}`;
    // GLOBAL MAP: биом + состояние поверхности (вода, мост, бездорожье)
    const terr = eng.terrainAt ? eng.terrainAt(p.x, p.y) : null;
    let biomeLabel = eng.getCurrentLocationName ? eng.getCurrentLocationName() : (BIOMES[biomeId] || MAP_BIOMES[biomeId] || { name: 'Дикая земля' }).name;
    if (terr && !eng.getCurrentLocationName) {
      if (terr.type === 'deep') biomeLabel += ' · 🌊 Вплавь';
      else if (terr.type === 'shallow') biomeLabel += ' · 💧 Брод';
      else if (terr.type === 'river') biomeLabel += ' · 🌊 Река';
      else if (terr.type === 'bridge') biomeLabel += ' · 🌉 Мост';
    }
    this.els.hudBiome.textContent = biomeLabel;

    this.els.barHp.style.width = `${Math.max(0, (p.hp / p.maxHp) * 100).toFixed(1)}%`;
    this.els.txtHp.textContent = `${Math.ceil(p.hp)}/${p.maxHp}`;
    this.els.barStamina.style.width = `${Math.max(0, (p.stamina / p.maxStamina) * 100).toFixed(1)}%`;
    this.els.barHunger.style.width = `${Math.max(0, (p.hunger / p.maxHunger) * 100).toFixed(1)}%`;
    this.els.barXp.style.width = `${Math.min(100, (p.xp / p.xpNext) * 100).toFixed(1)}%`;

    this.els.hudCoins.textContent = eng.inventory.coins;
    this.els.hudAmmo.textContent = `${eng.inventory.ammo}/${eng.getMaxAmmo()}`;
    if (this.els.hudRescued) this.els.hudRescued.textContent = `${eng.rescuedIds.length}/10`;
    if (this.els.hudMag) {
      this.els.hudMag.textContent = eng.isReloading() ? '🔄' : (WEAPONS[wDef.id]?.magSize ? `${eng.getMag(wDef.id)}/${eng.getMagSize(wDef.id)}` : '∞');
    }
    if (this.els.badgeRescue) {
      const activeRescue = (eng.rescueSites || []).some(s2 => ['guarding', 'defending', 'timed_active', 'ready_claim', 'escorting'].includes(s2.state));
      this.els.badgeRescue.classList.toggle('hidden', !activeRescue);
    }
    if (this.els.badgeBase) {
      this.els.badgeBase.classList.toggle('hidden', !(eng.unlockedMods.length > 0));
    }
    this.els.hudKeys.textContent = eng.inventory.consumables.key || 0;
    this.els.hudWeaponImg.src = wDef.icon;
    this.els.hudWeaponName.textContent = upg > 0 ? `${wDef.name.split(' ').pop()} +${upg}` : wDef.name.split(' ').pop();

    // Счётчики расходников и день/ночь живут на 3D-кнопках и мини-карте —
    // их обновляет Game3D. Пишем, только если элемент ещё существует.
    if (this.els.hudMedkits) this.els.hudMedkits.textContent = eng.inventory.consumables.medkit || 0;
    if (this.els.hudGrenades) this.els.hudGrenades.textContent = eng.inventory.consumables.grenade || 0;

    if (eng.settings.showFps) {
      this.els.hudFps.classList.remove('hidden');
      this.els.hudFps.textContent = `${Math.round(this.fpsValue)} FPS`;
    } else {
      this.els.hudFps.classList.add('hidden');
    }

    this.els.badgeHero.classList.toggle('hidden', p.statPoints + p.skillPoints <= 0);

    // Кулдауны навыков
    const s1 = eng.skills.slash_wave;
    const s2 = eng.skills.magic_nova;
    const s3 = eng.skills.adrenaline;
    // Кулдауны навыков рисует Game3D на 9 кнопках #hud3d; 2D-кнопок больше нет.
    if (this.els.cdSkill1) this.els.cdSkill1.textContent = s1.level <= 0 ? '🔒' : s1.cd > 0 ? Math.ceil(s1.cd) : '';
    if (this.els.cdSkill2) this.els.cdSkill2.textContent = s2.level <= 0 ? '🔒' : s2.cd > 0 ? Math.ceil(s2.cd) : '';
    if (this.els.cdSkill3) this.els.cdSkill3.textContent = s3.level <= 0 ? '🔒' : s3.cd > 0 ? Math.ceil(s3.cd) : '';
    const s4 = eng.skills.fire_strike, s5 = eng.skills.ice_blast, s6 = eng.skills.shadow_teleport;
    if (this.els.cdSkill4) this.els.cdSkill4.textContent = !s4 || s4.level <= 0 ? '🔒' : s4.cd > 0 ? Math.ceil(s4.cd) : '';
    if (this.els.cdSkill5) this.els.cdSkill5.textContent = !s5 || s5.level <= 0 ? '🔒' : s5.cd > 0 ? Math.ceil(s5.cd) : '';
    if (this.els.cdSkill6) this.els.cdSkill6.textContent = (!s6 || (s6.level <= 0 && !eng.hasArtifact('art_abyss'))) ? '🔒' : s6.cd > 0 ? Math.ceil(s6.cd) : '';

    // Трекер: спецоперация важнее сюжетного квеста
    if (eng.activeContract) {
      const c = eng.activeContract;
      this.els.questTitle.textContent = `${c.icon} СПЕЦОПЕРАЦИЯ: ${c.title}`;
      this.els.questGoal.textContent = c.target > 0 ? `Прогресс: ${c.progress}/${c.target} · Награда ${c.rewardCoins}🪙` : `${c.desc} · Награда ${c.rewardCoins}🪙`;
    } else if (eng.manualObjective) {
      this.els.questTitle.textContent = `📍 ${eng.manualObjective.label}`;
      this.els.questGoal.textContent = 'Следуй за жёлтой стрелкой по краю экрана';
    }
    const q = eng.getActiveQuest();
    if (eng.activeContract || eng.manualObjective) {
      // трекер уже заполнен выше
    } else if (q) {
      this.els.questTitle.textContent = `📜 ${q.title}`;
      const parts = q.goals.map((g, i) => {
        const cur = eng.questProgress[`${q.id}_${i}`] || 0;
        return `${g.label}: ${cur}/${g.target}`;
      });
      this.els.questGoal.textContent = parts.join(' · ');
    } else {
      this.els.questTitle.textContent = '🏆 Все сюжетные миссии выполнены!';
      this.els.questGoal.textContent = 'Открывай бункеры и ставь рекорды выживания';
    }

    // Босс рядом
    let nearBoss = null;
    for (const b of eng.bossEntities) {
      if (dist2(p.x, p.y, b.x, b.y) < 500 * 500) { nearBoss = b; break; }
    }
    if (nearBoss) {
      this.els.bossBanner.classList.remove('hidden');
      const phaseDef = BOSSES[nearBoss.bossId]?.phases?.[nearBoss.phase - 1];
      const phaseLabel = phaseDef ? `${nearBoss.phase} «${phaseDef.title}»` : `${nearBoss.phase}`;
      this.els.bossName.textContent = `☠️ ${nearBoss.name} · Фаза ${phaseLabel}${nearBoss.shieldTimer > 0 ? ' · 🛡️ ЩИТ' : ''} (${Math.ceil(nearBoss.hp)} / ${nearBoss.maxHp})`;
      this.els.bossBarFill.style.width = `${Math.max(0, (nearBoss.hp / nearBoss.maxHp) * 100).toFixed(1)}%`;
    } else {
      this.els.bossBanner.classList.add('hidden');
    }

    // Кнопка взаимодействия: в 3D её рисует баннер #btn3d-interact-main,
    // 2D-кнопки #btn-interact больше нет.
    const inter = eng.getNearbyInteractable();
    if (this.els.btnInteract) {
      if (inter) {
        this.els.btnInteract.classList.remove('hidden');
        this.els.btnInteract.textContent = inter.label;
      } else {
        this.els.btnInteract.classList.add('hidden');
      }
    }

    // Комбо: в 2D — плашка слева, в 3D — часть боевой области.
    // Обновляем оба, чтобы работало в любом режиме и не было рассинхрона.
    for (const badge of [this.els.comboBadge, this.els.comboBadge3d]) {
      if (!badge) continue;
      badge.classList.toggle('hidden', p.comboCount < 3);
      if (p.comboCount >= 3) badge.textContent = `🔥 КОМБО ×${p.comboCount}`;
    }

    // Не более 2 уведомлений одновременно и только в углу экрана
    this.els.toastStack.innerHTML = eng.toasts.slice(0, 2)
      .map(t => `<div class="toast-item" style="color:${t.color}">${t.text}</div>`)
      .join('');
  }

  // ── Отрисовка вкладок меню ───────────────────────────────────────────
  renderModalTab() {
    const body = this.els.modalBody;
    switch (this.activeTab) {
      case 'inventory':    this.renderInventoryTab(body); break;
      case 'hero':         this.renderHeroTab(body); break;
      case 'shop':         this.renderShopTab(body); break;
      case 'base':         this.renderBaseTab(body); break;
      case 'craft':        this.renderCraftTab(body); break;
      case 'quests':       this.renderQuestsTab(body); break;
      case 'rescue':       this.renderRescueTab(body); break;
      case 'map':          this.renderMapTab(body); break;
      case 'achievements': this.renderAchievementsTab(body); break;
      case 'factions':     this.renderFactionsTab(body); break;
      case 'settings':     this.renderSettingsTab(body); break;
    }
  }

  renderResourceStrip() {
    const eng = this.engine;
    const inv = eng.inventory;
    return `
      <div class="res-pills">
        <span class="res-pill"><img src="assets/sprites/items/coin.png" class="px-icon" alt="" /> Монеты: ${inv.coins}</span>
        <span class="res-pill"><img src="assets/sprites/items/ammo.png" class="px-icon" alt="" /> Патроны: ${inv.ammo}/${eng.getMaxAmmo()}</span>
        <span class="res-pill"><img src="assets/sprites/items/key.png" class="px-icon" alt="" /> Ключи: ${inv.consumables.key || 0}</span>
        <span class="res-pill"><img src="assets/sprites/items/backpack.png" class="px-icon" alt="" /> Рюкзак: ур. ${inv.backpackLevel || 0}/4</span>
        <span class="res-pill">🆘 Спасено: ${eng.rescuedIds.length}/${RESCUE_MISSIONS.length}</span>
        <span class="res-pill">🏰 База: ${Object.values(eng.baseLevels).reduce((a, b) => a + b, 0)} ур.</span>
        ${Object.values(RESOURCES).map(r => `<span class="res-pill">${r.emoji} ${r.name}: ${inv.resources[r.id] || 0}</span>`).join('')}
      </div>
    `;
  }

  renderInventoryTab(body) {
    const eng = this.engine;
    const inv = eng.inventory;

    const weaponsHtml = inv.weapons.map((wId) => {
      const w = WEAPONS[wId];
      const upg = eng.weaponUpgrades[wId] || 0;
      const eq = inv.equippedWeapon === wId;
      const dmg = eng.getWeaponDamage(wId);
      const rar = RARITIES[w.rarity];
      const costCoins = 45 + upg * 40;
      const costScrap = 1 + Math.floor(upg / 2);
      const mods = (eng.weaponMods[wId] || []).map(m => WEAPON_MODS[m]?.name).filter(Boolean);
      const magInfo = w.magSize ? `Магазин: ${eng.getMag(wId)}/${eng.getMagSize(wId)} · Перезарядка ${eng.getReloadTime(wId).toFixed(1)}с` : 'Без магазина и перезарядки';

      return `
        <div class="item-card ${eq ? 'equipped' : ''}">
          <div class="card-head">
            <div class="card-title-wrap">
              <img src="${w.icon}" class="card-px-icon" alt="${w.name}" />
              <div>
                <div class="card-title" style="color:${rar.color}">${w.name} ${upg > 0 ? `+${upg}` : ''}</div>
                <small style="color:#94a3b8">${rar.name} · ${w.classLabel} · Тир ${w.tier}</small>
              </div>
            </div>
          </div>
          <div class="card-desc">
            Урон: <b>${dmg}${w.pellets > 1 ? ` ×${w.pellets}` : ''}</b> · Дальность: ${eng.getWeaponRange(wId)} · Темп: ${w.cooldown}с<br/>
            ${magInfo}<br/>
            ${w.desc}
          </div>
          ${mods.length ? `<div class="mod-chips">${mods.map(m => `<span class="mod-chip">🔧 ${m}</span>`).join('')}</div>` : ''}
          <div class="card-actions">
            <button class="action-btn ${eq ? '' : 'green'}" data-equip="${wId}" ${eq ? 'disabled' : ''}>
              ${eq ? '✓ В руках' : 'Взять в руки'}
            </button>
            ${eq && w.magSize ? `<button class="action-btn" data-reload="1">🔄 Перезарядка</button>` : ''}
            <button class="action-btn gold" data-upgrade="${wId}" ${upg >= 10 ? 'disabled' : ''}>
              ${upg >= 10 ? 'МАКС' : `Улучш. (${costCoins}🪙 ${costScrap}⚙️)`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const artifactsHtml = Object.values(ARTIFACTS).map(a => {
      const owned = eng.artifacts?.includes(a.id);
      return `
        <div class="item-card ${owned ? 'equipped' : ''}">
          <div class="card-head">
            <span class="card-title">${owned ? a.icon : '🔒'} ${a.name}</span>
            <small style="color:${owned ? '#4ade80' : '#94a3b8'}">${owned ? 'Активен' : 'Не найден'}</small>
          </div>
          <div class="card-desc">${a.desc}</div>
        </div>`;
    }).join('');

    const usableIds = ['medkit', 'grenade', 'food', 'potion'];
    const itemsHtml = usableIds.map((cId) => {
      const c = ITEMS[cId];
      const cnt = inv.consumables[cId] || 0;
      return `
        <div class="item-card">
          <div class="card-head">
            <div class="card-title-wrap">
              <img src="${c.icon}" class="card-px-icon" alt="${c.name}" />
              <div>
                <div class="card-title">${c.name}</div>
                <small style="color:#fde68a">В наличии: ×${cnt}</small>
              </div>
            </div>
          </div>
          <div class="card-desc">${c.desc}</div>
          <div class="card-actions">
            <button class="action-btn green" data-use="${cId}" ${cnt <= 0 ? 'disabled' : ''}>
              ${cId === 'grenade' ? 'Бросить гранату' : 'Использовать'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    body.innerHTML = `
      ${this.renderResourceStrip()}
      <div class="section-title">🔫 Арсенал VEXMORA (${inv.weapons.length} из ${Object.keys(WEAPONS).length} видов оружия) · Модификации — во вкладке 🏰 База</div>
      <div class="grid-cards">${weaponsHtml}
      <div class="section-title">🛡️ Легендарные комплекты брони (${(eng.ownedArmors || []).length}/${Object.keys(ARMORS).length})${eng.equippedArmor ? ` · Надето: ${ARMORS[eng.equippedArmor].icon} ${ARMORS[eng.equippedArmor].name}` : ''}</div>
      <div class="grid-cards">
        ${Object.values(ARMORS).map(a => {
          const owned = eng.ownedArmors?.includes(a.id);
          const equipped = eng.equippedArmor === a.id;
          return `<div class="item-card ${equipped ? 'equipped' : ''}"><div class="card-head"><span class="card-title">${a.icon} ${a.name}</span><small style="color:${equipped ? '#4ade80' : '#94a3b8'}">${equipped ? 'Надето' : owned ? 'В коллекции' : `${a.price}🪙`}</small></div><div class="card-desc">${a.desc}</div><div class="card-actions"><button class="action-btn ${equipped ? '' : 'green'}" data-armor="${a.id}" ${equipped ? 'disabled' : ''}>${equipped ? '✓ Надето' : owned ? 'Надеть комплект' : `Купить за ${a.price}🪙`}</button></div></div>`;
        }).join('')}
      </div>
      <div class="section-title">✨ Артефакты Бездны (${(eng.artifacts || []).length}/${Object.keys(ARTIFACTS).length}) — постоянные усиления героя</div>
      <div class="grid-cards">${artifactsHtml}</div></div>
      <div class="section-title">🎒 Снаряжение и припасы</div>
      <div class="grid-cards">${itemsHtml}</div>
    `;

    body.querySelectorAll('[data-equip]').forEach(b => b.addEventListener('click', () => {
      eng.equipWeapon(b.dataset.equip);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-upgrade]').forEach(b => b.addEventListener('click', () => {
      eng.upgradeWeapon(b.dataset.upgrade);
      this.updateHud(true);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-armor]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.armor;
      if (eng.ownedArmors?.includes(id)) eng.equipArmor(id); else eng.buyArmor(id);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-reload]').forEach(b => b.addEventListener('click', () => {
      eng.reloadWeapon();
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-use]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.use;
      if (id === 'grenade') {
        this.closeModal();
        eng.throwGrenade();
      } else if (eng.useConsumable(id)) {
        this.renderModalTab();
      }
    }));
  }

  renderHeroTab(body) {
    const eng = this.engine;
    const p = eng.player;

    const statDefs = [
      { key: 'power',    name: '💪 Боевая мощь', desc: '+11% к урону всего оружия и навыков за уровень' },
      { key: 'vitality', name: '🛡️ Выживаемость', desc: '+22 к макс. здоровью и ускорение регенерации' },
      { key: 'agility',  name: '⚡ Ловкость',     desc: '+7 к скорости бега, +8 к стамине и темпу стрельбы' },
      { key: 'luck',     name: '🍀 Удача сталкера', desc: '+3% к шансу крита и +4% к сбору монет и патронов' },
      { key: 'magic',    name: '🔮 Магия Бездны', desc: '+9% к урону магического оружия и +7% к урону способностей за уровень' }
    ];

    body.innerHTML = `
      <div class="res-pills">
        <span class="res-pill">⭐ Уровень: ${p.level} (${p.xp}/${p.xpNext} XP)</span>
        <span class="res-pill" style="color:#fde047">Очки характеристик: ${p.statPoints}</span>
        <span class="res-pill" style="color:#38bdf8">Очки навыков: ${p.skillPoints}</span>
      </div>

      <div class="section-title">Характеристики выжившего</div>
      <div class="grid-cards">
        ${statDefs.map(st => `
          <div class="item-card">
            <div class="card-head">
              <span class="card-title">${st.name}</span>
              <b style="color:#4ade80;font-size:15px">${p.stats[st.key]}</b>
            </div>
            <div class="card-desc">${st.desc}</div>
            <div class="card-actions">
              <button class="action-btn gold" data-stat="${st.key}" ${p.statPoints <= 0 ? 'disabled' : ''}>
                + Повысить (1 очко)
              </button>
            </div>
          </div>
        `).join('')}
      </div>

      <div class="section-title">Активные боевые способности</div>
      <div class="grid-cards">
        ${Object.values(SKILLS).map(sk => {
          const st = eng.skills[sk.id];
          const canUpg = p.skillPoints > 0 && p.level >= sk.unlockLevel && st.level < 5;
          return `
            <div class="item-card">
              <div class="card-head">
                <span class="card-title" style="color:${sk.color}">${sk.icon} ${sk.name}</span>
                <small>Ур. ${st.level}/5</small>
              </div>
              <div class="card-desc">${sk.desc}<br/>Открывается на уровне: <b>${sk.unlockLevel}</b></div>
              <div class="card-actions">
                <button class="action-btn gold" data-skill="${sk.id}" ${canUpg ? '' : 'disabled'}>
                  ${st.level === 0 ? 'Изучить навык' : st.level >= 5 ? 'МАКС' : 'Усилить навык'}
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    // Дерево навыков VEXMORA (3 ветки x 3 перка)
    const treeHtml = SKILL_TREE.map(perk => {
      const rank = eng.getPerkRank(perk.id);
      const maxed = rank >= perk.maxRank;
      return `
        <div class="item-card">
          <div class="card-head">
            <span class="card-title">${perk.icon} ${perk.name}</span>
            <small style="color:#c084fc">${perk.branch} · ${rank}/${perk.maxRank}</small>
          </div>
          <div class="card-desc">${perk.desc}</div>
          <div class="card-actions">
            <button class="action-btn gold" data-perk="${perk.id}" ${maxed || p.skillPoints <= 0 ? 'disabled' : ''}>
              ${maxed ? 'МАКС РАНГ' : `Изучить ранг ${rank + 1} (1 очко)`}
            </button>
          </div>
        </div>`;
    }).join('');
    body.insertAdjacentHTML('beforeend', `
      <div class="section-title">🌟 Дерево навыков выжившего (очки навыков: ${p.skillPoints})</div>
      <div class="grid-cards">${treeHtml}</div>
    `);

    body.querySelectorAll('[data-perk]').forEach(b => b.addEventListener('click', () => {
      eng.buyPerk(b.dataset.perk);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-stat]').forEach(b => b.addEventListener('click', () => {
      eng.allocateStat(b.dataset.stat);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-skill]').forEach(b => b.addEventListener('click', () => {
      eng.upgradeSkill(b.dataset.skill);
      this.renderModalTab();
    }));
  }

  renderShopTab(body) {
    const eng = this.engine;
    const inv = eng.inventory;
    const shopItemIds = ['ammo', 'medkit', 'grenade', 'food', 'potion', 'key', 'backpack'];
    const shopWeaponIds = Object.values(WEAPONS).sort((a, b) => (a.tier - b.tier) || (a.price - b.price)).map(w => w.id);

    const itemsCards = shopItemIds.map((id) => {
      const it = ITEMS[id];
      const canBuy = inv.coins >= it.price && !(id === 'backpack' && inv.backpackLevel >= 4);
      return `
        <div class="item-card">
          <div class="card-head">
            <div class="card-title-wrap">
              <img src="${it.icon}" class="card-px-icon" alt="${it.name}" />
              <div>
                <div class="card-title">${it.name}</div>
                <small style="color:#fbbf24">Цена: ${it.price} 🪙</small>
              </div>
            </div>
          </div>
          <div class="card-desc">${it.desc}</div>
          <div class="card-actions">
            <button class="action-btn gold" data-buy-item="${id}" ${canBuy ? '' : 'disabled'}>
              ${id === 'backpack' && inv.backpackLevel >= 4 ? 'МАКС ур. 4' : `Купить (${it.price}🪙)`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const weaponCards = shopWeaponIds.map((id) => {
      const w = WEAPONS[id];
      const owned = inv.weapons.includes(id);
      const unlock = eng.getWeaponUnlockStatus(id);
      const price = eng.getShopPrice('weapon', w);
      const canBuy = !owned && unlock.unlocked && inv.coins >= price;
      const rar = RARITIES[w.rarity];
      return `
        <div class="item-card ${owned ? 'equipped' : ''}">
          <div class="card-head">
            <div class="card-title-wrap">
              <img src="${w.icon}" class="card-px-icon" alt="${w.name}" />
              <div>
                <div class="card-title" style="color:${rar.color}">${w.name}</div>
                <small style="color:#fbbf24">${owned ? 'В арсенале' : `Тир ${w.tier} · Цена: ${price} 🪙`}</small>
              </div>
            </div>
          </div>
          <div class="card-desc">${w.classLabel} · Базовый урон: <b>${w.baseDamage}${w.pellets > 1 ? ` ×${w.pellets}` : ''}</b>${w.magSize ? ` · Магазин ${w.magSize}` : ''}<br/>${w.desc}</div>
          <div class="card-desc ${unlock.unlocked ? 'ok-note' : 'lock-note'}">${owned ? '✓ Открыто' : unlock.unlocked ? '✅ Доступно к покупке' : `🔒 ${unlock.reason}`}</div>
          <div class="card-actions">
            <button class="action-btn ${owned ? '' : 'gold'}" data-buy-wpn="${id}" ${canBuy ? '' : 'disabled'}>
              ${owned ? '✓ Уже в арсенале' : !unlock.unlocked ? '🔒 Закрыто' : `Купить (${price}🪙)`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    body.innerHTML = `
      ${this.renderResourceStrip()}
      <div class="section-title">🏪 Магазин припасов и снаряжения (SHOP)</div>
      <div class="grid-cards">${itemsCards}</div>
      <div class="section-title">🔫 Весь арсенал VEXMORA — 24 вида оружия (открывается за уровни, боссов и Торговый Отсек)</div>
      <div class="grid-cards">${weaponCards}</div>
    `;

    body.querySelectorAll('[data-buy-item]').forEach(b => b.addEventListener('click', () => {
      eng.buyShopItem('item', b.dataset.buyItem);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-buy-wpn]').forEach(b => b.addEventListener('click', () => {
      eng.buyShopItem('weapon', b.dataset.buyWpn);
      this.renderModalTab();
    }));
  }

  renderBaseTab(body) {
    const eng = this.engine;
    const inv = eng.inventory;

    const roomsHtml = Object.values(BASE_ROOMS || {}).length ? Object.values(BASE_ROOMS).map(room => {
      // BASE_ROOMS импортирован как объект отсеков
      return room;
    }) : [];
    // Собираем карточки отсеков через движок (цены и блокировки специалистов)
    const { BASE_ROOMS: roomsDef } = { BASE_ROOMS };
    const roomsCards = Object.values(roomsDef).map(room => {
      const lvl = eng.baseLevels[room.id] || 0;
      const cost = eng.getBaseRoomCost(room.id);
      const lock = eng.getBaseSpecialistLock(room.id);
      const canUp = !lock && lvl < 5 && inv.coins >= cost.coins && (inv.resources.wood || 0) >= cost.wood && (inv.resources.scrap || 0) >= cost.scrap;
      return `
        <div class="item-card ${lvl > 0 ? 'equipped' : ''}">
          <div class="card-head">
            <span class="card-title">${room.name}</span>
            <small style="color:#4ade80">Ур. ${lvl}/5</small>
          </div>
          <div class="card-desc">Специалист: <b>${room.specialist}</b><br/>${room.desc}</div>
          <div class="card-desc">${lock ? `<span class="lock-note">🔒 ${lock}</span>` : lvl >= 5 ? '<span class="ok-note">✅ Максимальный уровень</span>' : `Улучшение: ${cost.coins}🪙 · ${cost.wood}🪵 · ${cost.scrap}⚙️ (есть: ${inv.resources.wood || 0}🪵 ${inv.resources.scrap || 0}⚙️)`}</div>
          <div class="card-actions">
            <button class="action-btn gold" data-base-upgrade="${room.id}" ${canUp ? '' : 'disabled'}>${lvl >= 5 ? 'МАКС' : lock ? '🔒 Нужен специалист' : `Улучшить до ${lvl + 1}`}</button>
          </div>
        </div>`;
    }).join('');

    // Специалисты Убежища
    const specHtml = `
      <div class="grid-cards">
        <div class="item-card equipped"><div class="card-title">💊 Доктор Елена — Медблок (ур. ${eng.baseLevels.medbay})</div><div class="card-desc">Лечит на Базе бесплатно, Медблок даёт регенерацию и усиливает аптечки. Полное лечение также в Больницах мира.</div></div>
        <div class="item-card equipped"><div class="card-title">🏪 Торговец Марк — Торговый Отсек (ур. ${eng.baseLevels.market})</div><div class="card-desc">Продаёт весь арсенал. Отсек даёт скидку 5% за уровень выше 1-го и помогает открывать тиры оружия.</div><div class="card-actions"><button class="action-btn gold" data-goto-tab="shop">Открыть магазин</button></div></div>
        <div class="item-card ${eng.rescuedIds.includes('res_engineer') ? 'equipped' : ''}"><div class="card-title">🔧 Инженер Кай ${eng.rescuedIds.includes('res_engineer') ? '— на Базе' : '— 🔒 в плену (клетка на востоке Леса)'}</div><div class="card-desc">Устанавливает боевые Модификации на оружие ниже. Нужен Инженерный Цех 1+ уровня.</div></div>
        <div class="item-card ${eng.rescuedIds.includes('res_mechanic') ? 'equipped' : ''}"><div class="card-title">🚙 Механик Рокко ${eng.rescuedIds.includes('res_mechanic') ? '— на Базе' : '— 🔒 ранен на дороге (миссия защиты)'}</div><div class="card-desc">Гараж ускоряет машины, усиливает таран и ставит Бронеджип у ворот Базы.</div></div>
        <div class="item-card ${eng.rescuedIds.includes('res_fighter_1') ? 'equipped' : ''}"><div class="card-title">🤝 Сержант Шрам и Бойцы ${eng.rescuedIds.includes('res_fighter_1') ? '— готовы к рейдам' : '— 🔒 в клетке в Городе'}</div><div class="card-desc">Напарник: <b>${eng.companionActive ? 'В рейде с тобой' : 'На Базе'}</b>${eng.companion ? ` · HP напарника ${Math.ceil(eng.companion.hp)}/${eng.companion.maxHp}` : ''}</div><div class="card-actions"><button class="action-btn green" data-toggle-companion="1" ${eng.rescuedIds.includes('res_fighter_1') ? '' : 'disabled'}>${eng.companionActive ? 'Отправить напарника на Базу' : 'Взять напарника в рейд'}</button></div></div>
      </div>`;

    // Модификации текущего и всего оружия
    const workshopLvl = eng.baseLevels.workshop || 0;
    const modCards = Object.values(WEAPON_MODS).map(mod => {
      const equippedId = inv.equippedWeapon;
      const installed = eng.hasMod(equippedId, mod.id);
      const freeOwned = eng.unlockedMods.includes(mod.id);
      const canInstall = workshopLvl >= 1 && !installed && (freeOwned || (inv.coins >= mod.costCoins && (inv.resources.scrap || 0) >= mod.costScrap));
      return `
        <div class="item-card ${installed ? 'equipped' : ''}">
          <div class="card-head"><span class="card-title">${mod.icon} ${mod.name}</span><small style="color:#c084fc">${freeOwned ? '🎁 Есть на складе (бесплатно)' : `${mod.costCoins}🪙 · ${mod.costScrap}⚙️`}</small></div>
          <div class="card-desc">${mod.desc}</div>
          <div class="card-desc">Цель: <b>${WEAPONS[equippedId].name}</b> (оружие в руках)</div>
          <div class="card-actions">
            ${installed
              ? `<button class="action-btn" data-unmod="${mod.id}">Снять модуль</button>`
              : `<button class="action-btn gold" data-install-mod="${mod.id}" ${canInstall ? '' : 'disabled'}>${workshopLvl < 1 ? '🔒 Нужен Цех 1 ур.' : freeOwned ? 'Установить бесплатно' : 'Установить модуль'}</button>`}
          </div>
        </div>`;
    }).join('');

    body.innerHTML = `
      ${this.renderResourceStrip()}
      <div class="section-title">🏰 Убежище VEXMORA — развитие отсеков (макс. 5 ур.)</div>
      <div class="grid-cards">${roomsCards}</div>
      <div class="section-title">👥 Специалисты и отряд Базы</div>
      ${specHtml}
      <div class="section-title">🔧 Инженерный Цех: Модификации оружия в руках (Цех ур. ${workshopLvl})</div>
      <p class="card-desc" style="margin-bottom:9px">Выбери оружие во вкладке 🎒 Арсенал кнопкой «Взять в руки», затем установи сюда модули. Модули из секретных бункеров и спецконтейнеров лежат на складе и ставятся бесплатно!</p>
      <div class="grid-cards">${modCards}</div>
      <div class="section-title">🚙 Гараж и склад ресурсов</div>
      <p class="card-desc">Скорость транспорта: <b>+${(eng.baseLevels.garage || 0) * 10}%</b> · Урон тарана: <b>+${(eng.baseLevels.garage || 0) * 25}%</b> · Макс. патронов со Складом: <b>${eng.getMaxAmmo()}</b>. Ресурсы для строительства добывай из деревьев, кустов, ящиков и бочек атакой/выстрелами.</p>
    `;

    body.querySelectorAll('[data-base-upgrade]').forEach(b => b.addEventListener('click', () => { eng.upgradeBaseRoom(b.dataset.baseUpgrade); this.renderModalTab(); }));
    body.querySelectorAll('[data-install-mod]').forEach(b => b.addEventListener('click', () => { eng.installMod(inv.equippedWeapon, b.dataset.installMod); this.renderModalTab(); }));
    body.querySelectorAll('[data-unmod]').forEach(b => b.addEventListener('click', () => { eng.uninstallMod(inv.equippedWeapon, b.dataset.unmod); this.renderModalTab(); }));
    body.querySelectorAll('[data-toggle-companion]').forEach(b => b.addEventListener('click', () => { eng.toggleCompanion(); this.renderModalTab(); }));
    body.querySelectorAll('[data-goto-tab]').forEach(b => b.addEventListener('click', () => this.openModal(b.dataset.gotoTab)));
  }

  renderRescueTab(body) {
    const eng = this.engine;
    const typeLabel = { cage: '🗝️ Клетка + сигнализация', defend: '🛡️ Защита от волн', escort: '🚶 Сопровождение до Убежища', timed: '⏱️ Спасение на время' };
    const cards = RESCUE_MISSIONS.map(def => {
      const site = eng.getRescueSite(def.id);
      const done = eng.rescuedIds.includes(def.id);
      const state = site ? site.state : 'idle';
      let status = 'Не начато — подойди к точке на карте';
      if (done) status = '✅ Спасён и живёт в Убежище';
      else if (state === 'guarding') status = `⚔️ Зачисти охрану клетки (осталось: ${eng.rescueGuardsAlive(site)})${def.hasAlarm && !site.alarmDisabled ? ' · 🚨 Отключи терминал!' : ''}`;
      else if (state === 'defending') status = `🌊 Идёт защита: волна ${site.wave}/${def.waves || 2} · HP выжившего ${Math.max(0, Math.ceil(site.npcHp))}`;
      else if (state === 'escort_ready') status = '🛡️ Ожидает сопровождения — подойди и нажми действие у выжившего';
      else if (state === 'escorting') status = '🚶 Сопровождение идёт — защищай от засад!';
      else if (state === 'timed_active') status = `⏱️ Осталось ${Math.max(0, Math.ceil(site.timer))} сек.! Охрана: ${eng.rescueGuardsAlive(site)}`;
      else if (state === 'ready_claim') status = '🎉 Готов к спасению — подойди к выжившей/клетке!';
      else if (state === 'failed') status = `❌ Не удалось — повтор через ${Math.max(0, Math.ceil(site.failTimer))} сек.`;
      const reward = [def.rewardWeapon ? WEAPONS[def.rewardWeapon]?.name : null, def.rewardItem ? ITEMS[def.rewardItem]?.name : null].filter(Boolean).join(' · ');
      return `
        <div class="item-card ${done ? 'equipped' : ''}">
          <div class="card-head"><span class="card-title">${done ? '✅' : '🆘'} ${def.name}</span><small style="color:#fbbf24">+${def.rewardCoins}🪙 · +${def.rewardXp} XP</small></div>
          <div class="card-desc"><b>${typeLabel[def.type] || def.type}</b> · ${def.role}${def.timeLimit ? ` · Лимит: ${def.timeLimit} сек.` : ''}${def.requiresKey ? ' · Нужна Ключ-карта' : ''}</div>
          <div class="card-desc">${def.desc}</div>
          <div class="card-desc ${done ? 'ok-note' : ''}">${status}${reward ? `<br/>Награда: ${reward}` : ''}</div>
          <div class="card-actions">
            <button class="action-btn gold" data-set-objective="${def.x},${def.y},🆘 ${def.name}" ${done ? 'disabled' : ''}>${done ? 'Спасён' : '📍 Отметить цель на карте'}</button>
          </div>
        </div>`;
    }).join('');

    body.innerHTML = `
      ${this.renderResourceStrip()}
      <div class="section-title">🆘 Спасение пленников и выживших (${eng.rescuedIds.length}/${RESCUE_MISSIONS.length})</div>
      <p class="card-desc" style="margin-bottom:10px">Отключай терминалы сигнализации справа от клеток, уничтожай охрану и мини-боссов, отпирай камеры Ключ-картой, защищай раненых от волн и сопровождая выживших в Убежище. Спасённые специалисты открывают Инженерию, Гараж, Казарму и бойца-напарника!</p>
      <div class="grid-cards">${cards}</div>
    `;
    this.bindObjectiveButtons(body);
  }

  bindObjectiveButtons(body) {
    body.querySelectorAll('[data-set-objective]').forEach(b => b.addEventListener('click', () => {
      const [x, y, label] = b.dataset.setObjective.split(',');
      this.engine.setObjective(Number(x), Number(y), label);
      this.closeModal();
    }));
  }

  renderCraftTab(body) {
    const eng = this.engine;
    const inv = eng.inventory;

    const cards = RECIPES.map((rc) => {
      const isWpn = !!rc.weaponId;
      const def = isWpn ? WEAPONS[rc.weaponId] : ITEMS[rc.resultId];
      const alreadyOwned = isWpn && inv.weapons.includes(rc.weaponId);

      let canCraft = !alreadyOwned && inv.coins >= rc.costCoins;
      const ingParts = Object.entries(rc.ingredients).map(([rId, need]) => {
        const have = inv.resources[rId] || 0;
        if (have < need) canCraft = false;
        const r = RESOURCES[rId];
        return `<span style="color:${have >= need ? '#4ade80' : '#f87171'}">${r.emoji} ${have}/${need}</span>`;
      });

      return `
        <div class="item-card">
          <div class="card-head">
            <div class="card-title-wrap">
              <img src="${def.icon}" class="card-px-icon" alt="${def.name}" />
              <div>
                <div class="card-title">${def.name} ${!isWpn && rc.amount > 1 ? `×${rc.amount}` : ''}</div>
                <small style="color:#fbbf24">${rc.costCoins}🪙</small>
              </div>
            </div>
          </div>
          <div class="card-desc">${rc.desc}</div>
          <div class="card-desc">Ресурсы: ${ingParts.join(' · ')}</div>
          <div class="card-actions">
            <button class="action-btn gold" data-craft="${rc.id}" ${canCraft ? '' : 'disabled'}>
              ${alreadyOwned ? '✓ Уже создано' : 'Собрать'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    body.innerHTML = `
      ${this.renderResourceStrip()}
      <div class="section-title">🛠️ Полевой верстак: патроны, гранаты, ключи и оружие</div>
      <div class="grid-cards">${cards}</div>
    `;

    body.querySelectorAll('[data-craft]').forEach(b => b.addEventListener('click', () => {
      eng.craftRecipe(b.dataset.craft);
      this.renderModalTab();
    }));
  }

  renderQuestsTab(body) {
    const eng = this.engine;
    const activeQ = eng.getActiveQuest();

    const questsHtml = QUESTS.map((q, idx) => {
      const done = idx < eng.questIndex;
      const isCurrent = idx === eng.questIndex;
      return `
        <div class="item-card ${isCurrent ? 'equipped' : ''}">
          <div class="card-head">
            <span class="card-title">${done ? '✅' : isCurrent ? '📍' : '🔒'} ${q.title}</span>
            <small style="color:#fbbf24">+${q.rewards.coins}🪙 · +${q.rewards.xp} XP</small>
          </div>
          <div class="card-desc">${q.desc}</div>
          ${isCurrent ? `<div class="card-desc" style="color:#fde68a">${q.goals.map((g, gi) => `${g.label}: ${eng.questProgress[`${q.id}_${gi}`] || 0}/${g.target}`).join('<br/>')}</div>` : ''}
        </div>
      `;
    }).join('');

    const secretsHtml = SECRETS.map((s) => {
      const found = eng.discoveredSecrets.includes(s.id);
      return `
        <div class="item-card ${found ? 'equipped' : ''}">
          <div class="card-head">
            <span class="card-title">${found ? '🗝️ Открыто:' : '🔒 Секрет:'} ${s.name}</span>
            <small style="color:#c084fc">${WEAPONS[s.rewardWeapon].name}</small>
          </div>
          <div class="card-desc">${found ? `Локация вскрыта! Получено +${s.coins}🪙 и редкий арсенал.` : s.hint}${s.rewardMod ? `<br/>Модуль внутри: <b style="color:#c084fc">${WEAPON_MODS[s.rewardMod]?.name || ''}</b>` : ''}</div>
        </div>
      `;
    }).join('');

    const contractsHtml = `
      <div class="item-card ${eng.activeContract ? 'equipped' : ''}">
        <div class="card-head"><span class="card-title">${eng.activeContract ? `${eng.activeContract.icon} Идёт операция: ${eng.activeContract.title}` : '🎯 Нет активной спецоперации'}</span><small style="color:#fbbf24">Выполнено операций: ${eng.stats.contractsDone || 0}</small></div>
        <div class="card-desc">${eng.activeContract ? `${eng.activeContract.desc}<br/>Прогресс: ${eng.activeContract.progress}/${eng.activeContract.target || 'цель'} · Награда: ${eng.activeContract.rewardCoins}🪙 + ${eng.activeContract.rewardXp} XP. Следуй за жёлтой/красной меткой!` : 'Боевые задания с меняющимися врагами: зачистка баз, охота на командиров, освобождение пленных, охрана караванов, поиск редкого оружия и оборона Убежища.'}</div>
        <div class="card-actions">
          <button class="action-btn green" id="btn-gen-contract" ${eng.activeContract ? 'disabled' : ''}>${eng.activeContract ? 'Операция уже идёт' : '🎯 Взять случайную спецоперацию'}</button>
        </div>
      </div>
      ${MISSION_TEMPLATES.map(t => `<div class="item-card"><div class="card-title">${t.icon} ${t.title}</div><div class="card-desc">${t.desc}</div></div>`).join('')}
    `;

    const bossesHtml = Object.values(BOSSES).map(b => {
      const dead = eng.defeatedBosses.includes(b.id);
      return `
        <div class="item-card ${dead ? 'equipped' : ''}">
          <div class="card-head"><span class="card-title">${dead ? '🏆' : '👹'} #${b.order} ${b.name}</span><small style="color:#fda4af">${b.title}</small></div>
          <div class="card-desc">${b.desc}<br/>Арена: ${BIOMES[b.biome]?.name || b.biome} · HP ${b.hp} · Награда: <b style="color:#fbbf24">${WEAPONS[b.rewardWeapon]?.name}</b> + ${b.coins}🪙</div>
          ${Array.isArray(b.phases) ? `<div class="card-desc"><b>Фазы боя:</b> ${b.phases.map((ph, i) => `Ф${i + 1} «${ph.title}» — ${ph.notes}`).join(' · ')}</div>` : ''}
          <div class="card-desc ${dead ? 'ok-note' : 'boss-phase-note'}">${dead ? `✅ Побеждён! Открыто: ${b.unlocksZone}` : `❌ Ещё жив · Открывает: ${b.unlocksZone}`}</div>
          <div class="card-actions"><button class="action-btn gold" data-set-objective="${b.x},${b.y},👹 ${b.name}" ${dead ? 'disabled' : ''}>${dead ? 'Трофей в коллекции' : '📍 Отметить арену босса'}</button></div>
        </div>`;
    }).join('');

    body.innerHTML = `
      <div class="section-title">📜 Сюжетная кампания VEXMORA (${Math.min(eng.questIndex, QUESTS.length)}/${QUESTS.length})</div>
      ${activeQ ? `<p class="card-desc" style="margin-bottom:10px;color:#fde68a">Жёлтая стрелка вокруг героя показывает направление и дистанцию до текущей цели.</p>` : ''}
      <div class="grid-cards">${questsHtml}</div>
      <div class="section-title">🎯 Спецоперации и события (повторяемые)</div>
      <div class="grid-cards">${contractsHtml}</div>
      <div class="section-title">👹 Коллекция боссов VEXMORA (${eng.defeatedBosses.length}/${Object.keys(BOSSES).length})</div>
      <div class="grid-cards">${bossesHtml}</div>
      <div class="section-title">🗝️ Секретные Бункеры и Спецсклады (${eng.discoveredSecrets.length}/${SECRETS.length})</div>
      <div class="grid-cards">${secretsHtml}</div>
    `;

    document.getElementById('btn-gen-contract')?.addEventListener('click', () => {
      eng.generateContract();
      this.renderModalTab();
    });
    // VEXMORA 3.0: кнопки испытаний арен
    body.querySelectorAll('[data-trial]').forEach(b => b.addEventListener('click', () => {
      if (eng.startTrial(b.dataset.trial)) this.closeModal();
    }));
    this.bindObjectiveButtons(body);
  }

  renderMapTab(body) {
    const eng = this.engine;
    const campsHtml = CAMPFIRES.map((c) => {
      const unlocked = eng.unlockedCamps.includes(c.id);
      return `
        <div class="item-card ${unlocked ? 'equipped' : ''}">
          <div class="card-head">
            <span class="card-title">${unlocked ? '🔥' : '🔒'} ${c.name}</span>
            <small>${BIOMES[c.biome].name}</small>
          </div>
          <div class="card-actions">
            <button class="action-btn ${unlocked ? 'green' : ''}" data-travel="${c.id}" ${unlocked ? '' : 'disabled'}>
              ${unlocked ? '🧭 Переместиться' : 'Ещё не открыт'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const map = eng.world.map;
    const stats = map ? map.stats() : null;
    const biomeRows = stats ? Object.entries(stats.counts)
      .filter(([id]) => id !== 'water')
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => {
        const b = MAP_BIOMES[id] || BIOMES[id] || { name: id, groundBase: '#64748b' };
        const pct = Math.round((n / stats.total) * 100);
        return `<span class="res-pill" style="border-left:3px solid ${b.groundBase || '#64748b'}">${b.name}: ${pct}%</span>`;
      }).join('') : '';

    body.innerHTML = `
      <div class="world-map-box">
        <canvas id="full-map-canvas" style="width:100%;max-width:520px;aspect-ratio:1/1;image-rendering:pixelated;border-radius:8px"></canvas>
        <div class="card-desc">🔵 Вы · 🟠 Костры · 🔴 Боссы · ⬜ Здания · 🟡 Цель квеста · Реки, моря и горы — на карте</div>
      </div>
      <div class="res-pills" style="margin-top:8px">
        <span class="res-pill">🌍 Мир #${eng.worldSeed}</span>
        <span class="res-pill">🏞️ Суша: ${stats ? stats.landPercent : 0}%</span>
        <span class="res-pill">📐 ${eng.world.width}×${eng.world.height} world-единиц (${Math.round(eng.world.width * 0.1)}×${Math.round(eng.world.height * 0.1)} м)</span>
        <span class="res-pill">🧭 Процедурная карта</span>
        <button class="action-btn gold" data-new-world="1">🎲 Сгенерировать новый мир</button>
      </div>
      ${this.renderExplorationSummary(eng)}
      <div class="section-title" style="margin-top:12px">🗺️ Легенда исследования</div>
      <div class="card-desc">🔶 Руины · 🟣 Пещеры · 🔷 Достопримечательности · 🟡 Тайники · золотой контур — огромные поля.
      Ненайденные места показаны приглушённо — иди и разведай!</div>
      <div class="res-pills">${biomeRows}</div>
      <div class="section-title" style="margin-top:12px">🌌 Локации RISE OF THE ABYSS</div>
      <div class="grid-cards">
        ${Object.values(LOCATIONS).map(loc => {
          const found = eng.discoveredLocations?.includes(loc.id);
          return `<div class="item-card ${found ? 'equipped' : ''}"><div class="card-head"><span class="card-title">${found ? '🗺️' : '❓'} ${loc.name}</span><small>${found ? 'Открыта' : 'Не разведана'}</small></div><div class="card-desc">${loc.desc}</div><div class="card-actions"><button class="action-btn gold" data-set-objective="${loc.x},${loc.y},${loc.name}">📍 Отметить цель</button></div></div>`;
        }).join('')}
      </div>
      <div class="section-title" style="margin-top:12px">🔥 Быстрое перемещение по лагерям</div>
      <div class="grid-cards">${campsHtml}</div>
      <div class="section-title">🆘 Точки спасения и боссы (метка цели без телепорта)</div>
      <div class="grid-cards">
        ${RESCUE_MISSIONS.filter(d => !eng.rescuedIds.includes(d.id)).map(d => `<div class="item-card"><div class="card-title">🆘 ${d.name}</div><div class="card-desc">${d.desc}</div><div class="card-actions"><button class="action-btn gold" data-set-objective="${d.x},${d.y},🆘 ${d.name}">📍 Отметить цель</button></div></div>`).join('')}
      </div>
    `;
    this.bindObjectiveButtons(body);

    const cv = document.getElementById('full-map-canvas');
    if (cv) {
      // Карта мира — мелкая пиксельная графика: буфер под плотность экрана,
      // иначе на Retina она выглядела мыльной по сравнению с миром.
      const css = cssSizeOf(cv, 520, 520);
      const dens = overlayDensity(this.engine.settings.quality3d || 'high', 1);
      sizeCanvasForDpr(cv, Math.min(css.width, 520), Math.min(css.height, 520), dens);
      const prev = this.minimap.canvas;
      const prevCtx = this.minimap.ctx;
      const mapCtx = cv.getContext('2d');
      // Нет 2D-контекста (лимит канвасов на телефоне) — карта останется пустой,
      // но меню продолжит работать.
      if (mapCtx) {
        const prevDpr = this.minimap.dpr;
        this.minimap.canvas = cv;
        this.minimap.ctx = mapCtx;
        this.minimap.dpr = dens;
        renderMinimap(eng, this.minimap);
        mapCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.minimap.canvas = prev;
        this.minimap.ctx = prevCtx;
        this.minimap.dpr = prevDpr;
      }
    }

    body.querySelectorAll('[data-travel]').forEach(b => b.addEventListener('click', () => {
      if (eng.fastTravel(b.dataset.travel)) this.closeModal();
    }));

    body.querySelectorAll('[data-new-world]').forEach(b => b.addEventListener('click', () => {
      if (typeof window !== 'undefined' && !window.confirm('Сгенерировать новый мир? Прогресс героя, уровни и предметы сохранятся, но карта, здания и транспорт создадутся заново.')) return;
      eng.regenerateWorld();
      eng.saveGame(true);
      this.closeModal();
      this.engine.pushToast('🌍 Новый мир сгенерирован! Исследуй новые земли', '#4ade80');
      this.openModal('map');
    }));
  }

  // OPEN WORLD: сводка исследования — сколько найдено руин, пещер, полей.
  renderExplorationSummary(eng) {
    const w = eng.world;
    const landmarks = w.landmarks || [];
    const ruins = landmarks.filter(l => l.type === 'ruin');
    const finds = landmarks.filter(l => l.type === 'landmark');
    const caches = landmarks.filter(l => l.type === 'hidden_cache');
    const caves = w.caves || [];
    const fields = w.fields || [];
    const found = (list) => list.filter(l => l.discovered).length;
    const total = ruins.length + finds.length + caches.length + caves.length;
    const opened = found(ruins) + found(finds) + found(caches) + found(caves);
    const pct = total ? Math.round((opened / total) * 100) : 0;
    const near = eng.nearestLandmark ? eng.nearestLandmark(eng.player.x, eng.player.y, true) : null;
    const hint = near ? `Ближайшее неоткрытое место: ${near.landmark.name} — ${Math.round(near.dist * 0.1)} м` : 'Все места уже открыты!';
    return `
      <div class="section-title" style="margin-top:12px">🧭 Исследование мира — ${opened}/${total} (${pct}%)</div>
      <div class="res-pills">
        <span class="res-pill">🏛️ Руины: ${found(ruins)}/${ruins.length}</span>
        <span class="res-pill">🕳️ Пещеры: ${found(caves)}/${caves.length}</span>
        <span class="res-pill">🗿 Достопримечательности: ${found(finds)}/${finds.length}</span>
        <span class="res-pill">💎 Тайники: ${found(caches)}/${caches.length}</span>
        <span class="res-pill">🌾 Полей: ${fields.length}</span>
      </div>
      <div class="card-desc">${hint}</div>
      ${near ? `<div class="card-actions"><button class="action-btn" data-set-objective="${Math.round(near.landmark.x)},${Math.round(near.landmark.y)},${near.landmark.name}">📍 Отметить ближайшее место целью</button></div>` : ''}
    `;
  }

  // ── VEXMORA 3.0: Фракции Эпохи Павших Богов ───────────────────────────
  renderFactionsTab(body) {
    const eng = this.engine;
    const choiceHtml = eng.storyChoices?.main
      ? `<div class="res-pills"><span class="res-pill">📖 Сюжетный выбор: вы встали на сторону ${eng.storyChoices.main === 'coven' ? '🔮 Ковена Бездны' : '🌅 Ордена Рассвета'}</span></div>`
      : `<div class="section-title">📖 Сюжетная развилка Эпохи Павших Богов</div>
         <div class="grid-cards">
           <div class="item-card"><div class="card-title">🌅 Клятва Ордену Рассвета</div><div class="card-desc">+30 репутации Рассвета, −15 Ковена. Свет против тьмы.</div><div class="card-actions"><button class="action-btn gold" data-choice="side_dawn">Присягнуть Рассвету</button></div></div>
           <div class="item-card"><div class="card-title">🔮 Дар Ковена Бездны</div><div class="card-desc">+30 репутации Ковена, −15 Рассвета. Сила тьмы имеет цену.</div><div class="card-actions"><button class="action-btn" data-choice="side_coven">Принять дар Ковена</button></div></div>
         </div>`;

    body.innerHTML = `
      ${this.renderResourceStrip()}
      ${choiceHtml}
      <div class="section-title">🏳️ Фракции мира (репутация: победы над боссами регионов +25..40, сюжетные выборы)</div>
      <div class="grid-cards">
        ${Object.values(FACTIONS).map(f => {
          const repVal = eng.factionRep?.[f.id] || 0;
          const unlocked = repVal >= 40;
          const owned = eng.inventory.weapons.includes(f.itemWeapon);
          const w = WEAPONS[f.itemWeapon];
          return `
          <div class="item-card ${unlocked ? 'equipped' : ''}">
            <div class="card-head"><span class="card-title">${f.icon} ${f.name}</span><small style="color:${unlocked ? '#4ade80' : '#f59e0b'}">Репутация: ${repVal}/40${unlocked ? ' · Магазин открыт' : ''}</small></div>
            <div class="card-desc">${f.desc}<br/>Регион: <b>${f.region}</b> · Босс-покровитель: ${BOSSES[f.bossId]?.name || ''}<br/>Фракционное оружие: <b style="color:#fbbf24">${w?.name}</b> — ${f.itemCost}🪙</div>
            <div class="card-actions">
              <button class="action-btn gold" data-faction-boss="${f.bossId}">📍 К боссу фракции</button>
              <button class="action-btn ${unlocked && !owned ? 'green' : ''}" data-faction-buy="${f.id}" ${owned ? 'disabled' : ''}>${owned ? '✓ Получено' : unlocked ? `Купить за ${f.itemCost}🪙` : '🔒 Нужна репутация 40'}</button>
            </div>
          </div>`;
        }).join('')}
      </div>
      <div class="section-title">🏟️ Испытания Арен (волновые подземелья)</div>
      <div class="grid-cards">
        ${Object.values(TRIALS).map(t => {
          const done = eng.trialsDone?.includes(t.id);
          return `<div class="item-card ${done ? 'equipped' : ''}"><div class="card-head"><span class="card-title">${t.icon} ${t.name}</span><small>${done ? '✓ Пройдено' : `${t.waves} волны`}</small></div><div class="card-desc">${t.desc}</div><div class="card-actions"><button class="action-btn ${done ? '' : 'gold'}" data-trial-start="${t.id}">${done ? 'Пройти ещё раз' : '⚔️ Начать испытание'}</button></div></div>`;
        }).join('')}
      </div>
    `;
    this.bindObjectiveButtons(body);
    body.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => {
      eng.makeStoryChoice(b.dataset.choice);
      this.updateHud(true);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-faction-buy]').forEach(b => b.addEventListener('click', () => {
      eng.buyFactionItem(b.dataset.factionBuy);
      this.updateHud(true);
      this.renderModalTab();
    }));
    body.querySelectorAll('[data-faction-boss]').forEach(b => b.addEventListener('click', () => {
      const boss = BOSSES[b.dataset.factionBoss];
      if (boss) { eng.setObjective(boss.x, boss.y, `👹 ${boss.name}`); this.closeModal(); }
    }));
    body.querySelectorAll('[data-trial-start]').forEach(b => b.addEventListener('click', () => {
      if (eng.startTrial(b.dataset.trialStart)) this.closeModal();
    }));
  }

  renderAchievementsTab(body) {
    const eng = this.engine;
    body.innerHTML = `
      <div class="res-pills">
        <span class="res-pill">💀 Убито врагов: ${eng.stats.totalKills}</span>
        <span class="res-pill">💥 Взрывов: ${eng.stats.explosionsTriggered || 0}</span>
        <span class="res-pill">🗝️ Секретов: ${eng.discoveredSecrets.length}/${SECRETS.length}</span>
        <span class="res-pill">☠️ Боссов: ${eng.defeatedBosses.length}/${Object.keys(BOSSES).length}</span>
        <span class="res-pill">🆘 Спасено людей: ${eng.rescuedIds.length}/${RESCUE_MISSIONS.length}</span>
        <span class="res-pill">✨ Артефактов: ${(eng.artifacts || []).length}/${Object.keys(ARTIFACTS).length}</span>
        <span class="res-pill">💜 Элиты убито: ${eng.stats.eliteKills || 0}</span>
        <span class="res-pill">🌌 Локаций RISE: ${(eng.discoveredLocations || []).length}/${Object.keys(LOCATIONS).length}</span>
        <span class="res-pill">🎯 Спецопераций: ${eng.stats.contractsDone || 0}</span>
        <span class="res-pill">🔧 Модификаций: ${eng.stats.modsInstalled || 0}</span>
        <span class="res-pill">🏰 Улучшений Базы: ${eng.stats.baseUpgrades || 0}</span>
      </div>
      <div class="section-title">🏅 Достижения (${eng.unlockedAchievements.length}/${ACHIEVEMENTS.length})</div>
      <div class="grid-cards">
        ${ACHIEVEMENTS.map(a => {
          const ok = eng.unlockedAchievements.includes(a.id);
          return `
            <div class="item-card ${ok ? 'equipped' : ''}">
              <div class="card-head">
                <span class="card-title">${ok ? a.icon : '🔒'} ${a.name}</span>
                <small style="color:#fbbf24">+${a.reward}🪙</small>
              </div>
              <div class="card-desc">${a.desc}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  // Ближайший пресет прозрачности — чтобы подсветить выбранную кнопку
  hudOpacityLevel() {
    const v = Number(this.engine.settings.hudOpacity);
    const cur = Number.isFinite(v) ? v : 0.85;
    const presets = [['solid', 1], ['normal', 0.85], ['light', 0.62], ['ghost', 0.42]];
    let best = presets[0];
    for (const pr of presets) if (Math.abs(pr[1] - cur) < Math.abs(best[1] - cur)) best = pr;
    return best[0];
  }

  renderSettingsTab(body) {
    const eng = this.engine;
    const s = eng.settings;

    body.innerHTML = `
      <div class="section-title">⚙️ Настройки и Оптимизация под Android</div>
      <div class="grid-cards">
        <div class="item-card">
          <div class="card-title">🎚 Качество 3D-графики</div>
          <div class="card-desc">Тени, дальность прорисовки, плотность частиц и разрешение текстур. «Ультра» — тени 4096 и радиус обзора 6 чанков.</div>
          <div class="card-actions">
            <button class="action-btn ${(s.quality3d || 'high') === 'low' ? 'gold' : ''}" data-q3="low">Низкое</button>
            <button class="action-btn ${(s.quality3d || 'high') === 'medium' ? 'gold' : ''}" data-q3="medium">Среднее</button>
            <button class="action-btn ${(s.quality3d || 'high') === 'high' ? 'gold' : ''}" data-q3="high">Высокое</button>
            <button class="action-btn ${(s.quality3d || 'high') === 'ultra' ? 'gold' : ''}" data-q3="ultra">Ультра</button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">🔍 Резкость на экране (DPI)</div>
          <div class="card-desc">
            Экран устройства: <b>${describeDpi(screenDensity(s.quality3d || 'high', { mode: s.sharpness || 'auto' }))}</b>.
            «Максимум» рисует каждый физический пиксель — картинка предельно резкая,
            но на слабом телефоне может просесть FPS. «Экономия» рисует в 1× и растягивает:
            быстрее и холоднее, но заметно мягче. Авто держит баланс по качеству графики.
          </div>
          <div class="card-actions">
            <button class="action-btn ${s.sharpness === 'efficient' ? 'gold' : ''}" data-sharp="efficient">Экономия</button>
            <button class="action-btn ${(!s.sharpness || s.sharpness === 'auto') ? 'gold' : ''}" data-sharp="auto">Авто</button>
            <button class="action-btn ${s.sharpness === 'max' ? 'gold' : ''}" data-sharp="max">Максимум</button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">📱 Плотность эффектов</div>
          <div class="card-desc">Сколько частиц и врагов держать в памяти. «Низкое» — для слабых телефонов.</div>
          <div class="card-actions">
            <button class="action-btn ${s.quality === 'low' ? 'gold' : ''}" data-q="low">Низкое</button>
            <button class="action-btn ${s.quality === 'medium' ? 'gold' : ''}" data-q="medium">Среднее</button>
            <button class="action-btn ${s.quality === 'high' ? 'gold' : ''}" data-q="high">Высокое</button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">🔊 Звук и прицеливание</div>
          <div class="card-desc">Звуки выстрелов/взрывов и умная помощь прицеливания.</div>
          <div class="card-actions">
            <button class="action-btn ${s.sound ? 'green' : ''}" id="btn-toggle-sound">
              ${s.sound ? '🔊 Звук: ВКЛ' : '🔇 Звук: ВЫКЛ'}
            </button>
            <button class="action-btn ${s.autoAim ? 'green' : ''}" id="btn-toggle-aim">
              ${s.autoAim ? '🎯 Автоприцел: ВКЛ' : '🎯 Автоприцел: ВЫКЛ'}
            </button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">🫥 Прозрачность кнопок</div>
          <div class="card-desc">Насколько плотно выглядят кнопки управления поверх мира. Меньше значение — больше обзора. Текущее: ${Math.round((Number.isFinite(Number(s.hudOpacity)) ? Number(s.hudOpacity) : 0.85) * 100)}%</div>
          <div class="card-actions">
            <button class="action-btn ${this.hudOpacityLevel() === 'solid' ? 'gold' : ''}" data-hud-op="1">Плотные</button>
            <button class="action-btn ${this.hudOpacityLevel() === 'normal' ? 'gold' : ''}" data-hud-op="0.85">Обычные</button>
            <button class="action-btn ${this.hudOpacityLevel() === 'light' ? 'gold' : ''}" data-hud-op="0.62">Прозрачные</button>
            <button class="action-btn ${this.hudOpacityLevel() === 'ghost' ? 'gold' : ''}" data-hud-op="0.42">Минимальные</button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">📊 Счётчик FPS</div>
          <div class="card-desc">Показать частоту кадров на верхней панели.</div>
          <div class="card-actions">
            <button class="action-btn ${s.showFps ? 'green' : ''}" id="btn-toggle-fps">
              ${s.showFps ? 'FPS: Показан' : 'FPS: Скрыт'}
            </button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">⚡ Режим повышенной сложности</div>
          <div class="card-desc">${eng.defeatedBosses.includes('boss_fallen_god') ? 'Враги: +50% HP и +50% опыта, +30% урона. Для настоящих героев Эпохи!' : 'Откроется после победы над секретным Павшем Богом Азаротом в Землях Павших Богов.'}</div>
          <div class="card-actions">
            <button class="action-btn ${eng.hardMode ? 'gold' : ''}" id="btn-toggle-hardmode">
              ${eng.hardMode ? '⚡ Сложность: ПОВЫШЕННАЯ' : '⚡ Сложность: Обычная'}
            </button>
          </div>
        </div>

        <div class="item-card">
          <div class="card-title">💾 Сохранение прогресса</div>
          <div class="card-desc">Прогресс автоматически сохраняется каждые 20 секунд и при важных событиях.</div>
          <div class="card-actions">
            <button class="action-btn gold" id="btn-save-now">💾 Сохранить сейчас</button>
            <button class="action-btn" id="btn-exit-title">🏠 На главный экран</button>
          </div>
        </div>
      </div>
    `;

    body.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => {
      s.quality = b.dataset.q;
      eng.saveGame(true);
      this.renderModalTab();
    }));

    body.querySelectorAll('[data-q3]').forEach(b => b.addEventListener('click', () => {
      s.quality3d = b.dataset.q3;
      s.quality3dAuto = false;   // выбор игрока отключает автоподбор по устройству
      if (this.game3d) this.game3d.applyQuality(s.quality3d);
      eng.saveGame(true);
      this.renderModalTab();
    }));

    body.querySelectorAll('[data-sharp]').forEach(b => b.addEventListener('click', () => {
      this.applySharpness(b.dataset.sharp);
      eng.saveGame(true);
      this.renderModalTab();
    }));

    body.querySelectorAll('[data-hud-op]').forEach(b => b.addEventListener('click', () => {
      s.hudOpacity = Number(b.dataset.hudOp);
      this.applyHudOpacity();
      eng.saveGame(true);
      this.renderModalTab();
    }));

    document.getElementById('btn-toggle-hardmode')?.addEventListener('click', () => {
      eng.toggleHardMode();
      this.renderModalTab();
    });

    document.getElementById('btn-toggle-sound')?.addEventListener('click', () => {
      s.sound = !s.sound;
      eng.sound.enabled = s.sound;
      eng.saveGame(true);
      this.renderModalTab();
    });

    document.getElementById('btn-toggle-aim')?.addEventListener('click', () => {
      s.autoAim = !s.autoAim;
      eng.saveGame(true);
      this.renderModalTab();
    });

    document.getElementById('btn-toggle-fps')?.addEventListener('click', () => {
      s.showFps = !s.showFps;
      eng.saveGame(true);
      this.renderModalTab();
    });

    document.getElementById('btn-save-now')?.addEventListener('click', () => {
      eng.saveGame(false);
      this.closeModal();
    });

    document.getElementById('btn-exit-title')?.addEventListener('click', () => {
      eng.saveGame(true);
      this.closeModal();
      this.els.hud.classList.add('hidden');
      // Возврат в главное меню: титул теперь не карточка, а панель поверх
      // 3D-сцены. Мало показать title-screen — нужно вернуть состояние меню
      // (профиль, скрытые разделы) и включить сцену, иначе экран остаётся
      // пустым. За это отвечает onReturnToTitle из main.js.
      if (typeof this.onReturnToTitle === 'function') this.onReturnToTitle();
      else {
        this.els.titleScreen.classList.remove('hidden');
        this.refreshTitleScreen();
      }
    });
  }
}
