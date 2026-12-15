import { compileBuild, TEMP_R2A_CORE, TEMP_R2A_SHIELD, validateBuild } from './UnitBuild';
import type { CompiledUnitProfile, UnitBuild } from './UnitBuild';
import type { AppearanceId } from './Appearance';
import { compileCombatBehavior, SINGLE_TARGET } from './WeaponCatalog';
import type { CombatBehavior } from './WeaponCatalog';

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
  raid: { name: 'Ải 1 · Đột Kích · KHÓ', description: 'Bot dùng quân nhanh, hiệu quả theo Vàng để ép tuyến từ sớm.' },
  line: { name: 'Ải 2 · Phòng Tuyến · KHÓ', description: 'Bot dựng tiền tuyến, đưa hỗ trợ theo sau rồi phản công.' },
  command: { name: 'Ải 3 · Chỉ Huy · KHÓ+', description: 'Bot đổi quân để phá cụm, hạ mục tiêu bền hoặc ứng cứu căn cứ.' },
} as const);
export type BattleMode = keyof typeof BATTLE_MODES;
type Challenge = Exclude<BattleMode, 'solo'>;

type BotSlot = Readonly<{ kind: UnitKind; custom?: CompiledUnitProfile }>;
type BotLoadout = readonly [BotSlot, BotSlot, BotSlot, BotSlot, BotSlot];
const preset = (kind: UnitKind): BotSlot => Object.freeze({ kind });
function recruit(mainHand: string, appearanceId: AppearanceId, armor: string, accessory: string, shield = false): BotSlot {
  const custom = compileBuild({
    coreId: TEMP_R2A_CORE.id, appearanceId,
    equipment: { mainHand, armor, accessory,
      offHand: shield ? { kind: 'shield', shieldId: TEMP_R2A_SHIELD.id } : { kind: 'empty' } },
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
}

// Adapt legacy presets once, leaving their profiles and serialized battle traces unchanged.
const presetSupport = compileCombatBehavior({ kind: 'support_retreat', retreatSpeed: TEMP_R1D.retreatSpeed,
  kiteDistance: TEMP_R1D.kiteDistance, supportOffset: TEMP_R1D.supportOffset, nearbyMelee: TEMP_R1D.nearbyMelee });
const presetSplash = compileCombatBehavior({ kind: 'splash', ...TEMP_R1D.splash });
const behaviorOf = (unit: Pick<Unit, 'kind' | 'profile'>): CombatBehavior => unit.profile?.behavior
  ?? (unit.kind === 'spear' ? presetSupport : unit.kind === 'hammer' ? presetSplash : SINGLE_TARGET);
const isSupport = (unit: Unit) => behaviorOf(unit).kind === 'support_retreat';
function applyDamage(target: Unit, damage: number): void {
  const barrier = target.shieldHp ?? 0;
  if (target.profile && barrier > 0) {
    const damagePercent = 100 - TEMP_R2BAL1.shieldReductionPercent;
    // Only raw damage that fits after rounding up the barrier cost receives mitigation.
    const covered = Math.min(damage, Math.floor(barrier * 100 / damagePercent));
    const barrierCost = Math.ceil(covered * damagePercent / 100);
    target.shieldHp = barrier - barrierCost;
    damage -= covered;
    if (target.shieldHp === 0) target.speed = target.profile.speed + TEMP_R2BAL1.brokenShieldSpeedBonus;
  }
  target.hp = Math.max(0, target.hp - damage);
}

export class Battle {
  private selected: readonly UnitKind[] = DEFAULT_LOADOUT;
  get loadout(): readonly UnitKind[] { return this.selected; }
  // Private fields keep the legacy preset-only serialized golden traces unchanged.
  #customProfiles: readonly (CompiledUnitProfile | undefined)[] = Object.freeze(Array(5).fill(undefined));
  #mode: BattleMode = 'solo';
  #commanderBankDeadline?: number;
  get mode(): BattleMode { return this.#mode; }

  setMode(mode: string): boolean {
    if (this.phase !== 'ready' || !Object.hasOwn(BATTLE_MODES, mode)) return false;
    if (mode !== this.#mode) this.#commanderBankDeadline = undefined;
    this.#mode = mode as BattleMode;
    return true;
  }

  private validSlot(slot: number): boolean { return Number.isInteger(slot) && slot >= 0 && slot < 5; }

  getCustomProfile(slot: number): CompiledUnitProfile | undefined {
    return this.validSlot(slot) ? this.#customProfiles[slot] : undefined;
  }

  getSlotProfile(slot: number) {
    if (!this.validSlot(slot)) throw new RangeError('Expected a battle slot from 0 to 4');
    return this.#customProfiles[slot] ?? TEMP_R1D_UNITS[this.loadout[slot]];
  }

  getSideSlotKind(side: Side, slot: number): UnitKind {
    if (!this.validSlot(slot)) throw new RangeError('Expected a battle slot from 0 to 4');
    return side === 'enemy' && this.#mode !== 'solo' ? BOT_LOADOUTS[this.#mode][slot].kind : this.loadout[slot];
  }

  getSideCustomProfile(side: Side, slot: number): CompiledUnitProfile | undefined {
    return side === 'enemy' && this.#mode !== 'solo' ? BOT_LOADOUTS[this.#mode][slot]?.custom : this.getCustomProfile(slot);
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
  private botDecisionIn: number = TEMP_R1C.botDecisionSeconds;

  start(): void {
    this.phase = 'running';
    this.gold = { friendly: DEMO.initialGold, enemy: DEMO.initialGold };
    this.cooldowns = { friendly: DEFAULT_LOADOUT.map(() => 0), enemy: DEFAULT_LOADOUT.map(() => 0) };
    this.playerHp = DEMO.baseHp;
    this.enemyHp = DEMO.baseHp;
    this.elapsed = 0;
    this.hits = 0;
    this.units = [];
    this.nextId = 0;
    this.botDecisionIn = TEMP_R1C.botDecisionSeconds;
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
    for (const side of ['friendly', 'enemy'] as const) {
      this.gold[side] = Math.min(DEMO.maxGold, this.gold[side] + DEMO.goldPerSecond * dt);
      this.cooldowns[side] = this.cooldowns[side].map(cooldown => Math.max(0, cooldown - dt));
    }
    for (const unit of this.units) {
      if (unit.hp <= 0) continue;
      unit.attackIn -= dt;
      unit.flash = Math.max(0, unit.flash - dt);
    }
    // Move Spears first: pursuers must approach their new position, not stop at the old one.
    // Each group still uses one snapshot for both sides; allies may overlap, opponents may not cross.
    for (const support of [true, false]) {
      const moves = this.units.filter(unit => unit.hp > 0 && isSupport(unit) === support)
        .map(unit => ({ unit, x: this.nextX(unit, dt) }));
      for (const { unit, x } of moves) unit.x = x;
      this.assertBattleInvariant();
    }
    // Select every hit before applying damage: a same-tick lethal hit cannot cancel a reply.
    const attacks: { unit: Unit; target: Unit | undefined; splash: Unit[]; splashDamage: number }[] = [];
    for (const unit of [...this.units].sort((a, b) => a.id - b.id)) {
      if (unit.hp <= 0) continue;
      const { target, distance } = this.targetAhead(unit);
      if (distance > unit.attackRange + EPSILON) {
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
        unit.attackIn = unit.profile || unit.kind === 'axe' || unit.kind === 'hammer'
          ? unit.attackInterval : unit.attackIn + unit.attackInterval;
        unit.flash = 0.15;
        const behavior = behaviorOf(unit);
        const splash = behavior.kind === 'splash' && target ? this.units
          .filter(other => other !== target && other.side !== unit.side && other.hp > 0
            && Math.abs(other.x - target.x) <= behavior.radius + EPSILON)
          .sort((a, b) => Math.abs(a.x - target.x) - Math.abs(b.x - target.x) || a.id - b.id) : [];
        attacks.push({ unit, target, splash, splashDamage: behavior.kind === 'splash' ? behavior.damage : 0 });
      }
    }
    // Hits are simultaneous. Round once per target so attack IDs cannot change barrier spillover.
    const damageByTarget = new Map<Unit, number>();
    for (const { unit, target, splash, splashDamage } of attacks) {
      if (target) damageByTarget.set(target, (damageByTarget.get(target) ?? 0) + unit.damage);
      else if (unit.side === 'friendly') this.enemyHp = Math.max(0, this.enemyHp - unit.damage);
      else this.playerHp = Math.max(0, this.playerHp - unit.damage);
      for (const other of splash) damageByTarget.set(other, (damageByTarget.get(other) ?? 0) + splashDamage);
      if (unit.side === 'friendly') {
        this.hits += 1;
        const name = unit.profile?.name ?? TEMP_R1D_UNITS[unit.kind].name;
        this.event = target ? `${name} đánh trúng lính địch!` : `${name} đánh trúng căn cứ địch!`;
      } else this.event = target ? 'Đơn vị ta đang giao chiến.' : 'Căn cứ ta đang bị tấn công!';
    }
    for (const [target, damage] of damageByTarget) applyDamage(target, damage);
    this.assertBattleInvariant(); // Invalid state must never be resolved in either side's favor.
    if (this.enemyHp <= 0 || this.playerHp <= 0) {
      this.phase = this.enemyHp <= 0 ? 'won' : 'lost';
      this.event = this.phase === 'won' ? 'Thắng — căn cứ địch đã bị phá. Bấm Chơi lại để thử tiếp.' : 'Thua — căn cứ ta đã bị phá. Bấm Chơi lại để thử tiếp.';
    }
    this.units = this.units.filter(unit => unit.hp > 0);
    // Like Player input between frames, a paid Bot summon starts acting next step.
    this.botDecisionIn -= dt;
    if (this.phase === 'running' && this.botDecisionIn <= EPSILON) {
      this.botDecisionIn += TEMP_R1C.botDecisionSeconds;
      const choice = this.chooseBotSlot();
      if (choice && this.summon('enemy', choice.slot)) this.botChoice = { ...choice, at: this.elapsed };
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
      if (unit.side === 'friendly') friendlyFront = Math.max(friendlyFront, unit.x);
      else enemyFront = Math.min(enemyFront, unit.x);
    }
    if (friendlyFront > enemyFront + EPSILON) throw new Error('Battle invariant violated: opposing units crossed');
    if (this.playerHp <= 0 && this.enemyHp <= 0) throw new Error('Battle invariant violated: both bases destroyed');
  }

  private targetAhead(unit: Unit): { target: Unit | undefined; distance: number } {
    const direction = unit.side === 'friendly' ? 1 : -1;
    const baseX = unit.side === 'friendly' ? DEMO.enemyBaseX : DEMO.playerBaseX;
    const baseDistance = Math.max(0, (baseX - unit.x) * direction);
    let distance = baseDistance;
    let target: Unit | undefined;
    for (const other of this.units) {
      if (other.side === unit.side || other.hp <= 0) continue;
      const ahead = (other.x - unit.x) * direction;
      if (ahead < -EPSILON || ahead > baseDistance + EPSILON) continue;
      if (!target || ahead < distance - EPSILON || (Math.abs(ahead - distance) <= EPSILON && other.id < target.id)) {
        target = other;
        distance = Math.max(0, ahead);
      }
    }
    return { target, distance };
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
    const behavior = behaviorOf(unit);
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
    return unit.x + direction * Math.min(unit.speed * dt, Math.max(0, distance - unit.attackRange), Math.max(0, supportSpace));
  }

  private chooseBotSlot(): { slot: number; reason: string } | undefined {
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

    const choices = BOT_LOADOUTS[mode].flatMap(({ kind, custom }, slot) => {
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

  private spawn(side: Side, slot: number): void {
    const kind = this.getSideSlotKind(side, slot);
    const custom = this.getSideCustomProfile(side, slot);
    const profile = custom ?? TEMP_R1D_UNITS[kind];
    this.units.push({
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
    });
  }
}
