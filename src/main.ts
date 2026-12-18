import Phaser from 'phaser';
import { Battle, BATTLE_MODES, DEMO, UNIT_KINDS, TEMP_R1D_UNITS, TEMP_R2BAL1 } from './game/Battle';
import type { Side, UnitKind } from './game/Battle';
import { BattleScene } from './game/BattleScene';
import { WorkshopScene } from './game/WorkshopScene';
import { WEAPON_VISUALS, hasWeaponVisual } from './game/WeaponVisual';
import { APPEARANCES, DEFAULT_APPEARANCE, appearanceName } from './game/Appearance';
import { CHARACTER_VISUALS } from './game/CharacterVisual';
import { ACTIVE_WEAPONS, WEAPON_CATALOG, FAMILY_LABELS, describeCombatBehavior } from './game/WeaponCatalog';
import { CARD_POSITIONS, compileBuild, findSupportCard, HP_REGEN_INTERVAL, profileCards, socketLimit, socketsOf, supportsCard, SUPPORT_CARDS, TEMP_R2D_ARMORS, TEMP_R2D_ACCESSORIES } from './game/UnitBuild';
import type { CardPosition, EquipmentRarities, SupportCardId } from './game/UnitBuild';
import type { CompiledUnitProfile, UnitBuild } from './game/UnitBuild';
import './style.css';

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}

const tabIds = ['prepare', 'workshop', 'battle'] as const;
type GameTab = typeof tabIds[number];
const tabButtons = tabIds.map(id => element<HTMLButtonElement>('tab-' + id));
const tabPanels = tabIds.map(id => element('view-' + id));
const tabHeadings = ['title', 'workshop-heading', 'battle-heading'].map(id => element(id));
const workshop = element<HTMLDetailsElement>('workshop');
const modeSelect = element<HTMLSelectElement>('battle-mode');
const soloOption = new Option('Solo Mirror', 'solo');
modeSelect.add(soloOption);
let activeTab: GameTab = 'prepare';
const tabScroll: Record<GameTab, number> = { prepare: 0, workshop: 0, battle: 0 };

function renderTabs(): void {
  const player = document.body.dataset.uiMode === 'player';
  soloOption.text = player ? 'Solo Mirror' : BATTLE_MODES.solo.name;
  modeSelect.setAttribute('aria-describedby', player ? 'play-match-note' : 'mode-description mode-loadout pve-stage-1 pve-stage-2 pve-stage-3');
  for (const [index, tab] of tabIds.entries()) {
    const selected = tab === activeTab;
    tabButtons[index].tabIndex = selected ? 0 : -1;
    tabButtons[index].setAttribute('aria-selected', String(selected));
    const panel = tabPanels[index];
    panel.inert = player && !selected;
    if (player) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tabButtons[index].id);
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
    }
  }
  if (player && activeTab === 'workshop') workshop.open = true;
}

function showTab(tab: GameTab, focusHeading = true): void {
  const player = document.body.dataset.uiMode === 'player';
  if (player) tabScroll[activeTab] = window.scrollY;
  activeTab = tab;
  renderTabs();
  if (player) {
    window.scrollTo({ top: tabScroll[tab], behavior: 'instant' });
    if (focusHeading) tabHeadings[tabIds.indexOf(tab)].focus({ preventScroll: true });
  }
}

tabButtons.forEach((button, index) => {
  button.addEventListener('click', () => showTab(tabIds[index]));
  button.addEventListener('keydown', event => {
    const last = tabIds.length - 1;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowRight' ? (index + 1) % tabIds.length
        : event.key === 'ArrowLeft' ? (index + last) % tabIds.length : -1;
    if (target < 0) return;
    event.preventDefault();
    showTab(tabIds[target], false);
    tabButtons[target].focus({ preventScroll: true });
  });
});
element('go-workshop').addEventListener('click', () => showTab('workshop'));
element('go-prepare').addEventListener('click', () => showTab('prepare'));

function initSettings(): void {
  const key = 'laneforge.ui-mode';
  const settings = element<HTMLDialogElement>('settings');
  const opener = element<HTMLButtonElement>('open-settings');
  const choices = [...settings.querySelectorAll<HTMLInputElement>('input[name="ui-mode"]')];
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); }
  catch { /* The Player view is usable without storage. */ }
  const initial = saved === 'dev' ? 'dev' : 'player';
  document.body.dataset.uiMode = initial;
  for (const choice of choices) {
    choice.checked = choice.value === initial;
    choice.addEventListener('change', () => {
      if (!choice.checked) return;
      if (document.body.dataset.uiMode === 'player') tabScroll[activeTab] = window.scrollY;
      document.body.dataset.uiMode = choice.value;
      renderTabs();
      if (choice.value === 'player') window.scrollTo({ top: tabScroll[activeTab], behavior: 'instant' });
      try { localStorage.setItem(key, choice.value); }
      catch { /* Retain the view for this page. */ }
    });
  }
  opener.addEventListener('click', () => settings.showModal());
  element('close-settings').addEventListener('click', () => settings.close());
  settings.addEventListener('close', () => opener.focus());
}
initSettings();
renderTabs();

const battle = new Battle();
const start = element<HTMLButtonElement>('start');
const setup = element<HTMLButtonElement>('setup');
const modeDescription = element('mode-description');
const modeLoadout = element('mode-loadout');
const botTitle = element('bot-title');
const stages = ['raid', 'line', 'command'] as const;
const playMatchNotes = {
  solo: 'Cùng đội hình. Thắng bại nằm ở cách ra quân.',
  raid: 'Bot có đội riêng và dồn quân từ sớm.',
  line: 'Bot có đội riêng, giữ tuyến rồi phản công.',
  command: 'Bot có đội riêng và đổi cách ra quân theo trận.',
} as const;
const progressKey = 'laneforge.pve-progress';
function readProgress(): number {
  try {
    const raw = localStorage.getItem(progressKey);
    const progress = raw === null ? null : JSON.parse(raw) as { version?: unknown; completed?: unknown } | null;
    if (progress?.version === 1 && typeof progress.completed === 'number'
      && Number.isInteger(progress.completed) && progress.completed >= 0 && progress.completed <= stages.length) return progress.completed;
  } catch { /* Ignore unavailable storage or malformed progress. */ }
  return 0;
}
let completedStages = readProgress();
let clearedThisMatch = false;
const playStageList = element('play-stage-list');
const playMatchNote = element('play-match-note');
const stageControls = stages.map((stage, index) => {
  const label = element('pve-progress').appendChild(document.createElement('li'));
  label.id = `pve-stage-${index + 1}`;
  const [, name, difficulty] = BATTLE_MODES[stage].name.split(' · ');
  const option = new Option(BATTLE_MODES[stage].name, stage);
  modeSelect.add(option);
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.stage = stage;
  const nameText = document.createElement('strong');
  nameText.textContent = name;
  const badge = document.createElement('span');
  badge.className = 'stage-status';
  const caption = document.createElement('small');
  button.append(nameText, badge, caption);
  playStageList.appendChild(document.createElement('li')).append(button);
  button.addEventListener('click', () => changeMatch(stage));
  return { stage, option, label, button, badge, caption, difficulty };
});
function updateProgress(): void {
  for (const [index, { option, label, button, badge, caption, difficulty }] of stageControls.entries()) {
    const locked = index > completedStages;
    const completed = index < completedStages;
    option.disabled = locked;
    label.textContent = `Ải ${index + 1} · ${locked ? `Khóa — thắng Ải ${index} để mở`
      : completed ? 'Đã hoàn thành' : 'Sẵn sàng'}`;
    button.dataset.stageState = locked ? 'locked' : completed ? 'completed' : 'ready';
    badge.textContent = locked ? 'Đang khóa' : completed ? 'Đã vượt' : 'Sẵn sàng';
    caption.textContent = locked ? `Thắng ải ${index} để mở` : difficulty;
  }
}
updateProgress();
const selectionCount = element('selection-count');
const workshopControls = element<HTMLFieldSetElement>('workshop-controls');
const customSlot = element<HTMLSelectElement>('custom-slot');
const customWeapon = element<HTMLSelectElement>('custom-weapon');
const customOffhand = element<HTMLSelectElement>('custom-offhand');
const customArmor = element<HTMLSelectElement>('custom-armor');
const customAccessory = element<HTMLSelectElement>('custom-accessory');
const customAppearance = element<HTMLSelectElement>('custom-appearance');
const customSupportCard = element<HTMLSelectElement>('custom-support-card');
const cardName = (card: NonNullable<CompiledUnitProfile['supportCard']>) => `#${card.sourceStt} ${card.name}`;
const playEffect = (description: string) => description.replace(/\bTEMP_R3[A-Z0-9_]* · /g, '').replace('stack thiêu đốt', 'lượt thiêu đốt');
const socketList = element<HTMLUListElement>('card-sockets');
const positionLabels = { weapon: 'Vũ khí', armor: 'Giáp', accessory: 'Phụ kiện' } as const;
const positionControls = { weapon: customWeapon, armor: customArmor, accessory: customAccessory } as const;
let draftSockets: Partial<Record<CardPosition, SupportCardId[]>> = {};
let draftRarity: EquipmentRarities = {};
let pickerCard: SupportCardId | undefined;
const cardOptions = SUPPORT_CARDS.map(card => {
  const slot = card.kind === 'resistance' ? ` · ${card.definition.sourceType}` : '';
  const option = new Option(`${cardName(card.definition)}${slot}`, card.definition.id);
  customSupportCard.add(option);
  return { card, option };
});
const workshopScene = new WorkshopScene();
for (const appearance of APPEARANCES) {
  const option = document.createElement('option'); option.value = appearance.id; option.textContent = appearance.name;
  customAppearance.append(option);
  const button = document.createElement('button'); button.type = 'button'; button.className = 'appearance-choice';
  button.dataset.appearance = appearance.id; button.setAttribute('aria-pressed', 'false');
  const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64; canvas.setAttribute('aria-hidden', 'true');
  const image = new Image(); image.onload = () => {
    const context = canvas.getContext('2d')!; context.imageSmoothingEnabled = false;
    const visual = CHARACTER_VISUALS[appearance.id], [w, h] = visual.frame, frame = visual.idle[0];
    context.drawImage(image, frame % visual.layout[0] * w, Math.floor(frame / visual.layout[0]) * h, w, h, 0, 0, 64, 64);
  }; image.src = CHARACTER_VISUALS[appearance.id].source;
  const name = document.createElement('span'); name.textContent = appearance.name; button.append(canvas, name);
  button.addEventListener('click', () => { customAppearance.value = appearance.id; customAppearance.dispatchEvent(new Event('change', { bubbles: true })); });
  element('appearance-choices').append(button);
}
const equipmentControls = { weapon: customWeapon, offhand: customOffhand, armor: customArmor, accessory: customAccessory };
let selectedEquipment: keyof typeof equipmentControls | null = null;
const equipmentButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-equipment]')];
function renderEquipmentChoices(): void {
  element('equipment-panel').hidden = selectedEquipment === null;
  equipmentButtons.forEach(button => button.setAttribute('aria-expanded', String(button.dataset.equipment === selectedEquipment)));
  const choices = element('equipment-choices');
  const focusedChoice = choices.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.choice : undefined;
  const scrollTop = choices.scrollTop;
  choices.replaceChildren();
  if (!selectedEquipment) return;
  const control = equipmentControls[selectedEquipment];
  element('equipment-title').textContent = { weapon: 'Vũ khí chính · 23 mẫu', offhand: 'Tay phụ', armor: 'Giáp', accessory: 'Phụ kiện' }[selectedEquipment];
  const options = [...control.options];
  if (selectedEquipment === 'weapon') options.sort((a, b) => Number(hasWeaponVisual(b.value)) - Number(hasWeaponVisual(a.value)));
  for (const option of options) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'equipment-choice';
    button.dataset.choice = option.value; button.disabled = option.disabled;
    button.setAttribute('aria-pressed', String(control.value === option.value));
    const v = selectedEquipment === 'weapon' ? WEAPON_VISUALS[option.value] : undefined;
    const picture = document.createElement('span'); picture.className = 'equipment-picture';
    if (v) {
      const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48; canvas.setAttribute('aria-hidden', 'true');
      const image = new Image(); image.onload = () => {
        const context = canvas.getContext('2d')!; context.imageSmoothingEnabled = false;
        const [x, y, w, h] = v.thumbnail, s = Math.min(56 / w, 40 / h);
        context.drawImage(image, x, y, w, h, (64 - w * s) / 2, (48 - h * s) / 2, w * s, h * s);
      }; image.src = v.source; picture.append(canvas);
    } else { picture.textContent = selectedEquipment === 'weapon' ? '◇' : '—'; picture.setAttribute('aria-hidden', 'true'); }
    const text = document.createElement('span'), name = document.createElement('strong'), note = document.createElement('small');
    name.textContent = v?.name ?? option.textContent;
    const weapon = ACTIVE_WEAPONS.find(item => item.id === option.value);
    note.textContent = weapon ? `${weapon.damagePhysicalWeapon} DMG gốc · ${weapon.attackInterval}s · ${v ? 'Sprite thật' : 'Chưa có sprite'}`
      : selectedEquipment === 'offhand' ? (option.value === 'shield' ? '30 HP barrier · hình khối' : 'Không chiếm tay phụ') : '';
    text.append(name);
    if (note.textContent) text.append(note);
    button.append(picture, text);
    button.addEventListener('click', () => { control.value = option.value; control.dispatchEvent(new Event('change', { bubbles: true })); });
    choices.append(button);
  }
  choices.scrollTop = scrollTop;
  if (focusedChoice !== undefined) [...choices.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.dataset.choice === focusedChoice)?.focus({ preventScroll: true });
}
for (const button of equipmentButtons) button.addEventListener('click', () => {
  const key = button.dataset.equipment as keyof typeof equipmentControls;
  selectedEquipment = selectedEquipment === key ? null : key; renderEquipmentChoices();
  if (selectedEquipment) {
    element('equipment-title').focus({ preventScroll: true });
    element('equipment-panel').scrollIntoView({ block: 'nearest' });
  }
});
element('close-equipment').addEventListener('click', () => {
  const previous = selectedEquipment; selectedEquipment = null; renderEquipmentChoices();
  equipmentButtons.find(button => button.dataset.equipment === previous)?.focus();
});
element('try-attack').addEventListener('click', () => workshopScene.attack());
element('flip-preview').addEventListener('click', () => workshopScene.flip());
element<HTMLInputElement>('still-preview').addEventListener('change', event => workshopScene.setStill((event.target as HTMLInputElement).checked));
for (const [select, catalog] of [[customArmor, TEMP_R2D_ARMORS], [customAccessory, TEMP_R2D_ACCESSORIES]] as const) {
  for (const item of catalog) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = `${item.name} · +${item.hp} HP · ${item.speed >= 0 ? '+' : ''}${item.speed} tốc · +${item.cost} Vàng${'damage' in item && item.damage ? ' · +4 damage gốc · +0.2s CD' : ''}`;
    select.append(option);
  }
}
const equipmentLabel = (p: CompiledUnitProfile) => `${TEMP_R2D_ARMORS.find(a => a.id === p.build.equipment.armor)?.name ?? 'Không giáp'} · ${TEMP_R2D_ACCESSORIES.find(a => a.id === p.build.equipment.accessory)?.name ?? 'Không phụ kiện'}`;
let editorSlot = 0;
let loadedDraft = '';
let draftDirty = false;
let editorNotice = '';
const gripLabel = (p: CompiledUnitProfile) => p.gripMode === 'fixed_two_hand' ? 'Hai tay cố định · tay phụ trống'
  : p.shieldHp ? 'Một tay + Khiên' : p.gripMode === 'two_hand_grip' ? 'Cầm hai tay +30% · tay phụ trống' : 'Một tay · tay phụ trống';
const summaries = Array.from({ length: 5 }, (_, slot) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'build-summary';
  button.dataset.slot = String(slot);
  button.innerHTML = '<strong></strong><span></span><small></small><b>Sửa slot</b>';
  button.addEventListener('click', () => {
    if (battle.phase !== 'ready') return;
    selectEditor(slot);
    customWeapon.focus();
  });
  element('slot-summaries').append(button);
  return button;
});
for (const family of ['one_hand_slash', 'one_hand_pierce', 'one_hand_blunt', 'polearm', 'two_hand_heavy'] as const) {
  const group = document.createElement('optgroup');
  group.label = FAMILY_LABELS[family];
  for (const weapon of ACTIVE_WEAPONS.filter(item => item.animationFamily === family)) {
    const option = document.createElement('option');
    option.value = weapon.id;
    option.textContent = WEAPON_CATALOG.find(item => item.id === weapon.id)!.sourceName;
    group.append(option);
  }
  customWeapon.append(group);
}
customWeapon.value = 'axe';
function draftBuild(): UnitBuild {
  const ids = CARD_POSITIONS.flatMap(position => draftSockets[position] ?? []);
  return { coreId: 'infantry_demo', appearanceId: customAppearance.value,
    ...(ids.length === 1 ? { supportCardId: ids[0] } : ids.length > 1 ? { cardSockets: draftSockets } : {}),
    equipment: { mainHand: customWeapon.value,
    armor: customArmor.value || null, accessory: customAccessory.value || null,
    ...(Object.keys(draftRarity).length ? { socketRarity: draftRarity } : {}),
    offHand: customOffhand.value === 'shield' ? { kind: 'shield', shieldId: 'demo_shield' } : { kind: 'empty' },
  } };
}
function removeDraftCard(id: SupportCardId): void {
  const position = findSupportCard(id)!.equipment.kind;
  const ids = draftSockets[position]?.filter(card => card !== id) ?? [];
  if (ids.length) draftSockets[position] = ids;
  else delete draftSockets[position];
}

function initCardLibrary(): void {
  type Entry = typeof SUPPORT_CARDS[number];
  const dialog = element<HTMLDialogElement>('card-library');
  const opener = element<HTMLButtonElement>('open-card-library');
  const close = element<HTMLButtonElement>('close-card-library');
  const browse = element('card-library-browse');
  const detail = element('card-library-detail');
  const list = element('card-library-list');
  const scroll = dialog.querySelector<HTMLElement>('.card-library-scroll')!;
  const search = element<HTMLInputElement>('card-library-search');
  const category = element<HTMLSelectElement>('card-library-category');
  const cards = [...SUPPORT_CARDS].sort((a, b) => a.definition.sourceStt - b.definition.sourceStt);
  const approvedArt = {
    fire_enchant_20: { path: './assets/cards/card-020-yem-phep-lua.png', alt: 'Lưỡi kiếm cong sáng cam, bao quanh bởi ngọn lửa' },
    ice_enchant_21: { path: './assets/cards/card-021-yem-phep-bang.png', alt: 'Lưỡi vũ khí pha lê xanh với các mảnh băng' },
    electric_enchant_22: { path: './assets/cards/card-022-yem-phep-dien.png', alt: 'Lưỡi vũ khí xanh với các tia điện vàng' },
    light_enchant_23: { path: './assets/cards/card-023-yem-phep-anh-sang.png', alt: 'Lưỡi vũ khí sáng bạc trước vòng hào quang vàng' },
    dark_enchant_24: { path: './assets/cards/card-024-yem-phep-bong-toi.png', alt: 'Lưỡi vũ khí cong với dải năng lượng tím' },
    shockwave_40: { path: './assets/cards/card-040-chan-dong.png', alt: 'Búa giữa vòng chấn động ánh vàng' },
    lifesteal_41: { path: './assets/cards/card-041-hap-huyet.png', alt: 'Kiếm bạc và hồng ngọc giữa dải năng lượng đỏ' },
    fire_armor_48: { path: './assets/cards/card-048-khang-phep-lua-giap.png', alt: 'Giáp vai viền vàng trước luồng lửa cam' },
    ice_armor_49: { path: './assets/cards/card-049-khang-phep-bang-giap.png', alt: 'Giáp ngực bạc bên vòng chắn và mảnh băng xanh' },
    electric_armor_50: { path: './assets/cards/card-050-khang-phep-dien-giap.png', alt: 'Tấm giáp viền vàng chắn tia sét' },
    light_armor_51: { path: './assets/cards/card-051-khang-phep-anh-sang-giap.png', alt: 'Giáp cổ và vai bên dưới tia sáng vàng bật khỏi vòng chắn' },
    dark_armor_52: { path: './assets/cards/card-052-khang-phep-bong-toi-giap.png', alt: 'Mũ giáp bạc sau vòng chắn tím đẩy lùi bóng tối' },
    regeneration_57: { path: './assets/cards/card-057-tai-tao.png', alt: 'Mầm xanh và lõi lục bảo giữa làn hồi phục' },
    fire_accessory_60: { path: './assets/cards/card-060-khang-phep-lua-phu-kien.png', alt: 'Mặt dây chuyền đá đỏ giữa ngọn lửa' },
    ice_accessory_61: { path: './assets/cards/card-061-khang-phep-bang-phu-kien.png', alt: 'Mặt dây chuyền hình bông tuyết bên mảnh băng xanh' },
    electric_accessory_62: { path: './assets/cards/card-062-khang-phep-dien-phu-kien.png', alt: 'Nhẫn vàng đính đá xanh giữa các tia điện' },
    light_accessory_63: { path: './assets/cards/card-063-khang-phep-anh-sang-phu-kien.png', alt: 'Trâm vàng hình mặt trời với viên ngọc sáng ở giữa' },
    dark_accessory_64: { path: './assets/cards/card-064-khang-phep-bong-toi-phu-kien.png', alt: 'Mặt dây chuyền trăng khuyết và đá tím giữa làn bóng tối' },
  } as const;
  const artFiles = import.meta.glob<string>([
    './assets/cards/card-020-yem-phep-lua.png', './assets/cards/card-021-yem-phep-bang.png', './assets/cards/card-022-yem-phep-dien.png',
    './assets/cards/card-023-yem-phep-anh-sang.png', './assets/cards/card-024-yem-phep-bong-toi.png',
    './assets/cards/card-040-chan-dong.png', './assets/cards/card-041-hap-huyet.png',
    './assets/cards/card-048-khang-phep-lua-giap.png', './assets/cards/card-049-khang-phep-bang-giap.png',
    './assets/cards/card-050-khang-phep-dien-giap.png', './assets/cards/card-051-khang-phep-anh-sang-giap.png',
    './assets/cards/card-052-khang-phep-bong-toi-giap.png', './assets/cards/card-057-tai-tao.png',
    './assets/cards/card-060-khang-phep-lua-phu-kien.png', './assets/cards/card-061-khang-phep-bang-phu-kien.png',
    './assets/cards/card-062-khang-phep-dien-phu-kien.png', './assets/cards/card-063-khang-phep-anh-sang-phu-kien.png',
    './assets/cards/card-064-khang-phep-bong-toi-phu-kien.png',
  ], { eager: true, query: '?url', import: 'default' });
  const glyphs = { fire: '♨', ice: '❄', electric: 'ϟ', light: '✦', dark: '☾', shockwave: '◉', lifesteal: '♥', regeneration: '✚' };
  let origin: HTMLButtonElement | undefined;
  let browseTop = 0;

  function artOf(card: Entry, art: HTMLElement, caption: HTMLElement, isDetail: boolean): void {
    const definition = card.definition;
    const motif = 'element' in definition ? definition.element : card.kind;
    art.dataset.motif = motif;
    art.dataset.category = card.equipment.kind;
    const record = approvedArt[definition.id as keyof typeof approvedArt];
    const fallback = (missing: boolean) => {
      art.dataset.art = 'fallback';
      const icon = document.createElement('span');
      icon.className = 'card-art-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = glyphs[motif as keyof typeof glyphs];
      art.replaceChildren(icon);
      caption.textContent = missing ? 'Icon dự phòng · Ảnh V2 chưa khả dụng' : 'Icon dự phòng';
    };
    const url = record && artFiles[record.path];
    if (!url) { fallback(Boolean(record)); return; }
    const image = new Image();
    image.alt = isDetail ? record.alt : '';
    image.loading = isDetail ? 'eager' : 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => fallback(true), { once: true });
    art.dataset.art = 'illustration';
    caption.textContent = 'Minh họa AI tạm';
    art.replaceChildren(image);
    image.src = url;
  }

  function showDetail(card: Entry, button: HTMLButtonElement): void {
    const { definition, equipment } = card;
    const title = element('card-detail-title');
    const draft = draftBuild();
    const profile = compileBuild(draft);
    const weapon = ACTIVE_WEAPONS.find(item => item.id === draft.equipment.mainHand);
    const figure = element('card-detail-art');
    const art = document.createElement('div');
    art.className = 'card-art';
    const caption = document.createElement('figcaption');
    artOf(card, art, caption, true);
    figure.replaceChildren(art, caption);
    title.textContent = cardName(definition);
    element('card-detail-gear').textContent = definition.sourceType;
    element('card-detail-source').textContent = `${definition.sourceType} · Hạng nguồn ${definition.sourceRank}`;
    const regen = definition.sourceStt === 23 || definition.sourceStt === 57
      ? ` Đóng góp vào chỉ số HP Regen chung, hồi HP thân mỗi ${HP_REGEN_INTERVAL} giây.` : '';
    const legacy = definition.sourceStt === 40 ? 'TEMP_R3A · ' : definition.sourceStt === 41 ? 'TEMP_R3D · '
      : definition.sourceStt === 57 ? 'TEMP_R3C · ' : '';
    element('card-detail-effect').textContent = legacy + card.description + regen;
    element('card-detail-play-effect').textContent = playEffect(card.description) + (regen ? ' Cộng vào nhịp hồi HP chung.' : '');
    const requirement = equipment.kind === 'weapon'
      ? ACTIVE_WEAPONS.filter(item => supportsCard(card, item, undefined)).map(item =>
        WEAPON_CATALOG.find(source => source.id === item.id)!.sourceName).join(', ')
      : `Có ${definition.sourceType.toLocaleLowerCase('vi')} hợp lệ`;
    element('card-detail-eligibility').textContent = `Điều kiện gắn · ${requirement}`;
    element('card-detail-gold').textContent = `+${definition.extraCost} Vàng`;
    element('card-detail-cd').textContent = `+${definition.extraCooldown}s`;
    const fits = supportsCard(card, weapon, draft.equipment.armor, draft.equipment.accessory);
    const equipped = profileCards(profile).some(entry => entry.id === definition.id);
    element('card-detail-draft').textContent = `Nháp hiện tại · ${profile.cost} Vàng · ${profile.cooldown}s CD. ${equipped
      ? 'Đã gắn thẻ này trong nháp.' : fits ? 'Trang bị phù hợp với thẻ này.' : card.incompatible}`;
    origin = button;
    browseTop = scroll.scrollTop;
    browse.hidden = true;
    detail.hidden = false;
    scroll.scrollTop = 0;
    title.focus({ preventScroll: true });
  }

  const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').trim();
  function renderList(): void {
    const query = fold(search.value).replace(/^#\s*/, '');
    const visible = cards.filter(card => (!category.value || card.equipment.kind === category.value)
      && fold(cardName(card.definition)).includes(query));
    element('card-library-empty').hidden = visible.length > 0;
    list.replaceChildren(...visible.map(card => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'card-tile';
      button.dataset.cardStt = String(card.definition.sourceStt);
      const art = document.createElement('span');
      art.className = 'card-art';
      const copy = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = cardName(card.definition);
      const source = document.createElement('small');
      source.textContent = card.definition.sourceType;
      const rank = document.createElement('span');
      rank.className = 'dev-only';
      rank.textContent = ` · ${card.definition.sourceRank}`;
      source.append(rank);
      const artStatus = document.createElement('small');
      artStatus.className = 'card-art-status';
      artOf(card, art, artStatus, false);
      copy.append(name, source, artStatus);
      button.append(art, copy);
      button.addEventListener('click', () => showDetail(card, button));
      row.append(button);
      return row;
    }));
  }

  element('card-library-count').textContent = `${cards.length} thẻ thử nghiệm · ${72 - cards.length} thẻ chưa triển khai`;
  opener.addEventListener('click', () => {
    detail.hidden = true;
    browse.hidden = false;
    renderList();
    dialog.showModal();
    scroll.scrollTop = 0;
    close.focus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => opener.focus());
  element('card-library-back').addEventListener('click', () => {
    detail.hidden = true;
    browse.hidden = false;
    scroll.scrollTop = browseTop;
    origin?.focus({ preventScroll: true });
  });
  search.addEventListener('input', renderList);
  category.addEventListener('change', renderList);
}

function renderSockets(): void {
  const rows = CARD_POSITIONS.filter(position => positionControls[position].value && cardOptions
    .some(({ card, option }) => card.equipment.kind === position && !option.disabled));
  socketList.hidden = rows.length === 0;
  socketList.replaceChildren(...rows.map(position => {
    const row = document.createElement('li');
    const ids = draftSockets[position] ?? [];
    row.dataset.position = position;
    const title = document.createElement('strong');
    title.textContent = `${positionLabels[position]} · ${ids.length}/${socketLimit(draftRarity[position])} ô`;
    const chips = document.createElement('div');
    chips.className = 'socket-chips';
    for (const id of ids) {
      const remove = document.createElement('button');
      remove.type = 'button';
      const name = cardName(findSupportCard(id)!.definition);
      remove.setAttribute('aria-label', `Gỡ ${name}`);
      const mark = document.createElement('span');
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '×';
      remove.append(mark, name);
      remove.addEventListener('click', () => {
        if (battle.phase !== 'ready') return;
        removeDraftCard(id);
        if (pickerCard === id) customSupportCard.value = '';
        reviseDraft();
        customSupportCard.focus();
      });
      chips.append(remove);
    }
    row.append(title, chips);
    return row;
  }));
}
function previewBuild(): string {
  const weapon = ACTIVE_WEAPONS.find(item => item.id === customWeapon.value)!;
  const fixed = weapon.gripClass !== 'one_hand';
  customOffhand.querySelector<HTMLOptionElement>('option[value="shield"]')!.disabled = fixed;
  if (fixed) customOffhand.value = 'empty';
  for (const { card, option } of cardOptions) option.disabled = !supportsCard(card, weapon, customArmor.value, customAccessory.value);
  customSupportCard.disabled = cardOptions.every(({ option }) => option.disabled);
  const removals: string[] = [];
  for (const position of CARD_POSITIONS) for (const id of draftSockets[position] ?? []) {
    const card = findSupportCard(id)!;
    if (!supportsCard(card, weapon, customArmor.value, customAccessory.value)) {
      removeDraftCard(id);
      removals.push(card.draftRemoval);
      if (customSupportCard.value === id) customSupportCard.value = '';
    }
  }
  const selectedCard = findSupportCard(customSupportCard.value);
  pickerCard = selectedCard?.definition.id;
  renderSockets();
  const draft = draftBuild();
  const plain = compileBuild({ coreId: draft.coreId, appearanceId: draft.appearanceId, equipment: draft.equipment });
  const p = Object.keys(draftSockets).length ? compileBuild(draft) : plain;
  const hammerHint = 'Búa chiến đã có AOE và không gắn thêm Chấn động.';
  const equippedCount = profileCards(p).length;
  let cardNote = equippedCount ? `Đã gắn ${equippedCount} thẻ. Chọn thẻ để xem từng hiệu ứng.`
    : 'Không gắn thẻ. Chọn một thẻ để xem hiệu ứng và phụ phí.';
  let cardAnalysis = '';
  if (selectedCard) {
    const card = selectedCard.definition;
    cardNote = `Thẻ đang gắn · ${cardName(card)}. ${selectedCard.description}`;
    cardAnalysis = ` Thử nghiệm · Hạng nguồn ${card.sourceRank} (${card.sourceType}).`;
  } else if (customSupportCard.disabled) {
    const shockwaveHint = weapon.id === 'war_hammer' ? hammerHint : 'Chấn động chỉ gắn cho Club, Mace và Morning Star.';
    cardNote = `Không gắn thẻ. ${shockwaveHint} Tái tạo cần Giáp. Hấp huyết cần Mace.`;
  } else if (weapon.id === 'war_hammer') cardNote = `Không gắn thẻ. ${hammerHint}`;
  element('support-card-note').textContent = cardNote + cardAnalysis;
  element('support-card-play-note').textContent = playEffect(cardNote).replace('AOE', 'sát thương lan');
  const surcharge = equippedCount
    ? `+${p.cost - plain.cost} Vàng / +${Number((p.cooldown - plain.cooldown).toFixed(3))}s` : '';
  element('support-card-fee').textContent = surcharge ? `Tổng phụ phí thẻ · ${surcharge} hồi chiêu.` : '';
  element('support-card-price').textContent = surcharge
    ? `Không thẻ → Có thẻ · ${plain.cost} → ${p.cost} Vàng · ${plain.cooldown}s → ${p.cooldown}s CD triệu hồi. Phụ phí ${surcharge} CD.` : '';
  const goldWarning = element('build-gold-warning');
  goldWarning.hidden = p.cost <= DEMO.maxGold;
  goldWarning.textContent = goldWarning.hidden ? '' : `Giá vượt trần ${DEMO.maxGold} Vàng. Không thể triệu hồi cấu hình này.`;
  document.querySelectorAll<HTMLButtonElement>('[data-appearance]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.appearance === p.appearanceId)));
  element('grip-note').textContent = p.gripMode === 'fixed_two_hand' ? 'Vũ khí hai tay cố định · chiếm cả hai tay, không mang Khiên; không cộng thêm 30%.'
    : p.gripMode === 'two_hand_grip' ? 'Cầm hai tay (+30% damage vũ khí) · không mang Khiên.'
      : p.shieldHp ? `Một tay + Khiên · Giảm ${TEMP_R2BAL1.shieldReductionPercent}% phần đòn Khiên đỡ. Tốc khi còn Khiên ${p.speed} · khi vỡ ${p.speed + TEMP_R2BAL1.brokenShieldSpeedBonus}.`
        : 'Một tay · không có bonus 30%.';
  element('custom-stats').textContent = `Bộ Binh demo · ${equipmentLabel(p)} · ${p.role} · HP thân ${p.hp} / HP Khiên ${p.shieldHp} · Damage mỗi hit ${p.damage} = lõi ${p.damagePhysicalCore} + vũ khí ${p.damagePhysicalWeaponBase} + bonus ${p.weaponBonus} (làm tròn) · Interval ${p.attackInterval}s · Windup ${p.windup}s · Tầm ${p.attackRange} · Tốc ${p.speed} · Giá ${p.cost} Vàng · CD ${p.cooldown}s`;
  const details = `Đòn cơ bản · ${p.behavior.kind === 'single_target' ? 'Đơn mục tiêu' : describeCombatBehavior(p.behavior)}`;
  element('custom-behavior').textContent = details;
  element('visual-behavior').textContent = details;
  element('equipment-summary').textContent = `${equipmentLabel(p)} · HP Khiên ${p.shieldHp}`;
  element('visual-stats').innerHTML = [
    ['HP', 'HP thân', p.hp], ['Damage', 'Sát thương', p.damage], ['Speed', 'Tốc độ', p.speed],
    ['Cost', 'Vàng', p.cost], ['CD', 'Hồi chiêu', `${p.cooldown}s`],
  ].map(([analysis, play, value]) =>
    `<div><dt><span class="dev-only">${analysis}</span><span class="player-only">${play}</span></dt><dd>${value}</dd></div>`).join('');
  const mapped = hasWeaponVisual(p.weaponId);
  element('visual-caption').textContent = `${appearanceName(p.appearanceId)} · ` + (mapped ? `${WEAPON_VISUALS[p.weaponId].name} · ${gripLabel(p)}` : `${WEAPON_CATALOG.find(item => item.id === p.weaponId)!.sourceName} · Chưa có sprite — hình học trong trận`);
  element<HTMLButtonElement>('try-attack').disabled = !mapped;
  workshopScene.setProfile(p);
  renderEquipmentChoices();
  return removals.join(' ');
}
function loadEditor(notice = ''): void {
  const profile = battle.getCustomProfile(editorSlot);
  customSlot.value = String(editorSlot);
  // A preset starts with a valid, unapplied Axe draft; no previous slot's draft leaks in.
  customWeapon.value = profile?.weaponId ?? 'axe';
  customOffhand.value = profile?.build.equipment.offHand.kind ?? 'empty';
  customArmor.value = profile?.build.equipment.armor ?? '';
  customAccessory.value = profile?.build.equipment.accessory ?? '';
  customAppearance.value = profile?.appearanceId ?? DEFAULT_APPEARANCE;
  const equippedSockets = profile ? socketsOf(profile.build) : {};
  draftSockets = Object.fromEntries(CARD_POSITIONS.filter(position => equippedSockets[position]?.length)
    .map(position => [position, [...equippedSockets[position]!]]));
  draftRarity = profile?.build.equipment.socketRarity ?? {};
  customSupportCard.value = CARD_POSITIONS.flatMap(position => draftSockets[position] ?? [])[0] ?? '';
  previewBuild();
  loadedDraft = JSON.stringify(draftBuild());
  draftDirty = false;
  editorNotice = notice;
}
function selectEditor(slot: number): void {
  if (slot === editorSlot) return;
  const notice = draftDirty ? `Đã bỏ nháp chưa áp dụng của slot ${editorSlot + 1}.` : '';
  editorSlot = slot;
  loadEditor(notice);
  updateUi();
}
customSlot.addEventListener('change', () => {
  if (battle.phase === 'ready') selectEditor(Number(customSlot.value));
});
function reviseDraft(): void {
  editorNotice = previewBuild();
  draftDirty = JSON.stringify(draftBuild()) !== loadedDraft;
  updateUi();
}
for (const control of [customWeapon, customOffhand, customArmor, customAccessory, customAppearance]) control.addEventListener('change', () => {
  if (battle.phase !== 'ready') return;
  const position = CARD_POSITIONS.find(position => positionControls[position] === control);
  if (position && draftRarity[position]) {
    const { [position]: _, ...rest } = draftRarity;
    draftRarity = rest;
    const ids = draftSockets[position];
    if (ids && ids.length > 1) draftSockets[position] = ids.slice(0, 1);
  }
  reviseDraft();
});
customSupportCard.addEventListener('change', () => {
  if (battle.phase !== 'ready') return;
  const card = findSupportCard(customSupportCard.value);
  if (!card) {
    if (pickerCard) removeDraftCard(pickerCard);
  } else {
    const position = card.equipment.kind;
    const id = card.definition.id;
    const ids = draftSockets[position] ?? [];
    if (!ids.includes(id)) {
      const room = socketLimit(draftRarity[position]);
      draftSockets[position] = ids.length < room ? [...ids, id] : [...ids.slice(0, -1), id];
    }
  }
  reviseDraft();
});
element('apply-custom').addEventListener('click', () => {
  if (battle.setCustomBuild(editorSlot, draftBuild())) {
    loadEditor(`Đã áp dụng riêng slot ${editorSlot + 1}.`);
    updateUi();
  }
});
element('clear-custom').addEventListener('click', () => {
  if (battle.clearCustomBuild(editorSlot)) {
    loadEditor(`Đã trả riêng slot ${editorSlot + 1} về preset.`);
    updateUi();
  }
});
loadEditor();
initCardLibrary();
let selected: UnitKind[] = [...battle.loadout];
const armory = UNIT_KINDS.map(kind => {
  const profile = TEMP_R1D_UNITS[kind];
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.kind = kind;
  const mark = document.createElement('span');
  mark.className = 'roster-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = profile.mark;
  const name = document.createElement('strong');
  name.textContent = profile.name;
  const cost = document.createElement('small');
  cost.textContent = `${profile.cost} Vàng`;
  const card = document.createElement('span');
  card.className = 'player-only roster-card';
  card.append(mark, name, cost);
  const debug = document.createElement('span');
  debug.className = 'dev-only';
  debug.textContent = `${profile.mark} · ${profile.name} · ${profile.cost} Vàng`;
  button.append(card, debug);
  button.addEventListener('click', () => {
    if (battle.phase !== 'ready') return;
    if (selected.includes(kind)) selected = selected.filter(value => value !== kind);
    else if (selected.length < 5) selected = UNIT_KINDS.filter(value => selected.includes(value) || value === kind);
    if (selected.length === 5) battle.setLoadout(selected);
    updateUi();
  });
  element('armory-choices').append(button);
  return { button, kind };
});
function prepareSlots(side: Side) {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(`#${side === 'friendly' ? 'player' : 'bot'}-slots .slot`));
  if (buttons.length !== 5) throw new Error('Expected five slots per side');
  return buttons.map((button, index) => {
    if (side === 'enemy') {
      const number = document.createElement('span');
      number.className = 'slot-number'; number.textContent = String(index + 1).padStart(2, '0');
      button.prepend(number);
      const note = document.createElement('small'); note.className = 'slot-note';
      button.querySelector('.slot-cooldown')!.before(note);
    }
    if (side === 'friendly') button.addEventListener('click', () => { battle.summon('friendly', index); updateUi(); });
    const card = document.createElement('small');
    card.className = 'slot-card'; card.hidden = true;
    button.querySelector('.slot-price')!.after(card);
    return { button, card, label: button.querySelector<HTMLElement>('.slot-cooldown')! };
  });
}
const slots = { friendly: prepareSlots('friendly'), enemy: prepareSlots('enemy') };
const gold = element('gold');
const botGold = element('bot-gold');
const botChoice = element('bot-choice');
document.querySelectorAll('.gold-readout small').forEach(label => { label.textContent = `+${DEMO.goldPerSecond} / giây · tối đa ${DEMO.maxGold}`; });
const status = element('battle-status');
const event = element('battle-event');
const allies = element('allies');
const hits = element('hits');
const battleActions = element('battle-actions');
const playerHp = element('player-hp');
const enemyHp = element('enemy-hp');
let previousUi = '';

function updateUi(): void {
  const stage = stages.findIndex(mode => mode === battle.mode);
  if (battle.phase !== 'won') clearedThisMatch = false;
  else if (stage === completedStages) {
    clearedThisMatch = true;
    completedStages++;
    try { localStorage.setItem(progressKey, JSON.stringify({ version: 1, completed: completedStages })); }
    catch { /* The current session still retains progress. */ }
    updateProgress();
  }
  const friendlyCount = battle.units.filter(unit => unit.side === 'friendly').length;
  const remaining = { friendly: battle.cooldowns.friendly.map(value => value > 0 ? value.toFixed(1) : '0'), enemy: battle.cooldowns.enemy.map(value => value > 0 ? value.toFixed(1) : '0') };
  const ready = { friendly: slots.friendly.map((_slot, index) => battle.canSummon('friendly', index)), enemy: slots.enemy.map((_slot, index) => battle.canSummon('enemy', index)) };
  const highlighted = battle.botChoice && battle.elapsed - battle.botChoice.at < 1 ? battle.botChoice.slot : -1;
  const customs = battle.loadout.map((_, slot) => battle.getCustomProfile(slot));
  const customKey = customs.map(p => p ? JSON.stringify(p.build) : '').join(',');
  const ui = [battle.phase, battle.mode, customKey, editorSlot, draftDirty, editorNotice, selected.join(','), battle.loadout.join(','), Math.floor(battle.gold.friendly), Math.floor(battle.gold.enemy), ...remaining.friendly, ...remaining.enemy, ...ready.friendly, ...ready.enemy, highlighted, battle.botChoice?.at, friendlyCount, battle.hits, battle.playerHp, battle.enemyHp, battle.event].join('|');
  if (ui === previousUi) return;
  previousUi = ui;
  gold.textContent = String(Math.floor(battle.gold.friendly));
  botGold.textContent = String(Math.floor(battle.gold.enemy));
  botChoice.textContent = battle.botChoice ? `Bot: ${battle.getSideSlotProfile('enemy', battle.botChoice.slot).name} · ${battle.botChoice.reason}` : 'Bot chưa triệu hồi.';
  allies.textContent = String(friendlyCount);
  hits.textContent = String(battle.hits);
  playerHp.textContent = `${battle.playerHp} / ${DEMO.baseHp}`;
  enemyHp.textContent = `${battle.enemyHp} / ${DEMO.baseHp}`;
  event.textContent = battle.event;
  start.textContent = battle.phase === 'ready' ? 'Bắt đầu' : 'Chơi lại';
  start.disabled = battle.phase === 'ready' && selected.length !== 5;
  setup.disabled = battle.phase === 'ready';
  battleActions.hidden = battle.phase === 'ready';
  modeSelect.disabled = battle.phase !== 'ready';
  if (modeDescription.textContent !== BATTLE_MODES[battle.mode].description) modeDescription.textContent = BATTLE_MODES[battle.mode].description;
  const solo = battle.mode === 'solo';
  playStageList.hidden = solo;
  if (playMatchNote.textContent !== playMatchNotes[battle.mode]) playMatchNote.textContent = playMatchNotes[battle.mode];
  for (const { stage, option, button } of stageControls) {
    button.disabled = option.disabled || modeSelect.disabled;
    button.setAttribute('aria-pressed', String(stage === battle.mode));
  }
  const matchup = solo ? 'Solo dùng cùng năm slot đã áp dụng cho hai phe. Mỗi bên tự chọn lúc triệu hồi.'
    : 'Mỗi ải PvE có năm slot Bot riêng. Đội hình được chọn khi bắt đầu trận.';
  if (modeLoadout.textContent !== matchup) modeLoadout.textContent = matchup;
  const opponent = solo ? 'Đối thủ cùng luật triệu hồi' : `Đội hình Bot · ${BATTLE_MODES[battle.mode].name}`;
  if (botTitle.textContent !== opponent) botTitle.textContent = opponent;
  const roster = battle.challengeRoster;
  element('bot-roster-info').textContent = roster ? `Seed ${roster.seed} · Đội hình ${roster.variant + 1}/4 · Chơi lại giữ nguyên.`
    : solo ? 'Solo Mirror · Bot dùng năm build Player đã áp dụng.' : 'Đội hình mẫu R4 · Bắt đầu để chọn đội hình cho trận.';
  element('replay-hint').hidden = solo;
  element('battle-preview').hidden = battle.phase !== 'ready';
  const customCount = customs.filter(Boolean).length;
  element('team-overview').textContent = customCount ? `${customCount}/5 quân đã trang bị` : '';
  element('play-roster-help').hidden = battle.phase !== 'ready';
  const rosterCount = element('play-roster-count');
  const countLabel = battle.phase === 'ready' ? `Đã chọn ${selected.length}/5` : 'Đội hình đã khóa';
  if (rosterCount.textContent !== countLabel) rosterCount.textContent = countLabel;
  workshopControls.disabled = battle.phase !== 'ready';
  element('custom-status').textContent = `${customs.filter(Boolean).length}/5 Custom · ${solo ? 'Bot dùng cùng năm slot đã áp dụng.' : 'Thay đổi trong Xưởng chỉ áp dụng cho Player.'}`;
  element('editor-title').textContent = `Sửa slot ${editorSlot + 1} · Bộ Binh demo`;
  element('draft-status').textContent = `${editorNotice} ${battle.phase !== 'ready' ? 'Đội hình đã khóa; nháp không dùng trong trận.'
    : draftDirty ? `Slot ${editorSlot + 1}: Nháp chưa áp dụng — bấm Áp dụng build để thay slot này.`
      : customs[editorSlot] ? `Slot ${editorSlot + 1}: Đang xem bản đã áp dụng.`
        : `Slot ${editorSlot + 1}: Đang dùng Preset. Nháp Rìu gợi ý chưa áp dụng.`}`.trim();
  element<HTMLButtonElement>('clear-custom').disabled = battle.phase !== 'ready' || !customs[editorSlot];
  summaries.forEach((button, slot) => {
    const p = battle.getSlotProfile(slot), custom = customs[slot];
    button.setAttribute('aria-pressed', String(slot === editorSlot));
    button.querySelector('strong')!.textContent = `Slot ${slot + 1} · ${custom ? 'Custom' : 'Preset'}`;
    button.querySelector('span')!.textContent = p.name;
    button.dataset.appearanceId = custom?.appearanceId ?? '';
    button.querySelector('small')!.textContent = [custom ? `${appearanceName(custom.appearanceId)} · ${gripLabel(custom)} · ${equipmentLabel(custom)}` : 'Trang bị preset cố định',
      `${p.cost} Vàng`, `CD ${p.cooldown}s`, ...profileCards(custom).map(cardName)].join(' · ');
    button.querySelector('b')!.textContent = slot === editorSlot ? 'Đang sửa slot này' : `Sửa slot ${slot + 1}`;
  });
  selectionCount.textContent = battle.phase === 'ready' ? `Đã chọn ${selected.length}/5 · Bỏ một loại để thay quân.` : 'Đội hình đã khóa · Chơi lại giữ nguyên năm slot.';
  for (const { button, kind } of armory) {
    button.setAttribute('aria-pressed', String(selected.includes(kind)));
    button.disabled = battle.phase !== 'ready' || (!selected.includes(kind) && selected.length === 5);
  }
  for (const side of ['friendly', 'enemy'] as const) slots[side].forEach(({ button, card, label }, index) => {
    const custom = battle.getSideCustomProfile(side, index);
    const kind = custom ? `custom:${custom.weaponId}:${custom.shieldHp}` : battle.getSideSlotKind(side, index);
    const profile = battle.getSideSlotProfile(side, index);
    const buildKey = custom ? JSON.stringify(custom.build) : kind;
    if (button.dataset.buildKey !== buildKey) {
      button.dataset.buildKey = buildKey;
      button.dataset.unitType = kind;
      button.dataset.appearanceId = custom?.appearanceId ?? '';
      button.querySelector('.unit-symbol')!.textContent = profile.mark;
      button.querySelector('strong')!.textContent = profile.name;
      button.querySelector('.slot-price')!.textContent = `${profile.cost} Vàng · ${profile.cooldown}s CD`;
      const equippedCards = profileCards(custom);
      card.hidden = equippedCards.length === 0;
      card.textContent = equippedCards.map(cardName).join(' · ');
      const note = button.querySelector('.slot-note');
      if (note) note.textContent = `${custom ? `Custom · ${appearanceName(custom.appearanceId)} · ${equipmentLabel(custom)} · HP Khiên ${custom.shieldHp}` : 'Preset'} · HP ${profile.hp} · DMG ${profile.damage} · Nhịp ${profile.attackInterval}s · Tầm ${profile.attackRange} · Tốc ${profile.speed}`;
    }
    const state = battle.phase !== 'running' ? 'inactive' : battle.cooldowns[side][index] > 0 ? 'cooling' : battle.gold[side] < profile.cost ? 'insufficient' : ready[side][index] ? 'ready' : 'blocked';
    button.dataset.state = state;
    button.disabled = side === 'enemy' || !ready[side][index];
    button.classList.toggle('bot-chosen', side === 'enemy' && index === highlighted);
    label.textContent = battle.phase === 'ready' ? 'Chờ bắt đầu'
      : battle.phase !== 'running' ? 'Trận đã kết thúc'
        : state === 'cooling' ? `Hồi chiêu ${remaining[side][index]}s`
          : state === 'insufficient' ? 'Chưa đủ Vàng' : state === 'blocked' ? 'Cửa bị địch chặn' : side === 'enemy' ? 'Sẵn sàng' : 'Triệu hồi →';
  });
  const labels = { ready: 'Sẵn sàng — bấm Bắt đầu', running: 'Đang giao chiến', won: 'Thắng — căn cứ địch đã bị phá', lost: 'Thua — căn cứ ta đã bị phá' };
  let phaseLabel = battle.mode === 'solo' ? labels[battle.phase] : `${BATTLE_MODES[battle.mode].name} · ${labels[battle.phase]}`;
  if (battle.phase === 'won' && stage >= 0) {
    phaseLabel += !clearedThisMatch ? ' · Ải này đã hoàn thành.'
      : stage + 1 === stages.length ? ' · Đã hoàn thành cả ba ải.' : ` · Đã mở Ải ${stage + 2}.`;
  }
  if (status.textContent !== phaseLabel) status.textContent = phaseLabel;
  status.dataset.phase = battle.phase;
  status.dataset.mode = battle.mode;
}

function changeMatch(choice: string): void {
  if (stages.findIndex(mode => mode === choice) > completedStages || !battle.setMode(choice)) updateProgress();
  modeSelect.value = battle.mode;
  updateUi();
}
modeSelect.addEventListener('change', () => changeMatch(modeSelect.value));
function startMatch(): void {
  if (battle.phase === 'ready' && selected.length !== 5) return;
  const seed = battle.phase === 'ready' && battle.mode !== 'solo' ? crypto.getRandomValues(new Uint32Array(1))[0] : undefined;
  battle.start(seed); updateUi();
  tabScroll.battle = 0;
  showTab('battle');
}
function prepareMatch(): void {
  battle.prepare(); selected = [...battle.loadout];
  loadEditor(draftDirty ? 'Đã bỏ nháp chưa áp dụng; đang xem đội hình dùng trong trận.' : 'Đã về chuẩn bị; giữ nguyên năm slot.');
  updateUi();
  showTab('prepare');
}
start.addEventListener('click', startMatch);
setup.addEventListener('click', prepareMatch);
element('play-replay').addEventListener('click', startMatch);
element('play-prepare').addEventListener('click', prepareMatch);
updateUi();

const battleScene = new BattleScene(battle, updateUi);
const game = new Phaser.Game({
  type: Phaser.CANVAS,
  parent: 'battlefield',
  width: DEMO.width,
  height: DEMO.height,
  backgroundColor: '#0c191e',
  banner: false,
  audio: { noAudio: true },
  pixelArt: true, roundPixels: true,
  scale: { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: battleScene,
});
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) button.addEventListener('click', () => {
  battleScene.setView(button.dataset.view as 'follow' | 'friendly' | 'enemy' | 'overview');
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
});
const previewGame = new Phaser.Game({
  type: Phaser.CANVAS, parent: 'workshop-preview', width: 360, height: 260, transparent: true,
  pixelArt: true, roundPixels: true, banner: false, audio: { noAudio: true },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, expandParent: false }, scene: workshopScene,
});
const previewSize = new ResizeObserver(([{ contentRect: { width, height } }]) => {
  if (width > 0 && height > 0) {
    previewGame.scale.setParentSize(width, height);
    if (!previewGame.loop.running) previewGame.loop.wake();
  } else previewGame.loop.sleep();
});
const previewMount = element('workshop-preview');
if (previewGame.isRunning) previewSize.observe(previewMount);
else previewGame.events.once(Phaser.Core.Events.READY, () => previewSize.observe(previewMount));

if (import.meta.hot) import.meta.hot.dispose(() => { previewSize.disconnect(); game.destroy(true); previewGame.destroy(true); });
