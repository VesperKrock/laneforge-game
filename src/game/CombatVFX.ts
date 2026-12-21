import type Phaser from 'phaser';
import type { Battle, Unit } from './Battle';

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

export type GhostPose = Readonly<{ texture: string; x: number; y: number; scaleX: number; scaleY: number }>;
type G = Phaser.GameObjects.Graphics;
type Status = ReturnType<typeof combatVfxStatus>;
type Trail = { from: number; to: number; at: number; pose?: GhostPose };
type Pulse = 'fireHit' | 'burnTick' | 'poisonTick' | 'thaw' | 'strike';
type Track = {
  unit: Readonly<Unit>; frame: number; x: number; revived: boolean; status: Status;
  pulse: Partial<Record<Pulse, number>>; pose?: GhostPose; trail?: Trail;
};

function live(until: number | undefined, elapsed: number) {
  return until !== undefined && elapsed + EPSILON < until;
}

export function combatVfxStatus(unit: Readonly<Unit>, elapsed: number) {
  const shadow = unit.r3?.shadowStep;
  if (unit.hp <= 0) return { burn: 0, poison: 0, freeze: false, hidden: false, dashing: false };
  let burn = 0, poison = 0;
  for (const stack of unit.burn ?? []) if (live(stack.until, elapsed)) burn++;
  for (const stack of unit.r3?.poison ?? []) if (stack.ticks > 0) poison++;
  const hidden = live(shadow?.hiddenUntil, elapsed);
  return { burn, poison, freeze: live(unit.frozenUntil, elapsed), hidden, dashing: hidden && Boolean(shadow?.dash) };
}

const visibleStatus = (status: Status) => status.burn > 0 || status.poison > 0 || status.freeze || status.hidden;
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

  constructor(private readonly scene: Phaser.Scene) {
    this.ink = scene.add.graphics().setDepth(1);
  }

  begin(units: readonly Readonly<Unit>[], batch: Battle['cardEffects'], elapsed: number,
    left: number, right: number, reduced: boolean, mobile: boolean) {
    if (this.seen?.round !== batch.round || elapsed + EPSILON < this.elapsed) this.reset();
    this.elapsed = elapsed;
    this.frame++;
    this.used = 0;
    this.left = left - 55;
    this.right = right + 55;
    this.reduced = reduced;
    this.dense = units.length >= 12;
    this.compact = mobile || this.dense;
    this.ink.clear();

    for (const unit of units) {
      const existing = this.tracks.get(unit.id);
      if (unit.hp <= 0) continue;
      const shadow = unit.r3?.shadowStep;
      if (!existing && !unit.burn?.length && !unit.r3?.poison?.length && !live(unit.frozenUntil, elapsed)
        && !live(shadow?.hiddenUntil, elapsed)) continue;
      const status = combatVfxStatus(unit, elapsed);
      const revived = Boolean(unit.r3?.revived);
      const track: Track = existing?.unit === unit && existing.revived === revived ? existing
        : { unit, x: unit.x, frame: this.frame, status, revived, pulse: {} };
      if (track.status.freeze && !status.freeze) track.pulse.thaw = elapsed;
      if (track.status.dashing && !status.dashing && shadow?.flanked && Math.abs(track.x - unit.x) > EPSILON) {
        track.trail = { from: track.x, to: unit.x, at: elapsed, pose: track.pose };
      }
      if (track.trail && elapsed - track.trail.at >= TRAIL_TIME) delete track.trail;
      for (const key in track.pulse) {
        const pulse = key as Pulse;
        if (elapsed - track.pulse[pulse]! >= (pulse === 'thaw' ? SHATTER_TIME : PULSE_TIME)) delete track.pulse[pulse];
      }
      track.status = status;
      track.x = unit.x;
      track.frame = this.frame;
      this.tracks.set(unit.id, track);
    }
    if (batch !== this.seen && batch.time <= elapsed + EPSILON && elapsed - batch.time < PULSE_TIME) {
      for (const effect of batch.events) {
        const kind = effect.kind === 'burn' && effect.amount > 0 ? 'burnTick'
          : effect.kind === 'elemental-hit' && effect.element === 'fire' && effect.amount > 0 ? 'fireHit'
            : effect.kind === 'technique' && effect.label.startsWith('Độc −') ? 'poisonTick'
              : effect.kind === 'technique' && effect.label === 'Đột kích' ? 'strike' : undefined;
        if (!kind || batch.events.some(candidate => candidate.unitId === effect.unitId
          && candidate.kind === 'technique' && candidate.label === 'Hồi sinh')) continue;
        let track = this.tracks.get(effect.unitId);
        if (!track || track.frame !== this.frame) {
          const unit = units.find(unit => unit.id === effect.unitId && unit.hp > 0);
          if (!unit) continue;
          track = { unit, frame: this.frame, status: combatVfxStatus(unit, elapsed), x: unit.x,
            revived: Boolean(unit.r3?.revived), pulse: {} };
          this.tracks.set(unit.id, track);
        }
        track.pulse[kind] = batch.time;
      }
    }
    this.seen = batch;
    for (const [id, track] of this.tracks) {
      if (track.frame !== this.frame || (!visibleStatus(track.status) && !track.trail && !Object.keys(track.pulse).length)) this.tracks.delete(id);
    }
  }

  actorAlpha(id: number) { return this.tracks.get(id)?.status.hidden ? .78 : 1; }
  needsPose(id: number) { return this.tracks.get(id)?.status.dashing ?? false; }
  rememberPose(id: number, pose: GhostPose) { this.tracks.get(id)!.pose = pose; }
  has(id: number) { return this.tracks.has(id); }

  feet(g: G, unit: Readonly<Unit>, y: number) {
    const track = this.tracks.get(unit.id);
    if (!track || unit.x < this.left || unit.x > this.right) return;
    const { x } = unit, { burn, freeze, poison, hidden, dashing } = track.status;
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
    if (track.trail && !this.reduced) this.paintTrail(g, track.trail, y);
  }

  body(unit: Readonly<Unit>, x: number, shoulder: number, feet: number) {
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
