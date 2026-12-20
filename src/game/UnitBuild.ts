import { ACTIVE_WEAPONS, BUILD_WEAPONS, WEAPON_CATALOG, FAMILY_LABELS, compileCombatBehavior } from './WeaponCatalog';
import type { AnimationFamily, WeaponDefinition, CombatBehavior } from './WeaponCatalog';
import { DEFAULT_APPEARANCE, isAppearanceId } from './Appearance';
import type { AppearanceId } from './Appearance';
import { activeFactions, FULL72_CARDS, meetsTechniqueRequirement } from './Full72Cards';

// Experimental numbers, not the source author's balance data.
export const TEMP_R2A_CORE = Object.freeze({ id: 'infantry_demo', name: 'Bộ Binh demo', hp: 60, speed: 85, damagePhysical: 0, cost: 10 });
export const TEMP_R2A_SHIELD = Object.freeze({ id: 'demo_shield', hp: 30, cost: 10 });
export const TEMP_R2A_TWO_HAND_MULTIPLIER = 1.30;

// Excel supplies the identity. The effect values and surcharge are prototype settings.
export const TEMP_R3A = Object.freeze({
  id: 'shockwave_40', sourceStt: 40, name: 'Chấn động', sourceRank: 'Cực Phẩm', sourceType: 'Vũ khí',
  splash: Object.freeze({ damage: 4, radius: 32 }), extraCost: 12, extraCooldown: .5,
} as const);

// Excel names the effect and its interval; HP and surcharges are R3C settings.
export const TEMP_R3C = Object.freeze({
  id: 'regeneration_57', sourceStt: 57, name: 'Tái tạo', sourceRank: 'Cực Phẩm', sourceType: 'Giáp',
  sourceEffect: 'Hồi 1 phần hp mỗi 3 giây',
  regeneration: Object.freeze({ hp: 6, interval: 3 }), extraCost: 8, extraCooldown: .3,
} as const);

// The workbook supplies only the concept; attribution and prices belong to this trial.
export const TEMP_R3D = Object.freeze({
  id: 'lifesteal_41', sourceStt: 41, name: 'Hấp huyết', sourceRank: 'Cực Phẩm', sourceType: 'Vũ khí',
  sourceEffect: 'Hồi máu bằng 1 phần sát thương đã gây ra ',
  lifestealPercent: 20, extraCost: 10, extraCooldown: .3,
} as const);

export type Element = 'fire' | 'ice' | 'electric' | 'light' | 'dark';

// TEMP_R3F: Excel supplies the card identities and intent, not these tuning values.
export const TEMP_R3F = Object.freeze({
  fire: Object.freeze({ damage: 3, chance: 20, burnDamage: 1, interval: 1, duration: 3 }),
  ice: Object.freeze({ damage: 2, chance: 15, duration: .4 }),
  armor: Object.freeze({ damageReduction: 25, chanceReduction: 50, extraCost: 6, extraCooldown: .2 }),
  accessory: Object.freeze({ damageReduction: 15, chanceReduction: 35, extraCost: 5, extraCooldown: .2 }),
  enchant: Object.freeze({ extraCost: 10, extraCooldown: .3,
    weapons: Object.freeze(ACTIVE_WEAPONS.map(weapon => weapon.id)) }),
});
// TEMP_R3G: damage, timers and semantics are trial hypotheses, separate from the Excel wording.
export const TEMP_R3G = Object.freeze({
  electric: Object.freeze({ damage: 2, chance: 15, duration: .25 }),
  light: Object.freeze({ damage: 2, chance: 0, regeneration: Object.freeze({ hp: 2, interval: 3 }) }),
  dark: Object.freeze({ damage: 2, chance: 15, duration: 2 }),
  enchant: TEMP_R3F.enchant,
  armor: TEMP_R3F.armor,
  accessory: TEMP_R3F.accessory,
});
export const TEMP_R3_ALIGN = Object.freeze({
  curseHealReduction: 10,
  resistanceAggregation: 'additive',
});
// OPEN_OWNER_APPROVAL: use the existing elemental damage resistance instead of a new MDEF stat.
export const TEMP_R3_BATCH_01 = Object.freeze({
  id: 'magic_resistance_67', sourceStt: 67, name: 'Kháng ma thuật', sourceRank: 'Siêu hiếm/Cực Phẩm', sourceType: 'Phụ kiện',
  sourceEffect: 'Tăng cường tương đối kháng phép của chủ sở hữu ',
  damageResistanceBonusPercent: 25, extraCost: 4, extraCooldown: .2,
} as const);
export const HP_REGEN_INTERVAL = 3;
export const RESISTANCE_CAP = 80;
export const ELEMENT_RULES = Object.freeze({
  fire: TEMP_R3F.fire, ice: TEMP_R3F.ice, electric: TEMP_R3G.electric, light: TEMP_R3G.light, dark: TEMP_R3G.dark,
});
export const ELEMENT_LABEL = Object.freeze({ fire: 'Lửa', ice: 'Băng', electric: 'Điện', light: 'Ánh sáng', dark: 'Bóng tối' });
const ELEMENT_STATUS_LABEL = { fire: 'thiêu đốt', ice: 'đóng băng', electric: 'tê liệt', light: '', dark: 'nguyền rủa' } as const;
const ELEMENT_STATUS_DESCRIPTION = {
  fire: `${TEMP_R3F.fire.chance}% thêm một stack thiêu đốt ${TEMP_R3F.fire.burnDamage} HP thân mỗi ${TEMP_R3F.fire.interval}s trong ${TEMP_R3F.fire.duration}s.`,
  ice: `${TEMP_R3F.ice.chance}% đóng băng ${TEMP_R3F.ice.duration}s.`,
  electric: `${TEMP_R3G.electric.chance}% tê liệt ${TEMP_R3G.electric.duration}s, dừng di chuyển và tạm dừng đồng hồ đánh.`,
  light: `Tự hồi ${TEMP_R3G.light.regeneration.hp} HP thân mỗi ${TEMP_R3G.light.regeneration.interval}s từ lúc triệu hồi.`,
  dark: `${TEMP_R3G.dark.chance}% nguyền rủa ${TEMP_R3G.dark.duration}s. TEMP_R3_ALIGN · Giảm ${TEMP_R3_ALIGN.curseHealReduction}% mọi hồi HP.`,
} as const;
const elementTrial = (element: Element) => element === 'fire' || element === 'ice' ? 'TEMP_R3F' : 'TEMP_R3G';

function enchantCard<const I extends string>(id: I, sourceStt: number, element: Element, sourceEffect: string) {
  const { extraCost, extraCooldown, weapons } = TEMP_R3G.enchant;
  return Object.freeze({
    kind: 'enchant',
    definition: Object.freeze({ id, sourceStt, name: `Yểm phép (${ELEMENT_LABEL[element]})`,
      sourceRank: 'Siêu hiếm', sourceType: 'Vũ khí', sourceEffect, element, extraCost, extraCooldown }),
    equipment: Object.freeze({ kind: 'weapon', ids: weapons, oneHandOnly: false }),
    incompatible: 'Yểm phép cần vũ khí chính đang hoạt động.',
    draftRemoval: 'Đã bỏ Yểm phép khỏi nháp vì vũ khí không tương thích.',
    description: `${elementTrial(element)} · Mỗi đòn lên lính địch thêm ${ELEMENT_RULES[element].damage} sát thương phép ${ELEMENT_LABEL[element]}, kể cả mục tiêu dính đòn lan vốn có của Búa Chiến. ${ELEMENT_STATUS_DESCRIPTION[element]}`,
  } as const);
}

function resistanceCard<const I extends string>(id: I, sourceStt: number, element: Element, slot: 'armor' | 'accessory', sourceEffect: string) {
  const { damageReduction, extraCost, extraCooldown } = TEMP_R3G[slot];
  const chanceReduction = element === 'light' ? 0 : TEMP_R3G[slot].chanceReduction;
  const statusText = chanceReduction
    ? ` và giảm tương đối ${chanceReduction}% xác suất bị ${ELEMENT_STATUS_LABEL[element]}`
    : '. Hiệu ứng tự hồi HP trên quân đối phương vẫn hoạt động';
  const sourceType = slot === 'armor' ? 'Giáp' : 'Phụ kiện';
  return Object.freeze({
    kind: 'resistance',
    definition: Object.freeze({ id, sourceStt, name: `Kháng phép (${ELEMENT_LABEL[element]})`,
      sourceRank: 'Siêu hiếm', sourceType, sourceEffect, element, damageReduction, chanceReduction, extraCost, extraCooldown }),
    equipment: Object.freeze({ kind: slot }),
    incompatible: `Thẻ Kháng phép này cần ${sourceType} hợp lệ.`,
    draftRemoval: `Đã bỏ Kháng phép khỏi nháp vì thiếu ${sourceType}.`,
    description: `${elementTrial(element)} · Giảm ${damageReduction}% sát thương ${ELEMENT_LABEL[element]}${statusText}.`,
  } as const);
}

const FIRE_RESIST_SOURCE = 'Kháng 1 phần sát thương lửa, giảm tỉ lệ bị thiêu đốt';
const ICE_RESIST_SOURCE = 'Kháng 1 phần sát thương băng, giảm tị lệ bị đóng băng';
const ELECTRIC_RESIST_SOURCE = 'Kháng 1 phần sát thương điện, giảm tỉ lệ bị tê liệt';
const LIGHT_RESIST_SOURCE = 'kháng 1 phần sát thương ánh sáng';
const DARK_RESIST_SOURCE = 'kháng 1 phần sát thương bóng tối, giảm tỉ lệ bị nguyền rủa';

// Registry metadata stays outside the compiled snapshot. Order matches the Workshop selector.
export const SUPPORT_CARDS = Object.freeze([
  Object.freeze({
    kind: 'lifesteal', definition: TEMP_R3D,
    equipment: Object.freeze({ kind: 'weapon', ids: Object.freeze(['mace']), oneHandOnly: false }),
    incompatible: 'Hấp huyết chỉ gắn cho Mace.',
    draftRemoval: 'Đã bỏ Hấp huyết khỏi nháp vì thẻ cần Mace.',
    description: `Hồi HP thân bằng ${TEMP_R3D.lifestealPercent}% sát thương thực lên HP thân lính địch, làm tròn xuống.`,
  } as const),
  enchantCard('fire_enchant_20', 20, 'fire', 'Ban cho vũ khí khả năng gây thêm sát thương phép và khả năng thiêu đốt'),
  enchantCard('ice_enchant_21', 21, 'ice', 'Ban cho vũ khí khả năng gây thêm sát thương phép và khả năng đóng băng'),
  resistanceCard('fire_armor_48', 48, 'fire', 'armor', FIRE_RESIST_SOURCE),
  resistanceCard('ice_armor_49', 49, 'ice', 'armor', ICE_RESIST_SOURCE),
  resistanceCard('fire_accessory_60', 60, 'fire', 'accessory', FIRE_RESIST_SOURCE),
  resistanceCard('ice_accessory_61', 61, 'ice', 'accessory', ICE_RESIST_SOURCE),
  enchantCard('electric_enchant_22', 22, 'electric', 'Ban cho vũ khí khả năng gây thêm sát thương phép và khả năng tê lệt'),
  enchantCard('light_enchant_23', 23, 'light', 'Ban cho vũ khí khả năng gây thêm sát thương Ánh và khả năng tự hồi máu theo thời gian'),
  enchantCard('dark_enchant_24', 24, 'dark', 'Ban cho vũ khí khả năng gây thêm sát thương Bóng và khả năng nguyền rủa'),
  resistanceCard('electric_armor_50', 50, 'electric', 'armor', ELECTRIC_RESIST_SOURCE),
  resistanceCard('light_armor_51', 51, 'light', 'armor', LIGHT_RESIST_SOURCE),
  resistanceCard('dark_armor_52', 52, 'dark', 'armor', DARK_RESIST_SOURCE),
  resistanceCard('electric_accessory_62', 62, 'electric', 'accessory', ELECTRIC_RESIST_SOURCE),
  resistanceCard('light_accessory_63', 63, 'light', 'accessory', LIGHT_RESIST_SOURCE),
  resistanceCard('dark_accessory_64', 64, 'dark', 'accessory', DARK_RESIST_SOURCE),
  Object.freeze({
    kind: 'magic_resistance', definition: TEMP_R3_BATCH_01,
    equipment: Object.freeze({ kind: 'accessory', ids: Object.freeze(['vital_charm', 'swift_charm']) }),
    incompatible: 'Kháng ma thuật cần Vital Charm hoặc Swift Charm.',
    draftRemoval: 'Đã bỏ Kháng ma thuật khỏi nháp vì thiếu Vital Charm hoặc Swift Charm.',
    description: `TEMP_R3_BATCH_01 · Tăng ${TEMP_R3_BATCH_01.damageResistanceBonusPercent}% giá trị kháng sát thương nguyên tố đang có (25% thành 31,25%), tối đa ${RESISTANCE_CAP}%. Cần thêm thẻ Kháng phép cùng hệ để có tác dụng. Tỉ lệ dính hiệu ứng giữ nguyên.`,
  } as const),
  Object.freeze({
    kind: 'shockwave', definition: TEMP_R3A,
    equipment: Object.freeze({ kind: 'weapon', ids: Object.freeze(['club', 'mace', 'morning_star']), oneHandOnly: true }),
    incompatible: 'Chấn động chỉ gắn cho Club, Mace và Morning Star.',
    draftRemoval: 'Đã bỏ Chấn động khỏi nháp khi đổi vũ khí.',
    description: `Lan +${TEMP_R3A.splash.damage} sát thương tới lính địch phụ trong bán kính ${TEMP_R3A.splash.radius} quanh mục tiêu chính.`,
  } as const),
  Object.freeze({
    kind: 'regeneration', definition: TEMP_R3C,
    equipment: Object.freeze({ kind: 'armor' }),
    incompatible: 'Tái tạo cần một Giáp hợp lệ.',
    draftRemoval: 'Đã bỏ Tái tạo khỏi nháp vì thiếu Giáp.',
    description: `Hồi ${TEMP_R3C.regeneration.hp} HP thân mỗi ${TEMP_R3C.regeneration.interval}s từ khi triệu hồi.`,
  } as const),
  ...FULL72_CARDS,
]);
type SupportCardEntry = typeof SUPPORT_CARDS[number];
type SupportCard = SupportCardEntry['definition'];
export type SupportCardId = SupportCard['id'];
export const CARD_POSITIONS = ['weapon', 'armor', 'accessory', 'core'] as const;
export type CardPosition = typeof CARD_POSITIONS[number];
export const SOCKET_CAPACITY = Object.freeze({ 'Thường': 1, 'Hiếm': 1, 'Siêu hiếm': 2, 'Truyền Thuyết': 3 } as const);
export type EquipmentRarity = keyof typeof SOCKET_CAPACITY;
export type CardSockets = Readonly<Partial<Record<CardPosition, readonly SupportCardId[]>>>;
export type EquipmentRarities = Readonly<Partial<Record<CardPosition, EquipmentRarity>>>;

export function findSupportCard(id: unknown): SupportCardEntry | undefined {
  return typeof id === 'string' ? SUPPORT_CARDS.find(card => card.definition.id === id) : undefined;
}

export type OffHand = Readonly<{ kind: 'empty' } | { kind: 'shield'; shieldId: string }
  | { kind: 'weapon'; weaponId: string }>;
// TEMP_R2D: additive experimental equipment; no defense or weight simulation.
export const TEMP_R2D_ARMORS = Object.freeze([
  Object.freeze({ id: 'light_armor', name: 'Light Armor', hp: 8, cost: 2, speed: 0 }),
  Object.freeze({ id: 'chain_armor', name: 'Chain Armor', hp: 18, cost: 6, speed: -6 }),
  Object.freeze({ id: 'heavy_armor', name: 'Heavy Armor', hp: 32, cost: 11, speed: -12 }),
]);
export function supportsCard(card: SupportCardEntry, weapon: WeaponDefinition | undefined, armor: unknown, accessory?: unknown, shield = false): boolean {
  if (card.kind === 'technique') {
    return Boolean(weapon && meetsTechniqueRequirement(card.equipment.requirement, weapon, accessory)
      && (card.definition.sourceStt !== 8 || shield)
      && (card.definition.sourceStt !== 71 || meetsTechniqueRequirement('enchantable', weapon, accessory))
      && (card.equipment.kind !== 'weapon' || weapon.id !== 'spirit' || card.equipment.requirement === 'healing')
      && (card.equipment.kind !== 'armor' || TEMP_R2D_ARMORS.some(item => item.id === armor))
      && (card.equipment.kind !== 'accessory' || BUILD_ACCESSORIES.some(item => item.id === accessory)));
  }
  const requirement = card.equipment;
  if (card.kind === 'magic_resistance') return card.equipment.ids.some(id => id === accessory);
  if (requirement.kind === 'armor') return TEMP_R2D_ARMORS.some(item => item.id === armor);
  if (requirement.kind === 'accessory') return BUILD_ACCESSORIES.some(item => item.id === accessory);
  if (requirement.kind !== 'weapon') return false;
  if (card.kind === 'enchant') return weapon !== undefined && card.equipment.ids.includes(weapon.id);
  return weapon !== undefined && weapon.behavior.kind === 'single_target'
    && (!requirement.oneHandOnly || weapon.gripClass === 'one_hand') && requirement.ids.includes(weapon.id);
}

export const TEMP_R2D_ACCESSORIES = Object.freeze([
  Object.freeze({ id: 'vital_charm', name: 'Vital Charm', hp: 12, cost: 4, speed: 0, damage: 0, cooldown: 0 }),
  Object.freeze({ id: 'swift_charm', name: 'Swift Charm', hp: 0, cost: 4, speed: 8, damage: 0, cooldown: 0 }),
  Object.freeze({ id: 'whetstone', name: 'Whetstone', hp: 0, cost: 5, speed: 0, damage: 4, cooldown: .2 }),
]);
export const BUILD_ACCESSORIES = Object.freeze([...TEMP_R2D_ACCESSORIES,
  Object.freeze({ id: 'battle_banner', name: 'Cờ hiệu', hp: 0, cost: 4, speed: 0, damage: 0, cooldown: 0 }),
  Object.freeze({ id: 'wolf_mount', name: 'Sói cưỡi', hp: 0, cost: 12, speed: 0, damage: 0, cooldown: .25 }),
]);
export interface EquipmentLoadout {
  readonly mainHand: string | null;
  readonly offHand: OffHand;
  // Omitted fields preserve pre-R2D builds; null explicitly selects no equipment.
  readonly armor?: string | null;
  readonly accessory?: string | null;
  readonly socketRarity?: EquipmentRarities;
}
export interface UnitBuild {
  readonly coreId: string;
  readonly appearanceId?: string;
  readonly supportCardId?: SupportCardId;
  readonly cardSockets?: CardSockets;
  readonly equipment: EquipmentLoadout;
}
export type GripMode = 'one_hand' | 'two_hand_grip' | 'fixed_two_hand';
export interface CompiledUnitProfile {
  readonly build: UnitBuild;
  readonly appearanceId: AppearanceId;
  readonly weaponId: string;
  readonly family: AnimationFamily;
  readonly gripMode: GripMode;
  readonly name: string;
  readonly mark: string;
  readonly role: string;
  readonly hp: number;
  readonly shieldHp: number;
  readonly damagePhysicalCore: number;
  readonly damagePhysicalWeaponBase: number;
  readonly damagePhysicalWeapon: number;
  readonly weaponBonus: number;
  readonly damage: number;
  readonly attackInterval: number;
  readonly windup: number;
  readonly attackRange: number;
  readonly speed: number;
  readonly cost: number;
  readonly cooldown: number;
  readonly behavior: CombatBehavior;
  readonly supportCard?: SupportCard;
  readonly supportCards?: readonly SupportCard[];
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) => Object.getPrototypeOf(value) === Object.prototype
  && Reflect.ownKeys(value).every(key => typeof key === 'string' && keys.includes(key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value'));
const equipmentKeys = ['mainHand', 'offHand', 'armor', 'accessory', 'socketRarity'];
const isEquipmentRarity = (value: unknown): value is EquipmentRarity => typeof value === 'string' && Object.hasOwn(SOCKET_CAPACITY, value);
// Existing catalog items have no authored rarity. One usable socket is the compatibility fallback.
export const socketLimit = (rarity?: EquipmentRarity): number => rarity === undefined ? 1 : SOCKET_CAPACITY[rarity];

function readSocketIds(value: unknown, limit: number): unknown[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > limit
    || Reflect.ownKeys(value).length !== value.length + 1) return undefined;
  const descriptors = Array.from({ length: value.length }, (_, i) => Object.getOwnPropertyDescriptor(value, String(i)));
  if (descriptors.some(descriptor => !descriptor || !Object.hasOwn(descriptor, 'value'))) return undefined;
  return descriptors.map(descriptor => descriptor!.value);
}

// Returns legacy cards in their real equipment location without changing old serialized builds.
export function socketsOf(build: UnitBuild): CardSockets {
  if (build.cardSockets) return build.cardSockets;
  const card = findSupportCard(build.supportCardId);
  return card ? { [card.equipment.kind]: [card.definition.id] } : {};
}

const NO_SUPPORT_CARDS: readonly SupportCard[] = Object.freeze([]);
export function profileCards(profile?: CompiledUnitProfile): readonly SupportCard[] {
  return profile?.supportCards ?? (profile?.supportCard ? [profile.supportCard] : NO_SUPPORT_CARDS);
}

export function validateBuild(build: unknown): Readonly<{ valid: boolean; errors: readonly string[] }> {
  const errors: string[] = [];
  const safeBuild = object(build) && hasOnly(build, ['coreId', 'equipment', 'appearanceId', 'supportCardId', 'cardSockets']) ? build : undefined;
  if (!safeBuild || safeBuild.coreId !== TEMP_R2A_CORE.id) errors.push('Lõi không hợp lệ; R2A chỉ có Bộ Binh demo.');
  if (safeBuild && Object.hasOwn(safeBuild, 'appearanceId') && !isAppearanceId(safeBuild.appearanceId)) errors.push('Ngoại hình không hợp lệ.');
  const equipment = safeBuild?.equipment;
  const safeEquipment = object(equipment) && hasOnly(equipment, equipmentKeys) ? equipment : undefined;
  if (!safeEquipment) errors.push('Trang bị không hợp lệ.');
  for (const [key, catalog] of [['armor', TEMP_R2D_ARMORS], ['accessory', BUILD_ACCESSORIES]] as const) {
    if (safeEquipment && Object.hasOwn(safeEquipment, key) && safeEquipment[key] !== null
      && !catalog.some(item => item.id === safeEquipment[key])) errors.push(`Trang bị ${key} không hợp lệ.`);
  }
  const weapon = safeEquipment ? BUILD_WEAPONS.find(item => item.id === safeEquipment.mainHand) : undefined;
  const off = safeEquipment?.offHand;
  const shield = object(off) && Object.getOwnPropertyDescriptor(off, 'kind')?.value === 'shield';
  if (!weapon) errors.push(`Tay chính phải là một trong ${BUILD_WEAPONS.length} vũ khí đang hoạt động.`);
  const rarity = safeEquipment?.socketRarity;
  const safeRarity = object(rarity) && hasOnly(rarity, CARD_POSITIONS) ? rarity : undefined;
  if (safeEquipment && Object.hasOwn(safeEquipment, 'socketRarity')) {
    if (!safeRarity || CARD_POSITIONS.some(position => Object.hasOwn(safeRarity, position)
      && (!isEquipmentRarity(safeRarity[position]) || !(position === 'weapon' ? weapon
        : position === 'core' ? safeBuild?.coreId === TEMP_R2A_CORE.id : safeEquipment[position])))) {
      errors.push('Hạng ô thẻ phải thuộc món trang bị hiện có.');
    }
  }
  if (safeBuild && Object.hasOwn(safeBuild, 'supportCardId')) {
    const card = findSupportCard(safeBuild.supportCardId);
    if (!card) errors.push('Thẻ không hợp lệ.');
    else if (!supportsCard(card, weapon, safeEquipment?.armor, safeEquipment?.accessory, shield)) errors.push(card.incompatible);
  }
  if (safeBuild && Object.hasOwn(safeBuild, 'cardSockets')) {
    const sockets = safeBuild.cardSockets;
    if (Object.hasOwn(safeBuild, 'supportCardId') || !object(sockets) || !hasOnly(sockets, CARD_POSITIONS)) {
      errors.push('Ô thẻ không hợp lệ hoặc trùng định dạng thẻ cũ.');
    } else for (const position of CARD_POSITIONS) {
      if (!Object.hasOwn(sockets, position)) continue;
      const itemRarity = safeRarity?.[position];
      const ids = readSocketIds(sockets[position], socketLimit(isEquipmentRarity(itemRarity) ? itemRarity : undefined));
      if (!ids || new Set(ids).size !== ids.length) { errors.push('Ô thẻ vượt giới hạn hoặc trùng thẻ trên cùng món.'); continue; }
      for (const id of ids) {
        const card = findSupportCard(id);
        if (!card || card.equipment.kind !== position) errors.push('Thẻ phải đúng loại trang bị.');
        else if (!supportsCard(card, weapon, safeEquipment?.armor, safeEquipment?.accessory, shield)) errors.push(card.incompatible);
      }
    }
  }
  if (!object(off) || !hasOnly(off, ['kind', 'weaponId', 'shieldId'])) errors.push('Phải chọn tay phụ Trống hoặc Khiên.');
  else if (off.kind === 'weapon') errors.push('Dual wield chưa triển khai.');
  else if (off.kind === 'empty' && hasOnly(off, ['kind'])) { /* valid empty hand */ }
  else if (off.kind === 'shield' && off.shieldId === TEMP_R2A_SHIELD.id && hasOnly(off, ['kind', 'shieldId'])) {
    if (weapon && weapon.gripClass !== 'one_hand') errors.push('Vũ khí hai tay cố định không thể mang Khiên.');
  } else errors.push('Tay phụ không hợp lệ.');
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function compileBuild(build: UnitBuild): CompiledUnitProfile {
  const validation = validateBuild(build);
  if (!validation.valid) throw new RangeError(validation.errors.join(' '));
  const weapon = BUILD_WEAPONS.find(item => item.id === build.equipment.mainHand) as WeaponDefinition;
  const cardId = Object.hasOwn(build, 'supportCardId') ? build.supportCardId : undefined;
  const supportCard = findSupportCard(cardId)?.definition;
  const cardSockets = build.cardSockets && Object.freeze(Object.fromEntries(CARD_POSITIONS
    .filter(position => build.cardSockets![position] !== undefined)
    .map(position => [position, Object.freeze([...build.cardSockets![position]!])])));
  const supportCards = cardSockets && Object.freeze(CARD_POSITIONS.flatMap(position =>
    (cardSockets[position] ?? []).map(id => findSupportCard(id)!.definition)));
  const cards = supportCards ?? (supportCard ? [supportCard] : NO_SUPPORT_CARDS);
  const shield = build.equipment.offHand.kind === 'shield';
  const gripMode: GripMode = weapon.gripClass !== 'one_hand' ? 'fixed_two_hand'
    : !shield && weapon.canTwoHandGrip ? 'two_hand_grip' : 'one_hand';
  const armor = TEMP_R2D_ARMORS.find(item => item.id === build.equipment.armor);
  const accessory = BUILD_ACCESSORIES.find(item => item.id === build.equipment.accessory);
  const weaponBase = weapon.damagePhysicalWeapon + (accessory?.damage ?? 0);
  // Whetstone enters the base before grip rounding; core and splash stay separate.
  const weaponDamage = Math.round(weaponBase * (gripMode === 'two_hand_grip' ? TEMP_R2A_TWO_HAND_MULTIPLIER : 1));
  const snapshot: UnitBuild = Object.freeze({ coreId: build.coreId,
    ...(supportCard ? { supportCardId: supportCard.id } : {}),
    ...(cardSockets ? { cardSockets } : {}),
    ...(Object.hasOwn(build, 'appearanceId') ? { appearanceId: build.appearanceId } : {}), equipment: Object.freeze({
    mainHand: weapon.id, offHand: Object.freeze({ ...build.equipment.offHand }),
    ...(Object.hasOwn(build.equipment, 'armor') ? { armor: build.equipment.armor } : {}),
    ...(Object.hasOwn(build.equipment, 'accessory') ? { accessory: build.equipment.accessory } : {}),
    ...(build.equipment.socketRarity ? { socketRarity: Object.freeze({ ...build.equipment.socketRarity }) } : {}),
  }) });
  const source = WEAPON_CATALOG.find(item => item.id === weapon.id)!;
  const cardNumbers = cards.map(card => card.sourceStt);
  const faction = activeFactions(cardNumbers);
  const factionHp = (faction.hero && cardNumbers.includes(58)) || (faction.evil && cardNumbers.includes(59)) ? 9 : 0;
  const sharedMountHp = accessory?.id === 'wolf_mount' && cardNumbers.includes(70) ? 15 : 0;
  const behavior = compileCombatBehavior(weapon.behavior);
  if (behavior.kind === 'support_retreat' && behavior.kiteDistance >= weapon.attackRange) throw new RangeError('Retreat threshold must be inside attack range');
  return Object.freeze({ build: snapshot, appearanceId: (build.appearanceId ?? DEFAULT_APPEARANCE) as AppearanceId,
    weaponId: weapon.id, family: weapon.animationFamily, gripMode,
    name: `Thử · ${source.sourceName}`, mark: weapon.mark, role: `${FAMILY_LABELS[weapon.animationFamily]} · ${weapon.roleNote ?? 'Thử nghiệm'}`,
    hp: TEMP_R2A_CORE.hp + (armor?.hp ?? 0) + (accessory?.hp ?? 0) + factionHp + sharedMountHp, shieldHp: shield ? TEMP_R2A_SHIELD.hp : 0,
    damagePhysicalCore: TEMP_R2A_CORE.damagePhysical, damagePhysicalWeaponBase: weaponBase,
    damagePhysicalWeapon: weaponDamage, weaponBonus: weaponDamage - weaponBase,
    damage: TEMP_R2A_CORE.damagePhysical + weaponDamage,
    attackInterval: weapon.attackInterval, windup: weapon.windup, attackRange: weapon.attackRange,
    speed: TEMP_R2A_CORE.speed + (armor?.speed ?? 0) + (accessory?.speed ?? 0),
    cost: TEMP_R2A_CORE.cost + weapon.cost + (shield ? TEMP_R2A_SHIELD.cost : 0) + (armor?.cost ?? 0) + (accessory?.cost ?? 0) + cards.reduce((sum, card) => sum + card.extraCost, 0),
    cooldown: Math.round((weapon.cooldown + (accessory?.cooldown ?? 0) + cards.reduce((sum, card) => sum + card.extraCooldown, 0)) * 1000) / 1000, behavior,
    ...(supportCard ? { supportCard } : {}),
    ...(supportCards?.length ? { supportCards } : {}),
  });
}
