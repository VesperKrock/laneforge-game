import Phaser from 'phaser';
import { Battle, BATTLE_MODES, DEMO, UNIT_KINDS, TEMP_R1D_UNITS, TEMP_R2BAL1 } from './game/Battle';
import type { Side, UnitKind } from './game/Battle';
import { BattleScene } from './game/BattleScene';
import { WorkshopScene } from './game/WorkshopScene';
import { WEAPON_VISUALS, hasWeaponVisual } from './game/WeaponVisual';
import { APPEARANCES, DEFAULT_APPEARANCE, appearanceName } from './game/Appearance';
import { CHARACTER_VISUALS } from './game/CharacterVisual';
import { ACTIVE_WEAPONS, WEAPON_CATALOG, FAMILY_LABELS, describeCombatBehavior } from './game/WeaponCatalog';
import { compileBuild, TEMP_R2D_ARMORS, TEMP_R2D_ACCESSORIES } from './game/UnitBuild';
import type { CompiledUnitProfile, UnitBuild } from './game/UnitBuild';
import './style.css';

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing UI element: ${id}`);
  return result as T;
}

const battle = new Battle();
const start = element<HTMLButtonElement>('start');
const setup = element<HTMLButtonElement>('setup');
const modeSelect = element<HTMLSelectElement>('battle-mode');
const modeDescription = element('mode-description');
const modeLoadout = element('mode-loadout');
const botTitle = element('bot-title');
for (const [mode, text] of Object.entries(BATTLE_MODES)) modeSelect.add(new Option(text.name, mode));
const stages = ['raid', 'line', 'command'] as const;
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
const stageControls = stages.map((stage, index) => {
  const label = element('pve-progress').appendChild(document.createElement('li'));
  label.id = `pve-stage-${index + 1}`;
  const option = modeSelect.querySelector<HTMLOptionElement>(`option[value="${stage}"]`)!;
  return { option, label };
});
function updateProgress(): void {
  for (const [index, { option, label }] of stageControls.entries()) {
    const locked = index > completedStages;
    option.disabled = locked;
    label.textContent = `Ải ${index + 1} · ${locked ? `Khóa — thắng Ải ${index} để mở`
      : index < completedStages ? 'Đã hoàn thành' : 'Sẵn sàng'}`;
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
  return { coreId: 'infantry_demo', appearanceId: customAppearance.value, equipment: { mainHand: customWeapon.value,
    armor: customArmor.value || null, accessory: customAccessory.value || null,
    offHand: customOffhand.value === 'shield' ? { kind: 'shield', shieldId: 'demo_shield' } : { kind: 'empty' },
  } };
}
function previewBuild(): void {
  const weapon = ACTIVE_WEAPONS.find(item => item.id === customWeapon.value)!;
  const fixed = weapon.gripClass !== 'one_hand';
  customOffhand.querySelector<HTMLOptionElement>('option[value="shield"]')!.disabled = fixed;
  if (fixed) customOffhand.value = 'empty';
  const p = compileBuild(draftBuild());
  document.querySelectorAll<HTMLButtonElement>('[data-appearance]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.appearance === p.appearanceId)));
  element('grip-note').textContent = p.gripMode === 'fixed_two_hand' ? 'Vũ khí hai tay cố định · chiếm cả hai tay, không mang Khiên; không cộng thêm 30%.'
    : p.gripMode === 'two_hand_grip' ? 'Cầm hai tay (+30% damage vũ khí) · không mang Khiên.'
      : p.shieldHp ? `Một tay + Khiên · Giảm ${TEMP_R2BAL1.shieldReductionPercent}% phần đòn Khiên đỡ. Tốc khi còn Khiên ${p.speed} · khi vỡ ${p.speed + TEMP_R2BAL1.brokenShieldSpeedBonus}.`
        : 'Một tay · không có bonus 30%.';
  element('custom-stats').textContent = `Bộ Binh demo · ${equipmentLabel(p)} · ${p.role} · HP thân ${p.hp} / HP Khiên ${p.shieldHp} · Damage mỗi hit ${p.damage} = lõi ${p.damagePhysicalCore} + vũ khí ${p.damagePhysicalWeaponBase} + bonus ${p.weaponBonus} (làm tròn) · Interval ${p.attackInterval}s · Windup ${p.windup}s · Tầm ${p.attackRange} · Tốc ${p.speed} · Giá ${p.cost} Vàng · CD ${p.cooldown}s`;
  element('custom-behavior').textContent = describeCombatBehavior(p.behavior);
  element('visual-behavior').textContent = describeCombatBehavior(p.behavior);
  element('equipment-summary').textContent = `${equipmentLabel(p)} · HP Khiên ${p.shieldHp}`;
  element('visual-stats').innerHTML = [['HP', p.hp], ['Damage', p.damage], ['Speed', p.speed], ['Cost', p.cost], ['CD', `${p.cooldown}s`]]
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('');
  const mapped = hasWeaponVisual(p.weaponId);
  element('visual-caption').textContent = `${appearanceName(p.appearanceId)} · ` + (mapped ? `${WEAPON_VISUALS[p.weaponId].name} · ${gripLabel(p)}` : `${WEAPON_CATALOG.find(item => item.id === p.weaponId)!.sourceName} · Chưa có sprite — hình học trong trận`);
  element<HTMLButtonElement>('try-attack').disabled = !mapped;
  workshopScene.setProfile(p);
  renderEquipmentChoices();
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
for (const control of [customWeapon, customOffhand, customArmor, customAccessory, customAppearance]) control.addEventListener('change', () => {
  if (battle.phase !== 'ready') return;
  previewBuild();
  draftDirty = JSON.stringify(draftBuild()) !== loadedDraft;
  editorNotice = '';
  updateUi();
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
let selected: UnitKind[] = [...battle.loadout];
const armory = UNIT_KINDS.map(kind => {
  const profile = TEMP_R1D_UNITS[kind];
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.kind = kind;
  button.textContent = `${profile.mark} · ${profile.name} · ${profile.cost} Vàng`;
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
    return { button, label: button.querySelector<HTMLElement>('.slot-cooldown')! };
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
  modeSelect.disabled = battle.phase !== 'ready';
  if (modeDescription.textContent !== BATTLE_MODES[battle.mode].description) modeDescription.textContent = BATTLE_MODES[battle.mode].description;
  const solo = battle.mode === 'solo';
  const matchup = solo ? 'Solo dùng cùng năm slot đã áp dụng cho hai phe.' : 'Mỗi ải PvE có năm slot Bot riêng.';
  if (modeLoadout.textContent !== matchup) modeLoadout.textContent = matchup;
  const opponent = solo ? 'Đối thủ cùng luật triệu hồi' : `Đội hình Bot · ${BATTLE_MODES[battle.mode].name}`;
  if (botTitle.textContent !== opponent) botTitle.textContent = opponent;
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
    button.querySelector('small')!.textContent = `${custom ? `${appearanceName(custom.appearanceId)} · ${gripLabel(custom)} · ${equipmentLabel(custom)}` : 'Trang bị preset cố định'} · ${p.cost} Vàng · CD ${p.cooldown}s`;
    button.querySelector('b')!.textContent = slot === editorSlot ? 'Đang sửa slot này' : `Sửa slot ${slot + 1}`;
  });
  selectionCount.textContent = battle.phase === 'ready' ? `Đã chọn ${selected.length}/5 · Bỏ một loại để thay quân.` : 'Đội hình đã khóa · Chơi lại giữ nguyên năm slot.';
  for (const { button, kind } of armory) {
    button.setAttribute('aria-pressed', String(selected.includes(kind)));
    button.disabled = battle.phase !== 'ready' || (!selected.includes(kind) && selected.length === 5);
  }
  for (const side of ['friendly', 'enemy'] as const) slots[side].forEach(({ button, label }, index) => {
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

modeSelect.addEventListener('change', () => {
  const choice = modeSelect.value;
  if (stages.findIndex(mode => mode === choice) > completedStages || !battle.setMode(choice)) {
    modeSelect.value = battle.mode;
    updateProgress();
  }
  updateUi();
});
start.addEventListener('click', () => {
  if (battle.phase === 'ready' && selected.length !== 5) return;
  battle.start(); updateUi();
});
setup.addEventListener('click', () => {
  battle.prepare(); selected = [...battle.loadout];
  loadEditor(draftDirty ? 'Đã bỏ nháp chưa áp dụng; đang xem đội hình dùng trong trận.' : 'Đã về chuẩn bị; giữ nguyên năm slot.');
  updateUi();
});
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
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }, scene: workshopScene,
});
element<HTMLDetailsElement>('workshop').addEventListener('toggle', () => {
  if (element<HTMLDetailsElement>('workshop').open) { previewGame.loop.wake(); previewGame.scale.refresh(); }
  else previewGame.loop.sleep();
});

if (import.meta.hot) import.meta.hot.dispose(() => { game.destroy(true); previewGame.destroy(true); });
