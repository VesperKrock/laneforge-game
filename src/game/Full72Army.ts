import { absoluteWard, combatHp, factionTechnique, factions, hasTechnique, periodicTechnique, rollTechnique, within } from './Full72Combat';
import type { ArmyBonus, Full72State, MinionKind } from './Full72Combat';
import type { Unit } from './Battle';

type Ensure = (unit: Unit) => Full72State;
const bonus = (attack = 0, speed = attack, tempo = 0, crit = 0, critDamage = 0): ArmyBonus =>
  ({ attack, speed, tempo, crit, critDamage });
const isOn = (age: number, start: number, period: number, duration: number) =>
  age >= start && (age - start) % period < duration;

export function updateArmyAuras(units: readonly Unit[], now: number, ensure: Ensure) {
  const fighters = units.filter(unit => unit.hp > 0);
  const sources = fighters.filter(unit => unit.r3?.cards.some(id => [7, 10, 13, 14, 15, 16, 17, 18, 43, 58, 68, 73].includes(id)));
  for (const unit of fighters) if (unit.r3?.aura) delete unit.r3.aura;
  if (!sources.length) return;
  for (const target of fighters) {
    const effects: ArmyBonus[] = [bonus()];
    let penalty = 0;
    const evil = factions(target).evil > 0;
    const gang = hasTechnique(target, 10) ? Math.min(4, fighters.filter(unit =>
      unit !== target && unit.side === target.side && hasTechnique(unit, 10)).length) : 0;
    if (gang) effects.push(bonus(gang * .06));
    for (const source of sources) {
      const ally = source.side === target.side;
      const nearby = within(source, target, 100), self = target === source;
      const age = now - source.r3!.bornAt;
      const frenzy = (source.r3!.frenzyUntil ?? 0) > now;
      if (ally && !self && within(source, target, 95) && hasTechnique(source, 7) && isOn(age, 2, 9, 4))
        effects.push(bonus(.15));
      if (self && hasTechnique(source, 68) && isOn(age, 2, 8, 3)) effects.push(bonus(.12));
      if (factionTechnique(source, 13)) {
        if (self) effects.push(bonus(frenzy ? .28 : .08, .08, frenzy ? .20 : 0));
        if (ally && !self && !evil && within(source, target, 76)) penalty = Math.max(penalty, .08);
      }
      if (ally && nearby && hasTechnique(source, 14)) effects.push(bonus(frenzy ? .18 : .09));
      if (factionTechnique(source, 15)) {
        if (self) effects.push(bonus(frenzy ? .38 : .18, .18));
        if (ally && !self && !evil && within(source, target, 76)) penalty = Math.max(penalty, .10);
      }
      if (nearby && factionTechnique(source, 16)) {
        if (ally && evil) {
          const count = Math.min(4, fighters.filter(other => other !== source && other.side === source.side
            && factions(other).evil > 0 && within(source, other, 100)).length);
          effects.push(bonus(.08 + .025 * count));
        } else if (!evil) penalty = Math.max(penalty, .10);
      }
      if (ally && nearby && factionTechnique(source, 17)) {
        const count = Math.min(5, fighters.filter(other => other !== source && other.side === source.side && within(source, other, 100)).length);
        effects.push(bonus(.07 + .02 * count));
      }
      if (ally && nearby && factionTechnique(source, 18)) effects.push(bonus(.08, .08, .08, .06, .12));
      if (!ally && evil && factions(source).hero > 0) penalty = Math.max(penalty, .08);
    }
    const combined = effects.reduce((a, b) => bonus(Math.max(a.attack, b.attack), Math.max(a.speed, b.speed),
      Math.max(a.tempo, b.tempo), Math.max(a.crit, b.crit), Math.max(a.critDamage, b.critDamage)));
    combined.attack -= penalty;
    if (Object.values(combined).some(value => value !== 0)) ensure(target).aura = combined;
  }
}

export function guardianFor(target: Unit, units: readonly Unit[]) {
  if (hasTechnique(target, 8)) return undefined;
  return units.filter(guardian => guardian.side === target.side && guardian.hp > 0 && (guardian.shieldHp ?? 0) > 0
    && hasTechnique(guardian, 8) && within(guardian, target, 60))
    .sort((a, b) => Math.abs(a.x - target.x) - Math.abs(b.x - target.x) || a.id - b.id)[0];
}

export function gainKillCredit(unit: Unit, target: Unit, now: number) {
  if (unit.hp <= 0) return;
  if (unit.side === target.side) {
    if (factionTechnique(unit, 15)) unit.r3!.frenzyUntil = now + 6;
    return;
  }
  if (factionTechnique(unit, 13) || hasTechnique(unit, 14)) unit.r3!.frenzyUntil = now + 4;
  if (hasTechnique(unit, 46)) unit.r3!.tribute = Math.min(6, (unit.r3!.tribute ?? 0) + 1);
}

export function tryRevive(target: Unit, living: readonly Unit[]) {
  if (target.r3?.revived || target.r3?.summonKind || !target.profile && !living.some(unit => factionTechnique(unit, 18))) return false;
  if (hasTechnique(target, 72) && !target.r3!.reviveAttempted) {
    target.r3!.reviveAttempted = true;
    if (rollTechnique(target, .20)) return true;
  }
  const saints = living.filter(saint => saint.side === target.side && saint.hp > 0 && factionTechnique(saint, 18)
    && !saint.r3!.saintReviveUsed && within(saint, target, 95))
    .sort((a, b) => Math.abs(a.x - target.x) - Math.abs(b.x - target.x) || a.id - b.id);
  for (const saint of saints) if (rollTechnique(saint, .05)) {
    saint.r3!.saintReviveUsed = true;
    return true;
  }
  return false;
}

type ArmyAction = {
  heal: (unit: Unit, amount: number) => void;
  spawn: (unit: Unit, kind: MinionKind) => void;
  cue: (unit: Unit, label: string) => void;
};
export function tickArmy(units: readonly Unit[], now: number, ensure: Ensure, action: ArmyAction) {
  const living = units.filter(unit => unit.hp > 0).sort((a, b) => a.id - b.id);
  // Resolve upkeep first, then settle simultaneous area pulses from the same living snapshot.
  const infernal = new Map<Unit, Unit[]>();
  for (const source of living) {
    const state = source.r3;
    if (!state || source.hp <= 0) continue;
    if (state.temporaryUntil !== undefined && now + 1e-7 >= state.temporaryUntil) state.temporaryHp = 0;
    if (state.expiresAt !== undefined && now + 1e-7 >= state.expiresAt) { source.hp = 0; continue; }
    if (periodicTechnique(source, 45, now, 1)) {
      source.hp = combatHp(Math.max(0, source.hp - 2));
      state.offerings = Math.min(8, (state.offerings ?? 0) + 1);
    }
    if (periodicTechnique(source, 59, now, 3)) source.hp = combatHp(Math.max(0, source.hp - 2));
    if (source.hp <= 0) continue;
  }
  for (const source of living) if (source.hp > 0 && periodicTechnique(source, 15, now, 2)) {
    for (const target of living) {
      if (target === source || target.hp <= 0 || !within(target, source, 76) || absoluteWard(target, now)) continue;
      const sources = infernal.get(target) ?? [];
      sources.push(source);
      infernal.set(target, sources);
    }
  }
  for (const [target, sources] of infernal) {
    target.hp = combatHp(Math.max(0, target.hp - 3 * sources.length));
    action.cue(target, 'Vùng ác ma');
  }
  for (const [target, sources] of infernal) if (target.hp === 0) gainKillCredit(sources[0], target, now);
  for (const source of living) {
    if (source.hp <= 0 || !source.r3) continue;
    if (periodicTechnique(source, 18, now, 3)) for (const ally of living) {
      if (ally !== source && ally.side === source.side && ally.hp > 0 && within(ally, source, 95)) action.heal(ally, 5);
    }
    if (periodicTechnique(source, 73, now, 3)) for (const ally of living) {
      if (ally === source || ally.side !== source.side || ally.hp <= 0 || factions(ally).evil || !within(ally, source, 95)) continue;
      const guarded = ensure(ally);
      guarded.temporaryHp = 8;
      guarded.temporaryUntil = now + 3;
      action.cue(ally, 'Hiệu triệu +8 HP ảo');
    }
    if (periodicTechnique(source, 74, now, 3)) for (const ally of living) {
      if (ally === source || ally.side !== source.side || ally.hp <= 0 || !factions(ally).evil || !within(ally, source, 95)) continue;
      const kind = rollTechnique(source, 1 / 3) ? 'tempo' : rollTechnique(source, .5) ? 'crit' : 'critDamage';
      ensure(ally).blessing = { until: now + 3, kind };
      action.cue(ally, 'Lời mời thuần phục');
    }
    for (const [id, period, kind] of [[5, 8, 'skeleton'], [6, 7, 'wolf']] as const) {
      if (periodicTechnique(source, id, now, period)) action.spawn(source, kind);
    }
  }
}
