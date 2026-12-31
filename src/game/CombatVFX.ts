import type Phaser from 'phaser';
import type { Battle, CardEffect, Unit } from './Battle';
import { absoluteWard, factionTechnique, factions, hasTechnique } from './Full72Combat';
import { TEMP_R3A } from './UnitBuild';
import type { Element } from './UnitBuild';

const EPSILON = 1e-7;
const TRAIL_TIME = .42;
const PULSE_TIME = .24;
const SHATTER_TIME = .28;
const MAX_GHOSTS = 24;
const MOBILE_GHOSTS = 12;
const WARM = 0xff9d48, EMBER = 0xee562f, GOLD = 0xffedaa;
const FROST = 0x7ee6eb, SILVER = 0xe0fff7;
const TOXIN = 0xb8dd57, MOSS = 0x587936;
const VIOLET = 0xb5a0dd, SMOKE = 0x635086;
const ELECTRIC = 0xf4cc77, CURSE = 0xbf88ca, ROOT = 0xb4ad7f;
const BARRIER = 0xa7d9f7, WARD = 0xffe8ac;
const SPELL_ORDER: readonly Element[] = ['fire', 'ice', 'electric', 'light', 'dark'];
const SPELL_COLORS = { fire: WARM, ice: FROST, electric: ELECTRIC, light: GOLD, dark: CURSE };
const HEAL_COLORS = { 'light-heal': 0xffefab, 'immediate-heal': 0xc2ffe4, regeneration: 0x91e4c2, lifesteal: 0xd9edba };
const auraColors = new WeakMap<readonly number[], number>();
export const HUD_STATUSES = ['freeze', 'burn', 'poison', 'hidden', 'stun', 'paralysis', 'root', 'curse', 'ward'] as const;
type HudStatus = typeof HUD_STATUSES[number] | 'more';

export type GhostPose = Readonly<{ texture: string; x: number; y: number; scaleX: number; scaleY: number }>;
type G = Phaser.GameObjects.Graphics;
type Status = ReturnType<typeof combatVfxStatus>;
type Trail = { from: number; to: number; at: number; pose?: GhostPose };
type Pulse = 'fireHit' | 'burnTick' | 'poisonTick' | 'thaw' | 'strike' | 'surge' | 'crit' | 'resist' | 'revive'
  | 'push' | 'heal' | 'shieldHit' | 'wardHit' | 'spellSplash' | 'ice' | 'electric' | 'light' | 'dark';
type Track = {
  unit: Readonly<Unit>; frame: number; x: number; revived: boolean; status: Status;
  pulse: Partial<Record<Pulse, number>>; pose?: GhostPose; trail?: Trail; heal?: keyof typeof HEAL_COLORS;
};

function live(until: number | undefined, elapsed: number) {
  return until !== undefined && elapsed + EPSILON < until;
}

// Only legacy technique cues need string adaptation. Typed effects stay typed.
export function legacyVfxCue(label: string): Pulse | undefined {
  if (label.startsWith('Độc −')) return 'poisonTick';
  switch (label) {
    case 'Đột kích': return 'strike';
    case 'Chí mạng': return 'crit';
    case 'Hồi sinh': return 'revive';
    case 'Đẩy lùi': return 'push';
  }
}

function effectPulse(effect: CardEffect): Pulse | undefined {
  switch (effect.kind) {
    case 'burn': return effect.amount > 0 ? 'burnTick' : undefined;
    case 'elemental-hit': return effect.amount > 0 ? effect.element === 'fire' ? 'fireHit' : effect.element : undefined;
    case 'paralysis': return 'surge';
    case 'resistance': return effect.prevented || effect.amount > 0 ? 'resist' : undefined;
    case 'light-heal': case 'immediate-heal': case 'regeneration': case 'lifesteal':
      return effect.amount > 0 ? 'heal' : undefined;
    case 'technique': return legacyVfxCue(effect.label);
  }
}

export function projectileElements(cards: Battle['visualProjectiles'][number]['cards']) {
  let mask = 0;
  for (const card of cards) if (card.kind === 'enchant') mask |= 1 << SPELL_ORDER.indexOf(card.definition.element);
  return mask;
}

export function combatVfxStatus(unit: Readonly<Unit>, elapsed: number) {
  const state = unit.r3;
  const shadow = unit.r3?.shadowStep;
  const alive = unit.hp > 0;
  let burn = 0, poison = 0;
  if (alive && unit.burn) for (const stack of unit.burn) if (live(stack.until, elapsed)) burn++;
  if (alive && state?.poison) for (const stack of state.poison) if (stack.ticks > 0) poison++;
  const hidden = alive && live(shadow?.hiddenUntil, elapsed);
  const aura = state?.aura;
  const age = elapsed - (state?.bornAt ?? elapsed);
  const source = alive && Boolean(state?.cards.length) && (
    (hasTechnique(unit, 7) && age >= 2 && (age - 2) % 9 < 4)
    || (hasTechnique(unit, 68) && age >= 2 && (age - 2) % 8 < 3)
    || hasTechnique(unit, 14) || factionTechnique(unit, 16) || factionTechnique(unit, 17) || factionTechnique(unit, 18)
    || (state?.pulses?.[73] ?? 0) > elapsed && factionTechnique(unit, 73)
    || (state?.pulses?.[74] ?? 0) > elapsed && factionTechnique(unit, 74));
  return { burn, poison, freeze: alive && live(unit.frozenUntil, elapsed), hidden, dashing: hidden && Boolean(shadow?.dash),
    paralysis: alive && live(unit.paralyzedUntil, elapsed), stun: alive && live(state?.stunnedUntil, elapsed),
    root: alive && live(unit.rootedUntil, elapsed), curse: alive && live(unit.cursedUntil, elapsed),
    shield: alive ? unit.shieldHp ?? 0 : 0, wardHp: alive ? state?.temporaryHp ?? 0 : 0, ward: alive && absoluteWard(unit, elapsed),
    armorBreak: alive && live(state?.armorBrokenUntil, elapsed), magicBreak: alive && live(state?.magicBrokenUntil, elapsed),
    source, buff: alive && (live(state?.blessing?.until, elapsed) || live(state?.blessedUntil, elapsed)
      || Boolean(aura && (aura.attack > 0 || aura.speed > 0 || aura.tempo > 0 || aura.crit > 0 || aura.critDamage > 0))) };
}

const visibleStatus = (s: Status) => s.burn || s.poison || s.freeze || s.hidden || s.paralysis || s.stun || s.root
  || s.curse || s.shield || s.wardHp || s.ward || s.armorBreak || s.magicBreak || s.source || s.buff;
const clamp01 = (value: number) => Math.max(0, Math.min(value, 1));

function flame(g: G, x: number, y: number, scale: number, lean: number, alpha: number) {
  g.fillStyle(EMBER, .78 * alpha).beginPath().moveTo(x - 3 * scale, y + 3 * scale)
    .lineTo(x - 4 * scale, y).lineTo(x - 2 * scale, y - 4 * scale)
    .lineTo(x + lean * scale, y - 8 * scale).lineTo(x + (lean + 1) * scale, y - 3 * scale)
    .lineTo(x + 4 * scale, y - 1 * scale).lineTo(x + 3 * scale, y + 3 * scale).closePath().fillPath();
  g.fillStyle(WARM, .96 * alpha).fillTriangle(x - 2 * scale, y + 2 * scale,
    x + scale, y - 5 * scale, x + 3 * scale, y + 2 * scale);
  g.fillStyle(GOLD, .9 * alpha).fillTriangle(x - scale, y + 2 * scale, x + scale, y - scale, x + 2 * scale, y + 2 * scale);
}

function shard(g: G, x: number, y: number, scale: number, tilt: number, alpha: number) {
  g.fillStyle(0x318ca1, .82 * alpha).fillTriangle(x - 3 * scale, y + scale, x + tilt * scale, y - 7 * scale, x + 3 * scale, y + scale);
  g.fillStyle(FROST, .9 * alpha).fillTriangle(x, y + scale, x + tilt * scale, y - 7 * scale, x + 3 * scale, y + scale);
  g.lineStyle(1, SILVER, .86 * alpha).lineBetween(x, y, x + tilt * scale, y - 7 * scale);
}

function bubble(g: G, x: number, y: number, size: number, alpha: number) {
  g.fillStyle(MOSS, .74 * alpha).fillCircle(x, y, size);
  g.lineStyle(1, TOXIN, .81 * alpha).strokeCircle(x, y, size);
  g.fillStyle(0xecf79b, alpha).fillCircle(x - size * .32, y - size * .35, Math.max(.58, size * .25));
}

function lozenge(g: G, x: number, y: number, size: number, color: number, alpha: number) {
  g.fillStyle(color, alpha).fillTriangle(x - size, y, x, y - size * 1.35, x + size, y)
    .fillTriangle(x - size, y, x + size, y, x, y + size * 1.35);
}

function auraInk(unit: Readonly<Unit>) {
  const cards = unit.r3?.cards;
  if (!cards?.length) return 0x8ad4ba;
  const previous = auraColors.get(cards);
  if (previous !== undefined) return previous;
  const faction = factions(unit);
  const color = faction.hero ? 0xe2c38c : faction.evil ? 0xc19ab2 : 0x8ad4ba;
  auraColors.set(cards, color);
  return color;
}

/** Presentation only. Units and batches are observed, never written. */
export class CombatVFX {
  private readonly ink: G;
  private readonly ghosts: Phaser.GameObjects.Image[] = [];
  private readonly tracks = new Map<number, Track>();
  private seen?: Battle['cardEffects'];
  private elapsed = 0;
  private frame = 0;
  private used = 0;
  private left = 0;
  private right = 0;
  private reduced = false;
  private compact = false;
  private dense = false;
  private splashes?: Battle['spellSplashes'];
  private readonly waves = new Map<number, { x: number; time: number }>();
  private impacts = 0;
  private readonly auraBands = { friendly: new Set<number>(), enemy: new Set<number>() };
  private readonly revivedInBatch = new Set<number>();

  constructor(private readonly scene: Phaser.Scene) {
    this.ink = scene.add.graphics().setDepth(1);
  }

  begin(units: readonly Readonly<Unit>[], batch: Battle['cardEffects'], elapsed: number,
    left: number, right: number, reduced: boolean, mobile: boolean, overview = false, splashes?: Battle['spellSplashes']) {
    if (this.seen?.round !== batch.round || elapsed + EPSILON < this.elapsed) this.reset();
    this.elapsed = elapsed;
    this.frame++;
    this.used = 0;
    this.left = left - 55;
    this.right = right + 55;
    this.reduced = reduced;
    this.dense = units.length >= 12;
    this.compact = mobile || this.dense || overview;
    this.impacts = this.dense ? 8 : this.compact ? 12 : 24;
    this.auraBands.friendly.clear();
    this.auraBands.enemy.clear();
    this.revivedInBatch.clear();
    this.ink.clear();

    for (const unit of units) {
      const existing = this.tracks.get(unit.id);
      if (unit.hp <= 0) continue;
      const shadow = unit.r3?.shadowStep;
      if (!existing && !unit.burn && !unit.r3 && !unit.shieldHp && unit.frozenUntil === undefined
        && unit.paralyzedUntil === undefined && unit.rootedUntil === undefined && unit.cursedUntil === undefined) continue;
      const status = combatVfxStatus(unit, elapsed);
      if (!existing && !visibleStatus(status)) continue;
      const revived = Boolean(unit.r3?.revived);
      const sameLife = existing?.unit === unit && existing.revived === revived;
      const track: Track = sameLife ? existing
        : { unit, x: unit.x, frame: this.frame, status, revived, pulse: {} };
      if (sameLife && track.status.shield > status.shield) track.pulse.shieldHit = elapsed;
      if (sameLife && track.status.wardHp > status.wardHp && live(unit.r3?.temporaryUntil, elapsed)) track.pulse.wardHit = elapsed;
      if (track.status.freeze && !status.freeze) track.pulse.thaw = elapsed;
      if (track.status.dashing && !status.dashing && shadow?.flanked && Math.abs(track.x - unit.x) > EPSILON) {
        track.trail = { from: track.x, to: unit.x, at: elapsed, pose: track.pose };
      }
      if (track.trail && elapsed - track.trail.at >= TRAIL_TIME) delete track.trail;
      for (const key in track.pulse) {
        const pulse = key as Pulse;
        if (elapsed - track.pulse[pulse]! >= (pulse === 'thaw' || pulse === 'revive' ? SHATTER_TIME : PULSE_TIME)) delete track.pulse[pulse];
      }
      track.status = status;
      track.x = unit.x;
      track.frame = this.frame;
      this.tracks.set(unit.id, track);
    }
    if (batch !== this.seen && batch.time <= elapsed + EPSILON && elapsed - batch.time < PULSE_TIME) {
      for (const effect of batch.events) {
        if (effect.kind === 'technique' && legacyVfxCue(effect.label) === 'revive') this.revivedInBatch.add(effect.unitId);
      }
      for (const effect of batch.events) {
        if (effect.kind === 'shockwave' && effect.secondaryCount > 0 && this.waves.size < 12)
          this.waves.set(effect.targetId, { x: effect.x, time: batch.time });
        const kind = effectPulse(effect);
        if (!kind || kind !== 'revive' && this.revivedInBatch.has(effect.unitId)) continue;
        const track = this.trackFor(units, effect.unitId);
        if (!track || kind === 'revive' && !track.revived) continue;
        if (effect.kind in HEAL_COLORS && track.pulse.heal !== batch.time) track.heal = effect.kind as keyof typeof HEAL_COLORS;
        track.pulse[kind] = batch.time;
      }
    }
    if (splashes?.length && splashes !== this.splashes) for (const { unitId } of splashes) {
      if (this.revivedInBatch.has(unitId)) continue;
      const track = this.trackFor(units, unitId);
      if (track) track.pulse.spellSplash = elapsed;
    }
    // Battle can fill an empty list on a later step. Remember it only after consuming a hit.
    this.splashes = splashes?.length ? splashes : undefined;
    for (const [id, wave] of this.waves) if (elapsed - wave.time >= PULSE_TIME) this.waves.delete(id);
    this.seen = batch;
    for (const [id, track] of this.tracks) {
      if (track.frame !== this.frame || (!visibleStatus(track.status) && !track.trail && !Object.keys(track.pulse).length)) this.tracks.delete(id);
    }
  }

  private trackFor(units: readonly Readonly<Unit>[], id: number) {
    const track = this.tracks.get(id);
    if (track?.frame === this.frame) return track;
    const unit = units.find(candidate => candidate.id === id && candidate.hp > 0);
    if (!unit) return;
    const next: Track = { unit, frame: this.frame, status: combatVfxStatus(unit, this.elapsed),
      x: unit.x, revived: Boolean(unit.r3?.revived), pulse: {} };
    this.tracks.set(id, next);
    return next;
  }

  actorAlpha(id: number) { return this.tracks.get(id)?.status.hidden ? .78 : 1; }
  needsPose(id: number) { return this.tracks.get(id)?.status.dashing ?? false; }
  rememberPose(id: number, pose: GhostPose) { this.tracks.get(id)!.pose = pose; }
  has(id: number) { return this.tracks.has(id); }

  hudStatusMask(id: number) {
    const status = this.tracks.get(id)?.status;
    return status ? HUD_STATUSES.reduce((mask, key, index) => status[key] ? mask | 1 << index : mask, 0) : 0;
  }

  hudGlyph(g: G, kind: HudStatus, x: number, y: number, pixel: number) {
    const colors = { freeze: SILVER, burn: WARM, poison: TOXIN, hidden: VIOLET, stun: GOLD,
      paralysis: ELECTRIC, root: ROOT, curse: CURSE, ward: WARD, more: 0xb7c7c4 };
    g.fillStyle(0x14282d).fillRoundedRect(x - 6 * pixel, y - 6 * pixel, 12 * pixel, 12 * pixel, 2 * pixel);
    g.lineStyle(1.35 * pixel, colors[kind]);
    g.fillStyle(colors[kind]);
    const line = (a: number, b: number, c: number, d: number) => g.lineBetween(x + a * pixel, y + b * pixel, x + c * pixel, y + d * pixel);
    switch (kind) {
      case 'freeze': line(-4, 0, 4, 0); line(-2, -3.5, 2, 3.5); line(-2, 3.5, 2, -3.5); break;
      case 'burn': flame(g, x, y + 1.2 * pixel, .62 * pixel, 1.3, 1); break;
      case 'poison': g.strokeCircle(x, y, 3.1 * pixel).fillCircle(x - pixel, y - pixel, .8 * pixel); break;
      case 'hidden':
        g.fillCircle(x, y, 3.6 * pixel).fillStyle(0x14282d).fillCircle(x + 1.8 * pixel, y - 1.6 * pixel, 2.9 * pixel); break;
      case 'stun': line(0, -4, 0, 4); line(-4, 0, 4, 0); lozenge(g, x, y, 2.2 * pixel, GOLD, 1); break;
      case 'paralysis': line(1, -4, -2, 0); line(-2, 0, 2, 0); line(2, 0, -1, 4); break;
      case 'root': line(0, -4, 0, 3); line(-4, 0, 0, 3); line(0, 3, 4, 0); break;
      case 'curse': line(-4, -2, 0, 3); line(0, 3, 4, -2); line(-2, -3, 0, 0); line(0, 0, 2, -3); break;
      case 'ward': lozenge(g, x, y, 3 * pixel, WARD, 1); break;
      case 'more': line(-3, 0, 3, 0); line(0, -3, 0, 3); break;
    }
  }

  feet(g: G, unit: Readonly<Unit>, y: number) {
    const track = this.tracks.get(unit.id);
    if (!track || unit.x < this.left || unit.x > this.right) return;
    const { x } = unit, { burn, freeze, poison, hidden, dashing } = track.status;
    const { root, ward, wardHp, source, buff } = track.status;
    if (hidden) {
      g.fillStyle(0x392a54, .55).fillEllipse(x, y + 1, dashing ? 38 : 30, 8);
      g.lineStyle(1.2, SMOKE, .75).lineBetween(x - 15, y + 3, x - 5, y + 4).lineBetween(x + 5, y + 4, x + 15, y + 3);
    }
    if (freeze && !this.dense) {
      g.lineStyle(1, FROST, .69).lineBetween(x - 13, y + 1, x - 5, y + 4).lineBetween(x + 4, y + 4, x + 13, y + 1);
      g.lineStyle(1, SILVER, .5).lineBetween(x - 5, y + 4, x - 1, y + 3).lineBetween(x + 4, y + 4, x + 1, y + 2);
    }
    const back = unit.side === 'friendly' ? -1 : 1;
    if (burn) g.lineStyle(1.2, WARM, .66).lineBetween(x + back * 15, y - 1, x + back * 11, y + 2);
    if (poison) g.lineStyle(1.2, TOXIN, .65).lineBetween(x - back * 15, y - 1, x - back * 10, y + 2);
    if (source) {
      const band = Math.floor(x / 25), bands = this.auraBands[unit.side], color = auraInk(unit);
      if (this.dense && bands.has(band)) lozenge(g, x, y + 7, 1.6, color, .75);
      else {
        if (this.dense) bands.add(band);
        const radius = this.dense ? 11 : 19;
        g.lineStyle(1.2, color, .65).beginPath().moveTo(x - radius, y + 4)
          .lineTo(x - radius * .63, y + 8).lineTo(x + radius * .63, y + 8).lineTo(x + radius, y + 4).strokePath();
      }
    } else if (buff) lozenge(g, x + back * 10, y + 7, 1.8, auraInk(unit), .86);
    if (wardHp) {
      g.lineStyle(1.25, ELECTRIC, .78).lineBetween(x - 12, y - 4, x - 5, y - 5).lineBetween(x + 5, y - 5, x + 12, y - 4);
    }
    if (root) {
      g.lineStyle(1.4, ROOT, .95).beginPath().moveTo(x - 13, y - 3).lineTo(x - 8, y + 3).lineTo(x, y + 5)
        .lineTo(x + 8, y + 3).lineTo(x + 13, y - 3).strokePath();
      g.fillStyle(0xd6ce9b, .82).fillRect(x - 7, y + 1, 3, 3).fillRect(x + 4, y + 1, 3, 3);
    }
    if (ward) {
      lozenge(g, x, y + 5, 3.2, WARD, .92);
      g.lineStyle(1, WARD, .64).lineBetween(x - 8, y + 5, x - 5, y + 5).lineBetween(x + 5, y + 5, x + 8, y + 5);
    }
    if (track.trail && !this.reduced) this.paintTrail(g, track.trail, y);
  }

  body(unit: Readonly<Unit>, x: number, shoulder: number, feet: number, shieldX = x, shieldY = shoulder + 12, head = feet - 41) {
    const track = this.tracks.get(unit.id);
    if (!track || unit.x < this.left || unit.x > this.right) return;
    const { burn, poison, freeze, hidden, dashing } = track.status;
    const g = this.ink, back = unit.side === 'friendly' ? -1 : 1;
    const drift = this.reduced ? 0 : this.elapsed + unit.id * .173;
    const breathe = this.reduced ? 0 : Math.sin(drift * 7);
    const low = feet - 8;
    if (burn) {
      const force = 1 + Math.min(3, burn - 1) * .065;
      flame(g, x + back * 16, low - 1.8 * breathe, 1.09 * force, back * .7, .93);
      if (!this.reduced && !this.dense) flame(g, x + back * 16, shoulder + 1 + breathe * 1.6, .87 * force, back, freeze ? .72 : .92);
      if (!this.compact && !this.reduced) {
        const rise = (drift * 1.22) % 1;
        g.fillStyle(GOLD, .7 * (1 - rise)).fillRect(x + back * (18 + rise * 3), shoulder + 1 - 12 * rise, 1.5, 1.5);
      }
    }
    if (freeze) {
      shard(g, x - back * 17, shoulder + 3, 1.16, -back * 2, .96);
      if (!this.dense) shard(g, x + back * 13, feet - 1, .91, back * 1.5, .9);
      if (!this.compact && !this.reduced)
        g.fillStyle(FROST, .34 - .11 * breathe).fillEllipse(x - back * 14, shoulder + 10 + breathe * 2, 6, 2);
    }
    if (poison) {
      const rise = this.reduced ? .45 : (drift * .96) % 1;
      const side = freeze ? 19 : 16;
      bubble(g, x - back * side, low - 5 * rise, 2.85 + Math.min(3, poison - 1) * .18, .94);
      if (!this.reduced && !this.dense) bubble(g, x - back * (side + 4), low - 12 * rise, 2.05, .56 + .38 * (1 - rise));
      if (!this.compact && !this.reduced) g.fillStyle(TOXIN, .65).fillRect(x - back * (side + 6), low + 1, 1.35, 1.35);
    }
    if (hidden) {
      const tail = dashing ? 13 : 8;
      g.lineStyle(1.55, VIOLET, dashing ? .79 : .53).lineBetween(x + back * 11, shoulder + 8 + breathe,
        x + back * (13 + tail), shoulder + 13 - breathe);
      if (!this.reduced) g.lineStyle(1.2, SMOKE, .72).lineBetween(x + back * 14, shoulder + 14, x + back * (16 + tail), shoulder + 17);
    }
    const pulse = (kind: Pulse, duration = PULSE_TIME) => {
      const at = track.pulse[kind];
      return at === undefined ? 0 : clamp01(1 - (this.elapsed - at) / duration);
    };
    const arc = (color: number, power: number, px: number, py: number, direction: number) => {
      if (power <= 0) return;
      const reach = this.reduced ? 5 : 5 + (1 - power) * 6;
      g.lineStyle(1.5, color, power * .78).lineBetween(px, py, px + direction * reach, py - reach * .55);
      if (!this.reduced) g.fillStyle(color, power * .68).fillRect(px + direction * (reach + 2), py - reach, 1.6, 1.6);
    };
    arc(GOLD, Math.max(pulse('burnTick'), pulse('fireHit') * .74), x + back * 12, shoulder + 5, back);
    arc(TOXIN, pulse('poisonTick'), x - back * 15, low - 2, -back);
    const thaw = pulse('thaw', SHATTER_TIME);
    if (thaw > 0) {
      const scatter = this.reduced ? 0 : (1 - thaw) * 8;
      shard(g, x - back * (10 + scatter), shoulder + 9 + scatter * .4, .54, -back * 2, thaw);
      if (!this.reduced) shard(g, x + back * (10 + scatter), feet - 1, .45, back * 2, thaw);
    }
    const landing = track.trail ? clamp01(1 - (this.elapsed - track.trail.at) / .15) : 0;
    arc(VIOLET, landing, x + back * 11, feet - 6, back);
    arc(0xe4d5ff, pulse('strike'), x - back * 12, shoulder + 12, -back);

    const { paralysis, stun, curse, shield, ward, armorBreak, magicBreak } = track.status;
    if (paralysis) {
      const px = x + back * (burn ? 24 : 17), py = shoulder - 5;
      g.lineStyle(1.75, ELECTRIC, .92).beginPath().moveTo(px + back * 3, py - 6)
        .lineTo(px - back * 2, py).lineTo(px + back * 3, py).lineTo(px - back, py + 6).strokePath();
      if (!this.compact && !this.reduced && !freeze)
        g.lineStyle(1, 0xa3b7ee, .64).lineBetween(px + back * 6, py - 2, px + back * 7, py + 2);
    }
    if (stun) {
      const px = x + (this.reduced ? 0 : breathe * 2), py = head - 6;
      lozenge(g, px, py, 2.9, GOLD, .95);
      g.lineStyle(1.2, ELECTRIC, .9).lineBetween(px - 8, py + 1, px - 6, py + 3)
        .lineBetween(px + 6, py + 3, px + 8, py + 1);
    }
    if (curse) {
      const px = x + back * (burn ? 23 : 17), py = feet - 4;
      g.lineStyle(1.4, CURSE, .88).beginPath().moveTo(px - 4, py - 3).lineTo(px, py + 2).lineTo(px + 4, py - 3).strokePath();
      if (!this.dense) g.lineStyle(1, SMOKE, .86).lineBetween(px - 2, py - 5, px + 2, py - 5);
    }
    if (shield || pulse('shieldHit') > 0) {
      const fade = pulse('shieldHit');
      const px = shieldX + back * 8;
      g.lineStyle(1.45, fade > 0 ? SILVER : BARRIER, shield ? .74 : fade).beginPath()
        .moveTo(px - back * 3, shieldY - 7).lineTo(px, shieldY - 4).lineTo(px, shieldY + 3)
        .lineTo(px - back * 3, shieldY + 7).strokePath();
    }
    if (ward) {
      const px = x - back * 15;
      g.lineStyle(1, WARD, .53).lineBetween(px, shoulder - 5, px - back * 3, shoulder - 2)
        .lineBetween(px - back * 3, shoulder + 1, px, shoulder + 4);
    }
    if (armorBreak) {
      const px = x - back * 16, py = feet + 1;
      g.lineStyle(1.5, 0xd9a681, .90).beginPath().moveTo(px - 3, py - 3).lineTo(px + 1, py - 1)
        .lineTo(px - 1, py + 1).lineTo(px + 3, py + 3).strokePath();
    }
    if (magicBreak) {
      const px = x - back * 18, py = feet - 8;
      g.lineStyle(1.35, 0xb8b0ec, .91).lineBetween(px, py - 4, px - 3, py).lineBetween(px - 3, py, px, py + 3)
        .lineBetween(px + 2, py + 2, px + 4, py - 1);
    }
    this.paintImpulses(track, x, shoulder, feet, back, pulse);
  }

  private paintImpulses(track: Track, x: number, shoulder: number, feet: number, back: number, pulse: (kind: Pulse, duration?: number) => number) {
    if (!this.impacts || Object.keys(track.pulse).length === 0) return;
    this.impacts--;
    const g = this.ink;
    const heal = pulse('heal');
    if (heal && track.heal) {
      const y = feet - 17 - (this.reduced ? 5 : (1 - heal) * 17);
      const color = HEAL_COLORS[track.heal];
      lozenge(g, x + back * 12, y, 2.25, color, .5 + heal * .5);
      if (!this.compact && !this.reduced) lozenge(g, x + back * 18, y - 6, 1.25, color, heal);
    }
    const revive = pulse('revive', SHATTER_TIME);
    if (revive) {
      const y = feet - 8 - (this.reduced ? 7 : 22 * (1 - revive));
      g.lineStyle(1.5, WARD, revive).lineBetween(x - 11, y, x - 11, y - 14)
        .lineBetween(x + 11, y + 3, x + 11, y - 8);
      lozenge(g, x, feet + 3, 3.2, WARD, revive);
    }
    const crit = pulse('crit');
    if (crit) {
      const px = x - back * 11, y = shoulder + 14;
      g.lineStyle(2, 0xffe8c3, .88 * crit).lineBetween(px, y, px - back * 12, y - 9);
      if (!this.reduced && !this.dense) g.lineStyle(1, 0xffba7d, crit * .8).lineBetween(px - back * 3, y + 3, px - back * 13, y - 4);
    }
    const push = pulse('push');
    if (push) {
      const px = x + back * 16, y = feet - 7;
      g.lineStyle(1.55, 0xe7ceb0, push).beginPath().moveTo(px - back * 3, y - 4)
        .lineTo(px + back * 3, y).lineTo(px - back * 3, y + 3).strokePath();
    }
    const resist = pulse('resist');
    if (resist) lozenge(g, x - back * 21, shoulder + 5, 2.6, BARRIER, resist);
    const absorb = pulse('wardHit'), splash = pulse('spellSplash');
    if (absorb || splash) {
      g.lineStyle(1.35, absorb ? ELECTRIC : 0xdcd2bc, Math.max(absorb, splash))
        .lineBetween(x - 11, feet - 1, x - 17, feet - 4).lineBetween(x + 11, feet - 1, x + 17, feet - 4);
    }
    let count = 0;
    for (const element of SPELL_ORDER) {
      if (element === 'fire') continue; // R3.2A already owns the amber hit.
      const power = Math.max(pulse(element), element === 'electric' ? pulse('surge') : 0);
      if (!power) continue;
      lozenge(g, x - back * (19 + count * 4), shoulder + 9 + count * 5, 1.8, SPELL_COLORS[element], .9 * power);
      if (++count === (this.compact ? 1 : 2)) break;
    }
  }

  ground(g: G) {
    for (const { x, time } of this.waves.values()) {
      if (x < this.left || x > this.right) continue;
      const fade = clamp01(1 - (this.elapsed - time) / PULSE_TIME);
      const width = this.reduced ? 40 : 16 + (1 - fade) * (TEMP_R3A.splash.radius * 2 - 16);
      g.lineStyle(1.55, 0xe7c18a, fade * .76).strokeEllipse(x, 281, width, 6);
    }
  }

  projectile(g: G, shot: Battle['visualProjectiles'][number], y: number) {
    const { x, mode, direction } = shot;
    if (x < this.left || x > this.right) return;
    const mask = mode === 'heal' ? 0 : projectileElements(shot.cards);
    const neutral = mode === 'heal' ? 0xa7dfc1 : 0xdbd9d1;
    let hue = neutral, count = 0;
    for (let i = 0; i < SPELL_ORDER.length; i++) if (mask & (1 << i)) {
      if (count === 0) hue = SPELL_COLORS[SPELL_ORDER[i]];
      else if (count <= (this.compact ? 1 : 2)) g.fillStyle(SPELL_COLORS[SPELL_ORDER[i]], .87)
        .fillRect(x - direction * (6 + count * 3), y + (count === 1 ? -3 : 2), 2, 2);
      if (++count === 3) break;
    }
    if (!this.reduced) g.lineStyle(1.4, hue, .5).lineBetween(x - direction * 3, y, x - direction * 12, y);
    if (mode === 'magic' || mode === 'heal') {
      lozenge(g, x, y, mode === 'heal' ? 3 : 4.3, hue, .95);
      g.fillStyle(0xfaf6e7, .95).fillRect(x - 1, y - 1, 2, 2);
    } else {
      g.fillStyle(mask ? hue : 0xf1d196, .96).fillTriangle(x + direction * 8, y, x - direction * 6, y - 2, x - direction * 3, y + 2);
    }
  }

  private paintTrail(g: G, trail: Trail, feet: number) {
    const fade = clamp01(1 - (this.elapsed - trail.at) / TRAIL_TIME);
    const count = this.compact ? 2 : 3;
    g.lineStyle(1, VIOLET, fade * .28).lineBetween(trail.from, feet + 1, trail.to, feet + 1);
    for (let i = 0; i < count; i++) {
      const fraction = i / (count + 1);
      const x = trail.from + (trail.to - trail.from) * fraction;
      const alpha = fade * (.22 - i * .035);
      g.fillStyle(SMOKE, alpha + .03 * fade).fillEllipse(x, feet - 6, 17, 7);
      if (!trail.pose) {
        g.fillStyle(VIOLET, alpha).fillRoundedRect(x - 7, feet - 30, 14, 25, 3).fillCircle(x, feet - 36, 5);
      } else if (this.used < (this.compact ? MOBILE_GHOSTS : MAX_GHOSTS)) {
        const { pose } = trail;
        const ghost = this.ghosts[this.used] ?? this.scene.add.image(0, 0, pose.texture).setDepth(-.5).setOrigin(0);
        // The world floor is below the pool; the original sprite remains above it.
        this.ghosts[this.used++] = ghost;
        ghost.setTexture(pose.texture).setPosition(x + pose.x, feet + pose.y)
          .setScale(pose.scaleX, pose.scaleY).setAlpha(alpha * 1.45).setVisible(true);
      }
    }
  }

  end() {
    for (let i = this.used; i < this.ghosts.length; i++) this.ghosts[i].setVisible(false);
  }

  inspect() {
    return { reduced: this.reduced, compact: this.compact, ghosts: this.used, pool: this.ghosts.length,
      tracks: [...this.tracks].map(([id, track]) => ({ id, ...track.status, x: track.x,
        trail: track.trail ? { from: track.trail.from, to: track.trail.to, at: track.trail.at } : undefined,
        pulse: { ...track.pulse } })) };
  }

  private reset() {
    this.tracks.clear();
    this.waves.clear();
    this.splashes = undefined;
    this.seen = undefined;
    for (const ghost of this.ghosts) ghost.setVisible(false);
  }

  destroy() {
    this.reset();
    for (const ghost of this.ghosts) ghost.destroy();
    this.ghosts.length = 0;
    this.ink.destroy();
  }
}
