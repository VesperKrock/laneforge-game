import Phaser from 'phaser';
import { Battle, DEMO, TEMP_R1D, TEMP_R1D_UNITS } from './Battle';
import type { CardEffect, Unit, UnitKind } from './Battle';
import type { AppearanceId } from './Appearance';
import { hasWeaponVisual, preloadWeaponVisuals, registerVisualFrames, WeaponRig, visualPose } from './WeaponVisual';
import type { ElementalTint, VisualGrip } from './WeaponVisual';
import { ELEMENT_LABEL } from './UnitBuild';
import { droppedWeapon } from './Full72Combat';
import { CombatVFX, HUD_STATUSES } from './CombatVFX';

const DRAW_Y = { sword: 0, axe: -6, shield: 6, gladiator: -12, spear: -18, hammer: 12 } as const;
const PRESET_VISUALS = {
  sword: { appearanceId: 'actor_2_1', weaponId: 'arming_sword', gripMode: 'one_hand' },
  axe: { appearanceId: 'actor_1_1', weaponId: 'axe', gripMode: 'two_hand_grip' },
  shield: { appearanceId: 'actor_2_4', weaponId: 'short_sword', gripMode: 'one_hand' },
  gladiator: { appearanceId: 'actor_2_7', weaponId: 'estoc', gripMode: 'one_hand' },
  spear: { appearanceId: 'actor_2_1', weaponId: 'spear', gripMode: 'fixed_two_hand' },
  hammer: { appearanceId: 'actor_3_6', weaponId: 'war_hammer', gripMode: 'one_hand' },
} as const satisfies Record<UnitKind, { appearanceId: AppearanceId; weaponId: string; gripMode: VisualGrip }>;
const hasRig = (unit: Unit): boolean => !unit.profile || hasWeaponVisual(unit.profile.weaponId);
type ScreenRect = { x: number; y: number; width: number; height: number };
const MAX_VISIBLE_CARD_CUES = 6;
const DENSE_CARD_CUES = 3;
const HUD_GLYPH_WIDTH = 14;
const ELEMENT_CUE = {
  fire: { text: '#ffc190', line: 0xffa562 },
  ice: { text: '#a7eaff', line: 0x8ddbff },
  electric: { text: '#ffdf94', line: 0xf5c36b },
  light: { text: '#fff0ad', line: 0xffdc83 },
  dark: { text: '#ddc4ff', line: 0xbe91f5 },
} as const;
const TIMED_STATUS_LABEL = { freeze: 'Đóng băng', paralysis: 'Tê liệt', curse: 'Nguyền rủa' } as const;

function elementalTint(unit: Unit, elapsed: number): ElementalTint | undefined {
  // Freeze takes precedence during overlap. Read live status, never the longer-lived popup.
  if (unit.frozenUntil !== undefined && elapsed < unit.frozenUntil) return 'freeze';
  if (unit.paralyzedUntil !== undefined && elapsed < unit.paralyzedUntil) return 'paralysis';
  if (unit.burn?.length) return 'burn';
  if (unit.cursedUntil !== undefined && elapsed < unit.cursedUntil) return 'curse';
  return undefined;
}

function cueStyle(effect: CardEffect): { label: string; color: string } {
  if (effect.kind === 'technique') return { label: effect.label, color: '#f3d783' };
  if ('element' in effect) {
    const element = ELEMENT_LABEL[effect.element];
    const color = ELEMENT_CUE[effect.element].text;
    if ('duration' in effect) return { label: `${TIMED_STATUS_LABEL[effect.kind]} · ${effect.duration}s`, color };
    if (effect.kind === 'burn') return { label: `Thiêu đốt −${effect.amount}`, color };
    if (effect.kind === 'thermal-shock') {
      const label = effect.amount > 0 ? `Sốc nhiệt +${effect.amount}`
        : effect.barrierDamage > 0 ? `Bốc hơi · Khiên −${effect.barrierDamage}` : 'Bốc hơi';
      return { label, color: '#ffddaf' };
    }
    if (effect.kind === 'resistance') {
      const reduction = effect.amount > 0 ? ` −${effect.amount}` : '';
      return { label: `Kháng ${element}${reduction}${effect.prevented ? ' · Chặn trạng thái' : ''}`, color: '#dce9b5' };
    }
    return { label: `${element} −${effect.amount}`, color };
  }
  if (effect.kind === 'shockwave') return { label: `Chấn động · ${effect.secondaryCount} lính`, color: '#ffdb92' };
  if (effect.kind === 'light-heal') return { label: `✦ Ánh sáng +${effect.amount} HP`, color: ELEMENT_CUE.light.text };
  if (effect.kind === 'immediate-heal') return { label: `✦ Hồi máu +${effect.amount} HP`, color: '#b6f7df' };
  return { label: effect.kind === 'lifesteal' ? `♥ Hấp huyết +${effect.amount} HP` : `✦ Tái tạo +${effect.amount} HP`, color: '#b6f7df' };
}

function crowdCueLabel(effect: CardEffect, original: string) {
  if (effect.kind === 'elemental-hit') return `${ELEMENT_LABEL[effect.element]} −${effect.amount}`;
  if (effect.kind === 'burn') return `Lửa −${effect.amount}`;
  if (effect.kind === 'freeze') return 'Đóng băng';
  if (effect.kind === 'paralysis') return 'Tê liệt';
  if (effect.kind === 'curse') return 'Nguyền rủa';
  if (effect.kind === 'shockwave') return `Chấn động ×${effect.secondaryCount}`;
  if (effect.kind === 'regeneration' || effect.kind === 'light-heal' || effect.kind === 'lifesteal' || effect.kind === 'immediate-heal')
    return `+${effect.amount} HP`;
  if (effect.kind === 'resistance') return effect.prevented ? 'Chặn trạng thái' : `Kháng −${effect.amount}`;
  return original;
}

function crowdCuePriority(effect: CardEffect) {
  if (effect.kind === 'burn' || effect.kind === 'elemental-hit' || (effect.kind === 'technique' && effect.label.startsWith('Độc −'))) return 0;
  if (effect.kind === 'freeze' || effect.kind === 'paralysis' || effect.kind === 'shockwave'
    || (effect.kind === 'resistance' && effect.prevented) || (effect.kind === 'technique' && effect.label === 'Hồi sinh')) return 2;
  return 1;
}

export class BattleScene extends Phaser.Scene {
  private readonly battle: Battle;
  private readonly onUpdate: () => void;
  private drawing!: Phaser.GameObjects.Graphics;
  private hudDrawing!: Phaser.GameObjects.Graphics;
  private vfx!: CombatVFX;
  private cardDrawing?: Phaser.GameObjects.Graphics;
  private message!: Phaser.GameObjects.Text;
  private readonly unitLabels = new Map<number, Phaser.GameObjects.Text>();
  private readonly visualRigs = new Map<number, WeaponRig>();
  private readonly labelRows = new Map<number, number>();
  private readonly poseClocks = new Map<number, { time: number; sampledAt: number; pausedUntil: number }>();
  private readonly cardCues = new Map<CardEffect, { text: Phaser.GameObjects.Text; label: string; compactLabel: string; until: number }>();
  private seenEffects?: Battle['cardEffects'];
  private cueTime = 0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private viewport = { left: 0, top: 0, zoom: 1 };
  private view: 'follow' | 'friendly' | 'enemy' | 'overview' = 'follow';

  constructor(battle: Battle, onUpdate: () => void, private readonly appearanceFor: (unit: Unit) => AppearanceId | undefined) {
    super('battle');
    this.battle = battle;
    this.onUpdate = onUpdate;
  }

  preload(): void { preloadWeaponVisuals(this); }

  setView(view: 'follow' | 'friendly' | 'enemy' | 'overview'): void { this.view = view; }

  create(): void {
    registerVisualFrames(this);
    this.drawing = this.add.graphics().setDepth(-1);
    this.hudDrawing = this.add.graphics().setDepth(1.5);
    this.vfx = new CombatVFX(this);
    this.message = this.add.text(DEMO.width / 2, 90, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '22px', color: '#d9e5de', align: 'center',
    }).setOrigin(0.5);
    this.positionCamera();
    this.paint();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      for (const rig of this.visualRigs.values()) rig.destroy();
      for (const effect of this.cardCues.keys()) this.removeCardCue(effect);
      this.vfx.destroy();
      this.cardDrawing = undefined;
      this.visualRigs.clear(); this.unitLabels.clear(); this.labelRows.clear(); this.poseClocks.clear();
    });
  }

  update(_time: number, delta: number): void {
    if (!document.hidden) {
      this.battle.step(delta / 1000);
      this.cueTime += Math.min(delta, 100);
    }
    this.positionCamera();
    this.paint();
    this.onUpdate();
  }

  private poseTime(unit: Unit): number {
    const now = this.battle.elapsed;
    const until = Math.max(unit.frozenUntil ?? now, unit.paralyzedUntil ?? now, unit.r3?.stunnedUntil ?? now);
    const clock = this.poseClocks.get(unit.id);
    if (!clock) {
      if (until > now) this.poseClocks.set(unit.id, { time: now, sampledAt: now, pausedUntil: until });
      return now;
    }
    clock.time += Math.max(0, now - Math.max(clock.sampledAt, clock.pausedUntil));
    clock.sampledAt = now;
    clock.pausedUntil = until;
    return clock.time;
  }

  private paint(): void {
    const g = this.drawing;
    const hud = this.hudDrawing;
    g.clear();
    hud.clear();
    const { left, zoom } = this.viewport;
    this.vfx.begin(this.battle.units, this.battle.cardEffects, this.battle.elapsed,
      left, left + this.scale.width / zoom, this.reducedMotion.matches, this.scale.width < 700,
      this.view === 'overview', this.battle.spellSplashes);
    g.fillStyle(0x0c191e).fillRect(0, 0, DEMO.width, DEMO.height);
    g.fillStyle(0x13262a).fillTriangle(120, 245, 370, 75, 620, 245);
    g.fillStyle(0x102126).fillTriangle(420, 245, 685, 110, 950, 245);
    g.fillStyle(0x162a2a).fillRect(0, 278, DEMO.width, 122);
    g.lineStyle(1, 0x27403b);
    for (let x = 0; x < DEMO.width; x += 40) g.lineBetween(x, 278, x - 80, 400);
    for (let y = 300; y < DEMO.height; y += 28) g.lineBetween(0, y, DEMO.width, y);
    g.fillStyle(0x334f47).fillRect(135, 278, 690, 5);
    g.lineStyle(2, 0x87977c, 0.28).lineBetween(480, 224, 480, 300);
    this.base(DEMO.playerBaseX, 0x69ceb5, this.battle.playerHp / DEMO.baseHp);
    this.base(DEMO.enemyBaseX, 0xe88a72, this.battle.enemyHp / DEMO.baseHp);
    for (const shot of this.battle.visualProjectiles) this.vfx.projectile(hud, shot, 240);
    this.vfx.ground(g);
    for (const unit of this.battle.units) {
      g.fillStyle(0x060e10, 0.5).fillEllipse(unit.x, 280, 30, 8);
      this.vfx.feet(g, unit, 280 + DRAW_Y[unit.kind]);
    }

    const livingIds = new Set(this.battle.units.map(unit => unit.id));
    if (this.battle.cardEffects.round !== this.seenEffects?.round) this.poseClocks.clear();
    for (const id of this.poseClocks.keys()) if (!livingIds.has(id)) this.poseClocks.delete(id);
    const visualIds = new Set(this.battle.units.filter(hasRig).map(unit => unit.id));
    for (const [id, rig] of this.visualRigs) {
      if (!visualIds.has(id)) { rig.destroy(); this.visualRigs.delete(id); }
    }
    for (const [id, label] of this.unitLabels) {
      if (!livingIds.has(id)) { label.destroy(); this.unitLabels.delete(id); this.labelRows.delete(id); }
    }
    for (const unit of this.battle.units) {
      const friendly = unit.side === 'friendly';
      const color = friendly ? 0x76dec3 : 0xf09b84;
      const direction = friendly ? 1 : -1;
      // Visual offset only: combat still uses the shared lane coordinate.
      const offset = DRAW_Y[unit.kind];
      const poseTime = this.poseTime(unit);
      const bob = Math.sin(poseTime * 10 + unit.id) * 1.5 + offset;
      const status = elementalTint(unit, this.battle.elapsed);
      const holding = !droppedWeapon(unit, this.battle.elapsed);
      if (unit.r3?.mounted) g.lineStyle(2, 0xd6bf80, .8).strokeEllipse(unit.x, 277, 36, 11);
      if (unit.r3?.summonKind) g.fillStyle(0xe1ca80).fillTriangle(unit.x - 4, 253, unit.x + 4, 253, unit.x, 247);
      if (visualIds.has(unit.id)) {
        const visual = unit.profile ?? PRESET_VISUALS[unit.kind];
        const { weaponId, gripMode } = visual;
        const appearanceId = this.appearanceFor(unit) ?? visual.appearanceId;
        const windup = unit.profile?.windup ?? (unit.kind === 'axe' || unit.kind === 'hammer' ? TEMP_R1D.firstHit[unit.kind] : 0);
        // A preset shield is decorative. The HUD reads only actual barrier HP.
        const showShield = unit.profile ? (unit.shieldHp ?? 0) > 0 : unit.kind === 'shield';
        let rig = this.visualRigs.get(unit.id);
        if (!rig) { rig = new WeaponRig(this, unit.x, 280 + offset, .65); this.visualRigs.set(unit.id, rig); }
        let frame: number | null = null;
        // Presentation observes the existing hit/windup clock; never schedules hits.
        if (unit.engaged) {
          if (unit.flash > 0) frame = 2;
          else if (unit.attackIn <= Math.max(.12, windup)) frame = unit.attackIn < .10 ? 1 : 0;
        }
        const pose = visualPose(weaponId, gripMode, poseTime * 1000, frame, false, appearanceId);
        rig.root.setPosition(unit.x, 280 + offset);
        rig.setPose(weaponId, gripMode, pose, friendly ? 'right' : 'left', showShield, unit.side, appearanceId, unit.profile?.build.equipment, status);
        rig.setWeaponHeld(holding);
        rig.setActorOpacity(this.vfx.actorAlpha(unit.id));
        if (this.vfx.needsPose(unit.id)) this.vfx.rememberPose(unit.id, rig.ghostPose());
        if (this.vfx.has(unit.id)) {
          const anchor = rig.effectAnchor();
          this.vfx.body(unit, anchor.x, anchor.y, 280 + offset, anchor.shieldX, anchor.shieldY, anchor.head);
        }
      } else if (unit.profile) {
        const bodyColor = unit.flash > 0 ? 0xffefc6 : color;
        const opacity = this.vfx.actorAlpha(unit.id);
        g.lineStyle(2, color).strokeEllipse(unit.x, 282 + offset, 30, 8);
        if (status === 'freeze') {
          g.fillStyle(0x94eaf3, .72).fillRoundedRect(unit.x - 11, 245 + bob, 22, 32, 4)
            .fillCircle(unit.x, 239 + bob, 8.2);
        }
        g.fillStyle(bodyColor, opacity).fillRoundedRect(unit.x - 10, 246 + bob, 20, 30, 3);
        g.fillStyle(0xe9f3dd, opacity).fillCircle(unit.x, 239 + bob, 7);
        const family = unit.profile.family;
        const reach = unit.flash > 0 ? unit.attackRange : Math.min(unit.attackRange, 24);
        const tipX = unit.x + direction * reach;
        const thrust = family === 'polearm' || family === 'one_hand_pierce';
        if (holding) {
          g.lineStyle(family === 'two_hand_heavy' ? 5 : 2, 0xf8dfaa);
          g.lineBetween(unit.x + direction * 7, 257 + bob, tipX, (thrust ? 253 : 231) + bob);
          if (family === 'one_hand_blunt') g.fillStyle(0xd6c9a8).fillRect(tipX - 7, 227 + bob, 14, 10);
          if (family === 'polearm') g.fillStyle(0xf8dfaa).fillTriangle(tipX, 253 + bob, tipX - direction * 8, 249 + bob, tipX - direction * 8, 257 + bob);
        }
        if ((unit.shieldHp ?? 0) > 0) g.fillStyle(0x94cbee).fillRoundedRect(unit.x - direction * 13 - 5, 248 + bob, 10, 23, 3);
        this.vfx.body(unit, unit.x, 249 + bob, 280 + offset, unit.x - direction * 13, 260 + bob, 232 + bob);
      }
      if (!unit.profile && unit.kind === 'hammer' && unit.flash > 0) {
        g.lineStyle(2, color, 0.6).strokeCircle(unit.x + direction * unit.attackRange, 261 + offset, 14);
      }
      let label = this.unitLabels.get(unit.id);
      if (!label) {
        label = this.add.text(0, 0, '', { fontFamily: 'system-ui, sans-serif', fontSize: '11px', fontStyle: 'bold',
          color: friendly ? '#9eefd6' : '#ffc0a9', padding: { left: 3, right: 3, top: 2, bottom: 2 } }).setOrigin(0, 0).setDepth(2);
        this.unitLabels.set(unit.id, label);
      }
      label.setVisible(false);
    }
    this.vfx.end();
    this.paintCardCues(this.paintLabels());
    const labels = { ready: 'CHỜ LỆNH TRIỆU HỒI', running: '', won: 'THẮNG — GIỮ VỮNG CHIẾN TUYẾN', lost: 'THUA — THỬ MỘT NHỊP TRIỆU HỒI KHÁC' };
    this.message.setText(labels[this.battle.phase]);
    this.game.canvas.dataset.rigs = JSON.stringify([...this.visualRigs].map(([id, rig]) => ({ id, ...rig.inspect() })));
    this.game.canvas.dataset.rigCount = String(this.visualRigs.size);
    this.game.canvas.dataset.unitCount = String(this.battle.units.length);
    this.game.canvas.dataset.textureCount = String(this.textures.getTextureKeys().length);
    this.game.canvas.dataset.displayObjects = String(this.children.length);
  }

  private paintLabels(): ScreenRect[] {
    // HUD grouping only. A group reports SUM(body HP) and SUM(barrier HP), never a new combat unit.
    // Group within a bounded screen span; preserve the row of surviving leaders to avoid shuffling.
    const { left, top, zoom } = this.viewport, width = this.scale.width;
    const groups: (typeof this.battle.units)[] = [];
    for (const side of ['friendly', 'enemy'] as const) {
      const units = this.battle.units.filter(u => u.side === side && (u.x - left) * zoom >= -12 && (u.x - left) * zoom <= width + 12)
        .sort((a, b) => a.x - b.x || a.id - b.id);
      let group: typeof units = [];
      for (const unit of units) {
        if (group.length && (unit.x - group[0].x) * zoom > 64) { groups.push(group); group = []; }
        group.push(unit);
      }
      if (group.length) groups.push(group);
    }
    const occupied: { row: number; min: number; max: number }[] = [], readings = [];
    groups.sort((a, b) => Math.min(...a.map(u => u.id)) - Math.min(...b.map(u => u.id)));
    for (const group of groups) {
      const id = Math.min(...group.map(u => u.id)), leader = group.find(u => u.id === id)!, label = this.unitLabels.get(id)!;
      const friendly = leader.side === 'friendly', color = friendly ? 0x76dec3 : 0xf09b84;
      const marks = new Set(group.map(u => u.profile?.mark ?? TEMP_R1D_UNITS[u.kind].mark));
      const fallback = group.some(unit => !hasRig(unit));
      const text = `${friendly ? 'TA' : 'BOT'}${marks.size === 1 ? '·' + [...marks][0] : ''}${group.length > 1 ? ' ×' + group.length : ''}${fallback ? ' ◇' : ''}`;
      label.setText(text).setScale(1 / zoom);
      const mask = group.reduce((bits, unit) => bits | this.vfx.hudStatusMask(unit.id), 0);
      const statuses = HUD_STATUSES.filter((_, index) => mask & 1 << index);
      const glyphs = statuses.length > 4 ? [...statuses.slice(0, 3), 'more' as const] : statuses;
      const barWidth = Math.max(56, label.width + glyphs.length * HUD_GLYPH_WIDTH + 2);
      const half = barWidth / 2, worldX = group.reduce((sum, u) => sum + u.x, 0) / group.length;
      const x = Phaser.Math.Clamp((worldX - left) * zoom, half + 4, width - half - 4);
      const free = (row: number) => !occupied.some(r => r.row === row && x + half + 5 > r.min && x - half - 5 < r.max);
      let row = this.labelRows.get(id) ?? (friendly ? 0 : 1);
      if (!free(row)) { row = 0; while (!free(row)) row++; }
      this.labelRows.set(id, row); occupied.push({ row, min: x - half, max: x + half });
      const y = Phaser.Math.Clamp(this.scale.height - 280, 16, 100) + row * 34, lx = left + x / zoom, ly = top + y / zoom;
      const origin = lx - half / zoom, pixel = 1 / zoom;
      label.setPosition(origin, ly).setVisible(true);
      const hp = group.reduce((sum, u) => sum + u.hp, 0), maxHp = group.reduce((sum, u) => sum + u.maxHp, 0);
      const shieldHp = group.reduce((sum, u) => sum + (u.shieldHp ?? 0), 0), maxShield = group.reduce((sum, u) => sum + (u.profile?.shieldHp ?? 0), 0);
      const wardHp = group.reduce((sum, u) => sum + (u.r3?.temporaryHp ?? 0), 0);
      const barY = ly + (label.height + 1) * pixel, g = this.hudDrawing;
      g.lineStyle(pixel, color, .33).lineBetween(lx, barY + 13 * pixel, worldX, 222 + DRAW_Y[leader.kind]);
      g.fillStyle(0x09161a, .96).fillRoundedRect(origin, ly, barWidth * pixel, (label.height + 14) * pixel, 3 * pixel);
      for (const [index, glyph] of glyphs.entries()) {
        this.vfx.hudGlyph(g, glyph, origin + (label.width + (index + .5) * HUD_GLYPH_WIDTH) * pixel, ly + label.height * .5 * pixel, pixel);
      }
      const barX = origin + 2 * pixel, inside = (barWidth - 4) * pixel;
      g.fillStyle(0x344a4e).fillRect(barX, barY, inside, 5 * pixel);
      g.fillStyle(color).fillRect(barX, barY, inside * hp / maxHp, 5 * pixel);
      if (maxShield > 0) {
        g.fillStyle(0x263b4c).fillRect(barX, barY + 6 * pixel, inside, 3 * pixel);
        g.fillStyle(0x94cbee).fillRect(barX, barY + 6 * pixel, inside * shieldHp / maxShield, 3 * pixel);
      }
      if (wardHp > 0) {
        const wardY = barY + (maxShield > 0 ? 10 : 6) * pixel;
        g.fillStyle(0x53462f).fillRect(barX, wardY, inside, 2 * pixel);
        g.fillStyle(0xf4cc77).fillRect(barX, wardY, Math.min(inside, Math.max(3 * pixel, inside * wardHp / maxHp)), 2 * pixel);
      }
      readings.push({ id, side: leader.side, members: group.map(u => u.id), text, row, x: x - half, y,
        width: barWidth, height: label.height + 14, hp, maxHp, shieldHp, maxShield, wardHp, statuses, glyphs, glyphSize: 12 });
    }
    this.game.canvas.dataset.labels = JSON.stringify(readings);
    return readings;
  }

  private removeCardCue(effect: CardEffect): void {
    this.cardCues.get(effect)?.text.destroy();
    this.cardCues.delete(effect);
  }

  private paintCardCues(occupied: ScreenRect[]): void {
    const batch = this.battle.cardEffects;
    const dense = this.battle.units.length >= 12;
    if (batch !== this.seenEffects) {
      if (batch.round !== this.seenEffects?.round) {
        for (const effect of this.cardCues.keys()) this.removeCardCue(effect);
      }
      this.seenEffects = batch;
      for (const effect of batch.events) {
        for (const active of this.cardCues.keys()) {
          if (active.unitId === effect.unitId && (active.kind === effect.kind
            || (effect.kind === 'thermal-shock' && active.kind === 'freeze'))) this.removeCardCue(active);
        }
        if (this.cardCues.size >= MAX_VISIBLE_CARD_CUES) {
          this.removeCardCue(this.cardCues.keys().next().value!);
        }
        const { label, color } = cueStyle(effect);
        const compactLabel = crowdCueLabel(effect, label);
        const text = this.add.text(0, 0, dense ? compactLabel : label, {
          fontFamily: 'system-ui, sans-serif', fontSize: dense ? '12px' : '14px', fontStyle: 'bold',
          color,
          backgroundColor: '#09181d', padding: { left: 5, right: 5, top: 2, bottom: 2 },
        }).setOrigin(.5, 0).setDepth(3);
        this.cardCues.set(effect, { text, label, compactLabel,
          until: this.cueTime + (effect.kind === 'shockwave' || effect.kind === 'thermal-shock' ? 850 : 1100) });
      }
    }
    const { left, top, zoom } = this.viewport, { width, height } = this.scale;
    const readings = [];
    const shown = new Set<number>();
    const cues = dense ? [...this.cardCues].reverse().sort(([a], [b]) => crowdCuePriority(b) - crowdCuePriority(a)) : this.cardCues;
    this.cardDrawing?.clear();
    for (const [effect, cue] of cues) {
      const positioned = 'x' in effect;
      const unit = positioned ? undefined : this.battle.units.find(u => u.id === effect.unitId && u.hp > 0);
      const leftMs = cue.until - this.cueTime;
      if (leftMs <= 0 || (!positioned && !unit)) { this.removeCardCue(effect); continue; }
      const anchorX = positioned ? effect.x : unit!.x;
      const screenX = (anchorX - left) * zoom;
      cue.text.setVisible(false);
      if (screenX < 0 || screenX > width) continue;
      const target = effect.kind === 'shockwave' ? effect.targetId : effect.unitId;
      if (dense && (readings.length >= DENSE_CARD_CUES || shown.has(target))) continue;
      const fontSize = dense ? '12px' : '14px';
      if (cue.text.style.fontSize !== fontSize) cue.text.setFontSize(fontSize).setText(dense ? cue.compactLabel : cue.label);
      const alpha = this.reducedMotion.matches ? 1 : Math.min(1, leftMs / 220);
      const x = Phaser.Math.Clamp(screenX + (unit ? (effect.side === 'friendly' ? -23 : 23) : 0),
        cue.text.width / 2 + 4, width - cue.text.width / 2 - 4);
      const rect = { x: x - cue.text.width / 2, y: 0, width: cue.text.width, height: cue.text.height + (unit && !dense ? 6 : 0) };
      const floor = dense ? (299 - top) * zoom : 4;
      const baseline = dense ? Math.max(4, floor) : Phaser.Math.Clamp((296 - top) * zoom, 4, height - rect.height - 4);
      const rows = dense ? [baseline, baseline + 24, baseline + 48, 4] : [0, 27, -27, 54, -54].map(offset => baseline + offset);
      const row = rows.find(y =>
        y >= 4 && y + rect.height <= height - 4 && occupied.every(other =>
          rect.x + rect.width + 4 <= other.x || other.x + other.width + 4 <= rect.x
          || y + rect.height + 3 <= other.y || other.y + other.height + 3 <= y));
      if (row === undefined) continue;
      rect.y = row;
      occupied.push(rect);
      shown.add(target);
      const lx = left + x / zoom, ly = top + row / zoom;
      cue.text.setPosition(lx, ly).setScale(1 / zoom).setAlpha(alpha).setVisible(true);
      if (!dense) {
        const g = this.cardDrawing ??= this.add.graphics().setDepth(1);
        const color = 'element' in effect ? ELEMENT_CUE[effect.element].line
          : effect.kind === 'light-heal' ? ELEMENT_CUE.light.line : unit ? 0xa6f8d6 : 0xffda8a;
        g.lineStyle(1 / zoom, color, .6 * alpha).lineBetween(lx, ly, anchorX, unit ? 268 + DRAW_Y[unit.kind] : 289);
        if (unit) {
          const barX = left + rect.x / zoom, barY = ly + cue.text.height / zoom;
          g.fillStyle(0x09181d, alpha).fillRect(barX, barY, rect.width / zoom, 5 / zoom);
          g.fillStyle(color, alpha).fillRect(barX, barY, rect.width / zoom * unit.hp / unit.maxHp, 3 / zoom);
        }
      }
      readings.push({ ...effect, text: cue.text.text, ...rect });
    }
    this.game.canvas.dataset.cardEffects = JSON.stringify(readings);
    this.game.canvas.dataset.cardCueCount = String(this.cardCues.size);
  }

  private positionCamera(): void {
    const camera = this.cameras.main;
    const mobile = this.scale.width < 700;
    const zoom = this.view === 'overview' ? Math.min(this.scale.width / DEMO.width, this.scale.height / DEMO.height) : mobile ? 1.5 : 1.15;
    camera.setZoom(zoom);
    let x: number = DEMO.width / 2;
    if (this.view === 'friendly') x = DEMO.playerBaseX + 65;
    else if (this.view === 'enemy') x = DEMO.enemyBaseX - 65;
    else if (this.view === 'follow') {
      const allies = this.battle.units.filter(unit => unit.side === 'friendly');
      const enemies = this.battle.units.filter(unit => unit.side === 'enemy');
      const front = allies.length ? Math.max(...allies.map(unit => unit.x)) : undefined;
      const threat = enemies.length ? Math.min(...enemies.map(unit => unit.x)) : undefined;
      if (front !== undefined && threat !== undefined && threat - front < 210) x = (front + threat) / 2;
      else x = front ?? threat ?? x;
    }
    const half = this.scale.width / zoom / 2;
    if (half < DEMO.width / 2) x = Phaser.Math.Clamp(x, half, DEMO.width - half);
    const y = this.view === 'overview' ? DEMO.height / 2 : 230;
    camera.centerOn(x, y);
    this.viewport = { left: x - this.scale.width / zoom / 2, top: y - this.scale.height / zoom / 2, zoom };
    this.game.canvas.dataset.cameraView = this.view;
    this.game.canvas.dataset.cameraZoom = String(zoom);
  }

  private base(x: number, color: number, health: number): void {
    const g = this.drawing;
    g.fillStyle(0x071115, 0.5).fillEllipse(x, 283, 125, 18);
    g.fillStyle(0x294039).fillRect(x - 42, 206, 84, 72);
    g.fillStyle(color).fillRect(x - 46, 200, 92, 9);
    for (const offset of [-42, -14, 14]) g.fillRect(x + offset, 185, 16, 22);
    g.fillStyle(0x0b171b).fillRoundedRect(x - 12, 242, 24, 36, 10);
    g.lineStyle(2, color).lineBetween(x, 145, x, 190);
    g.fillStyle(color).fillTriangle(x, 145, x + 32, 153, x, 164);
    this.hudDrawing.fillStyle(0x071115).fillRect(x - 44, 297, 88, 6);
    this.hudDrawing.fillStyle(color).fillRect(x - 44, 297, 88 * health, 6);
  }
}
