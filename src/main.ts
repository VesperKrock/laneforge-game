import Phaser from 'phaser';
import { addCardToSockets, cardActivation, cardEquipmentGuide, cardFit, cardInteraction, missingActivation } from './CardGuide';
import { cardQuickButton, initCardQuickView } from './CardQuickView';
import { Battle, BATTLE_MODES, DEMO, TRAINING_BOT_DECISION_SECONDS, UNIT_KINDS, TEMP_R1D_UNITS, TEMP_R2BAL1, TEMP_R4F } from './game/Battle';
import type { Side, Unit, UnitKind } from './game/Battle';
import { BattleScene } from './game/BattleScene';
import { WorkshopScene } from './game/WorkshopScene';
import { WEAPON_VISUALS, hasWeaponVisual } from './game/WeaponVisual';
import { APPEARANCES, DEFAULT_APPEARANCE, appearanceName } from './game/Appearance';
import type { AppearanceId } from './game/Appearance';
import { CHARACTER_VISUALS } from './game/CharacterVisual';
import { BUILD_WEAPONS, WEAPON_CATALOG, FAMILY_LABELS, describeCombatBehavior, describeSpell } from './game/WeaponCatalog';
import { BUILD_ACCESSORIES as TEMP_R2D_ACCESSORIES, CARD_POSITIONS, compileBuild, findSupportCard, HP_REGEN_INTERVAL, profileCards, SOCKET_CAPACITY, socketLimit, socketsOf, supportsCard, SUPPORT_CARDS, TEMP_R2D_ARMORS } from './game/UnitBuild';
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
const tabHeadings = ['prepare-heading', 'workshop-heading', 'play-battle-heading'].map(id => element(id));
const workshop = element<HTMLDetailsElement>('workshop');
const modeSelect = element<HTMLSelectElement>('battle-mode');
const soloOption = new Option('Solo Mirror', 'solo');
modeSelect.add(soloOption);
let activeTab: GameTab = 'prepare';
const tabScroll: Record<GameTab, number> = { prepare: 0, workshop: 0, battle: 0 };
const isPlayer = () => document.body.dataset.uiMode === 'player';
const dismissCardQuickView = initCardQuickView();
const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').trim();

function renderTabs(): void {
  dismissCardQuickView();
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

function showTab(tab: GameTab, focusHeading = true, fromTop = false): void {
  const player = document.body.dataset.uiMode === 'player';
  if (player) tabScroll[activeTab] = window.scrollY;
  activeTab = tab;
  renderTabs();
  if (player) {
    window.scrollTo({ top: fromTop ? 0 : tabScroll[tab], behavior: 'instant' });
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
element('go-workshop').addEventListener('click', () => showTab('workshop', true, true));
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
      if (choice.value === 'player') for (const slot of drafts.keys()) retainedDrafts.add(slot);
      renderTabs();
      mountWorkshopInventory();
      previewBuild();
      previousUi = '';
      updateUi();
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
  training: 'Có thể bỏ qua. Thử triệu hồi Khiên trước, rồi đưa Giáo theo sau.',
  raid: 'Bot có đội riêng và dồn quân từ sớm.',
  line: 'Bot có đội riêng, giữ tuyến rồi phản công.',
  command: 'Bot có đội riêng và đổi cách ra quân theo trận.',
} as const;
const progressKey = 'laneforge.pve-progress';
const trainingKey = 'laneforge.training-complete';
function readTrainingCompletion(): boolean {
  try { return localStorage.getItem(trainingKey) === '1'; }
  catch { return false; }
}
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
let trainingComplete = readTrainingCompletion();
let clearedThisMatch = false;
const playStageList = element('play-stage-list');
const playMatchNote = element('play-match-note');
const modeNames = { solo: 'Solo Mirror', training: 'Ải 0 · Tập trận', raid: 'Ải 1 · Đột Kích', line: 'Ải 2 · Phòng Tuyến', command: 'Ải 3 · Chỉ Huy' } as const;
const portraits = new Map<string, HTMLImageElement>();
function thumbnail(source: string, crop: readonly number[], width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  let image = portraits.get(source);
  if (!image) {
    image = new Image();
    image.src = source;
    portraits.set(source, image);
  }
  const draw = () => {
    const [x, y, w, h] = crop;
    const scale = Math.min(width / w, height / h);
    const context = canvas.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(image, x, y, w, h, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
  };
  if (image.complete && image.naturalWidth) draw();
  else image.addEventListener('load', draw, { once: true });
  return canvas;
}
function portrait(id: AppearanceId): HTMLCanvasElement {
  const { source, frame: [w, h], idle: [frame], layout: [columns] } = CHARACTER_VISUALS[id];
  return thumbnail(source, [frame % columns * w, Math.floor(frame / columns) * h, w, h], 64, 64);
}
function paintMode(picture: HTMLElement, stage: keyof typeof modeNames): void {
  if (picture.dataset.mode === stage) return;
  picture.dataset.mode = stage;
  const cast: Record<typeof stage, AppearanceId[]> = {
    solo: ['actor_1_1', 'actor_2_1'], training: ['actor_1_1', 'actor_2_4'], raid: ['actor_2_4', 'actor_2_7'],
    line: ['actor_2_1', 'actor_3_6'], command: ['actor_3_6', 'actor_1_1'],
  };
  picture.setAttribute('aria-hidden', 'true');
  picture.replaceChildren(...cast[stage].map(portrait));
}
const stageControls = (['solo', 'training', ...stages] as const).map(stage => {
  const number = stage === 'solo' ? -1 : stage === 'training' ? 0 : stages.indexOf(stage) + 1;
  const label = stage === 'solo' ? null : element('pve-progress').appendChild(document.createElement('li'));
  if (label) label.id = `pve-stage-${number}`;
  const option = stage === 'solo' ? soloOption : new Option(BATTLE_MODES[stage].name, stage);
  if (stage !== 'solo') modeSelect.add(option);
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.stage = stage;
  const nameText = document.createElement('strong');
  nameText.textContent = modeNames[stage];
  const picture = document.createElement('span');
  picture.className = 'mode-picture';
  paintMode(picture, stage);
  const badge = document.createElement('span');
  badge.className = 'stage-status';
  const caption = document.createElement('small');
  button.append(picture, nameText, badge, caption);
  playStageList.appendChild(document.createElement('li')).append(button);
  button.addEventListener('click', () => changeMatch(stage));
  return { stage, number, option, label, button, badge, caption };
});
function updateProgress(): void {
  for (const { stage, number, option, label, button, badge, caption } of stageControls) {
    const locked = number > completedStages + 1;
    const completed = stage === 'training' ? trainingComplete : number > 0 && number <= completedStages;
    option.disabled = locked;
    if (label) label.textContent = `Ải ${number} · ${locked ? `Khóa — thắng Ải ${number - 1} để mở`
      : completed ? 'Đã hoàn thành' : 'Sẵn sàng'}`;
    button.dataset.stageState = locked ? 'locked' : completed ? 'completed' : 'ready';
    badge.textContent = locked ? 'Đang khóa' : completed ? 'Đã vượt' : 'Sẵn sàng';
    caption.textContent = locked ? `Thắng ải ${number - 1} để mở` : stage === 'solo' ? 'Cùng đội hình'
      : stage === 'training' ? 'Có thể bỏ qua' : BATTLE_MODES[stage].name.split(' · ').at(-1)!;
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
const positionLabels = { weapon: 'Vũ khí', armor: 'Giáp', accessory: 'Phụ kiện', core: 'Nhân vật lõi' } as const;
const positionControls = { weapon: customWeapon, armor: customArmor, accessory: customAccessory, core: undefined } as const;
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
  const name = document.createElement('span'); name.textContent = appearance.name; button.append(portrait(appearance.id), name);
  button.addEventListener('click', () => { customAppearance.value = appearance.id; customAppearance.dispatchEvent(new Event('change', { bubbles: true })); });
  element('appearance-choices').append(button);
}
const equipmentControls = { weapon: customWeapon, offhand: customOffhand, armor: customArmor, accessory: customAccessory };
type EquipmentPosition = keyof typeof equipmentControls;
const equipmentTitles = { weapon: 'Vũ khí chính', offhand: 'Tay phụ', armor: 'Giáp', accessory: 'Phụ kiện' };
const equipmentDialog = element<HTMLDialogElement>('equipment-panel');
const equipmentSearch = element<HTMLInputElement>('weapon-search');
let selectedEquipment: EquipmentPosition = 'weapon';
let inventoryCategory: EquipmentPosition | 'cards' = 'weapon';
const equipmentButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-equipment]')];
const inventoryButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-inventory]')];
const inventoryScroll = element('inventory-scroll');
function mountWorkshopInventory(): void {
  const player = isPlayer();
  (player ? element('inline-equipment') : equipmentDialog.querySelector('.dialog-scroll')!).append(element('equipment-content'));
  (player ? element('inline-cards') : document.querySelector('#card-library .card-library-scroll')!)
    .prepend(element('card-library-browse'));
  element('card-library-browse').hidden = false;
  (player ? element('go-battle').parentElement! : element('dev-build-actions')).prepend(element('build-actions'));
  for (const button of equipmentButtons) {
    if (player) {
      button.removeAttribute('aria-haspopup');
      button.setAttribute('aria-controls', 'inline-inventory');
    } else {
      button.setAttribute('aria-haspopup', 'dialog');
      button.removeAttribute('aria-controls');
    }
  }
  if (player) selectInventory(inventoryCategory);
}
function selectInventory(category: typeof inventoryCategory): void {
  inventoryCategory = category;
  const cards = category === 'cards';
  element('inline-cards').hidden = !cards;
  element('inline-equipment').hidden = cards;
  for (const button of inventoryButtons) button.setAttribute('aria-pressed', String(button.dataset.inventory === category));
  for (const button of equipmentButtons) button.dataset.active = String(button.dataset.equipment === category);
  if (cards) renderCardList();
  else {
    selectedEquipment = category;
    renderEquipmentChoices();
  }
  inventoryScroll.scrollTop = 0;
}
for (const button of inventoryButtons) button.addEventListener('click', () => selectInventory(button.dataset.inventory as typeof inventoryCategory));
function itemPicture(id: string, position: EquipmentPosition): HTMLElement {
  const picture = document.createElement('span');
  picture.className = 'equipment-picture';
  picture.setAttribute('aria-hidden', 'true');
  const visual = position === 'weapon' ? WEAPON_VISUALS[id] : undefined;
  if (visual) picture.append(thumbnail(visual.source, visual.thumbnail, 64, 48));
  else picture.textContent = position === 'weapon' ? '◇' : '—';
  return picture;
}
function updateEquipmentButtons(): void {
  for (const button of equipmentButtons) {
    const position = button.dataset.equipment as EquipmentPosition;
    const control = equipmentControls[position];
    const title = document.createElement('span');
    title.textContent = equipmentTitles[position];
    const name = document.createElement('strong');
    name.textContent = control.selectedOptions[0]?.textContent?.split(' · ')[0] ?? '';
    button.replaceChildren(title, itemPicture(control.value, position), name);
    button.dataset.active = String(isPlayer() && inventoryCategory === position);
  }
}
function renderEquipmentChoices(): void {
  const choices = element('equipment-choices');
  const focusedChoice = choices.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.choice : undefined;
  const control = equipmentControls[selectedEquipment];
  const weapons = selectedEquipment === 'weapon';
  element('equipment-title').textContent = equipmentTitles[selectedEquipment] + (weapons ? ` · ${BUILD_WEAPONS.length} mẫu` : '');
  element('weapon-search-label').hidden = !weapons;
  const query = fold(equipmentSearch.value);
  const options = [...control.options].filter(option => !weapons || [
    option.textContent, option.value, (option.parentElement as HTMLOptGroupElement).label,
  ].some(value => fold(value ?? '').includes(query)));
  element('equipment-empty').hidden = options.length > 0;
  choices.replaceChildren();
  for (const option of options) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'equipment-choice';
    button.dataset.choice = option.value; button.disabled = option.disabled;
    button.setAttribute('aria-pressed', String(control.value === option.value));
    const picture = itemPicture(option.value, selectedEquipment);
    const text = document.createElement('span'), name = document.createElement('strong'), note = document.createElement('small');
    const [label, ...stats] = (option.textContent ?? '').split(' · ');
    name.textContent = label;
    const weapon = weapons ? BUILD_WEAPONS.find(item => item.id === option.value) : undefined;
    note.textContent = weapon
      ? `${FAMILY_LABELS[weapon.animationFamily]} · ${weapon.damagePhysicalWeapon} sát thương gốc · ${weapon.attackInterval}s/đòn${hasWeaponVisual(weapon.id) ? '' : ' · Chưa có sprite'}`
      : option.disabled ? 'Vũ khí hiện tại chiếm cả hai tay' : stats.join(' · ');
    text.append(name);
    if (note.textContent) text.append(note);
    button.append(picture, text);
    button.addEventListener('click', () => {
      if (control.value !== option.value) {
        control.value = option.value;
        control.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    choices.append(button);
  }
  if (focusedChoice !== undefined) [...choices.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.dataset.choice === focusedChoice)?.focus({ preventScroll: true });
}
function openPicker(id: string, opener: HTMLElement, focus: string): void {
  const dialog = element<HTMLDialogElement>(id);
  dialog.addEventListener('close', () => opener.focus(), { once: true });
  dialog.showModal();
  const scroll = dialog.querySelector('.dialog-scroll');
  if (scroll) scroll.scrollTop = 0;
  element(focus).focus({ preventScroll: true });
}
for (const dialog of document.querySelectorAll<HTMLDialogElement>('.game-dialog')) {
  dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close());
}
for (const button of equipmentButtons) button.addEventListener('click', () => {
  const position = button.dataset.equipment as EquipmentPosition;
  equipmentSearch.value = '';
  if (isPlayer()) {
    selectInventory(position);
    inventoryButtons.find(item => item.dataset.inventory === position)?.focus();
    return;
  }
  selectedEquipment = position;
  renderEquipmentChoices();
  openPicker('equipment-panel', button, 'equipment-title');
});
equipmentSearch.addEventListener('input', renderEquipmentChoices);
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
let draftAppearance: string | undefined;
const drafts = new Map<number, UnitBuild>();
const retainedDrafts = new Set<number>();
function removeDraft(slot: number): void {
  drafts.delete(slot);
  retainedDrafts.delete(slot);
}
let useAppliedBuilds = false;
let swappedSkins: AppearanceId[] | undefined;
let battleSkins: readonly AppearanceId[] | undefined;
function playerSkins(): readonly AppearanceId[] {
  if (swappedSkins) return swappedSkins;
  const used = new Set<AppearanceId>();
  const preferred = battle.loadout.map((_, slot) => {
    const custom = battle.getCustomProfile(slot)?.build.appearanceId as AppearanceId | undefined;
    if (custom && !used.has(custom)) { used.add(custom); return custom; }
  });
  const available = APPEARANCES.map(entry => entry.id).filter(id => !used.has(id));
  return preferred.map(id => id ?? available.shift()!);
}
const skinDialog = element<HTMLDialogElement>('skin-picker');
const skinChoices = element('skin-choices');
const skinNote = element('skin-swap-note');
const confirmSkin = element<HTMLButtonElement>('confirm-skin');
let skinSlot = 0;
let swapWith: number | undefined;
function openSkins(slot: number, opener: HTMLElement): void {
  skinSlot = slot;
  swapWith = undefined;
  confirmSkin.hidden = true;
  const lineup = playerSkins();
  element('skin-title').textContent = `Ngoại hình · vị trí ${slot + 1}`;
  skinNote.textContent = '';
  skinChoices.replaceChildren(...APPEARANCES.map(({ id, name }) => {
    const other = lineup.indexOf(id);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.skinChoice = id;
    button.setAttribute('aria-pressed', String(slot === other));
    const title = document.createElement('strong');
    title.textContent = name;
    const status = document.createElement('small');
    status.textContent = slot === other ? 'Đang dùng' : `Vị trí ${other + 1}`;
    button.append(portrait(id), title, status);
    button.addEventListener('click', () => {
      swapWith = slot === other ? undefined : other;
      confirmSkin.hidden = swapWith === undefined;
      for (const item of skinChoices.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
      skinNote.textContent = swapWith === undefined ? 'Đây là ngoại hình đang dùng.'
        : `Đổi ngoại hình vị trí ${slot + 1} và ${other + 1}. Trang bị và chỉ số giữ nguyên.`;
    });
    return button;
  }));
  openPicker('skin-picker', opener, 'skin-title');
}
confirmSkin.addEventListener('click', () => {
  if (swapWith === undefined || battle.phase !== 'ready') return;
  const lineup = [...playerSkins()];
  [lineup[skinSlot], lineup[swapWith]] = [lineup[swapWith], lineup[skinSlot]];
  swappedSkins = lineup;
  element('appearance-status').textContent = `Đã đổi ngoại hình vị trí ${skinSlot + 1} và ${swapWith + 1}.`;
  skinDialog.close();
  previewBuild();
  updateUi();
});
element('workshop-skin').addEventListener('click', event => openSkins(editorSlot, event.currentTarget as HTMLElement));
const prepareCharacters = battle.loadout.map((_, slot) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.characterSlot = String(slot);
  button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = '<span class="character-portrait"></span><strong></strong><small></small>';
  button.addEventListener('click', () => openSkins(slot, button));
  element('prepare-characters').append(button);
  return button;
});
const comingSkin = document.createElement('div');
comingSkin.className = 'coming-skin';
comingSkin.textContent = '⌑ Sắp ra mắt';
comingSkin.setAttribute('aria-disabled', 'true');
skinChoices.after(comingSkin);
const gripLabel = (p: CompiledUnitProfile) => p.gripMode === 'fixed_two_hand' ? 'Hai tay cố định · tay phụ trống'
  : p.shieldHp ? 'Một tay + Khiên' : p.gripMode === 'two_hand_grip' ? 'Cầm hai tay +30% · tay phụ trống' : 'Một tay · tay phụ trống';
const summaries = Array.from({ length: 5 }, (_, slot) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'build-summary';
  button.dataset.slot = String(slot);
  button.innerHTML = '<span class="character-portrait player-only"></span><strong></strong><span class="summary-name"></span><small class="summary-status player-only"></small><small class="dev-only"></small><b>Sửa slot</b>';
  button.addEventListener('click', () => {
    if (battle.phase !== 'ready') return;
    selectEditor(slot);
    if (isPlayer()) button.focus();
    else customWeapon.focus();
  });
  element('slot-summaries').append(button);
  return button;
});
for (const family of ['one_hand_slash', 'one_hand_pierce', 'one_hand_blunt', 'polearm', 'two_hand_heavy', 'magic'] as const) {
  const group = document.createElement('optgroup');
  group.label = FAMILY_LABELS[family];
  for (const weapon of BUILD_WEAPONS.filter(item => item.animationFamily === family)) {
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
  return { coreId: 'infantry_demo', ...(draftAppearance === undefined ? {} : { appearanceId: draftAppearance }),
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

function initCardLibrary(): () => void {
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
  const compatible = element<HTMLInputElement>('compatible-cards');
  const action = element<HTMLButtonElement>('card-detail-action');
  const cards = [...SUPPORT_CARDS].sort((a, b) => a.definition.sourceStt - b.definition.sourceStt);
  const approvedArt = {
    r3_1: { path: './assets/cards/card-001-tho-san-tien-thuong.webp', alt: 'Nữ sát thủ trùm mũ xanh chàm cầm hai dao găm bạc, lướt qua hàng khiên về phía người mang dấu hình thoi vàng.' },
    r3_2: { path: './assets/cards/card-002-bersecker.webp', alt: 'Chiến binh tóc đỏ gầm vang, tay nắm rìu bạc nạm ruby. Bốn vệt đỏ rực lần theo các mảng giáp nứt bên vai.' },
    r3_3: { path: './assets/cards/card-003-cam-tu-quan.webp', alt: 'Chiến binh tóc trắng mặc áo nhẹ, quàng khăn vàng, áp sát một lính đội mũ sắt và đưa dao thấp tới sát giáp đối phương.' },
    r3_4: { path: './assets/cards/card-004-bac-thay-phi-dao.webp', alt: 'Nữ phi đao thủ mặc áo màu mận, tóc cài trâm cánh én đỏ, bàn tay mở ra sau khi phóng hai dao bạc theo hai hướng.' },
    r3_5: { path: './assets/cards/card-005-necromancer.webp', alt: 'Chiêu hồn sư tóc bạc mặc áo tím, cầm trượng xương gắn thạch anh tím. Dưới bàn tay ông, một bộ xương nhỏ ngẩng đầu và vươn lên từ vòng sáng tím lục.' },
    r3_6: { path: './assets/cards/card-006-thuan-thu-su.webp', alt: 'Người thuần thú mặc áo xanh viền lông, má có hai vệt màu, chạm vào ấn dấu chân xanh lục cạnh một con sói xám mắt vàng.' },
    r3_7: { path: './assets/cards/card-007-danh-ca.webp', alt: 'Nữ ca sĩ tóc bạc tím nhắm mắt hát. Ba nốt nhạc vàng nổi giữa những cung sóng vàng và xanh ngọc.' },
    r3_8: { path: './assets/cards/card-008-ho-ve-hoang-gia.webp', alt: 'Hộ vệ đội mũ thép mào đỏ nâng khiên xanh viền vàng chặn một mũi tên từ trái sang. Một đồng minh cúi người sau vai hộ vệ bên phải.' },
    r3_9: { path: './assets/cards/card-009-kiem-su.webp', alt: 'Kiếm sư đứng tuổi mặc áo trắng xanh, tóc búi buộc dải đỏ, cầm một kiếm bạc. Cung sáng chạm mũi kiếm bên phải.' },
    r3_10: { path: './assets/cards/card-010-bang-dang.webp', alt: 'Ba chiến binh đeo khăn xanh chạy thành hình chữ V. Người đội mũ trùm dẫn đầu, hai đồng đội giữ hai cánh.' },
    r3_11: { path: './assets/cards/card-011-phap-su-hoang-gia.webp', alt: 'Pháp sư khoác áo lam thêu vương miện vàng, đưa tay phóng hai quả cầu tím trắng lên góc phải.' },
    r3_12: { path: './assets/cards/card-012-ke-chinh-phuc-khai-sang.webp', alt: 'Chiến binh đội mũ kín, hai tay nắm lại. Hai vầng phép vàng và tím cuộn từ hai bên vào giữa tấm giáp thép.' },
    r3_13: { path: './assets/cards/card-013-sat-nhan-hang-loat.webp', alt: 'Sát thủ đeo mặt nạ chùng chân bên trái. Mũi đoản kiếm bắt ánh đỏ từ một ngôi sao bốn tia ở góc phải dưới.' },
    r3_14: { path: './assets/cards/card-014-vo-tuong.webp', alt: 'Võ tướng nâng trường đao trước lá cờ đỏ viền vàng. Hai vòng hào khí vàng trải rộng quanh chân.' },
    r3_15: { path: './assets/cards/card-015-ac-ma-thuong-co.webp', alt: 'Ác ma khổng lồ có hai sừng cong, mắt đỏ và giáp đá đen. Cùng một vòng sáng đỏ cam chạm vào hai chiến binh mặc áo choàng xanh và vàng ở hai góc dưới.' },
    r3_16: { path: './assets/cards/card-016-quy-vuong.webp', alt: 'Vua đội miện đá đen, mặc áo choàng tím, cầm trượng gắn ngọc đỏ. Hai chiến binh giáp tối quỳ ở hai góc dưới.' },
    r3_17: { path: './assets/cards/card-017-nguoi-hung.webp', alt: 'Nhìn từ sau lưng, người hùng áo choàng xanh nâng kiếm bạc. Hai đồng minh đứng trong vòm sáng vàng trước mặt trời vừa lên.' },
    r3_18: { path: './assets/cards/card-018-thanh-nhan.webp', alt: 'Thánh nhân búi tóc cài trâm lá vàng, choàng áo trắng, cúi nhìn một người đang nhắm mắt. Một giọt sáng nối bàn tay với ngực người ấy.' },
    r3_19: { path: './assets/cards/card-019-vua-phap-thuat.webp', alt: 'Vua đội miện vàng, khoác nhung đỏ bên kinh thư mở. Lửa, băng và sét hội thành một điểm rồi tách ra chạm hai bóng người.' },
    r3_25: { path: './assets/cards/card-025-tam-doc.webp', alt: 'Đoản kiếm chuôi xanh chúc sang phải. Ba giọt nọc màu lục vàng treo dọc mép lưỡi cong.' },
    r3_26: { path: './assets/cards/card-026-thu-hoi-tu-dong.webp', alt: 'Lao thép cán da lơ lửng ngay trên găng tay. Đường sáng vàng nối nó với bóng lao nhỏ ở góc trên trái.' },
    r3_27: { path: './assets/cards/card-027-day-lui.webp', alt: 'Chùy thép có múi va vào khiên tròn viền đồng. Người lính phía sau bật ngửa về bên phải.' },
    r3_28: { path: './assets/cards/card-028-danh-ngat-ngu.webp', alt: 'Chùy đa diện nện lên mũ sắt kín. Ba sao vàng xoay quanh khe mắt theo một vòng tím.' },
    r3_29: { path: './assets/cards/card-029-pha-giap.webp', alt: 'Đầu thương bạc đâm từ bên trái, tách giáp ngực xanh thép dọc đường giữa. Hai mảnh thép văng khỏi điểm chạm.' },
    r3_30: { path: './assets/cards/card-030-giat-khien.webp', alt: 'Lao móc bạc quặp vành khiên đỏ. Bàn tay mang găng mở ra ở góc phải dưới, cách tấm khiên một khoảng.' },
    r3_31: { path: './assets/cards/card-031-xuyen-khang-phep.webp', alt: 'Quyền trượng nạm đá vàng bắn tia sáng qua kết giới tím. Những mảnh tinh thể văng lên trái dọc đường tia.' },
    r3_32: { path: './assets/cards/card-032-duc-dac.webp', alt: 'Rìu thép sẫm một lưỡi, cổ tra bọc vàng và cán da nâu. Ba rãnh đỏ hướng xuống mép rìu đang lóe sáng.' },
    r3_33: { path: './assets/cards/card-033-tinh-xao.webp', alt: 'Kiếm bạc mảnh có chắn tay hình cánh và ngọc lam. Một chiếc lông trắng bay bên cạnh vệt gió xanh nhạt.' },
    r3_34: { path: './assets/cards/card-034-phu-ho.webp', alt: 'Tinh Linh cánh lá nâng hạt sáng hướng về chiến binh. Ánh lục vàng nở trên ngực và tỏa quanh người đang nắm kiếm.' },
    r3_35: { path: './assets/cards/card-035-giai-hieu-ung.webp', alt: 'Trượng bạc ôm viên ngọc xanh trắng. Ba dải gai tím vỡ dần khi chạm cung sáng.' },
    r3_37: { path: './assets/cards/card-037-sat-thuong-chuan.webp', alt: 'Kiếm trắng đi từ trái qua vòng phép tím và giáp bạc, lộ mũi ở phía trên bên phải.' },
    r3_38: { path: './assets/cards/card-038-cong-kich-chi-mang.webp', alt: 'Cận cảnh mũi kiếm bạc với sống vàng chạm tâm sáng của vòng ngắm màu hổ phách.' },
    r3_39: { path: './assets/cards/card-039-phi-kiem.webp', alt: 'Thanh kiếm bạc có ngọc tím và chuôi xanh bay một mình qua nền xanh than.' },
    r3_42: { path: './assets/cards/card-042-huyet-te.webp', alt: 'Đao nghi lễ cong lên phải. Một mảnh ngọc đỏ bật khỏi viên ruby nứt trên chuôi.' },
    r3_43: { path: './assets/cards/card-043-thanh-khi.webp', alt: 'Thương trắng có sống vàng, quầng tròn phía sau và hai mảng giáp bạc xếp lớp bên dưới.' },
    r3_44: { path: './assets/cards/card-044-ma-khi.webp', alt: 'Lưỡi hái thép đen uốn sang trái từ một ổ ngọc tím đỏ. Cán bọc da sẫm bên phải.' },
    r3_45: { path: './assets/cards/card-045-hien-te.webp', alt: 'Dao nghi lễ chĩa thẳng xuống. Hai bên lưỡi có bốn cặp đốm lửa đỏ nối từ ổ lõi khuyết.' },
    r3_46: { path: './assets/cards/card-046-cong-nap.webp', alt: 'Rìu hai lưỡi xanh thép với sáu dấu vương miện vàng khắc theo hàng, dấu ngoài bên phải sáng nhất.' },
    r3_53: { path: './assets/cards/card-053-khang-day-lui.webp', alt: 'Khiên thép xanh dựng trên đá. Hai chấu bạc cắm vào khe sáng vàng khi sóng lam ập tới từ trái.' },
    r3_54: { path: './assets/cards/card-054-khang-choang.webp', alt: 'Mũ bạc có chốt bùa lục trên đai vàng. Ba ngôi sao vàng bật lên từ một cung sáng xanh.' },
    r3_56: { path: './assets/cards/card-056-vo-day.webp', alt: 'Giáp vai xanh cổ vịt có gờ thép chia múi, ba đinh đồng bên hông và quai da nằm trong lòng giáp.' },
    r3_58: { path: './assets/cards/card-058-thanh-giap.webp', alt: 'Giáp ngực trắng viền vàng, hai vai cong như cánh hoa. Một vầng sáng vàng bao quanh eo và lưng.' },
    r3_59: { path: './assets/cards/card-059-ma-giap.webp', alt: 'Giáp ngực thép đen nhìn nghiêng, cổ cao và vai trái lớn. Khói đỏ tím bốc lên từ lõi ngọc giữa ngực.' },
    r3_65: { path: './assets/cards/card-065-khang-day-lui.webp', alt: 'Bùa dây đỏ đính ngọc hổ phách, buộc vào vòng bạc trên đá. Hai tua lụa bay sang phải trong luồng gió xanh.' },
    r3_66: { path: './assets/cards/card-066-khang-choang.webp', alt: 'Mặt dây chuyền giọt nước xanh lam bên trái. Một tia sao vàng chạm màng sáng cong bên phải.' },
    magic_resistance_67: { path: './assets/cards/card-067-khang-ma-thuat.webp', alt: 'Nhẫn thép ánh tím lót vàng. Các nét khắc hình lửa, băng và điện nối liền tới ổ thạch anh tím.' },
    r3_68: { path: './assets/cards/card-068-aura-farming.webp', alt: 'Cờ đuôi nheo xanh thêu cánh và vuốt chim màu vàng. Hai vệt sáng vàng và lục quấn sát cán bọc da.' },
    r3_69: { path: './assets/cards/card-069-ne-tranh.webp', alt: 'Giày da nâu khóa vàng lao chéo lên phải. Một vệt cam cắt ngang bóng giày xanh phía sau.' },
    r3_70: { path: './assets/cards/card-070-ban-dong-hanh.webp', alt: 'Hai mặt bùa men lam viền vàng khắc hình kỵ sĩ và sói nhìn về nhau, nối bằng một sợi sáng vàng.' },
    r3_71: { path: './assets/cards/card-071-tinh-thong-phep-thuat.webp', alt: 'Mặt bùa pha lê hai đầu bọc thép viền vàng. Dòng lửa cam từ trên trái và dòng băng xanh từ dưới phải gặp nhau trong lõi.' },
    r3_72: { path: './assets/cards/card-072-y-chi-sat-da.webp', alt: 'Trái tim thép viền bạc đính ngọc lục nhô lên giữa hai mảnh giáp, bao quanh bởi vầng sáng vàng xanh.' },
    r3_73: { path: './assets/cards/card-073-hieu-trieu-chien-tran.webp', alt: 'Cờ lam treo dọc mang khiên vàng nổi. Dưới cờ, một vòm sáng che ba bóng đồng minh đội mũ giáp.' },
    r3_74: { path: './assets/cards/card-074-loi-moi-thuan-phuc.webp', alt: 'Cờ đen tím có dấu chân thú bạc và hai sừng trên đầu cán. Ba dải đỏ, tím, xanh ngọc chạy về phía đồng minh Ác.' },
    r3_75: { path: './assets/cards/card-075-bat-kha-xam-pham.webp', alt: 'Bùa đồng hồ cát pha lê viền vàng nghiêng trong quả cầu trong suốt. Dòng cát sáng chảy qua eo kính.' },
    fire_enchant_20: { path: './assets/cards/card-020-yem-phep-lua.webp', alt: 'Lưỡi kiếm cong sáng cam, bao quanh bởi ngọn lửa' },
    ice_enchant_21: { path: './assets/cards/card-021-yem-phep-bang.webp', alt: 'Lưỡi vũ khí pha lê xanh với các mảnh băng' },
    electric_enchant_22: { path: './assets/cards/card-022-yem-phep-dien.webp', alt: 'Lưỡi vũ khí xanh với các tia điện vàng' },
    light_enchant_23: { path: './assets/cards/card-023-yem-phep-anh-sang.webp', alt: 'Lưỡi vũ khí sáng bạc trước vòng hào quang vàng' },
    dark_enchant_24: { path: './assets/cards/card-024-yem-phep-bong-toi.webp', alt: 'Lưỡi vũ khí cong với dải năng lượng tím' },
    shockwave_40: { path: './assets/cards/card-040-chan-dong.webp', alt: 'Búa giữa vòng chấn động ánh vàng' },
    lifesteal_41: { path: './assets/cards/card-041-hap-huyet.webp', alt: 'Kiếm bạc và hồng ngọc giữa dải năng lượng đỏ' },
    fire_armor_48: { path: './assets/cards/card-048-khang-phep-lua-giap.webp', alt: 'Giáp vai viền vàng trước luồng lửa cam' },
    ice_armor_49: { path: './assets/cards/card-049-khang-phep-bang-giap.webp', alt: 'Giáp ngực bạc bên vòng chắn và mảnh băng xanh' },
    electric_armor_50: { path: './assets/cards/card-050-khang-phep-dien-giap.webp', alt: 'Tấm giáp viền vàng chắn tia sét' },
    light_armor_51: { path: './assets/cards/card-051-khang-phep-anh-sang-giap.webp', alt: 'Giáp cổ và vai bên dưới tia sáng vàng bật khỏi vòng chắn' },
    dark_armor_52: { path: './assets/cards/card-052-khang-phep-bong-toi-giap.webp', alt: 'Mũ giáp bạc sau vòng chắn tím đẩy lùi bóng tối' },
    regeneration_57: { path: './assets/cards/card-057-tai-tao.webp', alt: 'Mầm xanh và lõi lục bảo giữa làn hồi phục' },
    fire_accessory_60: { path: './assets/cards/card-060-khang-phep-lua-phu-kien.webp', alt: 'Mặt dây chuyền đá đỏ giữa ngọn lửa' },
    ice_accessory_61: { path: './assets/cards/card-061-khang-phep-bang-phu-kien.webp', alt: 'Mặt dây chuyền hình bông tuyết bên mảnh băng xanh' },
    electric_accessory_62: { path: './assets/cards/card-062-khang-phep-dien-phu-kien.webp', alt: 'Nhẫn vàng đính đá xanh giữa các tia điện' },
    light_accessory_63: { path: './assets/cards/card-063-khang-phep-anh-sang-phu-kien.webp', alt: 'Trâm vàng hình mặt trời với viên ngọc sáng ở giữa' },
    dark_accessory_64: { path: './assets/cards/card-064-khang-phep-bong-toi-phu-kien.webp', alt: 'Mặt dây chuyền trăng khuyết và đá tím giữa làn bóng tối' },
  } as const;
  const artFiles = import.meta.glob<string>([
    './assets/cards/card-001-tho-san-tien-thuong.webp',
    './assets/cards/card-002-bersecker.webp',
    './assets/cards/card-003-cam-tu-quan.webp',
    './assets/cards/card-004-bac-thay-phi-dao.webp',
    './assets/cards/card-005-necromancer.webp',
    './assets/cards/card-006-thuan-thu-su.webp',
    './assets/cards/card-007-danh-ca.webp',
    './assets/cards/card-008-ho-ve-hoang-gia.webp',
    './assets/cards/card-009-kiem-su.webp',
    './assets/cards/card-010-bang-dang.webp',
    './assets/cards/card-011-phap-su-hoang-gia.webp',
    './assets/cards/card-012-ke-chinh-phuc-khai-sang.webp',
    './assets/cards/card-013-sat-nhan-hang-loat.webp',
    './assets/cards/card-014-vo-tuong.webp',
    './assets/cards/card-015-ac-ma-thuong-co.webp',
    './assets/cards/card-016-quy-vuong.webp',
    './assets/cards/card-017-nguoi-hung.webp',
    './assets/cards/card-018-thanh-nhan.webp',
    './assets/cards/card-019-vua-phap-thuat.webp',
    './assets/cards/card-025-tam-doc.webp',
    './assets/cards/card-026-thu-hoi-tu-dong.webp',
    './assets/cards/card-027-day-lui.webp',
    './assets/cards/card-028-danh-ngat-ngu.webp',
    './assets/cards/card-029-pha-giap.webp',
    './assets/cards/card-030-giat-khien.webp',
    './assets/cards/card-031-xuyen-khang-phep.webp',
    './assets/cards/card-032-duc-dac.webp',
    './assets/cards/card-033-tinh-xao.webp',
    './assets/cards/card-034-phu-ho.webp',
    './assets/cards/card-035-giai-hieu-ung.webp',
    './assets/cards/card-037-sat-thuong-chuan.webp',
    './assets/cards/card-038-cong-kich-chi-mang.webp',
    './assets/cards/card-039-phi-kiem.webp',
    './assets/cards/card-042-huyet-te.webp',
    './assets/cards/card-043-thanh-khi.webp',
    './assets/cards/card-044-ma-khi.webp',
    './assets/cards/card-045-hien-te.webp',
    './assets/cards/card-046-cong-nap.webp',
    './assets/cards/card-053-khang-day-lui.webp',
    './assets/cards/card-054-khang-choang.webp',
    './assets/cards/card-056-vo-day.webp',
    './assets/cards/card-058-thanh-giap.webp',
    './assets/cards/card-059-ma-giap.webp',
    './assets/cards/card-065-khang-day-lui.webp',
    './assets/cards/card-066-khang-choang.webp',
    './assets/cards/card-067-khang-ma-thuat.webp',
    './assets/cards/card-068-aura-farming.webp',
    './assets/cards/card-069-ne-tranh.webp',
    './assets/cards/card-070-ban-dong-hanh.webp',
    './assets/cards/card-071-tinh-thong-phep-thuat.webp',
    './assets/cards/card-072-y-chi-sat-da.webp',
    './assets/cards/card-073-hieu-trieu-chien-tran.webp',
    './assets/cards/card-074-loi-moi-thuan-phuc.webp',
    './assets/cards/card-075-bat-kha-xam-pham.webp',
    './assets/cards/card-020-yem-phep-lua.webp', './assets/cards/card-021-yem-phep-bang.webp', './assets/cards/card-022-yem-phep-dien.webp',
    './assets/cards/card-023-yem-phep-anh-sang.webp', './assets/cards/card-024-yem-phep-bong-toi.webp',
    './assets/cards/card-040-chan-dong.webp', './assets/cards/card-041-hap-huyet.webp',
    './assets/cards/card-048-khang-phep-lua-giap.webp', './assets/cards/card-049-khang-phep-bang-giap.webp',
    './assets/cards/card-050-khang-phep-dien-giap.webp', './assets/cards/card-051-khang-phep-anh-sang-giap.webp',
    './assets/cards/card-052-khang-phep-bong-toi-giap.webp', './assets/cards/card-057-tai-tao.webp',
    './assets/cards/card-060-khang-phep-lua-phu-kien.webp', './assets/cards/card-061-khang-phep-bang-phu-kien.webp',
    './assets/cards/card-062-khang-phep-dien-phu-kien.webp', './assets/cards/card-063-khang-phep-anh-sang-phu-kien.webp',
    './assets/cards/card-064-khang-phep-bong-toi-phu-kien.webp',
  ], { eager: true, query: '?url', import: 'default' });
  const glyphs = { fire: '♨', ice: '❄', electric: 'ϟ', light: '✦', dark: '☾', shockwave: '◉', lifesteal: '♥', regeneration: '✚', magic_resistance: '◇' };
  const techniqueGlyphs = { core: '♟', weapon: '⚔', armor: '▣', accessory: '◇' };
  let origin: HTMLButtonElement | undefined;
  let browseTop = 0;

  function toggleCard(card: Entry): void {
    if (battle.phase !== 'ready') return;
    const id = card.definition.id;
    const equipped = draftSockets[card.equipment.kind]?.includes(id);
    if (equipped) removeDraftCard(id);
    else attachDraftCard(card);
    customSupportCard.value = equipped ? CARD_POSITIONS.flatMap(position => draftSockets[position] ?? [])[0] ?? '' : id;
    reviseDraft();
  }

  const thumbnailSources = new WeakMap<HTMLImageElement, string>();
  const thumbnailObserver = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
    let priority = true;
    for (const entry of entries) {
      const image = entry.target as HTMLImageElement;
      const url = thumbnailSources.get(image);
      if (!entry.isIntersecting || !image.isConnected || !url) continue;
      thumbnailObserver?.unobserve(image);
      thumbnailSources.delete(image);
      if (priority) image.fetchPriority = 'high';
      priority = false;
      image.src = url;
    }
  });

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
      icon.textContent = card.kind === 'technique' ? techniqueGlyphs[card.equipment.kind] : glyphs[motif as keyof typeof glyphs];
      art.replaceChildren(icon);
      caption.textContent = missing ? 'Icon dự phòng · Ảnh chưa khả dụng' : 'Icon dự phòng';
    };
    const url = record && artFiles[record.path];
    if (!url) { fallback(Boolean(record)); return; }
    const image = new Image();
    image.alt = isDetail ? record.alt : '';
    image.loading = isDetail ? 'eager' : 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => fallback(true), { once: true });
    art.dataset.art = 'illustration';
    caption.textContent = 'Minh họa AI · Đã duyệt';
    art.replaceChildren(image);
    if (!isDetail && thumbnailObserver) {
      thumbnailSources.set(image, url);
      thumbnailObserver.observe(image);
    } else {
      if (isDetail) image.fetchPriority = 'high';
      image.src = url;
    }
  }

  function showDetail(card: Entry, button: HTMLButtonElement): void {
    dismissCardQuickView();
    const { definition, equipment } = card;
    const title = element('card-detail-title');
    const draft = draftBuild();
    const profile = compileBuild(draft);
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
    element('card-detail-eligibility').textContent = `Điều kiện gắn · ${cardEquipmentGuide(card).text}`;
    element('card-detail-activation').textContent = `Trong trận · ${cardActivation(card)}`;
    const relation = cardInteraction(card);
    const interactions = element('card-detail-interactions');
    interactions.hidden = !relation;
    interactions.textContent = relation ? `Tương tác · ${relation}` : '';
    element('card-detail-gold').textContent = `+${definition.extraCost} Vàng`;
    element('card-detail-cd').textContent = `+${definition.extraCooldown}s`;
    const fit = cardFit(draft, card);
    const fits = fit.valid;
    const missing = fits ? missingActivation(card, fit.candidate) : '';
    const activationNote = element('card-detail-activation-note');
    activationNote.hidden = !missing;
    activationNote.textContent = missing ? `Nháp nếu gắn · ${missing}` : '';
    const equipped = profileCards(profile).some(entry => entry.id === definition.id);
    const attachedHere = draftSockets[equipment.kind] ?? [];
    const replacing = attachedHere.length >= socketLimit(draftRarity[equipment.kind])
      ? findSupportCard(attachedHere.at(-1)) : undefined;
    element('card-detail-draft').textContent = `Nháp hiện tại · ${profile.cost} Vàng · ${profile.cooldown}s CD. ${equipped
      ? 'Đã gắn thẻ này trong nháp.' : !fits ? fit.reason : replacing ? `Có thể gắn bằng cách thay ${cardName(replacing.definition)}.` : 'Có thể gắn vào ô trống.'}`;
    action.disabled = !fits || battle.phase !== 'ready';
    action.textContent = equipped ? 'Gỡ thẻ' : fits && replacing ? `Thay ${cardName(replacing.definition)}` : 'Gắn thẻ';
    action.onclick = () => {
      toggleCard(card);
      dialog.close();
    };
    origin = button;
    browseTop = scroll.scrollTop;
    if (isPlayer()) dialog.showModal();
    else browse.hidden = true;
    detail.hidden = false;
    scroll.scrollTop = 0;
    title.focus({ preventScroll: true });
  }

  function renderList(): void {
    dismissCardQuickView();
    const query = fold(search.value).replace(/^#\s*/, '');
    const draft = draftBuild();
    const fits = new Map(cards.map(card => [card.definition.id, cardFit(draft, card)]));
    const visible = cards.filter(card => (!category.value || card.equipment.kind === category.value)
      && (!compatible.checked || fits.get(card.definition.id)!.valid) && fold(cardName(card.definition)).includes(query));
    element('card-library-empty').hidden = visible.length > 0;
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.cardStt : undefined;
    thumbnailObserver?.disconnect();
    list.replaceChildren(...visible.map(card => {
      const row = document.createElement('li');
      row.dataset.cardQuick = card.definition.id;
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
      const eligibility = document.createElement('small');
      const equipped = draftSockets[card.equipment.kind]?.includes(card.definition.id);
      const fit = fits.get(card.definition.id)!;
      const valid = fit.valid;
      eligibility.className = 'card-eligibility';
      eligibility.dataset.fit = equipped ? 'equipped' : valid ? 'valid' : 'invalid';
      eligibility.textContent = equipped ? 'Đã gắn' : valid ? 'Có thể gắn' : `Không phù hợp · ${fit.reason}`;
      artOf(card, art, artStatus, false);
      copy.append(name, source, eligibility);
      const missing = valid ? missingActivation(card, fit.candidate) : '';
      if (missing) {
        const note = document.createElement('small');
        note.className = 'card-activation-preview';
        note.textContent = `Kích hoạt nếu gắn · ${missing}`;
        copy.append(note);
      }
      copy.append(artStatus);
      button.append(art, copy);
      row.append(button);
      const controls = document.createElement('div');
      controls.className = 'card-tile-actions';
      controls.append(cardQuickButton(card));
      row.append(controls);
      if (isPlayer()) {
        button.disabled = !valid;
        button.setAttribute('aria-pressed', String(Boolean(equipped)));
        const ids = draftSockets[card.equipment.kind] ?? [];
        const current = ids.length >= socketLimit(draftRarity[card.equipment.kind]) ? findSupportCard(ids.at(-1)) : undefined;
        if (valid) eligibility.textContent = equipped ? 'Đã gắn · Bấm để gỡ'
          : current ? `Thay #${current.definition.sourceStt} · ${current.definition.name}` : 'Có thể gắn';
        source.textContent = `${card.definition.sourceType} · +${card.definition.extraCost} Vàng · +${card.definition.extraCooldown}s CD`;
        button.addEventListener('click', () => toggleCard(card));
        const info = document.createElement('button');
        info.type = 'button';
        info.className = 'card-info setup-button';
        info.textContent = 'Chi tiết';
        info.setAttribute('aria-label', `Chi tiết ${cardName(card.definition)}`);
        info.setAttribute('aria-haspopup', 'dialog');
        info.addEventListener('click', () => showDetail(card, info));
        controls.append(info);
      } else button.addEventListener('click', () => showDetail(card, button));
      return row;
    }));
    if (focused) list.querySelector<HTMLButtonElement>(`[data-card-stt="${focused}"]`)?.focus({ preventScroll: true });
  }

  element('card-library-count').textContent = `${cards.length} thẻ thử nghiệm · ${72 - cards.length} thẻ chưa triển khai`;
  opener.addEventListener('click', () => {
    detail.hidden = true;
    browse.hidden = false;
    search.value = '';
    category.value = '';
    compatible.checked = false;
    renderList();
    dialog.showModal();
    scroll.scrollTop = 0;
    close.focus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => (isPlayer() ? origin : opener)?.focus());
  element('card-library-back').addEventListener('click', () => {
    detail.hidden = true;
    browse.hidden = false;
    scroll.scrollTop = browseTop;
    origin?.focus({ preventScroll: true });
  });
  search.addEventListener('input', renderList);
  category.addEventListener('change', renderList);
  compatible.addEventListener('change', renderList);
  return renderList;
}

function renderSockets(): void {
  dismissCardQuickView();
  const rows = CARD_POSITIONS.filter(position => (position === 'core' || positionControls[position]?.value) && cardOptions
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
      const card = findSupportCard(id)!;
      const chip = document.createElement('span');
      chip.className = 'socket-chip';
      chip.dataset.cardQuick = id;
      const remove = document.createElement('button');
      remove.type = 'button';
      const name = cardName(card.definition);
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
        if (isPlayer()) {
          selectInventory('cards');
          inventoryButtons.at(-1)?.focus();
        } else customSupportCard.focus();
      });
      chip.append(remove, cardQuickButton(card));
      chips.append(chip);
    }
    const rarity = document.createElement('select');
    rarity.setAttribute('aria-label', `Hạng vật phẩm · ${positionLabels[position]}`);
    for (const rank of Object.keys(SOCKET_CAPACITY)) rarity.add(new Option(rank, rank));
    rarity.value = draftRarity[position] ?? 'Thường';
    rarity.addEventListener('change', () => {
      if (battle.phase !== 'ready') return;
      const value = rarity.value as keyof typeof SOCKET_CAPACITY;
      draftRarity = { ...draftRarity, [position]: value };
      if (ids.length > socketLimit(value)) draftSockets[position] = ids.slice(0, socketLimit(value));
      reviseDraft();
      socketList.querySelector<HTMLSelectElement>(`[data-position="${position}"] select`)?.focus({ preventScroll: true });
    });
    row.append(title, rarity, chips);
    return row;
  }));
}
function previewBuild(): string {
  const weapon = BUILD_WEAPONS.find(item => item.id === customWeapon.value)!;
  const fixed = weapon.gripClass !== 'one_hand';
  customOffhand.querySelector<HTMLOptionElement>('option[value="shield"]')!.disabled = fixed;
  if (fixed) customOffhand.value = 'empty';
  for (const { card, option } of cardOptions) option.disabled = !supportsCard(card, weapon, customArmor.value, customAccessory.value, customOffhand.value === 'shield');
  customSupportCard.disabled = cardOptions.every(({ option }) => option.disabled);
  const removals: string[] = [];
  for (const position of CARD_POSITIONS) for (const id of draftSockets[position] ?? []) {
    const card = findSupportCard(id)!;
    if (!supportsCard(card, weapon, customArmor.value, customAccessory.value, customOffhand.value === 'shield')) {
      removeDraftCard(id);
      removals.push(card.draftRemoval);
      if (customSupportCard.value === id) customSupportCard.value = '';
    }
  }
  const selectedCard = findSupportCard(customSupportCard.value);
  pickerCard = selectedCard?.definition.id;
  renderSockets();
  const draft = draftBuild();
  const plain = compileBuild({ coreId: draft.coreId, ...(draftAppearance === undefined ? {} : { appearanceId: draftAppearance }), equipment: draft.equipment });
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
  } else if (!supportsCard(findSupportCard('shockwave_40')!, weapon, undefined)) {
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
  goldWarning.textContent = goldWarning.hidden ? ''
    : `Cần tích ${p.cost} Vàng. Khi vào trận, hai phe dùng chung trần đủ mua build đắt nhất.`;
  document.querySelectorAll<HTMLButtonElement>('[data-appearance]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.appearance === p.appearanceId)));
  element('grip-note').textContent = p.gripMode === 'fixed_two_hand' ? 'Vũ khí hai tay cố định · chiếm cả hai tay, không mang Khiên; không cộng thêm 30%.'
    : p.gripMode === 'two_hand_grip' ? 'Cầm hai tay (+30% damage vũ khí) · không mang Khiên.'
      : p.shieldHp ? `Một tay + Khiên · ${p.shieldHp} HP Khiên. Giảm ${TEMP_R2BAL1.shieldReductionPercent}% phần đòn Khiên đỡ. Tốc khi còn Khiên ${p.speed} · khi vỡ ${p.speed + TEMP_R2BAL1.brokenShieldSpeedBonus}.`
        : 'Một tay · không có bonus 30%.';
  element('custom-stats').textContent = `Bộ Binh demo · ${equipmentLabel(p)} · ${p.role} · HP thân ${p.hp} / HP Khiên ${p.shieldHp} · Damage mỗi hit ${p.damage} = lõi ${p.damagePhysicalCore} + vũ khí ${p.damagePhysicalWeaponBase} + bonus ${p.weaponBonus} (làm tròn) · Interval ${p.attackInterval}s · Windup ${p.windup}s · Tầm ${p.attackRange} · Tốc ${p.speed} · Giá ${p.cost} Vàng · CD ${p.cooldown}s`;
  const details = `Đòn cơ bản · ${describeSpell(weapon) ?? (p.behavior.kind === 'single_target' ? 'Đơn mục tiêu' : describeCombatBehavior(p.behavior))}`;
  element('custom-behavior').textContent = details;
  element('visual-behavior').textContent = details;
  element('equipment-summary').textContent = `${equipmentLabel(p)} · HP Khiên ${p.shieldHp}`;
  element('visual-stats').innerHTML = [
    ['HP', 'HP thân', p.hp], ['Damage', 'Sát thương', p.damage], ['Speed', 'Tốc độ', p.speed],
    ['Cost', 'Vàng', p.cost], ['CD', 'Hồi chiêu', `${p.cooldown}s`],
  ].map(([analysis, play, value]) =>
    `<div><dt><span class="dev-only">${analysis}</span><span class="player-only">${play}</span></dt><dd>${value}</dd></div>`).join('');
  const mapped = hasWeaponVisual(p.weaponId);
  const skin = isPlayer() ? playerSkins()[editorSlot] : p.appearanceId;
  element('visual-caption').textContent = `${appearanceName(skin)} · ` + (mapped ? `${WEAPON_VISUALS[p.weaponId].name} · ${gripLabel(p)}` : `${WEAPON_CATALOG.find(item => item.id === p.weaponId)!.sourceName} · Chưa có sprite — hình học trong trận`);
  element<HTMLButtonElement>('try-attack').disabled = !mapped;
  workshopScene.setProfile(p, skin);
  updateEquipmentButtons();
  if (isPlayer()) {
    if (inventoryCategory === 'cards') renderCardList();
    else renderEquipmentChoices();
  } else if (equipmentDialog.open) renderEquipmentChoices();
  return removals.join(' ');
}
function setDraftFields(build?: UnitBuild): void {
  // A preset starts with a valid, unapplied Axe draft; no previous slot's draft leaks in.
  customWeapon.value = build?.equipment.mainHand ?? 'axe';
  customOffhand.value = build?.equipment.offHand.kind ?? 'empty';
  customArmor.value = build?.equipment.armor ?? '';
  customAccessory.value = build?.equipment.accessory ?? '';
  draftAppearance = build?.appearanceId;
  customAppearance.value = draftAppearance ?? DEFAULT_APPEARANCE;
  const equippedSockets = build ? socketsOf(build) : {};
  draftSockets = Object.fromEntries(CARD_POSITIONS.filter(position => equippedSockets[position]?.length)
    .map(position => [position, [...equippedSockets[position]!]]));
  draftRarity = build?.equipment.socketRarity ?? {};
  customSupportCard.value = CARD_POSITIONS.flatMap(position => draftSockets[position] ?? [])[0] ?? '';
}
function loadEditor(notice = ''): void {
  customSlot.value = String(editorSlot);
  setDraftFields(battle.getCustomProfile(editorSlot)?.build);
  loadedDraft = JSON.stringify(draftBuild());
  const saved = drafts.get(editorSlot);
  if (saved) setDraftFields(saved);
  draftDirty = Boolean(saved);
  previewBuild();
  editorNotice = notice;
}
function selectEditor(slot: number): void {
  if (slot === editorSlot) return;
  const discard = !isPlayer() && draftDirty && !retainedDrafts.has(editorSlot);
  const notice = discard ? `Đã bỏ nháp chưa áp dụng của slot ${editorSlot + 1}.` : '';
  if (discard) removeDraft(editorSlot);
  editorSlot = slot;
  loadEditor(notice);
  updateUi();
}
customSlot.addEventListener('change', () => {
  if (battle.phase === 'ready') selectEditor(Number(customSlot.value));
});
function reviseDraft(): void {
  useAppliedBuilds = false;
  editorNotice = previewBuild();
  draftDirty = JSON.stringify(draftBuild()) !== loadedDraft;
  if (draftDirty) {
    drafts.set(editorSlot, structuredClone(draftBuild()));
    if (isPlayer()) retainedDrafts.add(editorSlot);
  } else removeDraft(editorSlot);
  updateUi();
}
for (const control of [customWeapon, customOffhand, customArmor, customAccessory, customAppearance]) control.addEventListener('change', () => {
  if (battle.phase !== 'ready') return;
  if (control === customAppearance) draftAppearance = customAppearance.value;
  const position = CARD_POSITIONS.find(position => positionControls[position] === control);
  if (position && draftRarity[position]) {
    const { [position]: _, ...rest } = draftRarity;
    draftRarity = rest;
    const ids = draftSockets[position];
    if (ids && ids.length > 1) draftSockets[position] = ids.slice(0, 1);
  }
  reviseDraft();
});
function attachDraftCard(card: (typeof SUPPORT_CARDS)[number]): void {
  const position = card.equipment.kind;
  draftSockets[position] = [...addCardToSockets(draftBuild(), card)[position]!];
}
customSupportCard.addEventListener('change', () => {
  if (battle.phase !== 'ready') return;
  const card = findSupportCard(customSupportCard.value);
  if (!card) {
    if (pickerCard) removeDraftCard(pickerCard);
  } else attachDraftCard(card);
  reviseDraft();
});
element('apply-custom').addEventListener('click', () => {
  if (battle.setCustomBuild(editorSlot, draftBuild())) {
    useAppliedBuilds = false;
    removeDraft(editorSlot);
    loadEditor(`Đã áp dụng riêng slot ${editorSlot + 1}.`);
    updateUi();
  }
});
element('clear-custom').addEventListener('click', () => {
  if (battle.clearCustomBuild(editorSlot)) {
    useAppliedBuilds = false;
    removeDraft(editorSlot);
    loadEditor(`Đã trả riêng slot ${editorSlot + 1} về preset.`);
    updateUi();
  }
});
element('reset-draft').addEventListener('click', () => {
  useAppliedBuilds = false;
  removeDraft(editorSlot);
  loadEditor('Đã hoàn tác bản nháp.');
  updateUi();
  element('apply-custom').focus();
});
const renderCardList = initCardLibrary();
mountWorkshopInventory();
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
const presetPicker = element<HTMLDialogElement>('preset-picker');
const presetChoices = element('armory-choices');
element('open-presets').addEventListener('click', event => {
  element('preset-mount').append(presetChoices);
  openPicker('preset-picker', event.currentTarget as HTMLElement, 'preset-title');
});
presetPicker.addEventListener('close', () => element('preset-home').append(presetChoices));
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
const goldLimit = element('gold-limit');
const botGoldLimit = element('bot-gold-limit');
const storage = element('storage-level');
const botStorage = element('bot-storage-level');
const storageUpgrade = element<HTMLButtonElement>('upgrade-storage');
const storagePrice = element('storage-upgrade-price');
const storageStatus = element('storage-upgrade-status');
storageUpgrade.addEventListener('click', () => { battle.upgradeStorage('friendly'); updateUi(); });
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
  const training = battle.mode === 'training';
  if (battle.phase !== 'won') clearedThisMatch = false;
  else if (training && !trainingComplete) {
    trainingComplete = true;
    try { localStorage.setItem(trainingKey, '1'); }
    catch { /* The current session still retains progress. */ }
    updateProgress();
  }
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
  const skins = playerSkins();
  const playerLevel = battle.getStorageLevel('friendly'), botLevel = battle.getStorageLevel('enemy');
  const playerCap = battle.getGoldLimit('friendly'), botCap = battle.getGoldLimit('enemy');
  const canUpgrade = battle.canUpgradeStorage('friendly');
  const ui = [battle.phase, battle.mode, customKey, skins.join(','), editorSlot, [...drafts.keys()].join(','), editorNotice, selected.join(','), battle.loadout.join(','), Math.floor(battle.gold.friendly), Math.floor(battle.gold.enemy), playerLevel, botLevel, playerCap, botCap, canUpgrade, ...remaining.friendly, ...remaining.enemy, ...ready.friendly, ...ready.enemy, highlighted, battle.botChoice?.at, friendlyCount, battle.hits, battle.playerHp, battle.enemyHp, battle.event].join('|');
  if (ui === previousUi) return;
  previousUi = ui;
  gold.textContent = String(Math.floor(battle.gold.friendly));
  botGold.textContent = String(Math.floor(battle.gold.enemy));
  goldLimit.textContent = String(playerCap);
  botGoldLimit.textContent = String(botCap);
  const storageLabel = (level: number) => `Kho cấp ${level}${level === TEMP_R4F.upgradeCosts.length ? ' · MAX' : ''} · +${DEMO.goldPerSecond}/giây`;
  storage.textContent = storageLabel(playerLevel);
  botStorage.textContent = storageLabel(botLevel);
  const price = battle.getStorageUpgradeCost('friendly');
  storageUpgrade.disabled = !canUpgrade;
  storagePrice.textContent = price === undefined ? 'MAX' : `${price} Vàng`;
  const reason = battle.phase === 'ready' ? ' · Chờ bắt đầu' : battle.phase !== 'running' ? ' · Trận đã kết thúc'
    : canUpgrade ? '' : ' · Thiếu Vàng';
  const upgradeText = price === undefined ? 'Đã đạt trần nâng cấp' + (battle.phase === 'running' ? '' : reason)
    : `Trần mới ${playerCap + TEMP_R4F.capacityPerLevel}${reason}`;
  if (storageStatus.textContent !== upgradeText) storageStatus.textContent = upgradeText;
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
  if (playMatchNote.textContent !== playMatchNotes[battle.mode]) playMatchNote.textContent = playMatchNotes[battle.mode];
  for (const { stage, option, button } of stageControls) {
    button.disabled = option.disabled || modeSelect.disabled;
    button.setAttribute('aria-pressed', String(stage === battle.mode));
  }
  const matchup = solo ? 'Solo dùng cùng năm slot đã áp dụng cho hai phe. Mỗi bên tự chọn lúc triệu hồi.'
    : training ? 'Bot dùng năm quân preset và ra quân theo thứ tự cố định.'
    : 'Mỗi ải PvE có năm slot Bot riêng. Đội hình được chọn khi bắt đầu trận.';
  if (modeLoadout.textContent !== matchup) modeLoadout.textContent = matchup;
  const opponent = solo ? 'Đối thủ cùng luật triệu hồi' : `Đội hình Bot · ${BATTLE_MODES[battle.mode].name}`;
  if (botTitle.textContent !== opponent) botTitle.textContent = opponent;
  const roster = battle.challengeRoster;
  element('bot-roster-info').textContent = roster ? `Seed ${roster.seed} · Đội hình ${roster.variant + 1}/4 · Chơi lại giữ nguyên.`
    : solo ? 'Solo Mirror · Bot dùng năm build Player đã áp dụng.' : training ? 'Đội hình tập trận cố định.'
    : 'Đội hình mẫu R4 · Bắt đầu để chọn đội hình cho trận.';
  element('replay-hint').hidden = solo || training;
  const trainingHint = element('training-hint');
  trainingHint.hidden = !training || battle.phase === 'won' || battle.phase === 'lost';
  if (training) trainingHint.textContent = `Bot thử mua quân mỗi ${TRAINING_BOT_DECISION_SECONDS.toLocaleString('vi-VN')} giây. Thử đưa Khiên giữ tuyến rồi gọi Giáo hỗ trợ.`;
  element('battle-preview').hidden = battle.phase !== 'ready';
  const customCount = customs.filter(Boolean).length;
  element('battle-mode-title').textContent = modeNames[battle.mode];
  paintMode(element('battle-mode-picture'), battle.mode);
  element<HTMLButtonElement>('play-start').disabled = selected.length !== 5;
  element('battle-readiness').textContent = selected.length === 5
    ? `5/5 vị trí sẵn sàng · ${customCount} custom, ${5 - customCount} preset${drafts.size ? ` · ${drafts.size} nháp chưa áp dụng` : ''}`
    : 'Cần đủ 5 preset. Mở Xưởng để hoàn tất đội hình.';
  const count = battle.phase === 'ready' ? `${selected.length}/5 vị trí` : 'Đội hình đã khóa';
  if (element('play-roster-count').textContent !== count) element('play-roster-count').textContent = count;
  element('preset-count').textContent = `Đã chọn ${selected.length}/5`;
  workshopControls.disabled = battle.phase !== 'ready';
  element('custom-status').textContent = `${customs.filter(Boolean).length}/5 Custom · ${solo ? 'Bot dùng cùng năm slot đã áp dụng.' : 'Thay đổi trong Xưởng chỉ áp dụng cho Player.'}`;
  element('editor-title').textContent = isPlayer() ? `Vị trí ${editorSlot + 1} · ${appearanceName(skins[editorSlot])}` : `Sửa slot ${editorSlot + 1} · Bộ Binh demo`;
  element('draft-status').textContent = `${editorNotice} ${battle.phase !== 'ready' ? 'Đội hình đã khóa; nháp không dùng trong trận.'
    : draftDirty ? `Slot ${editorSlot + 1}: Nháp chưa áp dụng — bấm Áp dụng build để thay slot này.`
      : customs[editorSlot] ? `Slot ${editorSlot + 1}: Đang xem bản đã áp dụng.`
        : `Slot ${editorSlot + 1}: Đang dùng Preset. Nháp Rìu gợi ý chưa áp dụng.`}`.trim();
  element<HTMLButtonElement>('clear-custom').disabled = battle.phase !== 'ready' || !customs[editorSlot];
  element<HTMLButtonElement>('apply-custom').disabled = battle.phase !== 'ready';
  element<HTMLButtonElement>('reset-draft').disabled = battle.phase !== 'ready';
  element('reset-draft').hidden = !draftDirty;
  function paintPortrait(button: HTMLButtonElement, id: AppearanceId): void {
    if (button.dataset.skin === id) return;
    button.dataset.skin = id;
    button.querySelector('.character-portrait')!.replaceChildren(portrait(id));
  }
  prepareCharacters.forEach((button, slot) => {
    paintPortrait(button, skins[slot]);
    button.disabled = battle.phase !== 'ready';
    button.querySelector('strong')!.textContent = appearanceName(skins[slot]);
    button.querySelector('small')!.textContent = battle.getSlotProfile(slot).name;
  });
  summaries.forEach((button, slot) => {
    const p = battle.getSlotProfile(slot), custom = customs[slot];
    button.disabled = battle.phase !== 'ready';
    paintPortrait(button, skins[slot]);
    button.setAttribute('aria-pressed', String(slot === editorSlot));
    button.querySelector('strong')!.textContent = isPlayer() ? p.name : `Slot ${slot + 1} · ${custom ? 'Custom' : 'Preset'}`;
    button.querySelector('.summary-name')!.textContent = isPlayer() ? (custom ? 'Custom' : 'Preset') : p.name;
    const buildStatus = button.querySelector<HTMLElement>('.summary-status')!;
    buildStatus.dataset.dirty = String(drafts.has(slot));
    buildStatus.textContent = drafts.has(slot) ? 'Chưa áp dụng' : 'Đã áp dụng';
    button.dataset.appearanceId = custom?.appearanceId ?? '';
    button.querySelector('small.dev-only')!.textContent = [custom ? `${appearanceName(custom.appearanceId)} · ${gripLabel(custom)} · ${equipmentLabel(custom)}` : 'Trang bị preset cố định',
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
  const labels = { ready: isPlayer() ? 'Chưa bắt đầu' : 'Sẵn sàng — bấm Bắt đầu', running: 'Đang giao chiến', won: 'Thắng — căn cứ địch đã bị phá', lost: 'Thua — căn cứ ta đã bị phá' };
  let phaseLabel = battle.mode === 'solo' ? labels[battle.phase] : `${BATTLE_MODES[battle.mode].name} · ${labels[battle.phase]}`;
  if (battle.phase === 'won' && stage >= 0) {
    phaseLabel += !clearedThisMatch ? ' · Ải này đã hoàn thành.'
      : stage + 1 === stages.length ? ' · Đã hoàn thành cả ba ải.' : ` · Đã mở Ải ${stage + 2}.`;
  }
  if (battle.phase === 'won' && training) phaseLabel += ' · Đã hoàn thành Tập trận.';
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
  if (battle.phase === 'ready') battleSkins = isPlayer() || swappedSkins ? [...playerSkins()] : undefined;
  const seed = battle.phase === 'ready' && battle.mode !== 'solo' && battle.mode !== 'training' ? crypto.getRandomValues(new Uint32Array(1))[0] : undefined;
  battle.start(seed); updateUi();
  useAppliedBuilds = false;
  showTab('battle', true, true);
}
function prepareMatch(): void {
  battle.prepare(); selected = [...battle.loadout];
  if (!isPlayer()) for (const slot of drafts.keys()) if (!retainedDrafts.has(slot)) removeDraft(slot);
  loadEditor('Đã về chuẩn bị.');
  updateUi();
  showTab('prepare');
}
start.addEventListener('click', startMatch);
setup.addEventListener('click', prepareMatch);
element('play-replay').addEventListener('click', startMatch);
element('play-prepare').addEventListener('click', prepareMatch);
function enterBattle(): void {
  showTab('battle', true, true);
}
const draftDialog = element<HTMLDialogElement>('draft-confirm');
let continueToBattle = enterBattle;
function confirmPending(opener: HTMLElement, next: () => void): void {
  if (!drafts.size || battle.phase !== 'ready' || (next === startMatch && useAppliedBuilds)) { next(); return; }
  continueToBattle = next;
  const pending = [...drafts.keys()].sort((a, b) => a - b).map(slot => slot + 1).join(', ');
  element('pending-slots').textContent = `Vị trí ${pending} có bản nháp. Bạn có thể áp dụng các bản nháp này hoặc dùng đội hình đã áp dụng.`;
  openPicker('draft-confirm', opener, 'keep-editing');
}
element('go-battle').addEventListener('click', event => confirmPending(event.currentTarget as HTMLElement, enterBattle));
element('play-start').addEventListener('click', event => confirmPending(event.currentTarget as HTMLElement, startMatch));
element('keep-editing').addEventListener('click', () => {
  draftDialog.close();
  showTab('workshop');
});
element('use-applied').addEventListener('click', () => {
  useAppliedBuilds = true;
  draftDialog.close();
  continueToBattle();
});
element('apply-pending').addEventListener('click', () => {
  for (const [slot, draft] of drafts) {
    if (!battle.setCustomBuild(slot, draft)) return;
    removeDraft(slot);
  }
  loadEditor('Đã áp dụng các bản nháp.');
  updateUi();
  draftDialog.close();
  continueToBattle();
});
loadEditor();
updateUi();

const battleScene = new BattleScene(battle, updateUi, (unit: Unit) => {
  if (unit.side === 'enemy' && battle.mode !== 'solo') return undefined;
  const slot = battle.getSummonSlot(unit);
  return slot === undefined ? undefined : battleSkins?.[slot];
});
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
