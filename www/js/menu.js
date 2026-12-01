// VEXMORA — контроллер главного меню.
//
// Меню — не картинка с кнопками: каждый пункт ведёт в настоящую систему игры.
//   ИГРАТЬ      → новая игра (прогресс сохраняется как раньше)
//   ПРОДОЛЖИТЬ  → загрузка последней сессии из localStorage
//   ПЕРСОНАЖ    → экран осмотра: 3D-камера подходит к герою, внешность и
//                 экипировка меняются на живой модели из сохранения
//   ИНВЕНТАРЬ   → оружие в руках и быстрый доступ, «полный арсенал» уходит
//                 в игровую вкладку
//   НАСТРОЙКИ   → те же настройки, что в игре (общий рендер ui.renderSettingsTab)
//   МИР VEXMORA → земли, боссы, легенды; кнопка запускает игру
//   ВЫХОД       → корректное закрытие (Android/браузер), с подтверждением
//
// Меню ничего не рисует само: 3D-сцену ведёт js3d/ui/title-scene.js, а этот
// файл связывает её с движком и разметкой.

import { WEAPONS, ARMORS, BOSSES, BIOMES } from './data.js';

const LOOK_KEY = 'vexmora_player_look_v1';

export class MainMenu {
  constructor(options = {}) {
    this.engine = options.engine;
    this.ui = options.ui;
    this.onStart = options.onStart || (() => {});
    this.onOpenGameTab = options.onOpenGameTab || (() => {});
    this.onQuit = options.onQuit || (() => {});
    this.scene = null;                 // TitleScene, подключается позже
    this.activeScreen = null;
    this.visible = true;
    this._built = false;

    this.els = {
      root: document.getElementById('title-screen'),
      panel: document.getElementById('menu-panel'),
      confirm: document.getElementById('menu-confirm'),
      confirmText: document.getElementById('menu-confirm-text'),
      profileName: document.getElementById('menu-profile-name'),
      profileSub: document.getElementById('menu-profile-sub'),
      avatar: document.getElementById('menu-avatar'),
      saveNote: document.getElementById('menu-save-note'),
      newNote: document.getElementById('menu-new-note'),
      invNote: document.getElementById('menu-inv-note'),
      badgeLevel: document.getElementById('menu-badge-level'),
      badgeBosses: document.getElementById('menu-badge-bosses'),
      badgeLands: document.getElementById('menu-badge-lands'),
      version: document.getElementById('menu-version'),
      status: document.getElementById('menu-scene-status'),
      statusText: document.getElementById('menu-scene-status-text')
    };
  }

  // ── Жизненный цикл ──────────────────────────────────────────────────────
  build() {
    if (this._built) return this;
    this._built = true;
    this.bindButtons();
    this.restoreLook();
    this.detectPerfMode();
    this.refresh();
    return this;
  }

  // Слабый телефон: убираем дорогую косметику (размытие подложек, блики,
  // дымку). Композиция и читаемость остаются прежними — меняется только
  // стоимость пикселя. Порог по ядрам/памяти, как в detectQuality3D.
  detectPerfMode() {
    let lite = false;
    try {
      const nav = navigator || {};
      const cores = nav.hardwareConcurrency || 4;
      const mem = nav.deviceMemory || 4;
      lite = cores <= 4 && mem <= 3;
    } catch { lite = false; }
    if (lite) document.body.classList.add('perf-lite');
    this.perfLite = lite;
    return lite;
  }

  bindButtons() {
    const root = this.els.root;
    if (!root) return;

    // Главные пункты: один обработчик на панель, поведение по data-menu.
    this.els.panel?.querySelectorAll('[data-menu]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.engine?.sound?.play?.('ui');
        this.pressFeedback(btn);
        this.choose(btn.dataset.menu);
      });
    });

    // Возврат из любого раздела
    root.querySelectorAll('[data-menu-back]').forEach((b) => {
      b.addEventListener('click', () => {
        this.engine?.sound?.play?.('ui');
        this.closeScreen();
      });
    });

    // Переход в игровую вкладку из меню: раздел закрывается, а дальше
    // решение за владельцем (main.js откроет вкладку внутри игры).
    root.querySelectorAll('[data-open-game-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.onOpenGameTab(b.dataset.openGameTab);
      });
    });

    // Подтверждение выхода
    this.els.confirm?.querySelectorAll('[data-confirm]').forEach((b) => {
      b.addEventListener('click', () => {
        const action = b.dataset.confirm;
        this.els.confirm.classList.add('hidden');
        if (action === 'exit') this.quit();
      });
    });

    // Тап по фону подтверждения = «остаться»
    this.els.confirm?.addEventListener('click', (e) => {
      if (e.target === this.els.confirm) this.els.confirm.classList.add('hidden');
    });

    document.getElementById('btn-world-play')?.addEventListener('click', () => this.startGame(false));

    // Escape: закрывает раздел, а из главного экрана — ничего не ломает
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.visible) return;
      if (!this.els.confirm?.classList.contains('hidden')) {
        this.els.confirm.classList.add('hidden');
        return;
      }
      if (this.activeScreen) this.closeScreen();
    });
  }

  // Тактильный отклик нажатия: короткая анимация масштаба, чтобы нажатие
  // чувствовалось даже там, где нет вибрации.
  pressFeedback(btn) {
    btn.classList.remove('is-pressed');
    void btn.offsetWidth;
    btn.classList.add('is-pressed');
    setTimeout(() => btn.classList.remove('is-pressed'), 220);
    try { navigator.vibrate?.(8); } catch { /* вибрация не разрешена */ }
  }

  // ── Состояние ───────────────────────────────────────────────────────────
  hasSave() {
    return !!this.engine?.hasSave?.();
  }

  // Данные последнего сохранения для профиля. Читаем прямо из localStorage:
  // движок при старте меню ещё не загружен, а показать уровень героя надо.
  peekSave() {
    try {
      const raw = localStorage.getItem('horizon_rp_save_v2');
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data?.player) return null;
      return {
        level: data.player.level || 1,
        savedAt: data.savedAt || 0,
        bosses: (data.defeatedBosses || []).length,
        lands: (data.discoveredLandmarks || []).length + (data.discoveredLocations || []).length,
        weapon: data.inventory?.equippedWeapon || 'sword',
        armor: data.equippedArmor || null,
        day: data.dayCount || 1
      };
    } catch {
      return null;
    }
  }

  refresh() {
    const save = this.peekSave();
    const has = !!save;

    // Кнопка «Играть»: с сохранением она честно предупреждает, что начнётся
    // новый забег, а «Продолжить» появляется только когда есть что продолжать.
    if (this.els.newNote) {
      this.els.newNote.textContent = has ? 'Начать заново' : 'Новое приключение';
    }
    document.getElementById('btn-continue-game')?.classList.toggle('hidden', !has);

    if (this.els.saveNote) {
      const when = save?.savedAt ? this.formatAge(save.savedAt) : '';
      this.els.saveNote.textContent = save
        ? `Ур. ${save.level}${when ? ' · ' + when : ''}`
        : 'Последняя сессия';
    }

    if (this.els.profileName) {
      this.els.profileName.textContent = has ? 'СТРАННИК VEXMORA' : 'БЕЗЫМЯННЫЙ СТРАННИК';
    }
    if (this.els.profileSub) {
      this.els.profileSub.textContent = save
        ? `Ур. ${save.level} · День ${save.day} · ${save.armor ? 'в броне' : 'без брони'}`
        : 'Ур. 1 · Сохранения пока нет';
    }
    if (this.els.avatar) this.els.avatar.textContent = has ? '🛡' : '⚔';

    if (this.els.badgeLevel) this.els.badgeLevel.textContent = String(save?.level ?? 1);
    if (this.els.badgeBosses) this.els.badgeBosses.textContent = String(save?.bosses ?? 0);
    if (this.els.badgeLands) this.els.badgeLands.textContent = String(save?.lands ?? 0);

    if (this.els.invNote) {
      this.els.invNote.textContent = has ? 'Предметы и арсенал' : 'Снаряжение по умолчанию';
    }
  }

  formatAge(ts) {
    const sec = Math.max(0, (Date.now() - ts) / 1000);
    if (sec < 90) return 'только что';
    if (sec < 3600) return `${Math.round(sec / 60)} мин назад`;
    if (sec < 86400) return `${Math.round(sec / 3600)} ч назад`;
    return `${Math.round(sec / 86400)} дн назад`;
  }

  // ── Пункты меню ─────────────────────────────────────────────────────────
  choose(item) {
    switch (item) {
      case 'new':      return this.startGame(false);
      case 'continue': return this.startGame(true);
      case 'character':return this.openScreen('character');
      case 'inventory':return this.openScreen('inventory');
      case 'settings': return this.openScreen('settings');
      case 'world':    return this.openScreen('world');
      case 'exit':     return this.askExit();
      default:         return undefined;
    }
  }

  startGame(loadSaved) {
    this.engine?.sound?.unlock?.();
    this.onStart(!!loadSaved);
  }

  askExit() {
    if (!this.els.confirm) { this.quit(); return; }
    if (this.els.confirmText) {
      this.els.confirmText.textContent = this.hasSave()
        ? 'Прогресс сохранён и не потеряется.'
        : 'Игровой прогресс ещё не создан.';
    }
    this.els.confirm.classList.remove('hidden');
  }

  // Закрытие игры. В APK это сворачивание приложения (историю браузера трогать
  // нельзя — пользователь вернётся в пустую вкладку), в вебе — честный close(),
  // а если браузер его блокирует, показываем экран «можно закрыть».
  quit() {
    try { this.engine?.saveGame?.(true); } catch { /* сохранение не критично */ }
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (cap?.Plugins?.App?.minimizeApp) {
      cap.Plugins.App.minimizeApp();
      return;
    }
    if (cap?.Plugins?.App?.exitApp) {
      cap.Plugins.App.exitApp();
      return;
    }
    if (typeof window !== 'undefined' && window.__vexmoraQuit) {
      window.__vexmoraQuit(this.hasSave());
      return;
    }
    try { window.close(); } catch { /* браузер не разрешил */ }
    this.onQuit();
  }

  // ── Разделы ─────────────────────────────────────────────────────────────
  // Открытие раздела: экран выезжает, 3D-сцена меняет ракурс, панель кнопок
  // уходит назад. Переходы — CSS-классы, так что они плавные на любом железе.
  openScreen(name) {
    if (!this.els.root) return;
    this.activeScreen = name;
    this.els.root.dataset.screen = name;
    this.els.root.classList.add('is-screen-open');
    this.els.panel?.classList.add('is-behind');

    document.querySelectorAll('.menu-screen').forEach((el) => {
      const on = el.dataset.screen === name;
      el.classList.toggle('hidden', !on);
      if (on) {
        el.classList.remove('is-leaving');
        void el.offsetWidth;
        el.classList.add('is-entering');
        setTimeout(() => el.classList.remove('is-entering'), 420);
      }
    });

    if (name === 'character') this.renderCharacterScreen();
    else if (name === 'inventory') this.renderInventoryScreen();
    else if (name === 'settings') this.renderSettingsScreen();
    else if (name === 'world') this.renderWorldScreen();

    // Камера подходит к герою только в осмотре персонажа: в остальных
    // разделах лучше видеть локацию целиком, она и есть фон.
    this.scene?.focusHero?.(name === 'character');
    this.engine?.sound?.play?.('open');
  }

  closeScreen() {
    this.activeScreen = null;
    if (!this.els.root) return;
    delete this.els.root.dataset.screen;
    this.els.root.classList.remove('is-screen-open');
    this.els.panel?.classList.remove('is-behind');
    document.querySelectorAll('.menu-screen').forEach((el) => {
      if (el.classList.contains('hidden')) return;
      el.classList.add('is-leaving');
      setTimeout(() => {
        el.classList.add('hidden');
        el.classList.remove('is-leaving');
      }, 220);
    });
    this.scene?.focusHero?.(false);
    this.engine?.sound?.play?.('close');
  }

  // ── ПЕРСОНАЖ ────────────────────────────────────────────────────────────
  // Тот же герой, что и в бою, — но здесь на него можно посмотреть вблизи и
  // сменить внешность. Причёска и борода пересобирают голову на живой модели.
  renderCharacterScreen() {
    const look = this.look;
    const hairRow = document.getElementById('look-hair');
    const beardRow = document.getElementById('look-beard');
    if (!hairRow || !beardRow) return;

    // Пять причёсок: разные семена дают разный рисунок прядей. Превью — те же
    // emoji-стили, что и в остальном интерфейсе игры, без новых ассетов.
    const hairs = [
      { id: 1, name: 'Классика', icon: '💇' },
      { id: 2, name: 'Волна', icon: '🌊' },
      { id: 3, name: 'Пряди', icon: '🧵' },
      { id: 4, name: 'Короткая', icon: '✂️' },
      { id: 5, name: 'Дикая', icon: '🌪' }
    ];
    hairRow.innerHTML = `
      <div class="ms-section-sub">Причёска</div>
      <div class="ms-choices">
        ${hairs.map(h => `
          <button class="ms-choice ${look.hairSeed === h.id ? 'is-active' : ''}"
                  type="button" data-hair="${h.id}">
            <span class="msc-icon">${h.icon}</span>
            <span class="msc-label">${h.name}</span>
          </button>`).join('')}
      </div>`;

    beardRow.innerHTML = `
      <div class="ms-section-sub">Борода</div>
      <div class="ms-choices">
        <button class="ms-choice ${!look.beard ? 'is-active' : ''}" type="button" data-beard="0">
          <span class="msc-icon">🧑</span><span class="msc-label">Без бороды</span>
        </button>
        <button class="ms-choice ${look.beard ? 'is-active' : ''}" type="button" data-beard="1">
          <span class="msc-icon">🧔</span><span class="msc-label">С бородой</span>
        </button>
      </div>`;

    hairRow.querySelectorAll('[data-hair]').forEach((b) => {
      b.addEventListener('click', () => {
        this.setLook({ ...this.look, hairSeed: Number(b.dataset.hair) });
        this.renderCharacterScreen();
      });
    });
    beardRow.querySelectorAll('[data-beard]').forEach((b) => {
      b.addEventListener('click', () => {
        this.setLook({ ...this.look, beard: b.dataset.beard === '1' });
        this.renderCharacterScreen();
      });
    });

    this.renderGearList();
  }

  // Список экипировки: то, что реально есть у героя. Надетое подсвечено,
  // нажатие надевает комплект — и на модели это видно сразу.
  renderGearList() {
    const slot = document.getElementById('gear-list');
    if (!slot) return;
    const owned = this.engine?.ownedArmors || [];
    const equipped = this.engine?.equippedArmor || null;
    const weaponId = this.engine?.inventory?.equippedWeapon || 'sword';
    const weaponName = WEAPONS[weaponId]?.name || 'Клинок странника';

    const armorHtml = owned.length
      ? owned.map((id) => {
          const a = ARMORS[id] || { name: id, icon: '🛡', def: 0 };
          return `
            <button class="gear-item ${id === equipped ? 'is-active' : ''}" type="button" data-armor="${id}">
              <span class="gi-icon">${a.icon || '🛡'}</span>
              <span class="gi-body">
                <span class="gi-name">${a.name}</span>
                <span class="gi-note">Защита ${Math.round((a.def || 0) * 100)}%</span>
              </span>
            </button>`;
        }).join('')
      : `<div class="ms-empty">Комплектов брони пока нет — они выпадают с боссов и продаются в кузнице.</div>`;

    slot.innerHTML = `
      <div class="ms-section-sub">Оружие</div>
      <div class="gear-item is-static">
        <span class="gi-icon">⚔️</span>
        <span class="gi-body">
          <span class="gi-name">${weaponName}</span>
          <span class="gi-note">В руках героя</span>
        </span>
      </div>
      <div class="ms-section-sub">Броня</div>
      ${armorHtml}
      <div class="ms-section-sub">Под внешним видом</div>
      <div class="ms-note">Смена внешности и экипировки применяется к модели в игре и сохраняется в профиле.</div>`;

    slot.querySelectorAll('[data-armor]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.armor;
        if (this.engine.equippedArmor === id) return;
        this.engine.equipArmor?.(id);
        this.engine.saveGame?.(true);
        this.scene?.syncHeroEquipment?.(true);
        this.renderGearList();
        this.engine?.sound?.play?.('ui');
      });
    });
  }

  // ── ИНВЕНТАРЬ ───────────────────────────────────────────────────────────
  renderInventoryScreen() {
    const eng = this.engine;
    const inv = eng?.inventory;
    const weaponSlot = document.getElementById('inv-weapon');
    const chips = document.getElementById('inv-chips');
    const summary = document.getElementById('inv-summary');
    if (!weaponSlot || !chips) return;

    const wId = inv?.equippedWeapon || 'sword';
    const def = WEAPONS[wId] || null;
    const name = def?.name || 'Меч странника';
    const dmg = eng?.getWeaponDamage ? eng.getWeaponDamage(wId) : '—';
    const rarity = def?.rarity || 'common';

    weaponSlot.innerHTML = `
      <div class="iw-card rarity-${rarity}">
        <div class="iw-icon">${def?.icon ? `<img src="${def.icon}" alt="" />` : '⚔️'}</div>
        <div class="iw-body">
          <div class="iw-name">${name}</div>
          <div class="iw-stats">
            <span>Урон <b>${dmg}</b></span>
            <span>Дальность <b>${eng?.getWeaponRange ? eng.getWeaponRange(wId) : '—'}</b></span>
          </div>
          <div class="iw-desc">${def?.desc || 'Проверенный клинок, который не подводил.'}</div>
        </div>
      </div>`;

    const weapons = (inv?.weapons || []).slice(0, 8);
    chips.innerHTML = weapons.map((id) => {
      const d = WEAPONS[id];
      if (!d) return '';
      return `
        <button class="ms-chip ${id === wId ? 'is-active' : ''}" type="button" data-inv-weapon="${id}">
          ${d.icon ? `<img src="${d.icon}" alt="" />` : '⚔'} <span>${d.name}</span>
        </button>`;
    }).join('') || '<div class="ms-empty">Оружия пока нет.</div>';

    if (summary) {
      summary.textContent = `Монеты ${inv?.coins ?? 0} · Патроны ${inv?.ammo ?? 0} · Оружия ${inv?.weapons?.length || 0}`;
    }

    chips.querySelectorAll('[data-inv-weapon]').forEach((b) => {
      b.addEventListener('click', () => {
        eng?.equipWeapon?.(b.dataset.invWeapon);
        eng?.saveGame?.(true);
        this.scene?.syncHeroEquipment?.(true);
        this.renderInventoryScreen();
        eng?.sound?.play?.('ui');
      });
    });
  }

  // ── НАСТРОЙКИ ───────────────────────────────────────────────────────────
  // Экран наполняется тем же рендером, что и в игре: одна логика настроек на
  // два входа, поэтому значения и подписи не расходятся.
  renderSettingsScreen() {
    const slot = document.getElementById('settings-slot');
    if (!slot) return;
    if (this.ui?.renderSettingsTab) {
      this.ui.renderSettingsTab(slot);
      // В настройках меню герой не нужен крупным планом — камера отходит.
      this.scene?.focusHero?.(false);
    } else {
      slot.innerHTML = '<div class="ms-empty">Настройки недоступны.</div>';
    }
  }

  // ── МИР VEXMORA ─────────────────────────────────────────────────────────
  renderWorldScreen() {
    const slot = document.getElementById('world-slot');
    if (!slot) return;

    const lands = Object.values(BIOMES || {}).slice(0, 8);
    const bosses = Object.values(BOSSES || {});
    const defeated = new Set(this.peekSaveBosses());

    slot.innerHTML = `
      <div class="ms-section-sub">Земли Эпохи</div>
      <div class="world-lands">
        ${lands.map((b) => `
          <div class="world-land" style="--land:${b.color || '#6b7a8f'}">
            <span class="wl-swatch"></span>
            <span class="wl-body">
              <span class="wl-name">${b.name || b.id}</span>
              ${b.subtitle ? `<span class="wl-sub">${b.subtitle}</span>` : ''}
            </span>
          </div>`).join('')}
      </div>

      <div class="ms-section-sub">Поверженные боссы <span class="ms-count">${defeated.size}/${bosses.length}</span></div>
      <div class="world-bosses">
        ${bosses.slice(0, 9).map((b) => `
          <div class="world-boss ${defeated.has(b.id) ? 'is-defeated' : ''}">
            <span class="wb-icon">${defeated.has(b.id) ? '☠️' : '👹'}</span>
            <span class="wb-name">${b.name || b.id}</span>
          </div>`).join('')}
      </div>

      <div class="ms-section-sub">Летопись</div>
      <div class="ms-note ms-lore">
        Мир расколот падением богов. VEXMORA — это континент, где каждый биом помнит
        свою катастрофу: пепельные земли хранят трон Пепельного Государя, ледяная
        пустошь — сердце стужи, а под руинами спит Азарот, Павший Бог.
        Исследуйте земли, свергайте боссов, собирайте комплекты брони и оружия.
      </div>`;
  }

  peekSaveBosses() {
    try {
      const raw = localStorage.getItem('horizon_rp_save_v2');
      if (!raw) return [];
      return JSON.parse(raw)?.defeatedBosses || [];
    } catch {
      return [];
    }
  }

  // ── Внешность ───────────────────────────────────────────────────────────
  // Хранится отдельно от сохранения: это «постоянный» облик игрока, который
  // применяется при создании героя. Так смена причёски в главном меню не
  // ломает сейв и работает даже до первой игры.
  get look() {
    return this._look || (this._look = { hairSeed: 1, beard: false });
  }

  setLook(next) {
    this._look = {
      hairSeed: Number(next.hairSeed) || 1,
      beard: !!next.beard
    };
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(this._look)); } catch { /* приватный режим */ }
    this.scene?.applyLook?.(this._look);
    this.engine?.sound?.play?.('ui');
  }

  restoreLook() {
    try {
      const raw = localStorage.getItem(LOOK_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      this._look = { hairSeed: Number(data.hairSeed) || 1, beard: !!data.beard };
    } catch {
      this._look = { hairSeed: 1, beard: false };
    }
  }

  // ── Служебное ───────────────────────────────────────────────────────────
  setScene(scene) {
    this.scene = scene;
    if (scene) {
      scene.applyLook?.(this.look);
      scene.syncHeroEquipment?.(true);
    }
    this.hideStatus();
  }

  showStatus(text) {
    if (!this.els.status) return;
    this.els.status.classList.remove('hidden', 'is-error');
    if (text && this.els.statusText) this.els.statusText.textContent = text;
  }

  failStatus(text) {
    if (!this.els.status) return;
    this.els.status.classList.remove('hidden');
    this.els.status.classList.add('is-error');
    if (this.els.statusText) this.els.statusText.textContent = text;
  }

  hideStatus() {
    this.els.status?.classList.add('hidden');
  }

  setVisible(on) {
    this.visible = !!on;
    if (!on) {
      this.closeScreen();
      this.els.confirm?.classList.add('hidden');
    }
  }

  // Перед стартом игры: обновить профиль и вернуть устройство в исходное
  // состояние (сцена останется в памяти — вернувшись в меню, сразу её увидим).
  beforeStart() {
    this.refresh();
  }
}
