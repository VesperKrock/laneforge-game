import { activeFactions, EVIL_CARDS, HERO_CARDS, TEMP_R3_FULL72 as tuning } from './Full72Cards';
import type { Unit } from './Battle';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const combatHp = (value: number) => Math.round(value * 100) / 100;
export const hasTechnique = (unit: Unit, stt: number) => unit.r3?.cards.includes(stt) ?? false;
type Poison = { next: number; ticks: number; sourceId: number };
export type ArmyBonus = { attack: number; speed: number; tempo: number; crit: number; critDamage: number };
export type MinionKind = 'skeleton' | 'wolf';
export type Full72State = {
  cards: readonly number[];
  seed: number;
  bornAt: number;
  nextCritical?: boolean;
  armorBrokenUntil?: number;
  magicBrokenUntil?: number;
  thrownAt?: number;
  blessedUntil?: number;
  aura?: ArmyBonus;
  blessing?: { until: number; kind: 'tempo' | 'crit' | 'critDamage' };
  pulses?: Partial<Record<number, number>>;
  frenzyUntil?: number;
  offerings?: number;
  tribute?: number;
  reviveAttempted?: boolean;
  revived?: boolean;
  saintReviveUsed?: boolean;
  summonKind?: MinionKind;
  summoner?: number;
  expiresAt?: number;
  mountHp?: number;
  mounted?: boolean;
  sharedMount?: boolean;
  temporaryHp?: number;
  temporaryUntil?: number;
  stunnedUntil?: number;
  stunProtectedUntil?: number;
  poison?: Poison[];
  shadowStep?: {
    hiddenUntil?: number;
    dash?: { targetId: number; finishesAt: number };
    flanked?: true;
    strikeUntil?: number;
  };
};
export const factions = (unit: Unit) => activeFactions(unit.r3?.cards ?? []);
export const factionTechnique = (unit: Unit, stt: number) => hasTechnique(unit, stt)
  && (HERO_CARDS.includes(stt) ? factions(unit).hero > 0 : EVIL_CARDS.includes(stt) ? factions(unit).evil > 0 : true);
export const broadStatusResistance = (unit: Unit) => factionTechnique(unit, 58) || factionTechnique(unit, 59) ? .15 : 0;
export const nonAttacking = (unit: Unit) => hasTechnique(unit, 7) || factionTechnique(unit, 18);
export const within = (a: Unit, b: Unit, radius: number) => Math.abs(a.x - b.x) <= radius + 1e-7;
export function periodicTechnique(unit: Unit, stt: number, now: number, period: number) {
  if (!factionTechnique(unit, stt)) return false;
  const state = unit.r3!;
  const timers = state.pulses ??= {};
  const due = timers[stt] ?? state.bornAt + period;
  if (now + 1e-7 < due) return false;
  timers[stt] = due + period;
  return true;
}

export function rollTechnique(unit: Unit, chance: number): boolean {
  if (chance <= 0) return false;
  if (chance >= 1) return true;
  const state = unit.r3!;
  let seed = state.seed;
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  state.seed = seed >>> 0;
  return state.seed % 10_000 < chance * 10_000;
}

export function full72Stats(unit: Unit, now: number) {
  const armor = unit.profile?.build.equipment.armor;
  const armorWeight = armor === 'heavy_armor' ? 34 : armor === 'chain_armor' ? 22 : armor === 'light_armor' ? 10 : 0;
  const defense = armor === 'heavy_armor' ? 10 : armor === 'chain_armor' ? 6 : armor === 'light_armor' ? 3 : 0;
  const dense = hasTechnique(unit, 32), refined = hasTechnique(unit, 33), shell = hasTechnique(unit, 56);
  const rage = hasTechnique(unit, 2) ? clamp(1 - unit.hp / unit.maxHp, 0, 1) : 0;
  const reckless = hasTechnique(unit, 3) ? clamp((112 - unit.maxHp) / 72, .2, 1) : 0;
  const sword = hasTechnique(unit, 9), blood = hasTechnique(unit, 42), chain = hasTechnique(unit, 38);
  const sacred = factionTechnique(unit, 43), dark = factionTechnique(unit, 44);
  const blessedArmor = factionTechnique(unit, 58) || factionTechnique(unit, 59);
  const darkArmor = factionTechnique(unit, 59);
  const favor = factions(unit);
  const sacredPower = sacred ? (favor.hero >= 2 ? 1.5 : 1) : 0;
  const darkPower = dark ? (favor.evil >= 2 ? 1.5 : 1) : 0;
  const aura = unit.r3?.aura;
  const stackAttack = (unit.r3?.offerings ?? 0) * .04 + (unit.r3?.tribute ?? 0) * .06;
  const stackSpeed = ((unit.r3?.offerings ?? 0) + (unit.r3?.tribute ?? 0)) * .04;
  const blessing = unit.r3?.blessing && unit.r3.blessing.until > now ? unit.r3.blessing.kind : undefined;
  const load = Math.max(0, (armorWeight - (blessedArmor ? 8 : 0)) * (shell ? 2 : 1) + (unit.shieldHp ? 18 : 0)
    + (dense ? 18 : 0) - (refined ? 12 : 0));
  const blessed = (unit.r3?.blessedUntil ?? 0) > now ? 1.12 : 1;
  const bare = droppedWeapon(unit, now);
  const reach = hasTechnique(unit, 4) ? 104 : hasTechnique(unit, 39) ? Math.max(96, unit.attackRange) : unit.attackRange;
  return {
    defense: clamp(defense + (shell ? 18 : 0) + sacredPower * 7 + (blessedArmor ? 12 : 0)
      - ((unit.r3?.armorBrokenUntil ?? 0) > now ? 18 : 0), -18, tuning.defenseCap),
    magicDefense: clamp(defense * .8 + sacredPower * 9 + (blessedArmor ? 14 : 0)
      - ((unit.r3?.magicBrokenUntil ?? 0) > now ? 20 : 0), -20, tuning.defenseCap),
    speedMultiplier: blessed * clamp(1 - Math.max(0, load - 42) / 200 + stackSpeed + (aura?.speed ?? 0)
      + sacredPower * .08 + (unit.r3?.mounted ? .18 : 0), .65, 1.85),
    attackMultiplier: (1 + reckless * .28) * (sword ? tuning.assaultSpeed : 1) * (refined ? 1.15 : 1)
      * Math.min(1.6, 1 + darkPower * .12 + (aura?.tempo ?? 0) + (blessing === 'tempo' ? .15 : 0)),
    range: bare ? 24 : reckless ? Math.max(18, reach * .1) : reach,
    attack: bare ? 5 : combatHp((unit.damage + (dense ? 2 : 0) + (refined ? 1 : 0)) * blessed
      * clamp(1 + stackAttack + sacredPower * .10 + darkPower * .08 + (darkArmor ? .08 : 0) + (aura?.attack ?? 0), .65, 1.9)),
    crit: clamp(rage * .35 + reckless * .22 + (sword ? .2 : 0) + (dense ? .15 : 0) + (refined ? .16 : 0)
      + (blood ? .2 : 0) + (chain ? .12 + (unit.r3?.nextCritical ? .28 : 0) : 0)
      + darkPower * .13 + (darkArmor ? .10 : 0) + (aura?.crit ?? 0) + (blessing === 'crit' ? .15 : 0), 0, tuning.criticalCap),
    critDamage: Math.max(1.1, tuning.critBase + rage * .5 + reckless * .25
      + (sword ? .25 : 0) + (dense ? .3 : 0) - (refined ? .2 : 0) + (blood ? .3 : 0)
      + darkPower * .25 + (darkArmor ? .15 : 0) + (aura?.critDamage ?? 0) + (blessing === 'critDamage' ? .3 : 0)),
    antiCrit: shell ? .18 : 0,
    dodge: hasTechnique(unit, 69) ? Math.min(tuning.dodgeCap, load > 42 ? .05 : load <= 16 ? .14 : .10) : 0,
  };
}

export const droppedWeapon = (unit: Unit, now: number): boolean =>
  unit.r3?.thrownAt !== undefined && (!hasTechnique(unit, 26) || now < unit.r3.thrownAt + 2.5 - 1e-7);
export const throwingWeapon = (unit: Unit): boolean => hasTechnique(unit, 4) || unit.profile?.weaponId === 'javelin';

export function cleanseTechnique(unit: Unit) {
  delete unit.rootedUntil;
  delete unit.frozenUntil;
  delete unit.paralyzedUntil;
  delete unit.cursedUntil;
  delete unit.burn;
  if (!unit.r3) return;
  delete unit.r3.stunnedUntil;
  delete unit.r3.armorBrokenUntil;
  delete unit.r3.magicBrokenUntil;
  delete unit.r3.poison;
}

export const needsCleanse = (unit: Unit, now: number) =>
  [unit.rootedUntil, unit.frozenUntil, unit.paralyzedUntil, unit.cursedUntil, unit.r3?.stunnedUntil,
    unit.r3?.armorBrokenUntil, unit.r3?.magicBrokenUntil].some(until => (until ?? 0) > now)
  || Boolean(unit.burn?.length || unit.r3?.poison?.length);

export function absoluteWard(unit: Unit, now: number) {
  if (!hasTechnique(unit, 75)) return false;
  const since = now - unit.r3!.bornAt - tuning.invulnerableDelay;
  return since >= 0 && since % tuning.invulnerableCycle < tuning.invulnerableTime;
}

function controlResistance(unit: Unit, armorCard: number, accessoryCard: number) {
  return Math.min(.8, (hasTechnique(unit, armorCard) ? tuning.controlArmor : 0)
    + (hasTechnique(unit, accessoryCard) ? tuning.controlAccessory : 0) + broadStatusResistance(unit));
}

export function physicalTechniqueDamage(raw: number, target: Unit, now: number) {
  return combatHp(raw * (1 - full72Stats(target, now).defense / 100));
}
export const magicTechniqueDamage = (raw: number, magicDefense: number) => combatHp(raw * (1 - magicDefense / 100));

export function buildMainStrike(unit: Unit, target: Unit, now: number, rawOverride?: number, magic = false) {
  const offense = full72Stats(unit, now), defense = full72Stats(target, now);
  const dodged = rollTechnique(target, defense.dodge);
  const critical = !dodged && rollTechnique(unit, Math.max(0, offense.crit - defense.antiCrit));
  if (hasTechnique(unit, 38)) unit.r3!.nextCritical = critical;
  const damage = rawOverride ?? offense.attack;
  const raw = dodged ? 0 : critical ? combatHp(damage * offense.critDamage) : damage;
  const trueShare = magic ? 0 : (hasTechnique(unit, 37) ? tuning.trueShare : 0) + (hasTechnique(unit, 42) ? tuning.sacrificeTrueShare : 0);
  const trueDamage = combatHp(raw * trueShare);
  return { dodged, critical, trueDamage, physical: magic ? magicTechniqueDamage(raw, defense.magicDefense)
    : physicalTechniqueDamage(raw - trueDamage, target, now) };
}

export function applyTechniqueStatus(unit: Unit, target: Unit, critical: boolean, now: number, ensure: (target: Unit) => Full72State) {
  let displacement = 0;
  if (hasTechnique(unit, 25) && rollTechnique(unit, 1 - broadStatusResistance(target))) {
    const state = ensure(target);
    (state.poison ??= []).push({ next: now + 1, ticks: tuning.poisonTicks, sourceId: unit.id });
  }
  if (hasTechnique(unit, 27) && rollTechnique(unit, (critical ? 1 : .30) * (1 - controlResistance(target, 53, 65)))) displacement = tuning.pushDistance;
  if (hasTechnique(unit, 28) && (target.r3?.stunProtectedUntil ?? 0) <= now
    && rollTechnique(unit, (critical ? 1 : .25) * (1 - controlResistance(target, 54, 66)))) {
    const state = ensure(target);
    state.stunnedUntil = now + tuning.stunSeconds;
    state.stunProtectedUntil = state.stunnedUntil + tuning.stunGrace;
  }
  if (hasTechnique(unit, 29) && rollTechnique(unit, (critical ? 1 : .30) * (1 - broadStatusResistance(target))))
    ensure(target).armorBrokenUntil = now + tuning.armorBreakDuration;
  if (hasTechnique(unit, 31) && rollTechnique(unit, .35 * (1 - broadStatusResistance(target)))) ensure(target).magicBrokenUntil = now + 3;
  return displacement;
}

export function tickPoison(unit: Unit, now: number) {
  if (!unit.r3?.poison || unit.hp <= 0) return 0;
  let damage = 0;
  for (const stack of unit.r3.poison) if (stack.ticks && stack.next <= now + 1e-7) {
    stack.next++;
    stack.ticks--;
    damage += tuning.poisonDamage;
  }
  unit.r3.poison = unit.r3.poison.filter(stack => stack.ticks > 0);
  return absoluteWard(unit, now) ? 0 : combatHp(Math.min(unit.hp, damage));
}
