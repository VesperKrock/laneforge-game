import { compileBuild, ELEMENT_RULES, findSupportCard, HP_REGEN_INTERVAL, profileCards, RESISTANCE_CAP,
  TEMP_R2A_CORE, TEMP_R2A_SHIELD, TEMP_R3F, TEMP_R3_ALIGN, validateBuild } from './UnitBuild';
import type { CardSockets, CompiledUnitProfile, Element, UnitBuild } from './UnitBuild';
import type { AppearanceId } from './Appearance';
import { BUILD_WEAPONS, compileCombatBehavior, SINGLE_TARGET, SPELL_SECONDARY_LIMIT, spellAttackOf } from './WeaponCatalog';
import type { CombatBehavior } from './WeaponCatalog';
import { absoluteWard, applyTechniqueStatus, broadStatusResistance, buildMainStrike, cleanseTechnique, combatHp,
  droppedWeapon, factionTechnique, full72Stats, hasTechnique, magicTechniqueDamage, needsCleanse, nonAttacking, physicalTechniqueDamage,
  rollTechnique, throwingWeapon, tickPoison } from './Full72Combat';
import type { Full72State, MinionKind } from './Full72Combat';
import { gainKillCredit, guardianFor, tickArmy, tryRevive, updateArmyAuras } from './Full72Army';
import { TEMP_R31_ASSASSIN, TEMP_R3_FULL72 } from './Full72Cards';

// Shared rules; all combat values remain provisional, not locked balance.
export const DEMO = Object.freeze({
  width: 960,
  height: 400,
  playerBaseX: 110,
  enemyBaseX: 850,
  baseHp: 240,
  initialGold: 100,
  maxGold: 125,
  goldPerSecond: 5,
  spawnOffset: 14,
});

export const TEMP_R1C = Object.freeze({ botDecisionSeconds: 0.75 });
export const TRAINING_BOT_DECISION_SECONDS = 4.5;
export const TEMP_R4F = Object.freeze({ capacityPerLevel: 50, upgradeCosts: Object.freeze([40, 60, 80]) });
export const TEMP_R2BAL1 = Object.freeze({ shieldReductionPercent: 15, brokenShieldSpeedBonus: 8 });
// 30 = Spear range 58 - melee range 28: support can still reach a stopped frontline.
export const TEMP_R1D = Object.freeze({ supportOffset: 30, nearbyMelee: 96, retreatSpeed: 48, kiteDistance: 52,
  firstHit: { axe: 0.6, hammer: 0.9 }, splash: { damage: 10, radius: 40 } });

export const TEMP_R1D_UNITS = {
  sword: { name: 'Trường Kiếm', mark: 'TK', role: 'Cân bằng', hp: 60, damage: 12, attackInterval: 0.65, speed: 105, cost: 25, cooldown: 2, attackRange: 28 },
  axe: { name: 'Rìu', mark: 'RI', role: 'Đòn nặng', hp: 88, damage: 26, attackInterval: 1.2, speed: 72, cost: 35, cooldown: 3.2, attackRange: 28 },
  shield: { name: 'Khiên', mark: 'KH', role: 'Chịu đòn bằng HP', hp: 150, damage: 5, attackInterval: 0.95, speed: 54, cost: 40, cooldown: 4, attackRange: 28 },
  gladiator: { name: 'Kiếm Giác Đấu', mark: 'GD', role: 'Đánh nhanh', hp: 38, damage: 7, attackInterval: 0.35, speed: 138, cost: 20, cooldown: 1.5, attackRange: 28 },
  spear: { name: 'Giáo', mark: 'GI', role: 'Hỗ trợ sau tuyến trước', hp: 50, damage: 10, attackInterval: 0.9, speed: 85, cost: 30, cooldown: 2.8, attackRange: 58 },
  hammer: { name: 'Búa Chiến', mark: 'BC', role: 'AOE · mọi địch trong bán kính 40', hp: 72, damage: 26, attackInterval: 1.8, speed: 60, cost: 45, cooldown: 4, attackRange: 28 },
} as const;
export type UnitKind = keyof typeof TEMP_R1D_UNITS;
export const UNIT_KINDS = Object.keys(TEMP_R1D_UNITS) as UnitKind[];
export const DEFAULT_LOADOUT = ['sword', 'axe', 'shield', 'gladiator', 'spear'] as const;
if (new Set<UnitKind>(DEFAULT_LOADOUT).size !== DEFAULT_LOADOUT.length) throw new Error('Summon slots must have unique unit types');
const EPSILON = 1e-7;
const MAX_STEP_SECONDS = .05;
const COMMANDER_BANK_SECONDS = 5;

export const BATTLE_MODES = Object.freeze({
  solo: { name: 'Solo vs Bot', description: 'Đấu một trận với Bot tiêu chuẩn.' },
  training: { name: 'Ải 0 · Tập trận', description: 'Bot ra quân theo thứ tự cố định. Hai bên dùng cùng luật Vàng, hồi chiêu và chiến đấu.' },
  raid: { name: 'Ải 1 · Đột Kích · KHÓ', description: 'Bot dùng quân nhanh, hiệu quả theo Vàng để ép tuyến từ sớm.' },
  line: { name: 'Ải 2 · Phòng Tuyến · KHÓ', description: 'Bot dựng tiền tuyến, đưa hỗ trợ theo sau rồi phản công.' },
  command: { name: 'Ải 3 · Chỉ Huy · KHÓ+', description: 'Bot đổi quân để phá cụm, hạ mục tiêu bền hoặc ứng cứu căn cứ.' },
} as const);
export type BattleMode = keyof typeof BATTLE_MODES;
type Challenge = Exclude<BattleMode, 'solo' | 'training'>;

type BotSlot = Readonly<{ kind: UnitKind; custom?: CompiledUnitProfile }>;
type BotLoadout = readonly [BotSlot, BotSlot, BotSlot, BotSlot, BotSlot];
const preset = (kind: UnitKind): BotSlot => Object.freeze({ kind });
const TRAINING_LOADOUT = Object.freeze([
  preset('sword'), preset('spear'), preset('axe'), preset('shield'), preset('gladiator'),
] as const);
function recruit(mainHand: string, appearanceId: AppearanceId, armor: string, accessory: string, shield = false, cardSockets?: CardSockets): BotSlot {
  const custom = compileBuild({
    coreId: TEMP_R2A_CORE.id, appearanceId,
    equipment: { mainHand, armor, accessory,
      offHand: shield ? { kind: 'shield', shieldId: TEMP_R2A_SHIELD.id } : { kind: 'empty' } },
    ...(cardSockets ? { cardSockets } : {}),
  });
  return Object.freeze({ kind: 'sword', custom });
}
const BOT_LOADOUTS: Readonly<Record<Challenge, BotLoadout>> = Object.freeze({
  raid: Object.freeze([
    preset('gladiator'),
    recruit('short_sword', 'actor_2_7', 'light_armor', 'swift_charm'),
    preset('sword'),
    recruit('sabre', 'actor_3_6', 'light_armor', 'whetstone'),
    recruit('axe', 'actor_1_1', 'light_armor', 'vital_charm'),
  ] as const),
  line: Object.freeze([
    preset('sword'),
    recruit('spear', 'actor_2_7', 'chain_armor', 'vital_charm'),
    preset('shield'),
    recruit('falchion', 'actor_2_1', 'light_armor', 'swift_charm', true),
    preset('hammer'),
  ] as const),
  command: Object.freeze([
    preset('gladiator'),
    preset('axe'),
    recruit('short_sword', 'actor_2_4', 'heavy_armor', 'vital_charm', true),
    recruit('spear', 'actor_1_1', 'chain_armor', 'swift_charm'),
    recruit('war_hammer', 'actor_3_6', 'light_armor', 'whetstone'),
  ] as const),
});

// Each bit selects a curated replacement for one tactical slot. The other three roles
// keep their R4 anchors, including the fast opener, shield line, or Commander support/AOE.
const BOT_VARIANTS = {
  raid: [
    [1, recruit('club', 'actor_2_7', 'light_armor', 'swift_charm', false, { weapon: ['fire_enchant_20'] })],
    [3, recruit('arming_sword', 'actor_3_6', 'light_armor', 'swift_charm', false, { weapon: ['electric_enchant_22'] })],
  ],
  line: [
    [1, recruit('spear', 'actor_2_7', 'chain_armor', 'vital_charm', false, { armor: ['regeneration_57'] })],
    [3, recruit('falchion', 'actor_2_1', 'light_armor', 'swift_charm', true, { accessory: ['ice_accessory_61'] })],
  ],
  command: [
    [2, recruit('mace', 'actor_2_4', 'heavy_armor', 'vital_charm', true, { weapon: ['dark_enchant_24'], armor: ['fire_armor_48'] })],
    [4, recruit('war_hammer', 'actor_3_6', 'light_armor', 'whetstone', false, { accessory: ['electric_accessory_62'] })],
  ],
} as const;

type ChallengeRoster = Readonly<{ mode: Challenge; seed: number; variant: number; slots: BotLoadout }>;

function sameBuild(left: CompiledUnitProfile | undefined, right: CompiledUnitProfile | undefined): boolean {
  if (!left || !right) return left === right;
  const signature = (p: CompiledUnitProfile) => [p.build.coreId, p.appearanceId, p.weaponId,
    p.build.equipment.offHand.kind, p.build.equipment.armor ?? null, p.build.equipment.accessory ?? null,
    profileCards(p).map(card => card.id).sort()];
  return JSON.stringify(signature(left)) === JSON.stringify(signature(right));
}

// Score weights only. All three modes use the same purchases and combat as Solo.
const CHALLENGE_TACTICS = {
  raid: { value: 1.45, tempo: 1.35, hold: .25, reach: .25, burst: 0, support: 1, splash: 1.3, breaker: .6,
    repeat: 1.5, saveSeconds: .75, reason: 'Ép nhịp bằng quân hiệu quả theo Vàng' },
  line: { value: .8, tempo: .35, hold: 2.6, reach: .55, burst: 0, support: 5, splash: 3.5, breaker: .8,
    repeat: 2, saveSeconds: 2.25, reason: 'Dựng tiền tuyến bền' },
  command: { value: .7, tempo: .45, hold: 1.1, reach: .9, burst: .9, support: 2.5, splash: 6, breaker: 2.2,
    repeat: 3.5, saveSeconds: 2.25, reason: 'Bổ sung quân đa dụng' },
};

export type Phase = 'ready' | 'running' | 'won' | 'lost';
export type Side = 'friendly' | 'enemy';
type BodyHeal = 'lifesteal' | 'regeneration' | 'light-heal' | 'immediate-heal';
export const TEMP_THERMAL_SHOCK_V1 = Object.freeze({ damage: 2, element: 'fire' } as const);
type Control = 'root' | 'stun' | 'freeze';
const CONTROL_FIELDS = { root: 'rootedUntil', stun: 'paralyzedUntil', freeze: 'frozenUntil' } as const;
export type CardEffect = Readonly<{ kind: BodyHeal; unitId: number; side: Side; amount: number }
  | { kind: 'shockwave'; unitId: number; side: Side; targetId: number; x: number; secondaryCount: number }
  | { kind: 'technique'; unitId: number; side: Side; x: number; label: string }
  | (ElementalImpact & ({ kind: 'elemental-hit' | 'burn'; amount: number }
    | { kind: 'freeze' | 'paralysis' | 'curse'; duration: number }
    | { kind: 'thermal-shock'; amount: number; barrierDamage: number }
    | { kind: 'resistance'; amount: number; prevented: boolean }))>;
type ElementalImpact = { element: Element; unitId: number; side: Side; x: number };
const NO_CARD_EFFECTS: readonly CardEffect[] = Object.freeze([]);
const CARD_EFFECTS_PER_STEP = 32;
function addCardEffect(effects: CardEffect[], effect: CardEffect): void {
  if (effects.length < CARD_EFFECTS_PER_STEP) effects.push(Object.freeze(effect));
}

type BurnStack = { next: number; until: number; interval: number; damage: number };
export interface Unit {
  id: number;
  side: Side;
  kind: UnitKind;
  x: number;
  hp: number;
  maxHp: number;
  damage: number;
  speed: number;
  attackInterval: number;
  attackRange: number;
  attackIn: number;
  engaged: boolean;
  flash: number;
  // Absent on legacy units, including the unchanged R1E fixtures.
  profile?: CompiledUnitProfile;
  // Only custom summons need an explicit identity; presets remain unique by kind.
  sourceSlot?: number;
  shieldHp?: number;
  nextRegenerationAt?: number;
  elementSeed?: number;
  burn?: BurnStack[];
  rootedUntil?: number;
  frozenUntil?: number;
  paralyzedUntil?: number;
  cursedUntil?: number;
  r3?: Full72State;
}

// Adapt legacy presets once, leaving their profiles and serialized battle traces unchanged.
const presetSupport = compileCombatBehavior({ kind: 'support_retreat', retreatSpeed: TEMP_R1D.retreatSpeed,
  kiteDistance: TEMP_R1D.kiteDistance, supportOffset: TEMP_R1D.supportOffset, nearbyMelee: TEMP_R1D.nearbyMelee });
const presetSplash = compileCombatBehavior({ kind: 'splash', ...TEMP_R1D.splash });
const behaviorOf = (unit: Pick<Unit, 'kind' | 'profile'>): CombatBehavior => unit.profile?.behavior
  ?? (unit.kind === 'spear' ? presetSupport : unit.kind === 'hammer' ? presetSplash : SINGLE_TARGET);
const isSupport = (unit: Unit) => behaviorOf(unit).kind === 'support_retreat' || nonAttacking(unit);
const armorPools = (unit: Unit) => (unit.shieldHp ?? 0) + (unit.r3?.temporaryHp ?? 0) + (unit.r3?.mountHp ?? 0);
function damageOutcome(target: Unit, damage: number) {
  const barrier = target.shieldHp ?? 0;
  let barrierCost = 0;
  if (target.profile && barrier > 0) {
    const damagePercent = 100 - TEMP_R2BAL1.shieldReductionPercent;
    // Only raw damage that fits after rounding up the barrier cost receives mitigation.
    const covered = Math.min(damage, Math.floor(barrier * 100 / damagePercent));
    barrierCost = Math.ceil(covered * damagePercent / 100);
    damage -= covered;
  }
  const ward = target.r3?.temporaryHp ?? 0, mount = target.r3?.mountHp ?? 0;
  const absorbedWard = Math.min(ward, damage);
  const absorbedMount = Math.min(mount, damage - absorbedWard);
  return { hp: Math.max(0, target.hp - damage + absorbedWard + absorbedMount), shieldHp: barrier - barrierCost,
    wardHp: ward - absorbedWard, mountHp: mount - absorbedMount };
}

function applyDamage(target: Unit, damage: number): void {
  const outcome = damageOutcome(target, damage);
  if (target.profile && (target.shieldHp ?? 0) > 0) {
    target.shieldHp = outcome.shieldHp;
    if (outcome.shieldHp === 0) target.speed = target.profile.speed + TEMP_R2BAL1.brokenShieldSpeedBonus;
  }
  if (target.r3?.temporaryHp !== undefined) target.r3.temporaryHp = outcome.wardHp;
  if (target.r3?.mountHp !== undefined) {
    target.r3.mountHp = outcome.mountHp;
    target.r3.mounted = outcome.mountHp > 0;
  }
  target.hp = outcome.hp;
}

const activeUntil = (until: number | undefined, now: number) => until !== undefined && now + EPSILON < until;
// Both periodic and instantaneous healing settle through this path, after damage and status application.
export function restoreBodyHp(unit: Unit, healing: number, kind: BodyHeal, now: number, effects: CardEffect[]): void {
  if (unit.hp <= 0 || !Number.isFinite(healing) || healing <= 0) return;
  const adjusted = activeUntil(unit.cursedUntil, now)
    ? centiHp(healing * (100 - TEMP_R3_ALIGN.curseHealReduction) / 100) : healing;
  const restored = Math.max(0, Math.min(adjusted, unit.maxHp - unit.hp));
  unit.hp += restored;
  const amount = kind === 'light-heal' || adjusted !== healing ? centiHp(restored) : restored;
  if (amount > 0) addCardEffect(effects, { kind, unitId: unit.id, side: unit.side, amount });
}

type ElementalDamage = { element: Element; amount: number };
const centiHp = (value: number) => Math.round(value * 100) / 100;

// TEMP_R3_ALIGN chooses a sum; the 80% effective ceiling is approved.
export const cappedResistance = (sources: readonly number[]): number =>
  Math.min(RESISTANCE_CAP, sources.reduce((sum, value) => sum + value, 0));

function resistanceFor(target: Unit, element: Element) {
  const cards = profileCards(target.profile);
  const matching = cards.filter(card => 'damageReduction' in card).filter(card => card.element === element);
  const damageReduction = cappedResistance(matching.map(card => card.damageReduction));
  const bonus = cards.find(card => 'damageResistanceBonusPercent' in card)?.damageResistanceBonusPercent ?? 0;
  return { damageReduction: Math.min(RESISTANCE_CAP, damageReduction * (1 + bonus / 100)),
    chanceReduction: cappedResistance([...matching.map(card => card.chanceReduction), broadStatusResistance(target) * 100]) };
}

const reducedElementalDamage = (amount: number, reduction: number): number => centiHp(amount * (100 - reduction) / 100);

function mitigateElement(target: Unit, hit: ElementalDamage) {
  const { damageReduction, chanceReduction } = resistanceFor(target, hit.element);
  return { amount: reducedElementalDamage(hit.amount, damageReduction), chanceReduction };
}

function impact(unit: Unit, element: Element): ElementalImpact {
  return { element, unitId: unit.id, side: unit.side, x: unit.x };
}

// TEMP_R3F: one replayable stream per enchanted summon, sampled only on a landed unit hit.
function nextElementRoll(unit: Unit): number {
  let state = unit.elementSeed!;
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  unit.elementSeed = state >>> 0;
  return unit.elementSeed % 10000;
}

function tickBurn(unit: Unit, now: number, effects: CardEffect[]): void {
  const stacks = unit.burn;
  if (unit.hp <= 0 || !stacks) return;
  let write = 0, damage = 0;
  let reduction: number | undefined;
  for (const stack of stacks) {
    if (stack.next <= now + EPSILON && stack.next <= stack.until + EPSILON) {
      reduction ??= resistanceFor(unit, 'fire').damageReduction;
      damage += reducedElementalDamage(stack.damage, reduction);
      stack.next += stack.interval;
    }
    if (now + EPSILON < stack.until) stacks[write++] = stack;
  }
  stacks.length = write;
  if (!write) delete unit.burn;
  if (damage > 0 && !absoluteWard(unit, now)) {
    const actual = centiHp(Math.min(unit.hp, damage));
    unit.hp = centiHp(unit.hp - actual);
    if (actual > 0) addCardEffect(effects, { ...impact(unit, 'fire'), kind: 'burn', amount: actual });
  }
}

export function applyControl(unit: Unit, control: Control, now: number, duration: number): boolean {
  const field = CONTROL_FIELDS[control];
  if (unit.hp <= 0 || activeUntil(unit[field], now)) return false;
  unit[field] = now + duration;
  return true;
}

function applyElementalStatus(target: Unit, element: Exclude<Element, 'light'>, now: number, effects: CardEffect[]): void {
  if (target.hp <= 0) return;
  const { duration } = ELEMENT_RULES[element];
  if (element === 'fire') {
    const { interval, burnDamage: damage } = TEMP_R3F.fire;
    (target.burn ??= []).push({ next: now + interval, until: now + duration, interval, damage });
  } else if (element === 'dark') {
    const until = now + duration;
    if (target.cursedUntil === until) return;
    // TEMP_R3_ALIGN: one Curse multiplier, with the previous refresh policy.
    target.cursedUntil = until;
    addCardEffect(effects, { ...impact(target, element), kind: 'curse', duration });
  } else if (applyControl(target, element === 'ice' ? 'freeze' : 'stun', now, duration)) {
    addCardEffect(effects, { ...impact(target, element), kind: element === 'ice' ? 'freeze' : 'paralysis', duration });
  }
}

function timeAfterStatus(until: number | undefined, now: number, dt: number): number {
  if (until === undefined) return dt;
  const remaining = now - until;
  return remaining > EPSILON ? Math.min(dt, remaining) : 0;
}

function longestControl(first: number | undefined, second: number | undefined): number | undefined {
  return first === undefined ? second : second === undefined ? first : Math.max(first, second);
}

function regenOf(profile: CompiledUnitProfile | undefined) {
  let hp = 0;
  let kind: BodyHeal = 'light-heal';
  for (const card of profileCards(profile)) {
    if ('regeneration' in card) { hp += card.regeneration.hp; kind = 'regeneration'; }
    else if ('element' in card && card.element === 'light' && !('damageReduction' in card)) hp += ELEMENT_RULES.light.regeneration.hp;
  }
  return { hp, kind };
}

type CardEntry = NonNullable<ReturnType<typeof findSupportCard>>;
type Attack = {
  unit: Unit;
  target: Unit | undefined;
  primaryDamage: number;
  splash: Unit[];
  splashDamage: number;
  cards: readonly CardEntry[];
  mode?: 'throw' | 'blade' | 'magic' | 'heal' | 'bare';
};
type Projectile = { attack: Attack; from: number; launch: number; arrives: number; launched: boolean };

const actionUntil = (unit: Unit) => longestControl(longestControl(unit.frozenUntil, unit.paralyzedUntil), unit.r3?.stunnedUntil);
const movementUntil = (unit: Unit) => longestControl(actionUntil(unit), unit.rootedUntil);
const hasOffensiveProjectile = (unit: Unit) =>
  Boolean(spellAttackOf(unit.profile?.weaponId)) || throwingWeapon(unit) || hasTechnique(unit, 39);
const shadowHidden = (unit: Unit, now: number) => activeUntil(unit.r3?.shadowStep?.hiddenUntil, now);
function techniqueCue(effects: CardEffect[], unit: Unit, label: string) {
  addCardEffect(effects, { kind: 'technique', unitId: unit.id, side: unit.side, x: unit.x, label });
}
const enchantKinds = (unit: Unit) => new Set(profileCards(unit.profile)
  .flatMap(card => 'element' in card && !('damageReduction' in card) ? [card.element] : [])).size;
const ARCHMAGE_SPLASH_RADIUS = 36;

type ElementalHit = ElementalDamage & {
  unit: Unit;
  target: Unit;
  chanceReduction: number;
  preventedDamage: number;
  canProc: boolean;
};

type Proc = 'applied' | 'resisted' | undefined;
function rollElementalStatus(hit: ElementalHit, effective: number, targetSurvives: boolean): Proc {
  const { unit, element, chanceReduction } = hit;
  if (!hit.canProc || !targetSurvives || effective <= 0 || element === 'light' || unit.elementSeed === undefined) return undefined;
  const roll = nextElementRoll(unit);
  const { chance } = ELEMENT_RULES[element];
  if (roll >= chance * 100) return undefined;
  return roll < chance * (100 - chanceReduction) ? 'applied' : 'resisted';
}

type ThermalReaction = { direct: ReturnType<typeof damageOutcome>; bonus: number };
export function effectiveElement(amount: number, lost: number, total: number): number {
  return total > 0 ? centiHp(Math.min(amount, lost * amount / total)) : 0;
}

function planThermal(hits: readonly ElementalHit[], rawDamage: ReadonlyMap<Unit, number>, now: number) {
  const procs = new Map<ElementalHit, Proc>();
  const outcomes = new Map<Unit, ReturnType<typeof damageOutcome>>();
  const fires = new Set<Unit>(), freezes = new Set<Unit>();
  for (const hit of hits) {
    if (!hit.canProc) continue;
    const { element, target, amount } = hit;
    const damage = rawDamage.get(target)!;
    const outcome = outcomes.get(target) ?? damageOutcome(target, damage);
    outcome.hp = centiHp(outcome.hp);
    outcomes.set(target, outcome);
    const lost = target.hp + (target.shieldHp ?? 0) - outcome.hp - outcome.shieldHp;
    const effective = effectiveElement(amount, lost, damage);
    const proc = rollElementalStatus(hit, effective, outcome.hp > 0);
    procs.set(hit, proc);
    if (outcome.hp <= 0) continue;
    // TEMP: positive contact may be to the barrier. Zero Fire contact and direct lethal damage cannot react.
    if (element === 'fire' && effective > 0) fires.add(target);
    if ((element === 'ice' && proc === 'applied') || activeUntil(target.frozenUntil, now)) freezes.add(target);
  }
  const reactions = new Map<Unit, ThermalReaction>();
  for (const target of fires) {
    if (!freezes.has(target)) continue;
    const bonus = mitigateElement(target, { element: TEMP_THERMAL_SHOCK_V1.element, amount: TEMP_THERMAL_SHOCK_V1.damage }).amount;
    reactions.set(target, { direct: outcomes.get(target)!, bonus });
  }
  return { reactions, procs };
}

function healFromDamage(attacks: readonly Attack[], rawDamage: ReadonlyMap<Unit, number>,
  bodyBeforeHit: ReadonlyMap<Unit, number>, thermal: ReadonlyMap<Unit, ThermalReaction> | undefined, now: number, effects: CardEffect[],
  bodyAfterNormal: ReadonlyMap<Unit, number>): void {
  const credited = new Map<Unit, { damage: number; percent: number }>();
  // Attacks are already ordered by ID. The denominator includes non-card hits and splash.
  for (const { unit, target, primaryDamage, cards } of attacks) {
    const card = cards.find(card => card.kind === 'lifesteal');
    if (!target || target.side === unit.side || unit.hp <= 0 || !card) continue;
    const bodyLoss = bodyBeforeHit.get(target)! - (thermal?.get(target)?.direct.hp ?? bodyAfterNormal.get(target) ?? target.hp);
    if (bodyLoss <= 0 || primaryDamage <= 0) continue;
    const share = bodyLoss * primaryDamage / rawDamage.get(target)!;
    credited.set(unit, { damage: (credited.get(unit)?.damage ?? 0) + share, percent: card.definition.lifestealPercent });
  }
  for (const [unit, { damage, percent }] of credited) {
    restoreBodyHp(unit, Math.floor(damage * percent / 100), 'lifesteal', now, effects);
  }
}

export class Battle {
  readonly #thermalShock: boolean;

  constructor(options: Readonly<{ thermalShock?: boolean }> = {}) {
    this.#thermalShock = options.thermalShock === true;
  }

  private selected: readonly UnitKind[] = DEFAULT_LOADOUT;
  get loadout(): readonly UnitKind[] { return this.selected; }
  // Private fields keep the legacy preset-only serialized golden traces unchanged.
  #customProfiles: readonly (CompiledUnitProfile | undefined)[] = Object.freeze(Array(5).fill(undefined));
  #mode: BattleMode = 'solo';
  #challengeRoster?: ChallengeRoster;
  #commanderBankDeadline?: number;
  get mode(): BattleMode { return this.#mode; }
  get challengeRoster(): ChallengeRoster | undefined { return this.#challengeRoster; }

  setMode(mode: string): boolean {
    if (this.phase !== 'ready' || !Object.hasOwn(BATTLE_MODES, mode)) return false;
    if (mode !== this.#mode) {
      this.#commanderBankDeadline = undefined;
      this.#challengeRoster = undefined;
    }
    this.#mode = mode as BattleMode;
    return true;
  }

  private validSlot(slot: number): boolean { return Number.isInteger(slot) && slot >= 0 && slot < 5; }

  private botLoadout(mode: Exclude<BattleMode, 'solo'>): BotLoadout {
    return mode === 'training' ? TRAINING_LOADOUT : this.#challengeRoster?.slots ?? BOT_LOADOUTS[mode];
  }

  private selectChallengeRoster(mode: Challenge, seed: number): ChallengeRoster {
    const select = (variant: number): BotLoadout => {
      const slots: [...BotLoadout] = [...BOT_LOADOUTS[mode]];
      for (const [index, [slot, recruit]] of BOT_VARIANTS[mode].entries()) {
        if (variant & (1 << index)) slots[slot] = recruit;
      }
      return Object.freeze(slots);
    };
    let variant = seed % 4;
    let slots = select(variant);
    if (slots.every(({ kind, custom }, slot) => sameBuild(custom, this.getCustomProfile(slot))
      && (custom !== undefined || kind === this.loadout[slot]))) {
      // Four distinct rosters share the same stage identity. Only one can be a full mirror.
      variant = (variant + 1) % 4;
      slots = select(variant);
    }
    return Object.freeze({ mode, seed, variant, slots });
  }

  getCustomProfile(slot: number): CompiledUnitProfile | undefined {
    return this.validSlot(slot) ? this.#customProfiles[slot] : undefined;
  }

  getSlotProfile(slot: number) {
    if (!this.validSlot(slot)) throw new RangeError('Expected a battle slot from 0 to 4');
    return this.#customProfiles[slot] ?? TEMP_R1D_UNITS[this.loadout[slot]];
  }

  getSideSlotKind(side: Side, slot: number): UnitKind {
    if (!this.validSlot(slot)) throw new RangeError('Expected a battle slot from 0 to 4');
    return side === 'enemy' && this.#mode !== 'solo' ? this.botLoadout(this.#mode)[slot].kind : this.loadout[slot];
  }

  getSideCustomProfile(side: Side, slot: number): CompiledUnitProfile | undefined {
    return side === 'enemy' && this.#mode !== 'solo' ? this.botLoadout(this.#mode)[slot]?.custom : this.getCustomProfile(slot);
  }

  getSideSlotProfile(side: Side, slot: number) {
    const kind = this.getSideSlotKind(side, slot);
    return this.getSideCustomProfile(side, slot) ?? TEMP_R1D_UNITS[kind];
  }

  setCustomBuild(slot: number, build: unknown): boolean {
    if (this.phase !== 'ready' || !this.validSlot(slot) || !validateBuild(build).valid) return false;
    const profile = compileBuild(build as UnitBuild);
    this.#customProfiles = Object.freeze(this.#customProfiles.map((previous, index) => index === slot ? profile : previous));
    return true;
  }

  clearCustomBuild(slot: number): boolean {
    if (this.phase !== 'ready' || !this.validSlot(slot)) return false;
    this.#customProfiles = Object.freeze(this.#customProfiles.map((previous, index) => index === slot ? undefined : previous));
    return true;
  }

  setLoadout(kinds: readonly UnitKind[]): boolean {
    if (this.phase !== 'ready' || kinds.length !== 5 || new Set(kinds).size !== 5
      || kinds.some(kind => !UNIT_KINDS.includes(kind))) return false;
    this.selected = Object.freeze([...kinds]);
    return true;
  }

  prepare(): void {
    this.#challengeRoster = undefined;
    this.start();
    this.phase = 'ready';
    this.event = 'Chọn đúng năm loại quân rồi bấm Bắt đầu.';
  }

  phase: Phase = 'ready';
  gold: Record<Side, number> = { friendly: DEMO.initialGold, enemy: DEMO.initialGold };
  cooldowns: Record<Side, number[]> = { friendly: DEFAULT_LOADOUT.map(() => 0), enemy: DEFAULT_LOADOUT.map(() => 0) };
  playerHp: number = DEMO.baseHp;
  enemyHp: number = DEMO.baseHp;
  elapsed = 0;
  hits = 0;
  units: Unit[] = [];
  event = 'Bấm Bắt đầu để đấu với Bot.';
  botChoice: { slot: number; reason: string; at: number } | undefined;
  private nextId = 0;
  #elementSpawns = { friendly: 0, enemy: 0 };
  #techniqueSpawns = { friendly: 0, enemy: 0 };
  #projectiles: Projectile[] = [];
  get projectiles() {
    return this.#projectiles.filter(({ attack, launched }) => attack.target && launched)
      .map(shot => ({ x: this.projectileX(shot), mode: shot.attack.mode }));
  }
  private projectileX({ attack, from, launch, arrives }: Projectile) {
    return from + (attack.target!.x - from) * Math.min(1, (this.elapsed - launch) / (arrives - launch));
  }
  // Presentation reads launch cards directly. Legacy snapshots and replay digests keep their published shape.
  get visualProjectiles() {
    return this.#projectiles.filter(({ attack, launched }) => attack.target && launched).map(shot => ({
      x: this.projectileX(shot), direction: shot.attack.unit.side === 'friendly' ? 1 : -1,
      mode: shot.attack.mode, cards: shot.attack.cards,
    }));
  }
  #spellSplashes: { unitId: number; x: number }[] = [];
  get spellSplashes(): readonly Readonly<{ unitId: number; x: number }>[] { return this.#spellSplashes; }
  #full72Round = false;
  #baseGoldLimit: number = DEMO.maxGold;
  #storageLevel: Record<Side, number> = { friendly: 0, enemy: 0 };

  private calculateBaseGoldLimit(): number {
    return Math.max(DEMO.maxGold, ...this.loadout.flatMap((_, slot) =>
      [this.getSideSlotProfile('friendly', slot).cost, this.getSideSlotProfile('enemy', slot).cost]));
  }

  get baseGoldLimit(): number {
    return this.phase === 'ready' ? this.calculateBaseGoldLimit() : this.#baseGoldLimit;
  }

  // Legacy callers read the common level-zero limit. Use getGoldLimit for a side's balance.
  get goldLimit(): number { return this.baseGoldLimit; }

  getStorageLevel(side: Side): number {
    if (side !== 'friendly' && side !== 'enemy') throw new RangeError('Expected a battle side');
    return this.#storageLevel[side];
  }

  getGoldLimit(side: Side): number {
    return this.baseGoldLimit + this.getStorageLevel(side) * TEMP_R4F.capacityPerLevel;
  }

  getStorageUpgradeCost(side: Side): number | undefined {
    return TEMP_R4F.upgradeCosts[this.getStorageLevel(side)];
  }

  canUpgradeStorage(side: Side): boolean {
    if (this.phase !== 'running' || (side !== 'friendly' && side !== 'enemy')) return false;
    const cost = this.getStorageUpgradeCost(side);
    return cost !== undefined && Number.isFinite(this.gold[side]) && this.gold[side] >= cost;
  }

  upgradeStorage(side: Side): boolean {
    if (!this.canUpgradeStorage(side)) return false;
    const cost = this.getStorageUpgradeCost(side)!;
    this.gold[side] -= cost;
    const level = ++this.#storageLevel[side];
    this.event = `${side === 'friendly' ? 'Player' : 'Bot'}: Kho Vàng cấp ${level} · trừ ${cost} Vàng.`;
    return true;
  }
  // Rendering can look up the slot without adding cosmetic fields to combat snapshots.
  #summonSlots = new WeakMap<Unit, number>();
  getSummonSlot(unit: Unit): number | undefined { return this.#summonSlots.get(unit); }
  private botDecisionIn: number = TEMP_R1C.botDecisionSeconds;
  #cardEffects: Readonly<{ round: number; time: number; events: readonly CardEffect[] }> =
    Object.freeze({ round: 0, time: 0, events: NO_CARD_EFFECTS });
  get cardEffects() { return this.#cardEffects; }

  start(pveSeed?: number): void {
    if (this.#mode !== 'solo' && this.#mode !== 'training' && this.phase === 'ready' && pveSeed !== undefined) {
      if (!Number.isInteger(pveSeed) || pveSeed < 0 || pveSeed > 0xffffffff) throw new RangeError('Expected a 32-bit unsigned PvE seed');
      this.#challengeRoster = this.selectChallengeRoster(this.#mode, pveSeed);
    }
    this.#cardEffects = Object.freeze({ round: this.#cardEffects.round + 1, time: 0, events: NO_CARD_EFFECTS });
    this.phase = 'running';
    this.gold = { friendly: DEMO.initialGold, enemy: DEMO.initialGold };
    this.#storageLevel = { friendly: 0, enemy: 0 };
    this.cooldowns = { friendly: DEFAULT_LOADOUT.map(() => 0), enemy: DEFAULT_LOADOUT.map(() => 0) };
    this.playerHp = DEMO.baseHp;
    this.enemyHp = DEMO.baseHp;
    this.elapsed = 0;
    this.hits = 0;
    this.units = [];
    this.nextId = 0;
    this.#elementSpawns = { friendly: 0, enemy: 0 };
    this.#techniqueSpawns = { friendly: 0, enemy: 0 };
    this.#projectiles = [];
    this.#spellSplashes = [];
    this.#full72Round = this.loadout.some((_, slot) => profileCards(this.getCustomProfile(slot))
      .some(card => findSupportCard(card.id)?.kind === 'technique'));
    this.#baseGoldLimit = this.calculateBaseGoldLimit();
    this.botDecisionIn = this.botDecisionSeconds;
    this.botChoice = undefined;
    this.#commanderBankDeadline = undefined;
    this.event = this.#mode === 'solo' ? 'Solo vs Bot — mỗi bên có Vàng và năm CD riêng.'
      : `${BATTLE_MODES[this.#mode].name} — Bot dùng đội hình riêng của ải.`;
  }

  canSummon(side: Side, slot: number): boolean {
    if ((side !== 'friendly' && side !== 'enemy') || !Number.isInteger(slot) || slot < 0 || slot >= this.loadout.length) return false;
    const profile = this.getSideSlotProfile(side, slot);
    return this.phase === 'running' && this.cooldowns[side][slot] <= 0 && this.gold[side] >= profile.cost && this.spawnIsClear(side);
  }

  summon(side: Side, slot: number): boolean {
    if (!this.canSummon(side, slot)) return false;
    const profile = this.getSideSlotProfile(side, slot);
    this.gold[side] -= profile.cost;
    this.cooldowns[side][slot] = profile.cooldown;
    this.spawn(side, slot);
    if (side === 'enemy' && this.#mode === 'command') this.#commanderBankDeadline = undefined;
    this.event = `${side === 'friendly' ? 'Player' : 'Bot'}: ${profile.name} — trừ ${profile.cost} Vàng thử nghiệm.`;
    return true;
  }

  step(seconds: number): void {
    if (this.phase !== 'running' || !Number.isFinite(seconds) || seconds <= 0) return;
    this.assertBattleInvariant();
    // A background tab never causes a large burst of movement or damage on return.
    const dt = Math.min(seconds, MAX_STEP_SECONDS);
    this.elapsed += dt;
    const effects: CardEffect[] = [];
    if (this.#spellSplashes.length) this.#spellSplashes = [];
    const advanced = this.#full72Round || this.units.some(unit => unit.r3) || this.#projectiles.length > 0;
    for (const side of ['friendly', 'enemy'] as const) {
      this.gold[side] = Math.min(this.getGoldLimit(side), this.gold[side] + DEMO.goldPerSecond * dt);
      this.cooldowns[side] = this.cooldowns[side].map(cooldown => Math.max(0, cooldown - dt));
    }
    if (advanced) {
      tickArmy(this.units, this.elapsed, unit => this.techniqueState(unit), {
        spawn: (owner, kind) => this.spawnMinion(owner, kind, effects),
        heal: (unit, amount) => restoreBodyHp(unit, amount, 'immediate-heal', this.elapsed, effects),
        cue: (unit, label) => techniqueCue(effects, unit, label),
      });
      updateArmyAuras(this.units, this.elapsed, unit => this.techniqueState(unit));
    }
    for (const unit of this.units) {
      tickBurn(unit, this.elapsed, effects);
      const poisonSources = unit.r3?.poison?.filter(stack => stack.next <= this.elapsed + EPSILON && stack.ticks > 0);
      const poison = tickPoison(unit, this.elapsed);
      if (poison > 0) {
        unit.hp = combatHp(unit.hp - poison);
        techniqueCue(effects, unit, `Độc −${poison}`);
        if (unit.hp === 0 && poisonSources?.length) {
          const source = this.units.find(other => other.id === Math.min(...poisonSources.map(stack => stack.sourceId)));
          if (source) gainKillCredit(source, unit, this.elapsed);
        }
      }
      if (unit.hp <= 0) continue;
      const until = actionUntil(unit);
      const actionTime = timeAfterStatus(until, this.elapsed, dt);
      unit.attackIn -= actionTime;
      unit.flash = Math.max(0, unit.flash - actionTime);
    }
    if (advanced) {
      this.finishShadowSteps(effects);
      this.activateShadowSteps(effects);
    }
    // Move Spears first: pursuers must approach their new position, not stop at the old one.
    // Each group still uses one snapshot for both sides; allies may overlap, opponents may not cross.
    for (const support of [true, false]) {
      const moves = this.units.filter(unit => unit.hp > 0 && isSupport(unit) === support)
        .map(unit => {
          const until = movementUntil(unit);
          const time = timeAfterStatus(until, this.elapsed, dt);
          return { unit, x: time > 0 && !unit.r3?.shadowStep?.dash ? this.nextX(unit, time) : unit.x };
        });
      for (const { unit, x } of moves) unit.x = x;
      this.assertBattleInvariant();
    }
    // Select every hit before applying damage: a same-tick lethal hit cannot cancel a reply.
    const attacks: Attack[] = [];
    this.#projectiles = this.#projectiles.filter(shot => {
      if (!shot.launched && shot.launch <= this.elapsed + EPSILON) {
        if (shot.attack.unit.hp <= 0) return false;
        shot.launched = true;
      }
      if (shot.arrives > this.elapsed + EPSILON) return true;
      if ((shot.attack.target?.hp ?? 0) > 0) attacks.push(shot.attack);
      return false;
    });
    const paidHealth: Unit[] = [];
    for (const unit of [...this.units].sort((a, b) => a.id - b.id)) {
      if (unit.hp <= 0 || nonAttacking(unit) || unit.r3?.shadowStep?.dash
        || timeAfterStatus(actionUntil(unit), this.elapsed, dt) === 0) continue;
      const healing = unit.profile?.weaponId === 'spirit';
      const stats = unit.r3 ? full72Stats(unit, this.elapsed) : undefined;
      const targetInfo = healing ? this.healTarget(unit) : this.attackTarget(unit, stats?.range ?? unit.attackRange);
      const { target, distance } = targetInfo;
      if (healing && !target) continue;
      if (distance > (stats?.range ?? unit.attackRange) + EPSILON) {
        unit.engaged = false;
        unit.attackIn = Math.max(0, unit.attackIn); // Preserve unexpired repeat CD, never bank readiness.
        continue;
      }
      if (!unit.engaged) {
        unit.engaged = true;
        if (unit.profile) {
          unit.attackIn = Math.max(unit.attackIn, unit.profile.windup);
        } else if (unit.kind === 'axe' || unit.kind === 'hammer') {
          unit.attackIn = Math.max(unit.attackIn, TEMP_R1D.firstHit[unit.kind]);
        }
      }
      if (unit.attackIn <= EPSILON) {
        // Heavy swings must never repeat earlier than their interval, including across re-engagements.
        unit.attackIn = stats || unit.profile || unit.kind === 'axe' || unit.kind === 'hammer'
          ? unit.attackInterval / (stats?.attackMultiplier ?? 1) : unit.attackIn + unit.attackInterval;
        unit.flash = 0.15;
        const behavior = behaviorOf(unit);
        const cards = profileCards(unit.profile).map(card => findSupportCard(card.id)!);
        const mode = healing ? 'heal' : spellAttackOf(unit.profile?.weaponId) ? 'magic'
          : droppedWeapon(unit, this.elapsed) ? 'bare' : throwingWeapon(unit) ? 'throw' : hasTechnique(unit, 39) ? 'blade' : undefined;
        const cardSplash = cards.find(card => card.kind === 'shockwave')?.definition.splash;
        const evolved = hasTechnique(unit, 19) && enchantKinds(unit) >= 3;
        const radius = cardSplash?.radius
          ?? (behavior.kind === 'splash' ? behavior.radius + EPSILON : evolved ? ARCHMAGE_SPLASH_RADIUS : undefined);
        const splash = mode !== 'magic' && radius !== undefined && target ? this.splashTargets(target, radius) : [];
        const splashDamage = cardSplash?.damage ?? (behavior.kind === 'splash' ? behavior.damage : 0);
        const attack: Attack = { unit, target, primaryDamage: stats?.attack ?? unit.damage, splash, splashDamage, cards, ...(mode ? { mode } : {}) };
        if (hasTechnique(unit, 42)) paidHealth.push(unit);
        if (mode === 'bare') {
          attack.cards = [];
          unit.attackIn = Math.max(.8, unit.attackIn);
        }
        if (target && mode && mode !== 'bare') {
          const flight = .08 + Math.abs(target.x - unit.x) / 240;
          this.#projectiles.push({ attack, from: unit.x, launch: this.elapsed, arrives: this.elapsed + flight, launched: true });
          if (mode === 'throw') {
            this.techniqueState(unit).thrownAt = this.elapsed;
            unit.attackIn = .35;
          }
          if ((mode === 'magic' || mode === 'heal') && hasTechnique(unit, 11) && rollTechnique(unit, .25)) {
            this.#projectiles.push({ attack: { ...attack }, from: unit.x, launch: this.elapsed + .25,
              arrives: this.elapsed + flight + .25, launched: false });
            techniqueCue(effects, unit, 'Song pháp');
          }
        } else attacks.push(attack);
      }
    }
    // Hits are simultaneous. Round once per target so attack IDs cannot change barrier spillover.
    const damageByTarget = new Map<Unit, number>();
    const trueByTarget = new Map<Unit, number>();
    const techniqueHits: { unit: Unit; target: Unit; critical: boolean }[] = [];
    const beforeTechnique = new Map<Unit, number>();
    const credit = new Map<Unit, Map<Unit, number>>();
    const note = (unit: Unit, target: Unit, amount: number) => {
      if (!advanced || amount <= 0) return;
      const sources = credit.get(target) ?? new Map<Unit, number>();
      sources.set(unit, (sources.get(unit) ?? 0) + amount);
      credit.set(target, sources);
    };
    const elementalHits: ElementalHit[] = [];
    let beforeElement: Map<Unit, number> | undefined;
    let bodyDamageByTarget: Map<Unit, number> | undefined;
    let beforeShockwave: Map<Unit, number> | undefined;
    const healingHits: Attack[] = [];
    const addElementalHits = (unit: Unit, target: Unit, cards: readonly CardEntry[], primary = true, canProc = true) => {
      const art = primary && (hasTechnique(unit, 19) || hasTechnique(unit, 71)) ? enchantKinds(unit) : 0;
      for (const card of cards) {
        if (card.kind !== 'enchant') continue;
        const { element } = card.definition;
        const raw = centiHp(ELEMENT_RULES[element].damage * (art >= 2 && hasTechnique(unit, 19) ? 1.3 : 1)
          + (art >= 2 && hasTechnique(unit, 71) ? 1 : 0));
        const { amount, chanceReduction } = mitigateElement(target, { element, amount: raw });
        damageByTarget.set(target, damageByTarget.get(target)! + amount);
        elementalHits.push({ unit, target, element, amount, chanceReduction, preventedDamage: centiHp(raw - amount), canProc });
        note(unit, target, amount);
        (beforeElement ??= new Map()).set(target, target.hp + armorPools(target));
      }
    };
    for (const attack of attacks) {
      const { unit, target, splash, splashDamage, cards } = attack;
      if (attack.mode === 'heal') {
        healingHits.push(attack);
        continue;
      }
      let primaryDamage = attack.primaryDamage;
      let shadowDamage = 0;
      if (target) {
        if (advanced) {
          if (absoluteWard(target, this.elapsed)) {
            primaryDamage = 0;
            if (hasTechnique(unit, 38)) unit.r3!.nextCritical = false;
          } else if (attack.mode === 'bare') {
            primaryDamage = physicalTechniqueDamage(primaryDamage, target, this.elapsed);
            note(unit, target, primaryDamage);
          }
          else {
            const strike = buildMainStrike(unit, target, this.elapsed, attack.mode ? primaryDamage : undefined, attack.mode === 'magic');
            primaryDamage = strike.physical;
            if (strike.dodged) techniqueCue(effects, target, 'Né đòn');
            if (strike.critical) techniqueCue(effects, target, 'Chí mạng');
            if (strike.trueDamage > 0) trueByTarget.set(target, (trueByTarget.get(target) ?? 0) + strike.trueDamage);
            if ((unit.r3?.cards.length || unit.profile?.weaponId === 'hook_spear') && primaryDamage + strike.trueDamage > 0) {
              techniqueHits.push({ unit, target, critical: strike.critical });
              beforeTechnique.set(target, target.hp + armorPools(target));
            }
            const shadow = unit.r3?.shadowStep;
            if (!attack.mode && shadow && activeUntil(shadow.strikeUntil, this.elapsed)
              && primaryDamage + strike.trueDamage > 0) {
              const nativeDamage = BUILD_WEAPONS.find(weapon => weapon.id === unit.profile?.weaponId)!.damagePhysicalWeapon;
              const { rawDamageCap, weaponShare } = TEMP_R31_ASSASSIN;
              shadowDamage = physicalTechniqueDamage(Math.min(rawDamageCap, nativeDamage * weaponShare), target, this.elapsed);
              delete shadow.strikeUntil;
              techniqueCue(effects, unit, 'Đột kích');
            }
            note(unit, target, primaryDamage + strike.trueDamage + shadowDamage);
          }
        }
        attack.primaryDamage = primaryDamage;
        damageByTarget.set(target, (damageByTarget.get(target) ?? 0) + primaryDamage + shadowDamage);
        if (cards.some(card => card.kind === 'lifesteal')) {
          (bodyDamageByTarget ??= new Map()).set(target, target.hp);
        }
        if (primaryDamage > 0) {
          addElementalHits(unit, target, cards);
          if (attack.mode === 'magic') {
            const area = spellAttackOf(unit.profile?.weaponId)?.splash;
            const enchantRadius = hasTechnique(unit, 19) && enchantKinds(unit) >= 3 ? ARCHMAGE_SPLASH_RADIUS : 0;
            const radius = Math.max(area?.radius ?? 0, enchantRadius);
            // Resolve from the live impact point. Native splash and #19 share one list and never roll on-hit effects.
            if (radius > 0) for (const other of this.splashTargets(target, radius).slice(0, SPELL_SECONDARY_LIMIT)) {
              if (absoluteWard(other, this.elapsed)) continue;
              const distance = Math.abs(other.x - target.x);
              const magic = area && distance <= area.radius
                ? magicTechniqueDamage(area.damage, full72Stats(other, this.elapsed).magicDefense) : 0;
              if (magic > 0 && this.#spellSplashes.length < 12) this.#spellSplashes.push({ unitId: other.id, x: other.x });
              damageByTarget.set(other, (damageByTarget.get(other) ?? 0) + magic);
              note(unit, other, magic);
              if (enchantRadius > 0 && distance <= enchantRadius) addElementalHits(unit, other, cards, false, false);
            }
          }
        }
      } else if (unit.side === 'friendly') this.enemyHp = Math.max(0, this.enemyHp - primaryDamage);
      else this.playerHp = Math.max(0, this.playerHp - primaryDamage);
      for (const other of splash) {
        if (absoluteWard(other, this.elapsed)) continue;
        const physical = advanced ? physicalTechniqueDamage(splashDamage, other, this.elapsed) : splashDamage;
        damageByTarget.set(other, (damageByTarget.get(other) ?? 0) + physical);
        note(unit, other, physical);
        if ((physical > 0 && behaviorOf(unit).kind === 'splash') || (hasTechnique(unit, 19) && enchantKinds(unit) >= 3))
          addElementalHits(unit, other, cards, false);
        if (splashDamage > 0 && cards.some(card => card.kind === 'shockwave')) {
          (beforeShockwave ??= new Map()).set(other, other.hp + armorPools(other));
        }
      }
      if (unit.side === 'friendly') {
        this.hits += 1;
        const name = unit.profile?.name ?? TEMP_R1D_UNITS[unit.kind].name;
        this.event = target ? `${name} đánh trúng lính địch!` : `${name} đánh trúng căn cứ địch!`;
      } else this.event = target ? 'Đơn vị ta đang giao chiến.' : 'Căn cứ ta đang bị tấn công!';
    }
    if (advanced) for (const [target, amount] of [...damageByTarget]) {
      const guard = amount > 0 ? guardianFor(target, this.units) : undefined;
      if (!guard) continue;
      const transferred = centiHp(amount * .30);
      damageByTarget.set(target, amount - transferred);
      for (const attack of attacks) if (attack.target === target && attack.mode !== 'heal')
        attack.primaryDamage *= (amount - transferred) / amount;
      if (!absoluteWard(guard, this.elapsed)) {
        damageByTarget.set(guard, (damageByTarget.get(guard) ?? 0) + transferred);
        for (const [source, value] of credit.get(target) ?? []) note(source, guard, value * .30);
      }
      techniqueCue(effects, guard, `Hộ vệ gánh ${transferred}`);
    }
    if (beforeElement) for (const target of beforeElement.keys()) damageByTarget.set(target, centiHp(damageByTarget.get(target)!));
    const thermal = this.#thermalShock && elementalHits.length ? planThermal(elementalHits, damageByTarget, this.elapsed) : undefined;
    const reactions: CardEffect[] | undefined = thermal?.reactions.size ? [] : undefined;
    for (const [target, damage] of damageByTarget) {
      const reaction = thermal?.reactions.get(target);
      applyDamage(target, reaction ? centiHp(damage + reaction.bonus) : damage);
      if (beforeElement?.has(target) || !Number.isInteger(damage)) target.hp = centiHp(target.hp);
      if (reaction) {
        delete target.frozenUntil;
        reactions!.push({ ...impact(target, TEMP_THERMAL_SHOCK_V1.element), kind: 'thermal-shock',
          amount: centiHp(Math.max(0, reaction.direct.hp - target.hp)),
          barrierDamage: Math.max(0, reaction.direct.shieldHp - (target.shieldHp ?? 0)) });
      }
    }
    const beforeTrue = new Map<Unit, number>();
    for (const [target, amount] of trueByTarget) {
      beforeTrue.set(target, target.hp);
      const damage = combatHp(Math.min(target.hp, amount));
      target.hp = combatHp(target.hp - damage);
      if (damage > 0) techniqueCue(effects, target, `Sát thương chuẩn −${damage}`);
    }
    for (const unit of paidHealth) {
      if (!beforeTrue.has(unit)) beforeTrue.set(unit, unit.hp);
      unit.hp = combatHp(Math.max(0, unit.hp - TEMP_R3_FULL72.woundCost));
    }
    const pushes = new Map<Unit, number>();
    const disarmed = new Set<Unit>();
    for (const { unit, target, critical } of techniqueHits) {
      if (target.hp <= 0 || beforeTechnique.get(target)! <= target.hp + armorPools(target)) continue;
      const preStun = target.r3?.stunnedUntil;
      const move = applyTechniqueStatus(unit, target, critical, this.elapsed, other => this.techniqueState(other));
      if (target.r3?.stunnedUntil !== preStun) techniqueCue(effects, target, 'Choáng');
      if (move) pushes.set(target, Math.max(pushes.get(target) ?? 0, move));
      if (unit.profile?.weaponId === 'hook_spear' && (target.shieldHp ?? 0) > 0
        && rollTechnique(unit, hasTechnique(unit, 30) ? .50 : .15)) disarmed.add(target);
    }
    for (const [target, amount] of pushes) {
      const direction = target.side === 'friendly' ? -1 : 1;
      const room = this.units.reduce((space, other) => {
        const distance = (other.x - target.x) * direction;
        return other.side === target.side && other.hp > 0 && distance > EPSILON ? Math.min(space, distance) : space;
      }, Math.abs(target.x - this.spawnX(target.side)));
      if (room > EPSILON) {
        target.x += direction * Math.min(amount, room);
        techniqueCue(effects, target, 'Đẩy lùi');
      }
    }
    if (beforeShockwave) for (const { unit, target, splash, cards } of attacks) {
      if (!target || !cards.some(card => card.kind === 'shockwave')) continue;
      const secondaryCount = splash.filter(other => {
        const direct = thermal?.reactions.get(other)?.direct;
        return (beforeShockwave.get(other) ?? 0) > (direct ? direct.hp + direct.shieldHp + direct.wardHp + direct.mountHp : other.hp + armorPools(other));
      }).length;
      if (secondaryCount > 0) addCardEffect(effects, {
        kind: 'shockwave', unitId: unit.id, side: unit.side, targetId: target.id, x: target.x, secondaryCount,
      });
    }
    this.assertBattleInvariant(); // Invalid state must never be resolved in either side's favor.
    if (this.enemyHp <= 0 || this.playerHp <= 0) {
      this.phase = this.enemyHp <= 0 ? 'won' : 'lost';
      this.event = this.phase === 'won' ? 'Thắng — căn cứ địch đã bị phá. Bấm Chơi lại để thử tiếp.' : 'Thua — căn cứ ta đã bị phá. Bấm Chơi lại để thử tiếp.';
    }
    if (advanced && this.phase === 'running') for (const dead of this.units.filter(unit => unit.hp <= 0).sort((a, b) => a.id - b.id)) {
      const shadow = dead.r3?.shadowStep;
      if (shadow) {
        delete shadow.dash;
        delete shadow.hiddenUntil;
        delete shadow.strikeUntil;
      }
      for (const unit of this.units) {
        const pending = unit.r3?.shadowStep;
        if (pending?.dash?.targetId === dead.id) delete pending.dash;
      }
      const killer = [...(credit.get(dead) ?? [])].sort((a, b) => b[1] - a[1] || a[0].id - b[0].id)[0]?.[0];
      if (killer) gainKillCredit(killer, dead, this.elapsed);
      if (tryRevive(dead, this.units)) {
        this.techniqueState(dead).revived = true;
        cleanseTechnique(dead);
        dead.hp = dead.maxHp;
        dead.attackIn = Math.max(.5, dead.attackInterval);
        dead.engaged = false;
        techniqueCue(effects, dead, 'Hồi sinh');
      }
    }
    this.units = this.units.filter(unit => unit.hp > 0);
    if (this.phase === 'running') {
      for (const unit of this.units) {
        if (unit.rootedUntil !== undefined && !activeUntil(unit.rootedUntil, this.elapsed)) delete unit.rootedUntil;
        if (unit.frozenUntil !== undefined && this.elapsed + EPSILON >= unit.frozenUntil) delete unit.frozenUntil;
        if (unit.paralyzedUntil !== undefined && this.elapsed + EPSILON >= unit.paralyzedUntil) delete unit.paralyzedUntil;
        if (unit.cursedUntil !== undefined && this.elapsed + EPSILON >= unit.cursedUntil) delete unit.cursedUntil;
      }
      for (const hit of elementalHits) {
        const { target, element, amount, preventedDamage } = hit;
        const reaction = thermal?.reactions.get(target);
        const direct = reaction?.direct ?? target;
        const loss = beforeElement!.get(target)! - (reaction ? direct.hp : beforeTrue.get(target) ?? direct.hp)
          - (reaction ? reaction.direct.shieldHp + reaction.direct.wardHp + reaction.direct.mountHp : armorPools(target));
        if (loss <= 0) continue;
        const actual = effectiveElement(amount, loss, damageByTarget.get(target)!);
        if (actual > 0) addCardEffect(effects, { ...impact(target, element), kind: 'elemental-hit', amount: actual });
        const proc = thermal ? thermal.procs.get(hit) : rollElementalStatus(hit, actual, target.hp > 0);
        if (proc === 'applied' && element !== 'light' && !(element === 'ice' && reaction)) {
          applyElementalStatus(target, element, this.elapsed, effects);
        }
        const prevented = proc === 'resisted';
        if (preventedDamage > 0 || prevented) {
          addCardEffect(effects, { ...impact(target, element), kind: 'resistance', amount: preventedDamage, prevented });
        }
      }
      if (advanced) this.activateShadowSteps(effects);
      if (bodyDamageByTarget) healFromDamage(attacks, damageByTarget, bodyDamageByTarget, thermal?.reactions, this.elapsed, effects, beforeTrue);
      for (const target of disarmed) {
        target.shieldHp = 0;
        target.speed = target.profile!.speed + TEMP_R2BAL1.brokenShieldSpeedBonus;
        techniqueCue(effects, target, 'Giật khiên');
      }
      for (const { unit, target } of healingHits) {
        if (!target || target.hp <= 0) continue;
        const hp = target.hp;
        restoreBodyHp(target, 10, 'immediate-heal', this.elapsed, effects);
        if (target.hp > hp && hasTechnique(unit, 34)) {
          this.techniqueState(target).blessedUntil = this.elapsed + 3;
          techniqueCue(effects, target, 'Phù hộ');
        }
        if (hasTechnique(unit, 35) && needsCleanse(target, this.elapsed)) {
          cleanseTechnique(target);
          techniqueCue(effects, target, 'Giải hiệu ứng');
        }
      }
      // A pulse can only affect survivors of this step, before the next paid Bot spawn.
      for (const unit of this.units) {
        const due = unit.nextRegenerationAt;
        if (due === undefined || this.elapsed + EPSILON < due) continue;
        const { hp, kind } = regenOf(unit.profile);
        const sacred = (factionTechnique(unit, 43) ? 3 : 0) + (factionTechnique(unit, 58) ? 3 : 0);
        restoreBodyHp(unit, hp + sacred, sacred ? 'regeneration' : kind, this.elapsed, effects);
        unit.nextRegenerationAt = due + HP_REGEN_INTERVAL;
      }
    }
    if (reactions) {
      effects.splice(Math.max(0, CARD_EFFECTS_PER_STEP - reactions.length));
      for (const reaction of reactions) addCardEffect(effects, reaction);
    }
    if (effects.length > 0 || this.#cardEffects.events.length > 0) {
      this.#cardEffects = Object.freeze({ round: this.#cardEffects.round, time: this.elapsed,
        events: effects.length ? Object.freeze(effects) : NO_CARD_EFFECTS });
    }
    // Like Player input between frames, a paid Bot summon starts acting next step.
    this.botDecisionIn -= dt;
    if (this.phase === 'running' && this.botDecisionIn <= EPSILON) {
      this.botDecisionIn += this.botDecisionSeconds;
      const choice = this.chooseBotSlot();
      if (choice && this.summon('enemy', choice.slot)) this.botChoice = { ...choice, at: this.elapsed };
      else if (!choice && this.shouldBotUpgradeStorage()) this.upgradeStorage('enemy');
    }
  }

  private assertBattleInvariant(): void {
    let friendlyFront = -Infinity;
    let enemyFront = Infinity;
    for (const unit of this.units) {
      if (unit.hp <= 0) continue;
      if (!Number.isFinite(unit.x) || unit.x < this.spawnX('friendly') - EPSILON || unit.x > this.spawnX('enemy') + EPSILON) {
        throw new Error('Battle invariant violated: unit outside lane');
      }
      // Only an assassin that landed Ám Bộ may remain on the opposite side of the line.
      if (unit.r3?.shadowStep?.flanked) continue;
      if (unit.side === 'friendly') friendlyFront = Math.max(friendlyFront, unit.x);
      else enemyFront = Math.min(enemyFront, unit.x);
    }
    if (friendlyFront > enemyFront + EPSILON) throw new Error('Battle invariant violated: opposing units crossed');
    if (this.playerHp <= 0 && this.enemyHp <= 0) throw new Error('Battle invariant violated: both bases destroyed');
  }

  private targetAhead(unit: Unit, forAttack = false): { target: Unit | undefined; distance: number } {
    const direction = unit.side === 'friendly' ? 1 : -1;
    const baseX = unit.side === 'friendly' ? DEMO.enemyBaseX : DEMO.playerBaseX;
    const baseDistance = Math.max(0, (baseX - unit.x) * direction);
    let distance = baseDistance;
    let target: Unit | undefined;
    let hiddenAhead = false;
    for (const other of this.units) {
      if (other.side === unit.side || other.hp <= 0) continue;
      const ahead = (other.x - unit.x) * direction;
      if (ahead < -EPSILON || ahead > baseDistance + EPSILON) continue;
      if (forAttack && shadowHidden(other, this.elapsed)) {
        hiddenAhead = true;
        continue;
      }
      if (!target || ahead < distance - EPSILON || (Math.abs(ahead - distance) <= EPSILON && other.id < target.id)) {
        target = other;
        distance = Math.max(0, ahead);
      }
    }
    return { target, distance: !target && hiddenAhead ? Infinity : distance };
  }

  private attackTarget(unit: Unit, reach: number) {
    if (hasTechnique(unit, 1) && hasOffensiveProjectile(unit) && !droppedWeapon(unit, this.elapsed)) {
      const rear = this.rearTargets(unit, reach).sort((a, b) => Math.abs(b.x - unit.x) - Math.abs(a.x - unit.x)
        || b.hp / b.maxHp - a.hp / a.maxHp || a.id - b.id)[0];
      if (rear) return { target: rear, distance: Math.abs(rear.x - unit.x) };
    }
    return this.targetAhead(unit, true);
  }

  private splashTargets(target: Unit, radius: number) {
    return this.units.filter(other => other.side === target.side && other !== target && other.hp > 0
      && Math.abs(other.x - target.x) <= radius)
      .sort((a, b) => Math.abs(a.x - target.x) - Math.abs(b.x - target.x) || a.id - b.id);
  }

  private rearTargets(unit: Unit, reach: number) {
    const front = this.targetAhead(unit).target;
    if (!front) return [];
    const direction = unit.side === 'friendly' ? 1 : -1;
    return this.units.filter(other => other.side !== unit.side && other.hp > 0 && !shadowHidden(other, this.elapsed)
      && (other.x - front.x) * direction > EPSILON && (other.x - unit.x) * direction <= reach + EPSILON);
  }

  private shadowLanding(unit: Unit, target: Unit, front: Unit): number | undefined {
    const { dashRange, landingClearance } = TEMP_R31_ASSASSIN;
    const direction = unit.side === 'friendly' ? 1 : -1;
    const x = target.x - direction * landingClearance;
    if (target.hp <= 0 || shadowHidden(target, this.elapsed) || (target.x - unit.x) * direction > dashRange + EPSILON
      || (x - front.x) * direction < landingClearance - EPSILON) return undefined;
    if (this.units.some(other => other.side !== unit.side && other.hp > 0
      && Math.abs(other.x - x) < landingClearance - EPSILON)) return undefined;
    return x; // Between the live front and a target already inside the lane.
  }

  private activateShadowSteps(effects: CardEffect[]) {
    const { hpThreshold, dashRange, dashSeconds, hiddenSeconds } = TEMP_R31_ASSASSIN;
    // Resolve eligibility for both sides before anyone becomes concealed.
    const starts: { unit: Unit; target: Unit }[] = [];
    for (const unit of this.units) {
      if (!hasTechnique(unit, 1) || unit.r3?.shadowStep || unit.hp <= 0 || unit.hp > unit.maxHp * hpThreshold
        || nonAttacking(unit) || !unit.profile || unit.profile.weaponId === 'spirit' || hasOffensiveProjectile(unit)
        || activeUntil(movementUntil(unit), this.elapsed)) continue;
      const front = this.targetAhead(unit).target;
      if (!front) continue;
      const target = this.rearTargets(unit, dashRange)
        .sort((a, b) => Math.abs(a.x - unit.x) - Math.abs(b.x - unit.x) || a.id - b.id)
        .find(other => this.shadowLanding(unit, other, front) !== undefined);
      if (target) starts.push({ unit, target });
    }
    for (const { unit, target } of starts) {
      unit.r3!.shadowStep = {
        hiddenUntil: this.elapsed + hiddenSeconds, dash: { targetId: target.id, finishesAt: this.elapsed + dashSeconds },
      };
      unit.engaged = false;
      techniqueCue(effects, unit, 'Ám Bộ');
    }
  }

  private finishShadowSteps(effects: CardEffect[]) {
    const landings: { unit: Unit; x: number }[] = [];
    for (const unit of this.units) {
      const shadow = unit.r3?.shadowStep;
      if (!shadow?.dash || unit.hp <= 0) continue;
      const { targetId, finishesAt } = shadow.dash;
      const target = this.units.find(other => other.id === targetId && other.hp > 0);
      if (!target || activeUntil(movementUntil(unit), this.elapsed)) {
        delete shadow.dash;
        continue;
      }
      if (activeUntil(finishesAt, this.elapsed)) continue;
      delete shadow.dash;
      const front = this.targetAhead(unit).target;
      const x = front && this.shadowLanding(unit, target, front);
      if (x !== undefined) landings.push({ unit, x });
    }
    for (const { unit, x } of landings) {
      if (landings.some(other => other.unit.side !== unit.side
        && Math.abs(other.x - x) < TEMP_R31_ASSASSIN.landingClearance - EPSILON)) continue;
      unit.x = x;
      unit.r3!.shadowStep!.flanked = true;
      unit.r3!.shadowStep!.strikeUntil = this.elapsed + TEMP_R31_ASSASSIN.strikeSeconds;
      techniqueCue(effects, unit, 'Vượt tuyến');
    }
  }

  private healTarget(unit: Unit) {
    const target = this.units.filter(other => other.side === unit.side && other !== unit && other.hp > 0
      && !shadowHidden(other, this.elapsed)
      && Math.abs(other.x - unit.x) <= unit.attackRange
      && (other.hp < other.maxHp || (hasTechnique(unit, 35) && needsCleanse(other, this.elapsed))))
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || Math.abs(a.x - unit.x) - Math.abs(b.x - unit.x) || a.id - b.id)[0];
    return { target, distance: target ? Math.abs(target.x - unit.x) : Infinity };
  }

  private spawnX(side: Side): number {
    return side === 'friendly' ? DEMO.playerBaseX + DEMO.spawnOffset : DEMO.enemyBaseX - DEMO.spawnOffset;
  }

  private spawnIsClear(side: Side): boolean {
    const x = this.spawnX(side);
    // Fixed gate inside base range. Never place reinforcements behind a base attacker.
    return !this.units.some(unit => unit.hp > 0 && unit.side !== side
      && (unit.x - x) * (side === 'friendly' ? 1 : -1) < -EPSILON);
  }

  private nextX(unit: Unit, dt: number): number {
    const direction = unit.side === 'friendly' ? 1 : -1;
    const { target, distance } = this.targetAhead(unit);
    let supportSpace = Infinity;
    const behavior = nonAttacking(unit) ? presetSupport : behaviorOf(unit);
    if (behavior.kind === 'support_retreat') {
      const melee = this.units.filter(other => other.side === unit.side && other.hp > 0 && !isSupport(other)
        && Math.abs(other.x - unit.x) <= behavior.nearbyMelee);
      const front = melee.length ? melee.reduce((a, b) => (b.x - a.x) * direction > 0 ? b : a) : undefined;
      // A 6-unit margin inside range prevents retreat/advance jitter, including opposing Spears.
      if (target && distance <= behavior.kiteDistance + EPSILON
        && (!front || (front.x - unit.x) * direction <= EPSILON)) {
        return unit.x - direction * Math.min(behavior.retreatSpeed * dt,
          Math.max(0, (unit.x - this.spawnX(unit.side)) * direction));
      }
      if (front) {
        const supportX = direction === 1
          ? Math.max(this.spawnX(unit.side), front.x - behavior.supportOffset)
          : Math.min(this.spawnX(unit.side), front.x + behavior.supportOffset);
        supportSpace = (supportX - unit.x) * direction;
        if (supportSpace < -EPSILON) {
          return unit.x - direction * Math.min(behavior.retreatSpeed * dt, -supportSpace);
        }
      }
    }
    const stats = unit.r3 ? full72Stats(unit, this.elapsed) : undefined;
    return unit.x + direction * Math.min(unit.speed * (stats?.speedMultiplier ?? 1) * dt,
      Math.max(0, distance - (stats?.range ?? unit.attackRange)), Math.max(0, supportSpace));
  }

  private get botDecisionSeconds(): number {
    return this.#mode === 'training' ? TRAINING_BOT_DECISION_SECONDS : TEMP_R1C.botDecisionSeconds;
  }

  private shouldBotUpgradeStorage(): boolean {
    const mode = this.#mode;
    if (mode === 'training' || mode === 'raid' || this.#commanderBankDeadline !== undefined) return false;
    if (!this.canUpgradeStorage('enemy') || this.gold.enemy < this.getGoldLimit('enemy')) return false;

    const own = this.units.filter(unit => unit.side === 'enemy' && !unit.r3?.summonKind && !nonAttacking(unit));
    if (own.length < (mode === 'solo' ? 3 : 2)
      || !own.some(unit => !isSupport(unit) && unit.x < DEMO.width / 2 && unit.hp + (unit.shieldHp ?? 0) >= 30)) return false;
    const foes = this.units.filter(unit => unit.side === 'friendly');
    if (mode === 'solo' ? foes.length > 0 : foes.some(unit =>
      unit.x + unit.speed * (mode === 'command' ? 3 : 2) >= DEMO.enemyBaseX - 180)) return false;

    const prices = this.loadout.map((_, slot) => this.getSideSlotProfile('enemy', slot).cost);
    const reserve = Math.max(...prices) + (mode === 'command' ? Math.min(...prices) : mode === 'solo' ? 20 : 0);
    return this.gold.enemy - this.getStorageUpgradeCost('enemy')! >= reserve;
  }

  private chooseBotSlot(): { slot: number; reason: string } | undefined {
    if (this.#mode === 'training') {
      const slot = ((this.botChoice?.slot ?? -1) + 1) % TRAINING_LOADOUT.length;
      return this.canSummon('enemy', slot) ? { slot, reason: 'Ra quân theo thứ tự tập trận' } : undefined;
    }
    const own = this.units.filter(unit => unit.side === 'enemy' && unit.hp > 0);
    const foes = this.units.filter(unit => unit.side === 'friendly' && unit.hp > 0);
    if (this.#mode !== 'solo') return this.chooseChallengeSlot(this.#mode, own, foes);
    const melee = own.filter(unit => !isSupport(unit));
    const pressure = foes.some(unit => unit.x >= DEMO.enemyBaseX - 180);
    const durable = foes.some(unit => unit.hp >= TEMP_R1D_UNITS.axe.hp
      && melee.some(front => Math.abs(front.x - unit.x) <= 90));
    const supported = melee.some(front => foes.some(foe => Math.abs(front.x - foe.x) <= TEMP_R1D_UNITS.spear.attackRange));
    const clustered = foes.some(foe => foes.some(other => other !== foe
      && Math.abs(other.x - foe.x) <= TEMP_R1D.splash.radius)
      && melee.some(front => Math.abs(front.x - foe.x) <= 90));
    // An unopposed raiding frontline needs no further spending yet.
    if (!foes.length && melee.some(unit => unit.x < DEMO.width / 2)) return undefined;
    const priorities: Record<UnitKind, { score: number; reason: string }> = {
      shield: { score: !own.some(unit => unit.kind === 'shield') && (!melee.length || pressure) ? 10 : 1, reason: 'Giữ tuyến' },
      spear: { score: supported && melee.length > own.filter(unit => unit.kind === 'spear').length ? 9 : 0, reason: 'Hỗ trợ tuyến trước' },
      axe: { score: durable ? 9 : 2, reason: durable ? 'Đánh mục tiêu bền' : 'Tiếp viện đòn nặng' },
      sword: { score: 5, reason: 'Bổ sung cận chiến' },
      gladiator: { score: pressure ? 8 : 3, reason: pressure ? 'Ứng cứu nhanh' : 'Tiếp viện nhanh' },
      hammer: { score: clustered ? 10 : 0, reason: 'Đánh nhóm quân gần nhau' },
    };
    const choices = this.loadout.map((kind, slot) => {
      const custom = this.getCustomProfile(slot);
      const priority = custom ? { score: 5, reason: 'Cận chiến thử nghiệm' } : priorities[kind];
      const count = own.filter(unit => custom ? unit.sourceSlot === slot : !unit.profile && unit.kind === kind).length;
      return { slot, reason: priority.reason, score: priority.score - count * 2 - (this.botChoice?.slot === slot ? 2 : 0) };
    }).filter(choice => choice.score > 0 && this.cooldowns.enemy[choice.slot] <= 0)
      .sort((a, b) => b.score - a.score || a.slot - b.slot);
    const preferred = choices[0];
    // Briefly save for useful support/tank/heavy damage; emergency defense may use cheaper troops.
    if (preferred && preferred.score >= 8 && !pressure
      && this.gold.enemy < this.getSlotProfile(preferred.slot).cost) return undefined;
    return choices.find(choice => this.canSummon('enemy', choice.slot));
  }

  private chooseChallengeSlot(mode: Challenge, own: Unit[], foes: Unit[]): { slot: number; reason: string } | undefined {
    if (!this.spawnIsClear('enemy')) return undefined;
    const tactic = CHALLENGE_TACTICS[mode];
    const melee = own.filter(unit => !isSupport(unit));
    const front = melee.reduce<Unit | undefined>((best, unit) => !best || unit.x < best.x ? unit : best, undefined);
    const threat = foes.reduce<Unit | undefined>((best, unit) =>
      !best || unit.x > best.x || (unit.x === best.x && unit.id < best.id) ? unit : best, undefined);
    const pressureLine = DEMO.enemyBaseX - 180;
    const pressure = threat !== undefined && threat.x >= pressureLine;
    const screened = front !== undefined && front.hp + (front.shieldHp ?? 0) >= 65;
    const advancing = screened && front !== undefined && front.x < DEMO.width / 2;
    const needsSupport = screened && own.length - melee.length < melee.length;
    const hasSplash = own.some(unit => behaviorOf(unit).kind === 'splash');
    const durableFoe = threat !== undefined && threat.hp + (threat.shieldHp ?? 0) >= TEMP_R1D_UNITS.axe.hp;
    if (!threat && advancing && own.length >= 2 && this.#commanderBankDeadline === undefined) return undefined;

    const choices = this.botLoadout(mode).flatMap(({ kind, custom }, slot) => {
      if (this.cooldowns.enemy[slot] > 0) return [];
      const profile = custom ?? TEMP_R1D_UNITS[kind];
      const dps = profile.damage / profile.attackInterval;
      const durability = profile.hp + (custom?.shieldHp ?? 0);
      const value = (dps * 6 + durability / 2) / profile.cost;
      const tempo = profile.speed / 30 + 2 / profile.cooldown;
      const reach = Math.max(0, profile.attackRange - 24) / 12;
      const behavior = behaviorOf({ kind, profile: custom });
      const count = own.filter(unit => custom ? unit.sourceSlot === slot : !unit.profile && unit.kind === kind).length;
      let score = tactic.value * value + tactic.tempo * tempo + tactic.hold * durability / (screened ? 64 : 32)
        + tactic.reach * reach + tactic.burst * profile.damage / 12 - count * 1.25
        - (this.botChoice?.slot === slot ? tactic.repeat : 0);
      let reason: string = tactic.reason;
      if (mode === 'line' && advancing && !pressure) {
        score += dps / 10 + reach;
        reason = 'Phản công sau tuyến trước';
      }
      let strongestBonus = 0;
      const favor = (bonus: number, label: string) => {
        score += bonus;
        if (bonus > strongestBonus) { strongestBonus = bonus; reason = label; }
      };
      if (behavior.kind === 'support_retreat' && needsSupport) {
        favor(tactic.support, 'Hỗ trợ sau tuyến trước');
      }
      let counter = durableFoe && (dps >= 20 || profile.damage >= 20);
      if (counter) favor(tactic.breaker * (dps / 10 + profile.damage / 20), 'Phá tuyến bền');
      // Once AOE is on the field, rank further purchases on their other merits.
      if (threat && !hasSplash && behavior.kind === 'splash') {
        const radius = behavior.radius;
        const neighbors = foes.filter(foe => foe !== threat && Math.abs(foe.x - threat.x) <= radius).length;
        counter ||= neighbors > 0;
        favor(tactic.splash * Math.min(neighbors, 2), 'Đánh cụm quân bằng AOE');
      }
      if (pressure) {
        const windup = custom?.windup ?? (kind === 'axe' || kind === 'hammer' ? TEMP_R1D.firstHit[kind] : 0);
        const approach = Math.max(0, this.spawnX('enemy') - threat.x - profile.attackRange) / profile.speed;
        favor(10 / (1 + approach + windup), 'Ứng cứu căn cứ');
      }
      return [{ slot, reason, score, cost: profile.cost, counter }];
    }).sort((a, b) => b.score - a.score || a.slot - b.slot);

    const affordable = choices.find(choice => this.canSummon('enemy', choice.slot));
    if (!affordable) return undefined;
    const preferred = choices[0];
    const missing = preferred.cost - this.gold.enemy;
    if (!pressure && missing > 0 && preferred.score >= affordable.score + 2) {
      const secondsToSave = missing / DEMO.goldPerSecond;
      // During a push, a cheap refill can consume all the income needed for the actual counter.
      const canSaveForCounter = mode === 'command' && preferred.counter && front && front.x < DEMO.width / 2 && threat
        && secondsToSave <= COMMANDER_BANK_SECONDS
        && threat.x + threat.speed * (secondsToSave + TEMP_R1C.botDecisionSeconds) < pressureLine;
      if (canSaveForCounter || (missing <= tactic.saveSeconds * DEMO.goldPerSecond
        && this.elapsed - (this.botChoice?.at ?? 0) < 3)) {
        if (mode !== 'command') return undefined;
        const deadline = this.#commanderBankDeadline ?? this.elapsed + COMMANDER_BANK_SECONDS;
        // The next decision can land up to one capped step after its scheduled time.
        if (this.elapsed + this.botDecisionIn + MAX_STEP_SECONDS <= deadline) {
          this.#commanderBankDeadline = deadline;
          return undefined;
        }
      }
    }
    return { slot: affordable.slot, reason: affordable.reason };
  }

  private techniqueState(unit: Unit, cards: readonly number[] = []): Full72State {
    return unit.r3 ??= { cards, bornAt: this.elapsed,
      seed: (0x28f37c91 ^ Math.imul(++this.#techniqueSpawns[unit.side], 0x9e3779b9)) >>> 0 || 1 };
  }

  private spawnMinion(owner: Unit, kind: MinionKind, effects: CardEffect[]) {
    const children = this.units.filter(unit => unit.hp > 0 && unit.side === owner.side && unit.r3?.summonKind);
    if (children.length >= 8 || children.some(unit => unit.r3?.summoner === owner.id && unit.r3?.summonKind === kind)) return;
    const wolf = kind === 'wolf';
    const boosted = wolf && owner.r3?.mounted;
    const hp = wolf ? boosted ? 27 : 21 : 26;
    let x = owner.x;
    if (owner.r3?.shadowStep?.flanked) {
      // A summoned ally has not crossed the line with its owner.
      const direction = owner.side === 'friendly' ? 1 : -1;
      for (const foe of this.units) if (foe.side !== owner.side && foe.hp > 0 && !foe.r3?.shadowStep?.flanked
        && (x - foe.x) * direction >= 0) x = foe.x - direction * TEMP_R31_ASSASSIN.landingClearance;
      x = direction * Math.max(x * direction, this.spawnX(owner.side) * direction);
    }
    const unit: Unit = { id: this.nextId++, side: owner.side, kind: wolf ? 'gladiator' : 'sword', x,
      hp, maxHp: hp, damage: wolf ? boosted ? 7 : 5 : 6, speed: wolf ? 108 : 72, attackInterval: wolf ? .60 : .85,
      attackRange: 23, attackIn: .5, engaged: false, flash: 0 };
    Object.assign(this.techniqueState(unit), { summonKind: kind, summoner: owner.id, expiresAt: this.elapsed + 14 });
    this.units.push(unit);
    techniqueCue(effects, unit, wolf ? 'Sói đồng hành' : 'Bộ xương');
  }

  private spawn(side: Side, slot: number): void {
    const kind = this.getSideSlotKind(side, slot);
    const custom = this.getSideCustomProfile(side, slot);
    const profile = custom ?? TEMP_R1D_UNITS[kind];
    const cards = profileCards(custom);
    const unit: Unit = {
      id: this.nextId++, side, kind: custom ? 'sword' : kind,
      // Spawn inside base attack range so reinforcements cannot appear behind an attacker.
      x: this.spawnX(side),
      hp: profile.hp, maxHp: profile.hp,
      damage: profile.damage,
      speed: profile.speed,
      attackInterval: profile.attackInterval,
      attackRange: profile.attackRange,
      attackIn: 0, engaged: false, flash: 0,
      ...(custom ? { profile: custom, sourceSlot: slot, shieldHp: custom.shieldHp } : {}),
      ...(regenOf(custom).hp > 0 ? { nextRegenerationAt: this.elapsed + HP_REGEN_INTERVAL } : {}),
      ...(cards.some(card => 'element' in card && !('damageReduction' in card) && ELEMENT_RULES[card.element].chance > 0)
        ? { elementSeed: ((0x85a308d3 + Math.imul(this.#elementSpawns[side]++, 0x9e3779b9)) ^ Math.imul(slot, 0x9e3779b9)) >>> 0 || 1 }
        : {}),
    };
    const techniqueCards = cards.filter(card => findSupportCard(card.id)?.kind === 'technique').map(card => card.sourceStt);
    const mounted = custom?.build.equipment.accessory === 'wolf_mount';
    if (techniqueCards.length || mounted || spellAttackOf(custom?.weaponId) || ['javelin', 'hook_spear', 'spirit'].includes(custom?.weaponId ?? ''))
      this.techniqueState(unit, techniqueCards);
    if (mounted) {
      unit.r3!.mounted = true;
      if (hasTechnique(unit, 70)) unit.r3!.sharedMount = true;
      else unit.r3!.mountHp = 15;
    }
    if (factionTechnique(unit, 43) || factionTechnique(unit, 58)) unit.nextRegenerationAt ??= this.elapsed + HP_REGEN_INTERVAL;
    this.#summonSlots.set(unit, slot);
    this.units.push(unit);
  }
}
