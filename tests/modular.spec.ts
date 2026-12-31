import { test, expect } from '@playwright/test';
import { cardActivation, cardEquipmentGuide, cardFit, missingActivation, shortCardEffect } from '../src/CardGuide';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { applyControl, Battle, BATTLE_MODES, cappedResistance, DEFAULT_LOADOUT, DEMO, effectiveElement, restoreBodyHp, TEMP_R1D_UNITS, UNIT_KINDS } from '../src/game/Battle';
import type { BattleMode, CardEffect, Side, Unit, UnitKind } from '../src/game/Battle';
import { absoluteWard, applyTechniqueStatus, buildMainStrike, droppedWeapon, factions, full72Stats } from '../src/game/Full72Combat';
import { updateArmyAuras } from '../src/game/Full72Army';
import { CombatVFX, combatVfxStatus, legacyVfxCue, projectileElements } from '../src/game/CombatVFX';
import { ACTIVE_WEAPONS, BUILD_WEAPONS, WEAPON_CATALOG, compileCombatBehavior, SINGLE_TARGET } from '../src/game/WeaponCatalog';
import { BUILD_ACCESSORIES, CARD_POSITIONS, compileBuild, validateBuild, findSupportCard, profileCards, SOCKET_CAPACITY, socketsOf, SUPPORT_CARDS, ELEMENT_RULES, TEMP_R2A_CORE, TEMP_R2D_ARMORS, TEMP_R2D_ACCESSORIES, TEMP_R3A, TEMP_R3C, TEMP_R3D } from '../src/game/UnitBuild';
import type { UnitBuild } from '../src/game/UnitBuild';
import { APPEARANCES, DEFAULT_APPEARANCE } from '../src/game/Appearance';

interface RigReading {
  id: number; weaponId: string; grip: string; facing: string; actorFrame: number; weaponFrame: number;
  hands: number; shield: boolean; anchorError: number; supportError: number; anatomicalSupportError: number;
  appearanceId: string; actorTexture: string;
  armor: string | null; accessory: string | null;
}

function build(weapon = 'axe', shield = false): UnitBuild {
  return { coreId: 'infantry_demo', equipment: { mainHand: weapon,
    offHand: shield ? { kind: 'shield', shieldId: 'demo_shield' } : { kind: 'empty' } } };
}

function equipped(weapon = 'axe', shield = false, armor: string | null = null, accessory: string | null = null): UnitBuild {
  const base = build(weapon, shield);
  return { ...base, equipment: { ...base.equipment, armor, accessory } };
}

test('R2D equipment matrix: all weapons, legal grips and 16 armor/accessory combinations compile additively', () => {
  expect(TEMP_R2D_ARMORS.map(a=>[a.id,a.hp,a.cost,a.speed])).toEqual([
    ['light_armor',8,2,0],['chain_armor',18,6,-6],['heavy_armor',32,11,-12],
  ]);
  expect(TEMP_R2D_ACCESSORIES.map(a=>[a.id,a.hp,a.cost,a.speed,a.damage,a.cooldown])).toEqual([
    ['vital_charm',12,4,0,0,0],['swift_charm',0,4,8,0,0],['whetstone',0,5,0,4,.2],
  ]);
  let count = 0;
  for (const w of ACTIVE_WEAPONS) for (const shield of [false, true]) {
    if (shield && w.gripClass !== 'one_hand') continue;
    const base = compileBuild(build(w.id, shield));
    for (const armor of [null, ...TEMP_R2D_ARMORS]) for (const accessory of [null, ...TEMP_R2D_ACCESSORIES]) {
      const p = compileBuild(equipped(w.id, shield, armor?.id ?? null, accessory?.id ?? null));
      const damageBase = w.damagePhysicalWeapon + (accessory?.damage ?? 0);
      expect(p).toMatchObject({
        hp: 60 + (armor?.hp ?? 0) + (accessory?.hp ?? 0), shieldHp: base.shieldHp,
        speed: 85 + (armor?.speed ?? 0) + (accessory?.speed ?? 0),
        cost: base.cost + (armor?.cost ?? 0) + (accessory?.cost ?? 0),
        damagePhysicalWeaponBase: damageBase,
        damage: Math.round(damageBase * (base.gripMode === 'two_hand_grip' ? 1.3 : 1)),
        attackInterval: base.attackInterval, windup: base.windup, behavior: base.behavior,
      });
      expect(p.cooldown).toBeCloseTo(base.cooldown + (accessory?.cooldown ?? 0), 10);
      expect(Object.isFrozen(p.build.equipment)).toBe(true);
      count++;
    }
  }
  expect(count).toBeGreaterThan(368);
  expect(compileBuild(equipped('axe', false, 'heavy_armor', 'whetstone'))).toMatchObject({hp:92,speed:73,cost:51,damagePhysicalWeaponBase:30,damage:39,weaponBonus:9});
  expect(compileBuild(equipped('axe', true, 'heavy_armor', 'vital_charm'))).toMatchObject({hp:104,shieldHp:30,speed:73,cost:60,damage:26});
});

test('R2D validation: reject forged equipment atomically, preserve legacy builds and immutable snapshots', () => {
  const b = new Battle(); b.setCustomBuild(0, equipped());
  const before = state(b);
  for (const key of ['armor', 'accessory']) for (const value of ['', 'missing', 1, {}, [], undefined, 'demo_shield']) {
    const input = { ...build(), equipment: { ...build().equipment, [key]: value } };
    expect(validateBuild(input).valid).toBe(false);
    expect(b.setCustomBuild(0, input)).toBe(false); expect(state(b)).toBe(before);
    expect(() => compileBuild(input as UnitBuild)).toThrow(RangeError);
  }
  const input = equipped('axe', false, 'light_armor', 'swift_charm');
  const p = compileBuild(input);
  (input.equipment as {armor: string}).armor = 'heavy_armor';
  expect(p.build.equipment.armor).toBe('light_armor'); expect(p.hp).toBe(68);
  const old = compileBuild(build()); const explicit = compileBuild(equipped());
  expect({...explicit, build:old.build}).toEqual(old);
  for (const catalog of [TEMP_R2D_ARMORS, TEMP_R2D_ACCESSORIES]) {
    expect(Object.isFrozen(catalog)).toBe(true);
    for (const item of catalog) expect(Object.isFrozen(item)).toBe(true);
  }
});

test('R2D five equipped slots: identical paid Player/Bot profiles and CD, replay, draft isolation and individual restore', () => {
  const b = new Battle();
  const builds = [equipped('axe',true,'heavy_armor','vital_charm'), equipped('axe',false,'light_armor','whetstone'),
    equipped('spear',false,'chain_armor','swift_charm'), equipped('war_hammer',true,null,'whetstone'),
    equipped('axe',true,'heavy_armor','vital_charm')];
  builds.forEach((v,i) => expect(b.setCustomBuild(i,v)).toBe(true));
  const deck = effectiveDeck(b);
  for (let slot = 0; slot < 5; slot++) {
    b.start(); const p = compileBuild(builds[slot]);
    for (const side of ['friendly','enemy'] as const) {
      expect(b.summon(side,slot)).toBe(true);
      expect(b.gold[side]).toBe(100-p.cost); expect(b.cooldowns[side][slot]).toBe(p.cooldown);
      const unit = b.units.find(u=>u.side===side)!;
      expect(unit).toMatchObject({hp:p.hp,maxHp:p.hp,speed:p.speed,damage:p.damage,shieldHp:p.shieldHp});
      expect(b.summon(side,slot)).toBe(false);
    }
    expect(effectiveDeck(b)).toEqual(deck);
  }
  b.prepare(); b.clearCustomBuild(2);
  for (const slot of [0,1,3,4]) expect(b.getSlotProfile(slot)).toBe(deck[slot]);
  expect(b.getCustomProfile(2)).toBeUndefined();
});

test('R2D combat symmetry: equipped shield, grip, spear and hammer across six frame schedules', () => {
  const builds = [equipped('axe',true,'heavy_armor','vital_charm'),equipped('axe',false,'light_armor','whetstone'),
    equipped('spear',false,'chain_armor','swift_charm'),equipped('war_hammer',true,'heavy_armor','whetstone'),
    equipped('greatsword',false,null,'whetstone')];
  for (const input of builds) for (const schedule of frames) {
    const b = new Battle(); b.setCustomBuild(0,input); b.start();
    b.summon('friendly',0); b.summon('enemy',0);
    b.cooldowns.enemy.fill(9999);
    const [left,right] = b.units; left.x=440; right.x=500;
    for (let tick=0; tick<1600 && left.hp>0 && right.hp>0; tick++) {
      b.step(schedule[tick%schedule.length]);
      expect(left.hp).toBe(right.hp); expect(left.shieldHp).toBe(right.shieldHp);
      expect(left.x+right.x).toBeCloseTo(940,6);
    }
    expect(b.hits).toBeGreaterThan(0);
  }
});
function legacy(kind: UnitKind, side: Side, id: number, x: number): Unit {
  const p = TEMP_R1D_UNITS[kind];
  return { id, kind, side, x, hp: p.hp, maxHp: p.hp, damage: p.damage, speed: p.speed,
    attackInterval: p.attackInterval, attackRange: p.attackRange, attackIn: 0, engaged: false, flash: 0 };
}
function custom(weapon = 'axe', shield = false, side: Side = 'friendly'): Unit {
  const b = new Battle();
  expect(b.setCustomBuild(0, build(weapon, shield))).toBe(true); b.start();
  expect(b.summon(side, 0)).toBe(true);
  return b.units[0];
}
function arena(...units: Unit[]): Battle {
  const b = new Battle(); b.start(); b.units = units; b.cooldowns.enemy.fill(9999); return b;
}
const frames = [[.01], [1 / 60], [1 / 30], [.05], [.013, .027, .041], [.2]];
const effectiveDeck = (b: Battle) => Array.from({ length: 5 }, (_, slot) => b.getSlotProfile(slot));
const state = (b: Battle) => JSON.stringify({ battle: b, deck: effectiveDeck(b), customs: b.loadout.map((_, slot) => b.getCustomProfile(slot)) });

const shockwaveCases = [
  { weapon: 'club', cost: 34, cooldown: 2.5, damage: 13 },
  { weapon: 'mace', cost: 42, cooldown: 3.1, damage: 19 },
  { weapon: 'morning_star', cost: 46, cooldown: 3.7, damage: 24 },
] as const;
const withShockwave = (kit: UnitBuild): UnitBuild => ({ ...kit, supportCardId: TEMP_R3A.id });
const r3Schedules = [[.02], [.013, .027]];
function shockwaveUnit(side: Side, weapon: string): Unit {
  const b = new Battle();
  assert.ok(b.setCustomBuild(0, withShockwave(build(weapon))));
  b.start();
  assert.ok(b.summon(side, 0));
  return b.units[0];
}

test('R3B card identity, exhaustive weapon eligibility, frozen snapshots and atomic rejects', () => {
  expect(TEMP_R3A).toEqual({ id: 'shockwave_40', sourceStt: 40, name: 'Chấn động', sourceRank: 'Cực Phẩm', sourceType: 'Vũ khí',
    splash: { damage: 4, radius: 32 }, extraCost: 12, extraCooldown: .5 });
  expect(ACTIVE_WEAPONS.filter(w => validateBuild(withShockwave(build(w.id))).valid).map(w => w.id))
    .toEqual(shockwaveCases.map(row => row.weapon));
  const plain = equipped('mace', true, 'heavy_armor', 'whetstone');
  const draft = { ...plain, supportCardId: TEMP_R3A.id };
  const base = compileBuild(plain);
  const p = compileBuild(draft);
  expect(p).toEqual({ ...base, cost: base.cost + 12, cooldown: base.cooldown + .5,
    build: { ...base.build, supportCardId: TEMP_R3A.id }, supportCard: TEMP_R3A });
  expect(p.behavior).toBe(SINGLE_TARGET);
  expect(compileBuild(draft)).toEqual(p);
  expect(p.supportCard).toBe(TEMP_R3A);
  for (const object of [p, p.build, p.build.equipment, p.build.equipment.offHand, p.supportCard, TEMP_R3A.splash]) expect(Object.isFrozen(object)).toBe(true);
  expect(Object.hasOwn(base, 'supportCard')).toBe(false);
  expect(Object.hasOwn(base.build, 'supportCardId')).toBe(false);

  const accessor = Object.defineProperty({ ...plain }, 'supportCardId', { get: () => { throw new Error('Getter executed'); } });
  const b = new Battle();
  expect(b.setCustomBuild(0, draft)).toBe(true);
  const before = state(b);
  const invalid = [accessor, Object.assign(Object.create({ supportCardId: TEMP_R3A.id }), plain),
    ...ACTIVE_WEAPONS.filter(w => !shockwaveCases.some(row => row.weapon === w.id)).map(w => withShockwave(build(w.id))),
    withShockwave(build('made_up_weapon')), { ...draft, appearanceId: 'made_up_appearance' },
    withShockwave(equipped('mace', true, 'made_up_armor')), withShockwave(equipped('mace', true, null, 'made_up_accessory')),
    { ...draft, equipment: { ...draft.equipment, offHand: { kind: 'weapon', weaponId: 'club' } } },
    { coreId: 'preset', supportCardId: TEMP_R3A.id }, { ...draft, tier: 'Bạc' },
    { ...draft, equipment: { ...draft.equipment, supportCardId: TEMP_R3A.id } },
    ...['', 'shockwave_41', 40, [], {}, null, undefined].map(supportCardId => ({ ...plain, supportCardId }))];
  for (const rejected of invalid) {
    expect(validateBuild(rejected).valid).toBe(false);
    expect(b.setCustomBuild(0, rejected)).toBe(false);
    expect(state(b)).toBe(before);
  }
  draft.equipment = build('axe').equipment;
  expect(b.getCustomProfile(0)).toEqual(p);
  b.start();
  expect(b.setCustomBuild(0, plain)).toBe(false);
});

for (const { weapon, damage, cost, cooldown } of shockwaveCases) {
  test(`R3B ${weapon} keeps hit timing, with one splash per live secondary at radius 32`, () => {
    const { windup, attackInterval } = compileBuild(build(weapon));
    for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) {
      const enemy = side === 'friendly' ? 'enemy' : 'friendly';
      const x = (value: number) => side === 'friendly' ? value : 960 - value;
      const hitTimes: number[][] = [];
      for (const hasCard of [false, true]) {
        const attacker = hasCard ? shockwaveUnit(side, weapon) : custom(weapon, false, side);
        Object.assign(attacker, { id: 0, x: x(466), speed: 0 });
        const victim = (id: number, position: number, faction: Side = enemy) => ({ ...legacy('shield', faction, id, x(position)), speed: 0, attackIn: 999 });
        const main = victim(1, 494), inside = victim(2, 518), edge = victim(3, 526), outside = victim(4, 526.000001);
        const dead = { ...victim(5, 496), hp: 0 }, ally = victim(6, 470, side);
        const b = arena(attacker, main, inside, edge, outside, dead, ally);
        const times: number[] = [];
        for (let tick = 0; tick < 110 && times.length < 2; tick++) {
          const before = main.hp;
          b.step(schedule[tick % schedule.length]);
          if (main.hp !== before) {
            times.push(b.elapsed);
            expect(b.cardEffects.events).toEqual(hasCard
              ? [{ kind: 'shockwave', unitId: 0, side, targetId: 1, x: x(494), secondaryCount: 2 }]
              : []);
          }
        }
        expect(times).toHaveLength(2);
        expect(times[0]).toBeGreaterThanOrEqual(windup);
        expect(times[1] - times[0]).toBeGreaterThanOrEqual(attackInterval - 1e-7);
        expect([main.hp, inside.hp, edge.hp, outside.hp, dead.hp, ally.hp]).toEqual([150 - 2 * damage, hasCard ? 142 : 150, hasCard ? 142 : 150, 150, 0, 150]);
        expect(b.hits).toBe(side === 'friendly' ? 2 : 0);
        expect([b.playerHp, b.enemyHp]).toEqual([240, 240]);
        hitTimes.push(times);
      }
      expect(hitTimes[0]).toEqual(hitTimes[1]);

      const attacker = { ...shockwaveUnit(side, weapon), x: x(822), speed: 0, engaged: true };
      const deadAtBase = { ...legacy('shield', enemy, 7, x(836)), hp: 0 };
      const nearAlly = { ...legacy('shield', side, 8, x(822)), speed: 0, attackIn: 999 };
      const b = arena(attacker, deadAtBase, nearAlly);
      b.step(schedule[0]);
      expect(side === 'friendly' ? b.enemyHp : b.playerHp).toBe(240 - damage);
      expect([nearAlly.hp, deadAtBase.hp]).toEqual([150, 0]);

      const outOfReach = { ...legacy('shield', enemy, 9, x(800)), speed: 0, attackIn: 999 };
      attacker.x = x(710); attacker.attackIn = 0;
      const waiting = arena(attacker, outOfReach);
      waiting.step(schedule[0]);
      expect([outOfReach.hp, waiting.enemyHp, waiting.playerHp]).toEqual([150, 240, 240]);
    }
  });

  test(`R3B ${weapon} simultaneous Chấn động rounds each barrier once and preserves lethal replies`, () => {
    for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) for (const reverse of [false, true]) {
      const opponent = side === 'friendly' ? 'enemy' : 'friendly';
      const x = (value: number) => side === 'friendly' ? value : 960 - value;
      const first = { ...shockwaveUnit(side, weapon), id: reverse ? 12 : 10, x: x(467), speed: 0, engaged: true, hp: 1 };
      const second = { ...shockwaveUnit(side, weapon), id: 11, x: x(466), speed: 0, engaged: true };
      const target = { ...shockwaveUnit(opponent, weapon), id: 20, x: x(494), speed: 0, engaged: true, hp: 19 };
      const defender = (id: number, barrier: number) => ({ ...custom('mace', true, opponent), id, x: x(520), speed: 0, attackIn: 999, shieldHp: barrier });
      const full = defender(30, 30), low = defender(31, 6);
      const units = [first, second, target, full, low];
      const b = arena(...(reverse ? units.reverse() : units));
      b.step(schedule[0]);
      expect([first.hp, second.hp, target.hp]).toEqual([0, 56, 0]);
      expect([full.shieldHp, full.hp, low.shieldHp, low.hp, low.speed]).toEqual([23, 60, 0, 59, low.profile!.speed + 8]);
      expect(b.units).not.toContain(first);
      expect(b.units).not.toContain(target);
    }
  });

  test(`R3B ${weapon} pays ${cost} Vàng and ${cooldown}s in Solo and isolates the three PvE rosters`, () => {
    const kit = withShockwave(build(weapon));
    const dressed = equipped(weapon, true, 'heavy_armor', 'whetstone');
    const base = compileBuild(dressed);
    expect(compileBuild(withShockwave(dressed))).toEqual({ ...base, shieldHp: 30, hp: 92, cost: cost + 26,
      cooldown: +(cooldown + .2).toFixed(1), supportCard: TEMP_R3A, build: { ...base.build, supportCardId: TEMP_R3A.id } });
    for (const schedule of r3Schedules) {
      const b = new Battle();
      assert.ok(b.setCustomBuild(0, kit));
      const profile = b.getSlotProfile(0);
      expect(profile).toMatchObject({ cost, cooldown, damage });
      assert.ok(b.setCustomBuild(1, kit));
      expect(b.getSlotProfile(1)).toEqual(profile);
      expect(b.getSlotProfile(1)).not.toBe(profile);
      expect(b.getCustomProfile(1)!.build.equipment).not.toBe(b.getCustomProfile(0)!.build.equipment);
      assert.ok(b.clearCustomBuild(1));
      expect(b.getSlotProfile(0)).toBe(profile);
      b.start();
      for (const side of ['friendly', 'enemy'] as const) {
        b.gold[side] = cost - 1;
        expect(b.summon(side, 0)).toBe(false);
        expect(b.gold[side]).toBe(cost - 1);
        b.gold[side] = 100;
        assert.ok(b.summon(side, 0));
        expect(b.units.at(-1)).toMatchObject({ side, kind: 'sword', sourceSlot: 0, profile, damage, attackInterval: profile.attackInterval });
        expect(b.units.at(-1)!.profile).toBe(profile);
        expect([b.gold[side], b.cooldowns[side][0]]).toEqual([100 - cost, cooldown]);
        expect(b.summon(side, 0)).toBe(false);
      }
      b.cooldowns.enemy.fill(20, 1);
      for (let tick = 0; b.cooldowns.friendly[0] > 0; tick++) b.step(schedule[tick % schedule.length]);
      const readyGold = b.gold.friendly;
      assert.ok(b.summon('friendly', 0));
      expect(b.gold.friendly).toBe(readyGold - cost);
      expect(b.units.filter(u => u.side === 'friendly' && u.profile === profile)).toHaveLength(2);
      b.start();
      expect(b.getSideSlotProfile('enemy', 0)).toBe(profile);
      expect(b.getSlotProfile(0)).toBe(profile);
      for (const mode of ['raid', 'line', 'command'] as const) {
        b.prepare(); assert.ok(b.setMode(mode));
        const bot = b.loadout.map((_, slot) => b.getSideSlotProfile('enemy', slot));
        expect(bot.every(p => !Object.hasOwn(p, 'supportCard'))).toBe(true);
        b.start();
        assert.ok(b.summon('enemy', 0));
        expect(b.gold.enemy).toBe(100 - bot[0].cost);
        expect(b.units[0].profile?.supportCard).toBeUndefined();
        b.prepare(); assert.ok(b.clearCustomBuild(0));
        expect(b.loadout.map((_, slot) => b.getSideSlotProfile('enemy', slot))).toEqual(bot);
        assert.ok(b.setCustomBuild(0, kit));
        expect(b.getSideSlotProfile('friendly', 0)).toEqual(profile);
        expect(b.loadout.map((_, slot) => b.getSideSlotProfile('enemy', slot))).toEqual(bot);
      }
    }
  });
}

const withRegeneration = (kit: UnitBuild): UnitBuild => ({ ...kit, supportCardId: TEMP_R3C.id });

test('R3C closed single-card build, armor matrix, paid Solo mirrors and fixed PvE decks', () => {
  expect(TEMP_R3C).toEqual({ id: 'regeneration_57', name: 'Tái tạo', sourceStt: 57, sourceRank: 'Cực Phẩm',
    sourceType: 'Giáp', sourceEffect: 'Hồi 1 phần hp mỗi 3 giây',
    regeneration: { hp: 6, interval: 3 }, extraCost: 8, extraCooldown: .3 });
  const b = new Battle();
  for (const armor of TEMP_R2D_ARMORS) {
    const kit = equipped('mace', true, armor.id, 'swift_charm');
    const plain = compileBuild(kit);
    const draft = withRegeneration(kit);
    assert.ok(b.setCustomBuild(0, draft));
    const paid = compileBuild(JSON.parse(JSON.stringify(draft)));
    expect(b.getCustomProfile(0)).toEqual(paid);
    expect(paid).toEqual({ ...plain, cost: plain.cost + 8, cooldown: 2.9,
      build: { ...plain.build, supportCardId: TEMP_R3C.id }, supportCard: TEMP_R3C });
    for (const value of [paid, paid.build, paid.build.equipment, paid.build.equipment.offHand, paid.supportCard, TEMP_R3C.regeneration]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(compileBuild(withShockwave(kit)).supportCard).toBe(TEMP_R3A);
  }
  const forged = withRegeneration(equipped('mace', false, 'light_armor'));
  const invalid = [
    withRegeneration(build('mace')), withRegeneration(equipped('mace')), withRegeneration(equipped('mace', true, 'fake')),
    withRegeneration(equipped('greatsword', true, 'heavy_armor')), { ...forged, coreId: 'preset' },
    { ...forged, supportCardId: [TEMP_R3A.id, TEMP_R3C.id] }, { ...forged, supportCardId: 57 },
    { ...forged, supportCardId: 'regeneration_58' }, { ...forged, supportCardIds: [TEMP_R3A.id] },
    { ...forged, equipment: { ...forged.equipment, supportCardId: TEMP_R3A.id } },
    Object.assign(Object.create({ supportCardId: TEMP_R3C.id }), forged),
    Object.defineProperty({ ...forged }, 'supportCardId', { get: () => { throw new Error('Getter called'); } }),
    { ...forged, equipment: Object.defineProperty({ ...forged.equipment }, 'armor', { get: () => { throw new Error('Getter called'); } }) },
  ];
  const before = state(b);
  for (const draft of invalid) {
    expect(validateBuild(draft).valid).toBe(false);
    expect(b.setCustomBuild(0, draft)).toBe(false);
    expect(state(b)).toBe(before);
  }
  const p = b.getCustomProfile(0)!;
  expect([p.cost, p.cooldown]).toEqual([63, 2.9]);
  b.start();
  for (const side of ['friendly', 'enemy'] as const) {
    b.gold[side] = 62;
    expect(b.summon(side, 0)).toBe(false);
    expect(b.gold[side]).toBe(62);
    b.gold[side] = 100;
    assert.ok(b.summon(side, 0));
    expect([b.gold[side], b.cooldowns[side][0]]).toEqual([37, 2.9]);
    expect(b.units.at(-1)!.profile).toBe(p);
    expect(b.units.at(-1)!.nextRegenerationAt).toBe(3);
    expect(b.summon(side, 0)).toBe(false);
  }
  b.start();
  expect(b.getSideCustomProfile('enemy', 0)).toBe(p);
  expect(b.units).toEqual([]);
  for (const mode of ['raid', 'line', 'command'] as const) {
    b.prepare(); assert.ok(b.setMode(mode));
    const bot = b.loadout.map((_, slot) => b.getSideSlotProfile('enemy', slot));
    b.start(); assert.ok(b.summon('enemy', 0));
    expect(b.gold.enemy).toBe(100 - bot[0].cost);
    expect(b.units[0]).not.toHaveProperty('nextRegenerationAt');
    b.prepare(); assert.ok(b.clearCustomBuild(0));
    expect(b.loadout.map((_, slot) => b.getSideSlotProfile('enemy', slot))).toEqual(bot);
    assert.ok(b.setCustomBuild(0, p.build));
  }
});

test('R3C staggered paid summons, pulse boundary, cap, full-HP skip and no tick debt', () => {
  for (const schedule of r3Schedules) {
    const b = new Battle();
    assert.ok(b.setCustomBuild(0, withRegeneration(equipped('club', false, 'light_armor'))));
    assert.ok(b.setCustomBuild(1, withRegeneration(equipped('club', false, 'heavy_armor', 'vital_charm'))));
    b.start();
    b.cooldowns.enemy.fill(999);
    b.cooldowns.enemy[0] = b.cooldowns.enemy[1] = 0;
    const spawn = (side: Side, slot: number) => {
      assert.ok(b.summon(side, slot));
      const u = b.units.at(-1)!;
      u.speed = 0;
      return u;
    };
    const first = spawn('friendly', 0), full = spawn('enemy', 0), heavy = spawn('enemy', 1);
    first.hp -= 4;
    heavy.hp -= 100;
    b.cooldowns.enemy.fill(999);
    let frame = 0;
    const advance = (time: number) => {
      while (time - b.elapsed > 1e-10) b.step(Math.min(schedule[frame++ % schedule.length], time - b.elapsed));
    };
    advance(1.5);
    const late = spawn('friendly', 1);
    late.hp -= 10;
    expect([first.nextRegenerationAt, late.nextRegenerationAt]).toEqual([3, 4.5]);
    advance(3 - 2e-7);
    expect([first.hp, late.hp, full.hp, heavy.hp]).toEqual([64, 94, 68, 4]);
    expect(b.cardEffects.events).toEqual([]);
    b.step(1.5e-7); // Within the tolerance of the first pulse.
    expect([first.hp, late.hp, full.hp, heavy.hp]).toEqual([68, 94, 68, 10]);
    expect(b.cardEffects.events).toEqual([
      { kind: 'regeneration', unitId: first.id, side: 'friendly', amount: 4 },
      { kind: 'regeneration', unitId: heavy.id, side: 'enemy', amount: 6 },
    ]);
    full.hp -= 10;
    b.step(500); // Background delta still advances by only .05s.
    expect(b.cardEffects.events).toEqual([]);
    expect(b.elapsed).toBeCloseTo(3.05, 5);
    expect([first.hp, late.hp, full.hp, heavy.hp]).toEqual([68, 94, 58, 10]);
    advance(4.5);
    expect([late.hp, late.nextRegenerationAt]).toEqual([100, 7.5]);
    advance(6);
    expect([first.hp, full.hp, heavy.hp, heavy.nextRegenerationAt]).toEqual([68, 64, 16, 9]);
    advance(7.5);
    expect(late.hp).toBe(104);
  }
});

test('R3C resolves simultaneous lethal hits, shield mitigation and overflow before healing', () => {
  for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) for (const lethal of [false, true]) {
    const opponent = side === 'friendly' ? 'enemy' : 'friendly';
    const x = (value: number) => side === 'friendly' ? value : 960 - value;
    const source = new Battle();
    assert.ok(source.setCustomBuild(0, withRegeneration(equipped('club', true, 'light_armor'))));
    source.start(); assert.ok(source.summon(side, 0));
    const target = Object.assign(source.units[0], { id: 10, x: x(466), hp: lethal ? 5 : 68, speed: 0, engaged: true });
    const foe = (id: number, damage: number) => ({ ...legacy('sword', opponent, id, x(494)), hp: 13, damage, speed: 0, engaged: true });
    const first = foe(1, 12), second = foe(2, 28);
    const b = arena(second, target, first);
    b.elapsed = 3 - schedule[0];
    b.step(schedule[0]); // 40 incoming, barrier covers 35; lethal and counter-hit resolve before the pulse.
    expect([target.hp, target.shieldHp, target.speed, first.hp, second.hp]).toEqual([lethal ? 0 : 68, 0, 93, 0, 13]);
    expect(b.units.includes(target)).toBe(!lethal);
    expect(target.nextRegenerationAt).toBe(lethal ? 3 : 6);
    expect(target.attackIn).toBe(.8);
    if (!lethal) {
      second.attackIn = 999;
      target.attackIn = 999;
      target.hp -= 10;
      b.elapsed = 6 - schedule[0];
      b.step(schedule[0]);
      expect([target.hp, target.shieldHp, target.speed]).toEqual([64, 0, 93]);
    }
  }
});

test('R3C terminal base damage stops a due pulse and does not heal other targets', () => {
  const b = new Battle();
  assert.ok(b.setCustomBuild(0, withRegeneration(equipped('club', false, 'light_armor'))));
  b.start(); assert.ok(b.summon('friendly', 0));
  const healer = b.units[0];
  healer.hp -= 20; healer.speed = 0;
  const neighbor = { ...legacy('sword', 'friendly', 1, 140), hp: 25, speed: 0 };
  b.units.push(neighbor);
  b.cooldowns.enemy.fill(999);
  b.playerHp = 200;
  b.elapsed = 2.98;
  b.step(.02);
  expect([healer.hp, neighbor.hp, b.playerHp, b.enemyHp]).toEqual([54, 25, 200, 240]);
  healer.hp -= 20;
  b.units.push({ ...legacy('sword', 'friendly', 2, 822), speed: 0, engaged: true });
  b.enemyHp = 1; b.elapsed = 5.98;
  b.step(.02);
  expect([b.phase, healer.hp, neighbor.hp, b.playerHp, b.enemyHp, healer.nextRegenerationAt]).toEqual(['won', 34, 25, 200, 0, 6]);
  b.step(.05);
  expect([healer.hp, b.elapsed]).toEqual([34, 6]);
});

const withLifesteal = (kit: UnitBuild): UnitBuild => ({ ...kit, supportCardId: TEMP_R3D.id });

test('R3D closed single-card contract, paid Mace mirror, replacement and fixed PvE rosters', () => {
  expect(TEMP_R3D).toEqual({ id: 'lifesteal_41', sourceStt: 41, name: 'Hấp huyết', sourceRank: 'Cực Phẩm', sourceType: 'Vũ khí',
    sourceEffect: 'Hồi máu bằng 1 phần sát thương đã gây ra ', lifestealPercent: 20, extraCost: 10, extraCooldown: .3 });
  const kit = build('mace');
  const draft = withLifesteal(kit);
  const profile = compileBuild(draft);
  expect(profile).toEqual({ ...compileBuild(kit), build: draft, supportCard: TEMP_R3D, cost: 40, cooldown: 2.9 });
  expect(profile.supportCard).toBe(TEMP_R3D);
  expect([profile, profile.build, profile.build.equipment, profile.build.equipment.offHand, TEMP_R3D].every(Object.isFrozen)).toBe(true);
  const b = new Battle();
  assert.ok(b.setCustomBuild(0, draft));
  const before = state(b);
  const invalid = [
    ...ACTIVE_WEAPONS.filter(w => w.id !== 'mace').map(w => withLifesteal(build(w.id))),
    withLifesteal(build('fake_mace')), { ...draft, coreId: 'preset' },
    { ...draft, supportCardId: 41 }, { ...draft, supportCardId: 'lifesteal_42' },
    { ...draft, supportCardId: [TEMP_R3A.id, TEMP_R3C.id, TEMP_R3D.id] },
    { ...draft, equipment: { ...draft.equipment, lifestealPercent: 100 } },
    { ...draft, profile }, JSON.parse(JSON.stringify(profile)),
    { ...draft, ['__proto__']: {} }, Object.assign(Object.create({ supportCardId: TEMP_R3D.id }), kit),
    Object.defineProperty({ ...draft }, 'supportCardId', { get: () => { throw new Error('Getter called'); } }),
  ];
  for (const rejected of invalid) {
    expect(validateBuild(rejected).valid).toBe(false);
    expect(b.setCustomBuild(0, rejected)).toBe(false);
    expect(state(b)).toBe(before);
  }
  const armored = equipped('mace', true, 'light_armor');
  for (const [make, card, cost, cd] of [
    [withShockwave, TEMP_R3A, 54, 3.1], [withRegeneration, TEMP_R3C, 50, 2.9], [withLifesteal, TEMP_R3D, 52, 2.9],
  ] as const) {
    assert.ok(b.setCustomBuild(1, make(armored)));
    expect(b.getCustomProfile(1)).toEqual({ ...compileBuild(armored), cost, cooldown: cd, supportCard: card,
      build: { ...armored, supportCardId: card.id } });
    expect(b.getCustomProfile(0)).toEqual(profile);
  }
  assert.ok(b.clearCustomBuild(1));
  b.start();
  for (const side of ['friendly', 'enemy'] as const) {
    b.gold[side] = 39;
    expect(b.summon(side, 0)).toBe(false);
    expect(b.gold[side]).toBe(39);
    b.gold[side] = 100;
    assert.ok(b.summon(side, 0));
    expect([b.gold[side], b.cooldowns[side][0]]).toEqual([60, 2.9]);
    expect(b.units.at(-1)!.profile).toBe(b.getCustomProfile(0));
    expect(b.units.at(-1)).not.toHaveProperty('nextRegenerationAt');
    expect(b.summon(side, 0)).toBe(false);
  }
  b.start();
  expect(b.getSideCustomProfile('enemy', 0)).toBe(b.getCustomProfile(0));
  expect(b.units).toHaveLength(0);
  for (const mode of ['raid', 'line', 'command'] as const) {
    b.prepare(); assert.ok(b.setMode(mode));
    expect(b.getSlotProfile(0)).toEqual(profile);
    for (let slot = 0; slot < 5; slot++) expect(b.getSideCustomProfile('enemy', slot)?.supportCard).toBeUndefined();
    b.start(); assert.ok(b.summon('enemy', 0));
    expect(b.units[0].profile?.supportCard).toBeUndefined();
  }
});

function lifestealMace(side: Side, shield = false, accessory: string | null = null): Unit {
  const b = new Battle();
  assert.ok(b.setCustomBuild(0, withLifesteal(equipped('mace', shield, null, accessory))));
  b.start(); assert.ok(b.summon(side, 0));
  return b.units[0];
}

test('R3D once per hit near the tick boundary, body-only damage, overkill, floor and HP cap', () => {
  const cases = [
    // Attacker HP, target HP, barrier before, target body loss, barrier after, heal.
    [60, 60, 0, 19, 0, 0], [59, 60, 0, 19, 0, 1], [40, 60, 0, 19, 0, 3],
    [40, 9, 0, 9, 0, 1], [40, 4, 0, 4, 0, 0], [40, 60, 30, 0, 13, 0], [40, 60, 4, 15, 0, 3],
  ];
  for (const schedule of r3Schedules) for (const [hp, targetHp, barrier, bodyLoss, barrierAfter, heal] of cases) {
    const mace = Object.assign(lifestealMace('friendly', true), { id: 0, x: 466, speed: 0, hp, shieldHp: 0, engaged: true,
      attackIn: schedule[0] + 2e-7 });
    const foe = Object.assign(custom('mace', true, 'enemy'), { id: 1, x: 494, speed: 0, hp: targetHp, shieldHp: barrier, attackIn: 999 });
    const b = arena(mace, foe);
    b.step(schedule[0]);
    expect([mace.hp, foe.hp]).toEqual([hp, targetHp]);
    b.step(1.5e-7);
    expect([mace.hp, mace.shieldHp, foe.hp, foe.shieldHp, mace.attackIn, b.hits]).toEqual([hp + heal, 0, targetHp - bodyLoss, barrierAfter, 1, 1]);
    expect(b.cardEffects.events).toEqual(heal ? [{ kind: 'lifesteal', unitId: 0, side: 'friendly', amount: heal }] : []);
    if (barrier === 4) expect(foe.speed).toBe(93);
    b.step(600);
    expect(b.cardEffects.events).toEqual([]);
    expect(b.elapsed).toBeCloseTo(schedule[0] + .05, 5);
    expect([mace.hp, b.hits]).toEqual([hp + heal, 1]);
  }
});

test('R3D apportions a shared shield and overkill to card and plain attackers independently of side and ID', () => {
  for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) {
    for (const reverse of [false, true]) for (const targetHp of [60, 25]) {
      const opponent = side === 'friendly' ? 'enemy' : 'friendly';
      const x = (value: number) => side === 'friendly' ? value : 960 - value;
      const at = { x: x(466), speed: 0, engaged: true, hp: 30 };
      const first = Object.assign(lifestealMace(side), at, { id: reverse ? 3 : 1 });
      const second = Object.assign(lifestealMace(side, false, 'whetstone'), at, { id: 2 });
      const plain = Object.assign(legacy('axe', side, reverse ? 1 : 3, at.x), at);
      const foe = Object.assign(custom('mace', true, opponent), { id: 4, x: x(494), speed: 0, hp: targetHp, attackIn: 999 });
      const b = arena(...(reverse ? [foe, plain, second, first] : [first, second, plain, foe]));
      b.step(schedule[0]);
      // 19+23+26 raw, 35 covered, at most 33 body loss. Shares use the full 68 raw.
      const loss = Math.min(targetHp, 33);
      const shares = [19, 23, 26].map(raw => loss * raw / 68);
      expect(shares.reduce((sum, share) => sum + share)).toBeCloseTo(loss, 12);
      expect([first.hp, second.hp, plain.hp, foe.hp, foe.shieldHp, foe.speed])
        .toEqual([31, targetHp === 60 ? 32 : 31, 30, targetHp - loss, 0, 93]);
      expect(b.cardEffects.events).toEqual([
        { kind: 'lifesteal', unitId: first.id, side, amount: 1 },
        { kind: 'lifesteal', unitId: second.id, side, amount: targetHp === 60 ? 2 : 1 },
      ].sort((a, b) => a.unitId - b.unitId));
    }
  }
});

test('R3D preserves lethal replies and grants no heal for allies, base damage or terminal steps', () => {
  for (const schedule of r3Schedules) {
    for (const rightHp of [10, 39]) {
      const left = Object.assign(lifestealMace('friendly'), { id: 5, x: 466, speed: 0, hp: 10, engaged: true });
      const right = Object.assign(lifestealMace('enemy'), { id: 1, x: 494, speed: 0, hp: rightHp, engaged: true });
      const b = arena(right, left);
      b.step(schedule[0]);
      expect([left.hp, right.hp, left.flash, right.flash]).toEqual([0, rightHp === 10 ? 0 : 22, .15, .15]);
      expect(b.units).toEqual(rightHp === 10 ? [] : [right]);
      expect(b.cardEffects.events).toEqual(rightHp === 10 ? [] : [{ kind: 'lifesteal', unitId: 1, side: 'enemy', amount: 2 }]);
    }
    const attacker = Object.assign(lifestealMace('friendly'), { id: 0, x: 700, speed: 0, hp: 30, engaged: true });
    const ally = { ...legacy('sword', 'friendly', 1, 705), hp: 35, speed: 0, attackIn: 999 };
    const b = arena(attacker, ally);
    b.step(schedule[0]);
    expect([attacker.hp, ally.hp, b.enemyHp, b.hits]).toEqual([30, 35, 240, 0]);
    attacker.x = 822; attacker.engaged = true;
    b.step(schedule[0]);
    expect([attacker.hp, ally.hp, b.enemyHp]).toEqual([30, 35, 221]);
    b.enemyHp = 1; attacker.attackIn = 0;
    b.step(schedule[0]);
    expect([b.phase, attacker.hp, b.enemyHp]).toEqual(['won', 30, 0]);
    expect(b.cardEffects.events).toEqual([]);
    const terminal = state(b);
    b.step(.05);
    expect(state(b)).toBe(terminal);

    const fighter = Object.assign(lifestealMace('friendly'), { id: 0, x: 466, speed: 0, hp: 30, engaged: true });
    const foe = { ...legacy('shield', 'enemy', 1, 494), speed: 0, attackIn: 999 };
    const ending = arena(fighter, foe);
    ending.enemyHp = 0; // Exercise an otherwise valid unit hit on the terminal step.
    ending.step(schedule[0]);
    expect([ending.phase, fighter.hp, foe.hp]).toEqual(['won', 30, 131]);
    expect(ending.cardEffects.events).toEqual([]);
  }
});

test('R3D.1 shockwave snapshots count actual secondary impacts and stay immutable, bounded and round-scoped', () => {
  const mace = shockwaveUnit('friendly', 'mace');
  const main = { ...legacy('shield', 'enemy', 40, 494), speed: 0, attackIn: 999 };
  const other = Object.assign(custom('mace', true, 'enemy'), { id: 41, x: 518, speed: 0, attackIn: 999 });
  const swing = (unit: Unit, id: number) => ({ ...unit, id, x: 466, speed: 0, engaged: true });
  const single = arena(swing(mace, 0), main);
  single.step(.02);
  expect(single.cardEffects.events).toEqual([]);
  const hammer = arena(swing(custom('war_hammer'), 0), { ...main }, { ...other });
  hammer.step(.02);
  expect(hammer.cardEffects.events).toEqual([]);
  const splash = arena(swing(mace, 0), main, other);
  splash.step(.02);
  expect([other.hp, other.shieldHp]).toEqual([60, 26]);
  const prior = splash.cardEffects;
  expect(prior.events).toEqual([{ kind: 'shockwave', unitId: 0, side: 'friendly', targetId: 40, x: 494, secondaryCount: 1 }]);
  expect([prior, prior.events, prior.events[0]].every(Object.isFrozen)).toBe(true);
  expect(splash.cardEffects).toBe(prior);
  expect(JSON.stringify(splash)).not.toContain('cardEffects');
  splash.step(.02);
  expect(splash.cardEffects.events).toEqual([]);
  splash.start();
  expect(splash.cardEffects).toEqual({ round: prior.round + 1, time: 0, events: [] });
  const crowded = arena(...Array.from({ length: 36 }, (_, id) => swing(mace, id)),
    { ...main, hp: 150 }, { ...other, hp: 60, shieldHp: 30 });
  crowded.step(.02);
  expect(crowded.hits).toBe(36);
  expect(crowded.cardEffects.events).toHaveLength(32);
  expect(crowded.cardEffects.events.every((event, id) => event.unitId === id)).toBe(true);
});

test('R3E registry keeps the entire weapon and armor matrix closed and snapshot modifiers exact', () => {
  const legacyCards = SUPPORT_CARDS.filter(card => card.kind === 'lifesteal' || card.kind === 'shockwave' || card.kind === 'regeneration');
  expect(legacyCards.map(({ kind, definition }) => [kind, definition.id])).toEqual([
    ['lifesteal', 'lifesteal_41'], ['shockwave', 'shockwave_40'], ['regeneration', 'regeneration_57'],
  ]);
  expect(Object.isFrozen(SUPPORT_CARDS)).toBe(true);
  for (const id of ['constructor', '__proto__', 'toString', 'not_a_card', 40, { id: TEMP_R3A.id }]) {
    expect(findSupportCard(id)).toBeUndefined();
  }
  const arms = [null, 'light_armor', 'chain_armor', 'heavy_armor'];
  for (const card of legacyCards) {
    expect(findSupportCard(card.definition.id)).toBe(card);
    expect([card, card.definition, card.equipment].every(Object.isFrozen)).toBe(true);
    if (card.equipment.kind === 'weapon') expect(Object.isFrozen(card.equipment.ids)).toBe(true);
  }
  for (const weapon of ACTIVE_WEAPONS) for (const armor of arms) for (const shield of [false, true]) {
    const plain = equipped(weapon.id, shield, armor, 'whetstone');
    for (const card of legacyCards) {
      const { definition } = card;
      const eligible = (!shield || weapon.gripClass === 'one_hand') && (
        definition.id === TEMP_R3A.id ? ['club', 'mace', 'morning_star'].includes(weapon.id)
          : definition.id === TEMP_R3D.id ? weapon.id === 'mace' : armor !== null
      );
      const draft = { ...plain, supportCardId: definition.id };
      expect(validateBuild(draft).valid).toBe(eligible);
      if (eligible) {
        const base = compileBuild(plain), compiled = compileBuild(draft);
        expect(compiled).toEqual({ ...base, cost: base.cost + definition.extraCost,
          cooldown: Number((base.cooldown + definition.extraCooldown).toFixed(3)),
          build: { ...base.build, supportCardId: definition.id }, supportCard: definition });
        expect(compiled.supportCard).toBe(definition);
        expect(compiled.build.equipment).not.toBe(draft.equipment);
      }
    }
  }
});

const r3fCards = [
  ['fire_enchant_20', 20, 'Vũ khí', 10, .3], ['ice_enchant_21', 21, 'Vũ khí', 10, .3],
  ['fire_armor_48', 48, 'Giáp', 6, .2], ['ice_armor_49', 49, 'Giáp', 6, .2],
  ['fire_accessory_60', 60, 'Phụ kiện', 5, .2], ['ice_accessory_61', 61, 'Phụ kiện', 5, .2],
] as const;
const cardBuild = (kit: UnitBuild, supportCardId: NonNullable<UnitBuild['supportCardId']>): UnitBuild => ({ ...kit, supportCardId });

test('R3 weapon compatibility: each paid elemental attack hits once per real target on either side', () => {
  const enchants = SUPPORT_CARDS.filter(card => card.kind === 'enchant');
  expect(ACTIVE_WEAPONS).toHaveLength(23);
  for (const side of ['friendly', 'enemy'] as const) for (const weapon of ACTIVE_WEAPONS) for (const card of enchants) {
    const b = new Battle(), sign = side === 'friendly' ? 1 : -1;
    const foe = side === 'friendly' ? 'enemy' : 'friendly';
    expect(b.setCustomBuild(0, cardBuild(build(weapon.id), card.definition.id))).toBe(true);
    b.start();
    expect(b.summon(side, 0)).toBe(true);
    const attacker = b.units[0];
    Object.assign(attacker, { x: 480 - Math.min(weapon.attackRange, 25) * sign, speed: 0, engaged: true });
    const target = (id: number, offset: number, faction: Side = foe) => ({
      ...legacy('shield', faction, id, 480 + offset * sign), attackIn: 99, speed: 0,
    });
    const primary = target(1, 0), splash = target(2, 40), outside = target(3, 40.00001);
    const dead = { ...target(4, 20), hp: 0 }, ally = target(5, -24, side);
    const duel = arena(attacker, ally, dead, outside, splash, primary);
    duel.step(.02);
    const element = card.definition.element, bonus = ELEMENT_RULES[element].damage;
    const nativeSplash = weapon.behavior.kind === 'splash';
    expect(primary.hp).toBe(primary.maxHp - attacker.damage - bonus);
    expect(splash.hp).toBe(splash.maxHp - (nativeSplash ? 10 + bonus : 0));
    expect([outside.hp, ally.hp]).toEqual([outside.maxHp, ally.maxHp]);
    expect(duel.cardEffects.events.flatMap(event => event.kind === 'elemental-hit' ? [[event.unitId, event.element, event.amount]] : []))
      .toEqual((nativeSplash ? [1, 2] : [1]).map(id => [id, element, bonus]));
    duel.step(.02);
    expect(duel.cardEffects.events.filter(event => event.kind === 'elemental-hit')).toEqual([]);
  }
});

test('R3 native splash uses resistance and barrier per target; Chấn động remains physical', () => {
  const fight = (weapon: 'war_hammer' | 'mace') => {
    const source = new Battle();
    expect(source.setCustomBuild(0, weapon === 'war_hammer' ? cardBuild(build(weapon), 'fire_enchant_20') : {
      ...build(weapon), equipment: { ...build(weapon).equipment, socketRarity: { weapon: 'Siêu hiếm' } },
      cardSockets: { weapon: ['fire_enchant_20', 'shockwave_40'] },
    })).toBe(true);
    source.start();
    expect(source.summon('friendly', 0)).toBe(true);
    const attacker = Object.assign(source.units[0], { x: 452, speed: 0, engaged: true, elementSeed: 1 });
    const primary = { ...legacy('shield', 'enemy', 1, 480), speed: 0, attackIn: 99 };
    const secondary = { ...elementUnit('enemy', 2, 'fire_armor_48', true), x: 500, attackIn: 99 };
    const duel = arena(attacker, primary, secondary);
    duel.step(.02);
    expect(secondary.hp).toBe(secondary.maxHp);
    expect(primary.burn).toHaveLength(1);
    return { secondary, effects: duel.cardEffects.events };
  };
  const native = fight('war_hammer');
  expect(native.secondary.shieldHp).toBe(19);
  expect(native.effects).toContainEqual(expect.objectContaining({ kind: 'resistance', unitId: 2, amount: .75 }));
  const card = fight('mace');
  expect(card.secondary.shieldHp).toBe(26);
  expect(card.effects.filter(effect => effect.kind === 'elemental-hit').map(effect => effect.unitId)).toEqual([1]);
  expect(card.effects).toContainEqual(expect.objectContaining({ kind: 'shockwave', secondaryCount: 1 }));
});

test('R3F exact source IDs, equipment matrix, frozen drafts, paid mirror and fixed PvE slots', () => {
  expect(SUPPORT_CARDS.filter(card => 'element' in card.definition && ['fire', 'ice'].includes(card.definition.element))).toHaveLength(6);
  for (const [id, sourceStt, sourceType, extraCost, extraCooldown] of r3fCards) {
    const entry = findSupportCard(id)!;
    expect(entry.definition).toMatchObject({ id, sourceStt, sourceType, sourceRank: 'Siêu hiếm', extraCost, extraCooldown });
    expect(Object.isFrozen(entry.definition)).toBe(true);
    for (const weapon of ACTIVE_WEAPONS) for (const armor of [null, ...TEMP_R2D_ARMORS.map(a => a.id)]) {
      for (const accessory of [null, ...TEMP_R2D_ACCESSORIES.map(a => a.id)]) {
        const plain = equipped(weapon.id, false, armor, accessory);
        const draft = cardBuild(plain, id);
        const allowed = sourceType === 'Vũ khí' ? true
          : sourceType === 'Giáp' ? !!armor : !!accessory;
        expect(validateBuild(draft).valid).toBe(allowed);
        if (!allowed) continue;
        const profile = compileBuild(draft), base = compileBuild(plain);
        expect(profile).toEqual({ ...base, build: { ...base.build, supportCardId: id },
          cost: base.cost + extraCost, cooldown: Number((base.cooldown + extraCooldown).toFixed(3)), supportCard: entry.definition });
        expect(Object.isFrozen(profile.build.equipment)).toBe(true);
      }
    }
    const b = new Battle(), kit = cardBuild(equipped('mace', true, 'heavy_armor', 'whetstone'), id);
    expect(b.setCustomBuild(0, kit)).toBe(true);
    const base = b.getSideSlotProfile('friendly', 0);
    for (const stale of [{ ...kit, equipment: { ...kit.equipment, mainHand: 'longbow' } },
      { ...kit, supportCardId: [id, 'shockwave_40'] }, { ...kit, supportCardId: 'fire_armor_60' },
      { ...kit, rarity: 'Bạc' }, Object.create(kit), { ...kit, get supportCardId() { throw new Error('forged'); } }]) {
      expect(b.setCustomBuild(0, stale)).toBe(false);
      expect(b.getSideSlotProfile('friendly', 0)).toBe(base);
    }
    expect(b.getSideSlotProfile('enemy', 0)).toBe(base);
    b.start();
    b.gold.friendly = b.gold.enemy = 125;
    for (const side of ['friendly', 'enemy'] as const) {
      expect(b.summon(side, 0)).toBe(true);
      expect(b.gold[side]).toBe(125 - base.cost);
      expect(b.cooldowns[side][0]).toBe(base.cooldown);
      expect(b.summon(side, 0)).toBe(false);
    }
    expect(b.units[0].elementSeed).toBe(b.units[1].elementSeed);
    b.prepare();
    for (const mode of ['raid', 'line', 'command'] as const) {
      expect(b.setMode(mode)).toBe(true);
      for (let slot = 0; slot < 5; slot++) expect(b.getSideCustomProfile('enemy', slot)?.supportCard).toBeUndefined();
    }
  }
});

function elementUnit(side: Side, id: number, card: NonNullable<UnitBuild['supportCardId']>, shield = false): Unit {
  const b = new Battle();
  assert.ok(b.setCustomBuild(0, cardBuild(equipped('mace', shield, 'heavy_armor', 'vital_charm'), card)));
  b.start(); assert.ok(b.summon(side, 0));
  return { ...b.units[0], id, x: side === 'friendly' ? 452 : 480, speed: 0, engaged: true };
}

function advanceR3F(b: Battle, schedule: number[], duration: number): void {
  const end = b.elapsed + duration;
  for (let i = 0; b.elapsed < end - 1e-8; i++) b.step(Math.min(schedule[i % schedule.length], end - b.elapsed));
}

test('R3F matching resistance protects only elemental damage and halves or reduces the actual proc threshold', () => {
  for (const schedule of r3Schedules) {
    for (const [attack, defenses, amounts, seed] of [
      ['fire_enchant_20', ['fire_armor_48', 'fire_accessory_60', 'ice_armor_49'], [2.25, 2.55, 3], 3],
      ['ice_enchant_21', ['ice_armor_49', 'ice_accessory_61', 'fire_accessory_60'], [1.5, 1.7, 2], 3],
    ] as const) {
      for (const [i, defense] of defenses.entries()) {
        const attacker = { ...elementUnit('friendly', 0, attack), elementSeed: seed };
        const target = { ...elementUnit('enemy', 1, defense), attackIn: 99 };
        const b = arena(attacker, target);
        b.step(schedule[0]);
        expect(target.hp).toBe(Number((target.maxHp - 19 - amounts[i]).toFixed(2)));
        expect(b.cardEffects.events.some(e => e.kind === 'resistance' && e.unitId === 1)).toBe(i < 2);
        // Seed 3 rolls 1107 bp: blocked by fire armor, not fire accessory, and blocked by both ice resists.
        expect(!!(target.burn ?? target.frozenUntil)).toBe(i === 2 || (attack === 'fire_enchant_20' && i === 1));
        expect(b.cardEffects.events.some(e => e.kind === 'resistance' && e.prevented)).toBe(i < 2 && !(attack === 'fire_enchant_20' && i === 1));
      }
    }
  }
});

const burnStack = (next: number, until = next + 2) => ({ next, until, interval: 1, damage: 1 });

test('R3F / Alignment staggered burn stacks keep independent ticks, bypass barrier and stop a dying victim', () => {
  for (const schedule of r3Schedules) {
    const attacker = { ...elementUnit('friendly', 0, 'fire_enchant_20'), elementSeed: 1 };
    const target = { ...elementUnit('enemy', 1, 'fire_armor_48', true), attackIn: 99 };
    const b = arena(attacker, target);
    b.step(schedule[0]);
    expect(target.hp).toBe(target.maxHp);
    expect(target.shieldHp).toBe(11);
    const next = target.burn![0].next;
    attacker.attackIn = .5;
    attacker.elementSeed = 1;
    advanceR3F(b, schedule, .51);
    expect(target.burn).toHaveLength(2);
    expect(target.burn![0].next).toBe(next);
    expect(target.burn![0].until).toBeCloseTo(next + 2, 8);
    const secondTick = target.burn![1].next;
    expect(secondTick).toBeGreaterThan(next);
    attacker.attackIn = 99;
    const hp = target.hp, barrier = target.shieldHp;
    const previous = b.elapsed;
    b.step(60);
    expect(b.elapsed - previous).toBeCloseTo(.05, 8);
    expect(target.hp).toBe(hp);
    advanceR3F(b, schedule, next - b.elapsed - .001);
    expect(target.hp).toBe(hp);
    advanceR3F(b, schedule, .001);
    expect(target.hp).toBe(Number((hp - .75).toFixed(2)));
    expect(target.shieldHp).toBe(barrier);
    expect(b.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'burn', amount: .75 }));
    target.hp = .5; target.attackIn = 99;
    advanceR3F(b, schedule, secondTick - b.elapsed - .001);
    target.attackIn = 0;
    const before = attacker.hp;
    advanceR3F(b, schedule, .001);
    expect(b.units).not.toContain(target);
    expect(attacker.hp).toBe(before);
    expect(b.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'burn', amount: .5 }));
  }
});

test('R3F periodic damage does not count toward lifesteal or allow a burn-killed unit to respond', () => {
  for (const schedule of r3Schedules) {
    const attacker = { ...lifestealMace('friendly'), id: 0, x: 452, hp: 40, speed: 0, engaged: true };
    const victim = { ...legacy('sword', 'enemy', 1, 480), hp: 5.99, speed: 0, engaged: true,
      burn: [burnStack(schedule[0])] };
    const b = arena(attacker, victim);
    b.step(schedule[0]);
    expect(attacker.hp).toBe(28);
    expect(b.cardEffects.events).toEqual([expect.objectContaining({ kind: 'burn', amount: 1 })]);
    expect(b.units).not.toContain(victim);
    const second = { ...attacker, hp: 40, attackIn: 0 };
    const burnt = { ...victim, hp: .5, attackIn: 0, burn: [burnStack(schedule[0])] };
    const next = arena(second, burnt);
    next.step(schedule[0]);
    expect(second.hp).toBe(40);
    expect(next.hits).toBe(0);
    expect(next.cardEffects.events).toEqual([expect.objectContaining({ kind: 'burn', amount: .5 })]);
  }
});

test('R3F freeze preserves simultaneous replies and only the unfrozen fraction of movement or recovery', () => {
  for (const schedule of r3Schedules) {
    const attacker = { ...elementUnit('friendly', 0, 'ice_enchant_21'), elementSeed: 1 };
    const defender = { ...legacy('sword', 'enemy', 1, 480), speed: 0, engaged: true };
    const b = arena(attacker, defender);
    b.step(schedule[0]);
    expect([attacker.hp, defender.hp]).toEqual([attacker.maxHp - 12, 39]);
    expect(defender.frozenUntil).toBeCloseTo(b.elapsed + .4, 8);
    const clock = defender.attackIn;
    attacker.attackIn = 99;
    advanceR3F(b, schedule, .4);
    expect(defender.attackIn).toBe(clock);
    expect(defender.frozenUntil).toBeUndefined();
    advanceR3F(b, schedule, .06);
    expect(defender.attackIn).toBeCloseTo(clock - .06, 8);
    const lethal = { ...legacy('sword', 'enemy', 2, 480), speed: 0, engaged: true, hp: 1 };
    const second = { ...elementUnit('friendly', 0, 'ice_enchant_21'), elementSeed: 1 };
    const duel = arena(second, lethal);
    duel.step(schedule[0]);
    expect(duel.units).not.toContain(lethal);
    expect(second.hp).toBe(second.maxHp - 12);
    expect(duel.cardEffects.events.every(e => e.kind !== 'freeze')).toBe(true);
  }
});

test('R3F replay resets per-side proc streams and enchanted base strikes remain physical only', () => {
  for (const schedule of r3Schedules) {
    const b = new Battle();
    assert.ok(b.setCustomBuild(0, cardBuild(build('mace'), 'fire_enchant_20')));
    const run = () => {
      b.start(); assert.ok(b.summon('friendly', 0));
      b.cooldowns.enemy.fill(9999);
      const unit = b.units[0], seed = unit.elementSeed;
      unit.x = 831;
      unit.engaged = true;
      b.step(schedule[0]);
      expect(b.enemyHp).toBe(DEMO.baseHp - 19);
      expect(unit.elementSeed).toBe(seed);
      expect(b.cardEffects.events).toEqual([]);
      return seed;
    };
    expect(run()).toBe(run());
  }
});

test('R3F / Alignment simultaneous elemental hits share shield rounding, add burns and keep the first freeze', () => {
  for (const schedule of r3Schedules) {
    for (const card of ['fire_enchant_20', 'ice_enchant_21'] as const) {
      const first = { ...elementUnit('friendly', 0, card), elementSeed: 1 };
      const second = { ...elementUnit('friendly', 1, card), elementSeed: 1 };
      const victim = { ...custom('mace', true, 'enemy'), id: 2, x: 480, speed: 0, attackIn: 99 };
      const b = arena(first, second, victim);
      b.step(schedule[0]);
      const fire = card === 'fire_enchant_20';
      expect(victim.shieldHp).toBe(0);
      expect(victim.hp).toBe(fire ? 51 : 53); // 44 or 42 total, barrier covers 35 raw.
      expect(b.hits).toBe(2);
      if (fire) {
        expect(victim.burn).toHaveLength(2);
        expect(victim.burn![0].until).toBeCloseTo(b.elapsed + 3);
        first.attackIn = second.attackIn = 99;
        const firstTick = victim.burn![0].next;
        advanceR3F(b, schedule, firstTick - b.elapsed);
        expect(victim.hp).toBe(49);
        advanceR3F(b, schedule, 2);
        expect(victim.hp).toBe(45);
        expect(victim.burn).toBeUndefined();
      } else {
        expect(b.cardEffects.events.filter(event => event.kind === 'freeze')).toHaveLength(1);
        const firstExpiry = victim.frozenUntil!;
        first.attackIn = .2; first.elementSeed = 1; second.attackIn = 99;
        advanceR3F(b, schedule, .22);
        expect(victim.frozenUntil).toBe(firstExpiry);
        victim.x = 570; victim.speed = 50;
        const until = victim.frozenUntil!;
        advanceR3F(b, schedule, until - b.elapsed);
        expect(victim.x).toBe(570);
        advanceR3F(b, schedule, .04);
        expect(victim.x).toBeCloseTo(568, 7);
      }
    }
  }
});

const r3gCards = [
  ['electric_enchant_22', 22, 'Vũ khí', 10, .3], ['light_enchant_23', 23, 'Vũ khí', 10, .3], ['dark_enchant_24', 24, 'Vũ khí', 10, .3],
  ['electric_armor_50', 50, 'Giáp', 6, .2], ['light_armor_51', 51, 'Giáp', 6, .2], ['dark_armor_52', 52, 'Giáp', 6, .2],
  ['electric_accessory_62', 62, 'Phụ kiện', 5, .2], ['light_accessory_63', 63, 'Phụ kiện', 5, .2], ['dark_accessory_64', 64, 'Phụ kiện', 5, .2],
] as const;

test('R3G exact nine source IDs, equipment, immutable paid slots and PvE separation', () => {
  expect(new Set(SUPPORT_CARDS.map(card => card.definition.sourceStt)).size).toBe(SUPPORT_CARDS.length);
  const b = new Battle();
  for (const [index, [id, sourceStt, sourceType, extraCost, extraCooldown]] of r3gCards.entries()) {
    const kit = equipped('mace', true, 'heavy_armor', 'vital_charm');
    const entry = findSupportCard(id)!;
    expect(entry.definition).toMatchObject({ id, sourceStt, sourceType, sourceRank: 'Siêu hiếm', extraCost, extraCooldown });
    for (const weapon of ACTIVE_WEAPONS) for (const armor of [null, 'chain_armor']) for (const accessory of [null, 'vital_charm']) {
      const plain = equipped(weapon.id, false, armor, accessory);
      const allowed = sourceType === 'Vũ khí' ? true
        : sourceType === 'Giáp' ? Boolean(armor) : Boolean(accessory);
      const draft = cardBuild(plain, id);
      expect(validateBuild(draft).valid).toBe(allowed);
      if (allowed) {
        const raw = compileBuild(plain);
        expect(compileBuild(draft)).toEqual({ ...raw, build: { ...raw.build, supportCardId: id },
          cost: raw.cost + extraCost, cooldown: +(raw.cooldown + extraCooldown).toFixed(3), supportCard: entry.definition });
      }
    }
    b.prepare();
    const slot = index % 5;
    expect(b.setCustomBuild(slot, cardBuild(kit, id))).toBe(true);
    const applied = b.getCustomProfile(slot)!;
    for (const forged of [Object.create(kit), { ...kit, supportCardId: [id, 'regeneration_57'] },
      { ...kit, supportCardId: 'constructor' }, { ...kit, get supportCardId() { throw new Error('skip getters'); } }]) {
      expect(b.setCustomBuild(slot, forged)).toBe(false);
      expect(b.getCustomProfile(slot)).toBe(applied);
    }
    for (const mode of ['raid', 'line', 'command'] as const) {
      expect(b.setMode(mode)).toBe(true);
      for (let other = 0; other < 5; other++) expect(b.getSideCustomProfile('enemy', other)?.supportCard).toBeUndefined();
    }
    expect(b.setMode('solo')).toBe(true);
    expect(b.getSideCustomProfile('enemy', slot)).toBe(applied);
    b.start();
    for (const side of ['friendly', 'enemy'] as const) {
      b.gold[side] = 125;
      expect(b.summon(side, slot)).toBe(true);
      expect(b.gold[side]).toBe(125 - applied.cost);
      expect(b.cooldowns[side][slot]).toBe(applied.cooldown);
    }
    expect(b.units[0].elementSeed).toBe(b.units[1].elementSeed);
    b.start();
    expect(b.units).toEqual([]);
    expect(b.getCustomProfile(slot)).toBe(applied);
  }
  expect(b.loadout.map((_, slot) => b.getCustomProfile(slot)?.supportCard?.id).filter(Boolean)).toHaveLength(5);
});

test('R3G matching resistance reduces only the elemental share and actual proc thresholds', () => {
  for (const schedule of r3Schedules) for (const [element, enchant, armor, accessory, status] of [
    ['electric', 'electric_enchant_22', 'electric_armor_50', 'electric_accessory_62', 'paralysis'],
    ['light', 'light_enchant_23', 'light_armor_51', 'light_accessory_63', undefined],
    ['dark', 'dark_enchant_24', 'dark_armor_52', 'dark_accessory_64', 'curse'],
  ] as const) {
    for (const seed of [1, 3, 5]) for (const [defense, damage] of [
      [armor, 1.5], [accessory, 1.7], ['fire_armor_48', 2],
    ] as const) {
      const source = elementUnit('enemy', 1, enchant);
      if (status) source.elementSeed = seed;
      const target = { ...elementUnit('friendly', 0, defense), attackIn: 99 };
      const b = arena(source, target);
      b.step(schedule[0]);
      expect(target.hp).toBeCloseTo(target.maxHp - 19 - damage, 8);
      expect(b.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'elemental-hit', element, unitId: 0, amount: damage }));
      const expectedProc = status !== undefined && (seed === 1 || (damage === 2 && seed === 3));
      expect(b.cardEffects.events.some(event => event.kind === status)).toBe(expectedProc);
      const resistance = b.cardEffects.events.find(event => event.kind === 'resistance');
      if (damage === 2) expect(resistance).toBeUndefined();
      else expect(resistance).toMatchObject({ element, side: 'friendly', amount: +(2 - damage).toFixed(2), prevented: Boolean(status && seed === 3) });
    }
  }
});

test('R3G / Alignment Tê liệt pauses movement and attacks, preserves simultaneous blows and does not refresh', () => {
  for (const schedule of r3Schedules) {
    const source = { ...elementUnit('friendly', 0, 'electric_enchant_22'), elementSeed: 1 };
    const second = { ...elementUnit('friendly', 1, 'electric_enchant_22'), elementSeed: 1 };
    const target = { ...legacy('axe', 'enemy', 2, 480), engaged: true, speed: 0 };
    const b = arena(source, second, target);
    b.step(schedule[0]);
    expect(target.hp).toBe(46);
    expect(source.hp).toBe(source.maxHp - target.damage);
    expect(b.cardEffects.events.filter(event => event.kind === 'paralysis')).toHaveLength(1);
    expect(target.paralyzedUntil).toBeCloseTo(b.elapsed + .25, 8);
    const originalEnd = target.paralyzedUntil!;
    source.elementSeed = 1; source.attackIn = .10; second.attackIn = 99;
    advanceR3F(b, schedule, .12);
    expect(target.paralyzedUntil).toBe(originalEnd);
    source.attackIn = 99;
    const clock = target.attackIn;
    target.x = 570; target.speed = 50;
    const end = target.paralyzedUntil!;
    advanceR3F(b, schedule, end - b.elapsed);
    expect(target.x).toBe(570);
    expect(target.attackIn).toBe(clock);
    expect(target.paralyzedUntil).toBeUndefined();
    advanceR3F(b, schedule, .06);
    expect(target.x).toBeCloseTo(567, 8);
    expect(target.attackIn).toBeCloseTo(clock - .06, 8);
    target.x = 480; target.engaged = true; target.attackIn = 0;
    target.paralyzedUntil = b.elapsed + .25;
    target.frozenUntil = b.elapsed + .40;
    const hp = source.hp;
    advanceR3F(b, schedule, .40);
    expect([source.hp, target.attackIn]).toEqual([hp, 0]);
    b.step(schedule[0]);
    expect(source.hp).toBe(hp - target.damage);
  }
});

test('R3G / Alignment Nguyền rủa preserves strikes, mitigation, splash and existing burn damage', () => {
  for (const schedule of r3Schedules) {
    const dark = { ...elementUnit('friendly', 0, 'dark_enchant_24'), elementSeed: 1 };
    const light = elementUnit('enemy', 1, 'light_enchant_23');
    const b = arena(dark, light);
    b.step(schedule[0]);
    expect(dark.hp).toBe(dark.maxHp - 21); // The reply was chosen before curse applied.
    expect(light.cursedUntil).toBeCloseTo(b.elapsed + 2, 8);
    dark.elementSeed = 1; dark.attackIn = 0; light.attackIn = 99;
    b.step(schedule[0]);
    expect(light.cursedUntil).toBeCloseTo(b.elapsed + 2, 8);

    const protectedTarget = { ...elementUnit('friendly', 0, 'light_armor_51', true), shieldHp: 12, attackIn: 99 };
    const attacker = { ...light, attackIn: 0, cursedUntil: 2 };
    const armourDuel = arena(protectedTarget, attacker);
    armourDuel.step(schedule[0]);
    expect(protectedTarget.shieldHp).toBe(0);
    expect(protectedTarget.hp).toBeCloseTo(protectedTarget.maxHp - 6.5, 8);
    expect(armourDuel.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'resistance', amount: .5, element: 'light', prevented: false }));
    attacker.attackIn = 99;
    advanceR3F(armourDuel, schedule, 2 - armourDuel.elapsed);
    expect(attacker.cursedUntil).toBeUndefined();
    attacker.attackIn = 0;
    armourDuel.step(schedule[0]);
    expect(protectedTarget.hp).toBeCloseTo(protectedTarget.maxHp - 6.5 - 20.5, 8);

    const wave = { ...shockwaveUnit('friendly', 'mace'), x: 452, attackIn: 0, cursedUntil: 2, engaged: true };
    const first = { ...legacy('axe', 'enemy', 1, 480), attackIn: 99, speed: 0 };
    const nearby = { ...legacy('sword', 'enemy', 2, 490), attackIn: 99, speed: 0,
      burn: [burnStack(schedule[0])] };
    const splash = arena(wave, first, nearby);
    splash.step(schedule[0]);
    expect(first.hp).toBeCloseTo(first.maxHp - wave.damage, 8);
    expect(nearby.hp).toBeCloseTo(nearby.maxHp - 4 - 1, 8);
  }
});

test('R3G Ánh sáng heals actual body loss on the paid pulse clock and cannot revive', () => {
  for (const schedule of r3Schedules) for (const defense of ['light_armor_51', 'light_accessory_63'] as const) {
    const light = { ...elementUnit('friendly', 0, 'light_enchant_23', true), shieldHp: 19, hp: 102.7 };
    const resist = { ...elementUnit('enemy', 1, defense), attackIn: 99 };
    const b = arena(light, resist);
    expect(light.nextRegenerationAt).toBe(3);
    expect(light.elementSeed).toBeUndefined();
    b.step(schedule[0]);
    expect(b.cardEffects.events.some(event => event.kind === 'resistance' && !event.prevented)).toBe(true);
    light.attackIn = 99;
    advanceR3F(b, schedule, 2.999 - b.elapsed);
    expect(light.hp).toBe(102.7);
    advanceR3F(b, schedule, .001);
    expect(light.hp).toBe(light.maxHp);
    expect(light.shieldHp).toBe(19);
    expect(b.cardEffects.events).toEqual([expect.objectContaining({ kind: 'light-heal', amount: 1.3, unitId: 0 })]);
    advanceR3F(b, schedule, 3);
    expect(b.cardEffects.events).toEqual([]);
    expect(light.nextRegenerationAt).toBe(9);
    light.hp = 1; light.shieldHp = 0;
    advanceR3F(b, schedule, 2.999);
    resist.attackIn = 0; resist.engaged = true;
    advanceR3F(b, schedule, .001);
    expect(b.units).not.toContain(light);
    expect(b.cardEffects.events.some(event => event.kind === 'light-heal')).toBe(false);
  }
});

test('R3G funded Solo seeds and effects mirror on Replay, and cursed strikes at bases stay physical', () => {
  for (const schedule of r3Schedules) for (const [card] of r3gCards.slice(0, 3)) {
    const b = new Battle();
    const kits = cardBuild(equipped('mace', true, 'heavy_armor', 'vital_charm'), card);
    expect(b.setCustomBuild(3, kits)).toBe(true);
    function replay() {
      b.start();
      expect(b.summon('friendly', 3) && b.summon('enemy', 3)).toBe(true);
      const [left, right] = b.units;
      left.x = 466; right.x = 494;
      b.cooldowns.enemy.fill(99);
      const trace = [];
      for (let i = 0; i < 400 && b.units.length; i++) {
        b.step(schedule[i % schedule.length]);
        const snapshot = (unit: Unit) => [unit.hp, unit.shieldHp, unit.attackIn, unit.elementSeed, unit.paralyzedUntil, unit.cursedUntil];
        expect(snapshot(left)).toEqual(snapshot(right));
        if (b.cardEffects.events.length) trace.push({ tick: i, events: b.cardEffects.events, hp: left.hp });
      }
      return trace;
    }
    const expected = replay();
    expect(expected.some(row => row.events.some(event => event.kind ===
      (card === 'electric_enchant_22' ? 'paralysis' : card === 'dark_enchant_24' ? 'curse' : 'light-heal')))).toBe(true);
    expect(replay()).toEqual(expected);
    b.start();
    expect(b.summon('friendly', 3)).toBe(true);
    const unit = b.units[0], seed = unit.elementSeed;
    unit.x = 831; unit.engaged = true; unit.cursedUntil = 2;
    b.step(schedule[0]);
    expect(b.enemyHp).toBe(DEMO.baseHp - unit.damage);
    expect(unit.elementSeed).toBe(seed);
    expect(b.cardEffects.events).toEqual([]);
  }
});

test('Alignment sockets use equipment rarity 1/1/2/3, preserve legacy, reject forged data and sum paid modifiers', () => {
  const kit = equipped('mace', true, 'heavy_armor', 'vital_charm');
  expect(Object.values(SOCKET_CAPACITY)).toEqual([1, 1, 2, 3]);
  const ordinary = compileBuild(kit);
  expect(profileCards(ordinary)).toEqual([]);
  const legacyKit = cardBuild(kit, 'lifesteal_41');
  const old = compileBuild(JSON.parse(JSON.stringify(legacyKit)));
  expect(old.build).toEqual(legacyKit);
  expect(socketsOf(old.build)).toEqual({ weapon: ['lifesteal_41'] });
  const all = ['fire_enchant_20', 'ice_enchant_21', 'lifesteal_41'] as const;
  for (const [rarity, count] of Object.entries(SOCKET_CAPACITY)) for (let n = 1; n <= 3; n++) {
    const withCards = { ...kit, equipment: { ...kit.equipment, socketRarity: { weapon: rarity } }, cardSockets: { weapon: all.slice(0, n) } };
    expect(validateBuild(withCards).valid).toBe(n <= count);
  }
  const loadout: UnitBuild = { ...kit, equipment: { ...kit.equipment, socketRarity: { weapon: 'Truyền Thuyết', armor: 'Siêu hiếm' } },
    cardSockets: { weapon: all, armor: ['regeneration_57', 'fire_armor_48'], accessory: ['fire_accessory_60'] } };
  const profile = compileBuild(JSON.parse(JSON.stringify(loadout)));
  expect(profile.cost - ordinary.cost).toBe(49);
  expect(profile.cooldown - ordinary.cooldown).toBeCloseTo(1.6, 8);
  expect(profileCards(profile)).toHaveLength(6);
  expect(Object.isFrozen(profile.build.cardSockets!.weapon)).toBe(true);
  expect(Object.isFrozen(profile.build.equipment.socketRarity)).toBe(true);
  const forged = ['fire_enchant_20'];
  Object.defineProperty(forged, '0', { get() { throw new Error('do not read card getter'); } });
  for (const bad of [
    { ...loadout, cardSockets: { weapon: ['fire_enchant_20', 'fire_enchant_20'] } },
    { ...loadout, cardSockets: { weapon: ['fire_enchant_20'], armor: ['fire_enchant_20'] } },
    { ...loadout, cardSockets: { armor: ['fire_accessory_60'] } },
    { ...loadout, cardSockets: { core: ['fire_enchant_20'] } },
    { ...loadout, cardSockets: { weapon: forged } },
    { ...loadout, cardSockets: { weapon: Array(1) } },
    { ...loadout, supportCardId: 'lifesteal_41' },
    { ...loadout, equipment: { ...loadout.equipment, socketRarity: { weapon: 'Cực Phẩm' } } },
    { ...kit, cardSockets: { weapon: all } },
  ]) expect(validateBuild(bad).valid).toBe(false);
  const b = new Battle();
  expect(b.setCustomBuild(0, loadout)).toBe(true);
  for (let replay = 0; replay < 2; replay++) {
    b.start();
    b.cooldowns.enemy.fill(999);
    expect(b.canSummon('friendly', 0)).toBe(false);
    advanceR3F(b, [.02], 1);
    b.cooldowns.enemy[0] = 0;
    for (const side of ['friendly', 'enemy'] as const) {
      const available = b.gold[side];
      expect(b.summon(side, 0)).toBe(true);
      expect(b.gold[side]).toBe(available - profile.cost);
      expect(b.cooldowns[side][0]).toBe(profile.cooldown);
    }
    expect(b.units[0].profile).toBe(b.units[1].profile);
  }
  b.prepare();
  for (const mode of ['raid', 'line', 'command'] as const) {
    expect(b.setMode(mode)).toBe(true);
    expect(b.loadout.every((_, i) => profileCards(b.getSideCustomProfile('enemy', i)).length === 0)).toBe(true);
  }
});

test('Alignment Root stays distinct under Stun and Freeze, shares pause time and allows attacks after strong controls expire', () => {
  for (const schedule of r3Schedules) {
    const source = { ...legacy('sword', 'friendly', 0, 452), engaged: true, attackIn: .10, flash: .15 };
    const victim = { ...legacy('axe', 'enemy', 1, 480), speed: 0, attackIn: 99 };
    const b = arena(source, victim);
    const hp = victim.hp;
    expect(applyControl(source, 'root', 0, .60)).toBe(true);
    expect(applyControl(source, 'stun', 0, .36)).toBe(true);
    expect(applyControl(source, 'freeze', 0, .20)).toBe(true);
    expect(applyControl(source, 'root', .01, 2)).toBe(false);
    expect(applyControl(source, 'stun', .01, 2)).toBe(false);
    expect(applyControl(source, 'freeze', .01, 2)).toBe(false);
    advanceR3F(b, schedule, .20);
    expect([source.frozenUntil, source.paralyzedUntil, source.rootedUntil]).toEqual([undefined, .36, .60]);
    expect(source.attackIn).toBe(.10);
    advanceR3F(b, schedule, .16);
    expect(source.attackIn).toBe(.10);
    expect(source.flash).toBe(.15);
    expect(source.paralyzedUntil).toBeUndefined();
    advanceR3F(b, schedule, .05);
    expect(source.flash).toBeCloseTo(.10, 8);
    advanceR3F(b, schedule, .05);
    expect(source.x).toBe(452);
    expect(victim.hp).toBe(hp - 12);
    victim.x = 620;
    advanceR3F(b, schedule, .14);
    expect(source.x).toBe(452);
    expect(source.rootedUntil).toBeUndefined();
    advanceR3F(b, schedule, .06);
    expect(source.x).toBeCloseTo(452 + .06 * source.speed, 8);
    expect(applyControl(source, 'freeze', b.elapsed, .4)).toBe(true);
  }
});

test('Alignment one Regen clock sums #23 and #57 and Curse reduces every heal after mitigation', () => {
  for (const schedule of r3Schedules) {
    const b = new Battle();
    const kit: UnitBuild = { ...equipped('mace', true, 'heavy_armor', 'vital_charm'),
      cardSockets: { weapon: ['light_enchant_23'], armor: ['regeneration_57'] } };
    expect(b.setCustomBuild(0, kit)).toBe(true);
    b.start();
    expect(b.summon('friendly', 0)).toBe(true);
    b.cooldowns.enemy.fill(999);
    const unit = b.units[0];
    unit.hp = 60; unit.shieldHp = 16; unit.speed = 0;
    unit.cursedUntil = 3.1;
    advanceR3F(b, schedule, 2.999);
    expect(unit.hp).toBe(60);
    advanceR3F(b, schedule, .001);
    expect(unit.hp).toBe(67.2);
    expect(b.cardEffects.events).toEqual([expect.objectContaining({ kind: 'regeneration', amount: 7.2 })]);
    advanceR3F(b, schedule, 3);
    expect(unit.hp).toBe(75.2);
    expect(unit.shieldHp).toBe(16);
    expect(b.cardEffects.events).toEqual([expect.objectContaining({ kind: 'regeneration', amount: 8 })]);
    const effects: CardEffect[] = [];
    unit.cursedUntil = 7;
    restoreBodyHp(unit, 10, 'immediate-heal', b.elapsed, effects);
    expect(effects).toEqual([expect.objectContaining({ kind: 'immediate-heal', amount: 9 })]);
    expect(unit.shieldHp).toBe(16);
    unit.hp = unit.maxHp - .5;
    restoreBodyHp(unit, 10, 'immediate-heal', b.elapsed, effects);
    expect(unit.hp).toBe(unit.maxHp);
    expect(effects[1]).toMatchObject({ amount: .5 });
    restoreBodyHp(unit, 10, 'immediate-heal', b.elapsed, effects);
    restoreBodyHp(unit, 0, 'immediate-heal', b.elapsed, effects);
    unit.hp = 0;
    restoreBodyHp(unit, 10, 'immediate-heal', b.elapsed, effects);
    expect(effects).toHaveLength(2);
    expect(unit.hp).toBe(0);

    const attacker = { ...lifestealMace('friendly'), id: 0, x: 452, hp: 40, cursedUntil: 2, speed: 0, engaged: true };
    const target = { ...custom('mace', true, 'enemy'), id: 1, x: 480, shieldHp: 5, attackIn: 99 };
    const duel = arena(attacker, target);
    duel.step(schedule[0]);
    expect(target.hp).toBe(46);
    expect(attacker.hp).toBe(41.8);
    expect(duel.cardEffects.events).toEqual([expect.objectContaining({ kind: 'lifesteal', amount: 1.8 })]);
  }
});

test('Alignment burn supports 3 and 128 simultaneous stacks with bounded cues and releases expired storage', () => {
  for (const schedule of r3Schedules) for (const count of [3, 128]) {
    const attackers = Array.from({ length: count }, (_, id) => ({ ...elementUnit('friendly', id, 'fire_enchant_20'), elementSeed: 1 }));
    const target = { ...legacy('axe', 'enemy', count, 480), hp: 10000, maxHp: 10000, speed: 0, attackIn: 99 };
    const b = arena(...attackers, target);
    b.step(schedule[0]);
    expect(target.burn).toHaveLength(count);
    expect(b.cardEffects.events.length).toBeLessThanOrEqual(32);
    for (const attacker of attackers) attacker.attackIn = 99;
    const hp = target.hp;
    advanceR3F(b, schedule, 1);
    expect(target.hp).toBe(hp - count);
    expect(b.cardEffects.events).toEqual([expect.objectContaining({ kind: 'burn', amount: count })]);
    advanceR3F(b, schedule, 2);
    expect(target.hp).toBe(hp - 3 * count);
    expect(target.burn).toBeUndefined();
    advanceR3F(b, schedule, 5);
    expect(b.cardEffects.events).toEqual([]);
  }
});

test('Alignment sums matching resistance by channel with the 80% approved cap', () => {
  expect(cappedResistance([30, 30])).toBe(60);
  expect(cappedResistance([50, 35])).toBe(80);
  expect(cappedResistance([25, 15])).toBe(40);
  expect(cappedResistance([])).toBe(0);
  const b = new Battle();
  expect(b.setCustomBuild(0, { ...equipped('mace', false, 'heavy_armor', 'vital_charm'),
    cardSockets: { armor: ['fire_armor_48'], accessory: ['fire_accessory_60'] } })).toBe(true);
  b.start();
  expect(b.summon('enemy', 0)).toBe(true);
  const target = b.units[0];
  target.id = 1; target.x = 480; target.attackIn = 99;
  const fire = { ...elementUnit('friendly', 0, 'fire_enchant_20'), elementSeed: 7 }; // 2583 bp.
  const duel = arena(fire, target);
  duel.step(.02);
  expect(target.hp).toBeCloseTo(target.maxHp - 20.8, 8);
  expect(duel.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'resistance', amount: 1.2 }));
  fire.attackIn = 0; fire.elementSeed = 3; // 1107 bp is within 20%, outside 20% × (1 - .80).
  duel.step(.02);
  expect(target.burn).toBeUndefined();
  expect(duel.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'resistance', prevented: true }));
});

test('R3-18 stacks matching armor and accessory resistance for all five elements on both sides', () => {
  for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) {
    for (const [element, enchant, armor, accessory, damage, status] of [
      ['fire', 'fire_enchant_20', 'fire_armor_48', 'fire_accessory_60', 3, 'burn'],
      ['ice', 'ice_enchant_21', 'ice_armor_49', 'ice_accessory_61', 2, 'freeze'],
      ['electric', 'electric_enchant_22', 'electric_armor_50', 'electric_accessory_62', 2, 'paralysis'],
      ['light', 'light_enchant_23', 'light_armor_51', 'light_accessory_63', 2, undefined],
      ['dark', 'dark_enchant_24', 'dark_armor_52', 'dark_accessory_64', 2, 'curse'],
    ] as const) {
      const targetSide = side === 'friendly' ? 'enemy' : 'friendly';
      for (const seed of [137, 3]) { // 289 and 1107 basis points, below and above the capped proc threshold.
        const paid = new Battle();
        expect(paid.setCustomBuild(0, { ...equipped('mace', false, 'light_armor', 'vital_charm'),
          cardSockets: { armor: [armor], accessory: [accessory] } })).toBe(true);
        paid.start();
        expect(paid.summon(targetSide, 0)).toBe(true);
        const target = { ...paid.units[0], id: 1, x: targetSide === 'friendly' ? 452 : 480, speed: 0, attackIn: 99 };
        const attacker = { ...elementUnit(side, 0, enchant), elementSeed: seed };
        const duel = arena(attacker, target);
        duel.step(schedule[0]);
        expect(target.hp).toBeCloseTo(target.maxHp - 19 - damage * .6, 8);
        expect(duel.cardEffects.events).toContainEqual(expect.objectContaining({
          kind: 'resistance', element, side: targetSide, amount: Number((damage * .4).toFixed(2)), prevented: Boolean(status && seed === 3),
        }));
        if (status === 'burn') expect(Boolean(target.burn?.length)).toBe(seed === 137);
        else if (status) expect(duel.cardEffects.events.some(event => event.kind === status)).toBe(seed === 137);
      }
    }
  }
});

const magicResistance = 'magic_resistance_67' as const;
test('Full72 E exact 72 source IDs, every new card has purchasable equipment and rejects wrong sockets', () => {
  const expected = Array.from({ length: 75 }, (_, i) => i + 1).filter(stt => ![36, 47, 55].includes(stt));
  expect(SUPPORT_CARDS.map(c => c.definition.sourceStt).sort((a, b) => a - b)).toEqual(expected);
  const weapons = ['javelin', 'hook_spear', 'spellbook', 'spirit', ...ACTIVE_WEAPONS.map(item => item.id)];
  for (const card of SUPPORT_CARDS.filter(card => card.kind === 'technique')) {
    let viable: UnitBuild | undefined;
    for (const mainHand of weapons) for (const accessory of BUILD_ACCESSORIES) {
      if (viable) break;
      const plain = equipped(mainHand, card.definition.sourceStt === 8, 'light_armor', accessory.id);
      const draft = { ...plain, cardSockets: { [card.equipment.kind]: [card.definition.id] } };
      if (validateBuild(draft).valid) viable = draft;
    }
    expect(viable, card.definition.name).toBeTruthy();
    const plain = compileBuild({ equipment: viable!.equipment, coreId: viable!.coreId });
    const profile = compileBuild(viable!);
    expect(profile.cost - plain.cost).toBe(card.definition.extraCost);
    expect(profile.cooldown - plain.cooldown).toBeCloseTo(card.definition.extraCooldown, 8);
    for (const wrong of CARD_POSITIONS.filter(position => position !== card.equipment.kind))
      expect(validateBuild({ ...viable, cardSockets: { [wrong]: [card.definition.id] } }).valid).toBe(false);
    const b = new Battle();
    expect(b.setCustomBuild(0, viable)).toBe(true);
    b.start();
    expect(b.getSideSlotProfile('friendly', 0)).toEqual(b.getSideSlotProfile('enemy', 0));
    b.gold.friendly = b.gold.enemy = b.goldLimit;
    for (const side of ['friendly', 'enemy'] as const) {
      expect(b.summon(side, 0)).toBe(true);
      expect(b.gold[side]).toBe(b.goldLimit - profile.cost);
      expect(b.cooldowns[side][0]).toBe(profile.cooldown);
    }
  }
});

test('Full72 E Gold cap reaches an expensive legal build identically after waiting', () => {
  const b = new Battle();
  const heavy = equipped('war_hammer', true, 'heavy_armor', 'vital_charm');
  expect(b.setCustomBuild(0, { ...heavy,
    equipment: { ...heavy.equipment, socketRarity: { core: 'Truyền Thuyết', weapon: 'Truyền Thuyết', armor: 'Truyền Thuyết', accessory: 'Truyền Thuyết' } },
    cardSockets: { core: ['r3_8', 'r3_14', 'r3_18'], weapon: ['r3_37', 'r3_43', 'r3_45'], armor: ['r3_56', 'r3_58', 'regeneration_57'],
      accessory: ['r3_69', 'r3_72', 'r3_75'] } })).toBe(true);
  b.start();
  const cost = b.getSideSlotProfile('friendly', 0).cost;
  expect(cost).toBeGreaterThan(125);
  expect(b.goldLimit).toBe(cost);
  expect(b.canSummon('friendly', 0)).toBe(false);
  b.cooldowns.enemy.fill(99);
  advanceR3F(b, [.02], (cost - 100) / 5 + .1);
  expect(b.gold).toEqual({ friendly: cost, enemy: cost });
  b.cooldowns.enemy[0] = 0;
  expect(b.summon('enemy', 0)).toBe(true);
  expect(b.summon('friendly', 0)).toBe(true);
  expect(b.gold).toEqual({ friendly: 0, enemy: 0 });
});

const techniqueDuelist = (side: Side, id: number, numbers: number[], weapon = 'mace', shield = false, accessory = 'vital_charm',
  elemental: NonNullable<UnitBuild['cardSockets']>['weapon'] = []) => {
  const match = new Battle();
  const main = equipped(weapon, shield, 'heavy_armor', accessory);
  const entries = numbers.map(n => {
    const entry = findSupportCard(`r3_${n}`)!;
    assert.ok(entry && entry.kind === 'technique');
    return entry;
  });
  const cardSockets = Object.fromEntries(CARD_POSITIONS.map(position =>
    [position, [...(position === 'weapon' ? elemental : []), ...entries.filter(card => card.equipment.kind === position).map(card => card.definition.id)]]));
  expect(match.setCustomBuild(0, { ...main, cardSockets, equipment: { ...main.equipment,
    socketRarity: { core: 'Truyền Thuyết', weapon: 'Truyền Thuyết', armor: 'Truyền Thuyết', accessory: 'Truyền Thuyết' } } })).toBe(true);
  match.start();
  match.gold[side] = match.goldLimit;
  expect(match.summon(side, 0)).toBe(true);
  return Object.assign(match.units[0], { id, x: side === 'friendly' ? 452 : 480, engaged: true, speed: 0 });
};

test('Full72 A Core sockets are separate from weapons and conditional stats work', () => {
  const core = techniqueDuelist('friendly', 0, [2, 3, 9], 'short_sword');
  const b = new Battle();
  expect(b.setCustomBuild(0, core.profile!.build)).toBe(true);
  expect(b.setCustomBuild(1, { ...core.profile!.build, cardSockets: { weapon: ['r3_2'] } })).toBe(false);
  expect(b.setCustomBuild(1, { ...core.profile!.build, equipment: { ...core.profile!.build.equipment, mainHand: 'mace' } })).toBe(false);
  const full = full72Stats(core, 0);
  core.hp /= 4;
  const wounded = full72Stats(core, 0);
  expect(wounded.crit).toBeGreaterThan(full.crit);
  expect(wounded.critDamage).toBeGreaterThan(full.critDamage);
  expect(full.range).toBe(18);
  expect(full.attackMultiplier).toBeGreaterThan(1.18);
  expect(b.getSideSlotProfile('enemy', 0)).toEqual(b.getSideSlotProfile('friendly', 0));
});

test('Full72 B separate stun, control resistance, poison and bounded displacement', () => {
  const attacker = techniqueDuelist('friendly', 0, [25, 27, 28]);
  const target = techniqueDuelist('enemy', 1, [53, 65, 66]);
  const ensure = (unit: Unit) => unit.r3 ??= { cards: [], bornAt: 0, seed: 1 };
  attacker.r3!.seed = 3; // 1107 basis points, inside an 80%-resisted guaranteed proc.
  expect(applyTechniqueStatus(attacker, target, true, 0, ensure)).toBe(18);
  expect(target.r3?.poison).toHaveLength(1);
  const naked = techniqueDuelist('enemy', 2, []);
  expect(applyTechniqueStatus(attacker, naked, true, 0, ensure)).toBe(18);
  expect(naked.r3!.stunnedUntil).toBe(.5);
  expect(naked.paralyzedUntil).toBeUndefined();
  expect(applyTechniqueStatus(attacker, naked, true, .2, ensure)).toBe(18);
  expect(naked.r3!.stunnedUntil).toBe(.5);
  expect(naked.r3!.poison).toHaveLength(2);
  const resistant = techniqueDuelist('enemy', 3, [54, 66]);
  attacker.r3!.seed = 7; // 2583 basis points, outside 20% after the 80% cap.
  applyTechniqueStatus(attacker, resistant, true, 0, ensure);
  expect(resistant.r3?.stunnedUntil).toBeUndefined();
  const match = arena(attacker, naked);
  attacker.attackIn = 99;
  naked.attackIn = 99;
  const hp = naked.hp;
  advanceR3F(match, [.013, .027], 2.3);
  expect(naked.hp).toBe(hp - 8);
  expect(naked.r3!.poison).toHaveLength(0);
});

test('Full72 C live physical channels, crit-chain, gear and ward', () => {
  const weighted = techniqueDuelist('friendly', 0, [32, 37, 38]);
  const refined = techniqueDuelist('friendly', 2, [33]);
  const armored = techniqueDuelist('enemy', 1, [56, 69], 'mace', true);
  expect(full72Stats(weighted, 0).attack).toBe(21);
  expect(full72Stats(weighted, 0).speedMultiplier).toBeLessThan(1);
  expect(full72Stats(refined, 0)).toMatchObject({ attack: 20, attackMultiplier: 1.15 });
  expect(full72Stats(armored, 0)).toMatchObject({ defense: 28, antiCrit: .18, dodge: .05 });
  armored.r3!.seed = 7;
  weighted.r3!.seed = 137;
  const strike = buildMainStrike(weighted, armored, 0);
  expect(strike.dodged).toBe(false);
  expect(strike.critical).toBe(true);
  expect(strike.trueDamage).toBe(7.56);
  expect(full72Stats(weighted, 0).crit).toBeGreaterThan(.5);
  const piercer = techniqueDuelist('friendly', 3, [29], 'estoc');
  applyTechniqueStatus(piercer, armored, true, 1, () => armored.r3!);
  expect(full72Stats(armored, 2).defense).toBe(10);
  expect(full72Stats(armored, 4).defense).toBe(28);
  const sacrificer = techniqueDuelist('friendly', 0, [42]);
  const ward = techniqueDuelist('enemy', 1, [75], 'mace', true);
  expect([5.99, 6, 8.99, 9, 20].map(now => absoluteWard(ward, now))).toEqual([false, true, true, false, true]);
  const fight = arena(sacrificer, ward);
  fight.elapsed = 6;
  ward.attackIn = 99;
  fight.step(.02);
  expect(sacrificer.hp).toBe(sacrificer.maxHp - 3);
  expect([ward.hp, ward.shieldHp]).toEqual([ward.maxHp, 30]);
});

const holdLine = (kind: UnitKind, side: Side, id: number, x: number) =>
  Object.assign(legacy(kind, side, id, x), { speed: 0, attackIn: 99 });
const assassin = (cards = [1], weapon = 'estoc', accessory = 'vital_charm') =>
  techniqueDuelist('friendly', 0, cards, weapon, false, accessory);
const lastTechnique = (fight: Battle, label: string) => fight.cardEffects.events
  .filter(event => event.kind === 'technique' && event.label === label).map(event => event.unitId);

test('R3.2A VFX consumes live statuses and one-shot batches without writing to battle state', () => {
  const graphics = { setDepth() { return this; }, clear() {}, destroy() {} };
  const fixture = { add: { graphics: () => graphics } } as unknown as ConstructorParameters<typeof CombatVFX>[0];
  const vfx = new CombatVFX(fixture);
  const first = assassin();
  const second = { ...assassin(), id: 1, sourceSlot: first.sourceSlot };
  const rear = holdLine('shield', 'enemy', 3, 500);
  const front = holdLine('shield', 'enemy', 2, 476);
  const fight = arena(first, second, front, rear);
  Object.assign(first, { hp: 20, attackIn: 99 });
  second.burn = [{ next: .4, until: .5, interval: 1, damage: 1 }];
  second.r3!.poison = [{ next: .4, ticks: 1, sourceId: rear.id }];
  second.frozenUntil = .5;
  second.attackIn = 99;
  const sync = () => {
    const snapshot = JSON.stringify(fight.units);
    vfx.begin(fight.units, fight.cardEffects, fight.elapsed, 0, DEMO.width, false, false);
    expect(JSON.stringify(fight.units)).toBe(snapshot);
    return vfx.inspect().tracks;
  };
  expect(combatVfxStatus(second, 0)).toMatchObject({ burn: 1, poison: 1, freeze: true });
  expect(combatVfxStatus(second, .5)).toMatchObject({ burn: 0, freeze: false });
  fight.step(.02);
  expect(sync().find(track => track.id === first.id)).toMatchObject({ dashing: true, hidden: true });
  for (let i = 0; i < 10; i++) { fight.step(.02); sync(); }
  expect(sync().find(track => track.id === first.id)?.trail).toMatchObject({ from: 452, to: 494 });
  expect(sync().find(track => track.id === second.id)?.trail).toBeUndefined();
  while (fight.elapsed < .399) { fight.step(.02); sync(); }
  const secondTick = sync().find(track => track.id === second.id)!;
  expect(secondTick.pulse.poisonTick).toBeCloseTo(.4);
  expect(secondTick.pulse.burnTick).toBeCloseTo(.4);
  second.hp = 0;
  expect(sync().find(track => track.id === second.id)).toBeUndefined();
  fight.start();
  expect(sync()).toEqual([]);
  vfx.destroy();
});

test('R3.2B reads overlapping control, defense and support from the living unit and expires each independently', () => {
  for (const side of ['friendly', 'enemy'] as const) {
    const unit = techniqueDuelist(side, 0, [75], 'estoc', true);
    Object.assign(unit, { frozenUntil: 7, paralyzedUntil: 7.2, rootedUntil: 7.4, cursedUntil: 7.6, shieldHp: 15 });
    Object.assign(unit.r3!, { stunnedUntil: 6.8, armorBrokenUntil: 8, magicBrokenUntil: 8.1,
      blessedUntil: 8.2, temporaryHp: 8, temporaryUntil: 8, mountHp: 5 });
    expect(combatVfxStatus(unit, 6.7)).toMatchObject({ freeze: true, paralysis: true, root: true, curse: true,
      stun: true, ward: true, shield: 15, wardHp: 8, armorBreak: true, magicBreak: true, buff: true });
    expect(combatVfxStatus(unit, 7.2)).toMatchObject({ freeze: false, paralysis: false, stun: false, root: true, curse: true });
    unit.r3!.aura = { attack: -.08, speed: 0, tempo: 0, crit: 0, critDamage: 0 };
    expect(combatVfxStatus(unit, 9)).toMatchObject({ ward: false, buff: false, armorBreak: false, magicBreak: false });
    unit.hp = 0;
    expect(Object.values(combatVfxStatus(unit, 6.7)).every(value => !value)).toBe(true);
  }
});

test('R3.2B consumes only effective typed heals, caps cues per unit and resets reused IDs', () => {
  const graphics = { setDepth() { return this; }, clear() {}, destroy() {} };
  const fixture = { add: { graphics: () => graphics } } as unknown as ConstructorParameters<typeof CombatVFX>[0];
  const vfx = new CombatVFX(fixture);
  const first = assassin(), second = { ...assassin(), id: 1, sourceSlot: first.sourceSlot };
  first.hp -= 12;
  first.cursedUntil = 1;
  const events: CardEffect[] = [];
  restoreBodyHp(first, 4, 'light-heal', .1, events);
  restoreBodyHp(first, 4, 'lifesteal', .1, events);
  restoreBodyHp(second, 4, 'regeneration', .1, events);
  expect(events).toHaveLength(2);
  expect(first.hp).toBeCloseTo(first.maxHp - 12 + 7.2);
  const sync = (round: number, time: number, cues = events) =>
    vfx.begin([first, second], { round, time, events: cues }, time, 0, DEMO.width, false, false);
  sync(1, .1);
  expect(vfx.inspect().tracks).toMatchObject([{ id: first.id, pulse: { heal: .1 } }]);
  sync(1, .4, []);
  expect(vfx.inspect().tracks[0].pulse).toEqual({});
  first.hp = 0;
  sync(2, .01);
  expect(vfx.inspect().tracks).toHaveLength(0);
  expect(legacyVfxCue('Chí mạng')).toBe('crit');
  expect(legacyVfxCue('Độc −2')).toBe('poisonTick');
  expect(legacyVfxCue('Không hồi sinh')).toBeUndefined();
  vfx.destroy();
});

test('R3.2B projectile readout preserves travel and neutral splash while encoding only actual enchant cards', () => {
  const graphics = { setDepth() { return this; }, clear() {}, destroy() {} };
  const fixture = { add: { graphics: () => graphics } } as unknown as ConstructorParameters<typeof CombatVFX>[0];
  const vfx = new CombatVFX(fixture);
  for (const weapon of ['spellbook', 'scepter']) {
    for (const elements of [[], ['fire_enchant_20'], ['dark_enchant_24', 'fire_enchant_20', 'ice_enchant_21']] as const) {
      const actor = techniqueDuelist('friendly', 0, [], weapon, false, 'vital_charm', elements);
      const front = holdLine('shield', 'enemy', 1, 480), rear = holdLine('shield', 'enemy', 2, 500);
      const fight = arena(actor, front, rear);
      const render = () => vfx.begin(fight.units, fight.cardEffects, fight.elapsed, 0, DEMO.width, false, false, false, fight.spellSplashes);
      fight.step(.02);
      render();
      expect(fight.visualProjectiles.map(({ x, mode }) => ({ x, mode }))).toEqual(fight.projectiles);
      expect(projectileElements(fight.visualProjectiles[0].cards)).toBe([0, 1, 19][elements.length === 3 ? 2 : elements.length]);
      for (let n = 0; n < 16 && fight.projectiles.length; n++) { fight.step(.02); render(); }
      expect(fight.spellSplashes).toEqual(weapon === 'scepter' ? [{ unitId: rear.id, x: rear.x }] : []);
      const splashTime = () => vfx.inspect().tracks.find(track => track.id === rear.id)?.pulse.spellSplash;
      expect(splashTime()).toBe(weapon === 'scepter' ? fight.elapsed : undefined);
      render();
      expect(splashTime()).toBe(weapon === 'scepter' ? fight.elapsed : undefined);
      expect(rear.hp).toBe(weapon === 'scepter' ? 141 : 150);
      fight.step(.02);
      expect(fight.spellSplashes).toEqual([]);
    }
  }
  vfx.destroy();
});

test('R3.1 #1 melee acts normally until the inclusive threshold and uses Ám Bộ once through health changes', () => {
  const hunter = assassin();
  const front = holdLine('shield', 'enemy', 1, 476);
  const rear = holdLine('gladiator', 'enemy', 2, 500);
  const fight = arena(hunter, front, rear);
  fight.step(.02);
  expect([front.hp, rear.hp]).toEqual([139, 38]);
  hunter.attackIn = 99;
  hunter.hp = hunter.maxHp * .41;
  fight.step(.02);
  expect(hunter.r3!.shadowStep).toBeUndefined();
  hunter.hp = hunter.maxHp * .4;
  fight.step(.02);
  expect(lastTechnique(fight, 'Ám Bộ')).toEqual([hunter.id]);
  const used = hunter.r3!.shadowStep;
  expect(used?.dash?.targetId).toBe(rear.id);
  expect(used?.hiddenUntil).toBeCloseTo(1.06);
  restoreBodyHp(hunter, hunter.maxHp, 'regeneration', fight.elapsed, []);
  advanceR3F(fight, r3Schedules[1], .24);
  expect(hunter.x).toBe(494);
  expect(used?.flanked).toBe(true);
  for (const hp of [.39, .6, .4, .65, .32]) {
    hunter.hp = hunter.maxHp * hp;
    advanceR3F(fight, r3Schedules[0], .24);
    expect(hunter.r3!.shadowStep).toBe(used);
    expect(used?.dash).toBeUndefined();
    expect(hunter.x).toBe(494);
  }
});

test('R3.1 #1 two paid summons from one slot get independent activations and their pet stays in front', () => {
  const fight = new Battle();
  const plain = build('estoc');
  expect(fight.setCustomBuild(0, { ...plain,
    equipment: { ...plain.equipment, socketRarity: { core: 'Siêu hiếm' } },
    cardSockets: { core: ['r3_1', 'r3_6'] },
  })).toBe(true);
  fight.start();
  fight.cooldowns.enemy.fill(99);
  expect(fight.summon('friendly', 0)).toBe(true);
  const first = fight.units[0];
  Object.assign(first, { x: 452, speed: 0, attackIn: 99 });
  advanceR3F(fight, r3Schedules[0], fight.getSlotProfile(0).cooldown + .05);
  expect(fight.summon('friendly', 0)).toBe(true);
  const second = fight.units[1];
  Object.assign(second, { x: 452, speed: 0, attackIn: 99 });
  const front = holdLine('shield', 'enemy', 100, 476);
  fight.units.push(front, holdLine('shield', 'enemy', 101, 500));
  first.hp = 20;
  fight.step(.02);
  expect(lastTechnique(fight, 'Ám Bộ')).toEqual([first.id]);
  expect(second.r3!.shadowStep).toBeUndefined();
  second.hp = 20;
  fight.step(.02);
  expect(lastTechnique(fight, 'Ám Bộ')).toEqual([second.id]);
  expect(first.r3!.shadowStep).not.toBe(second.r3!.shadowStep);
  expect(fight.getSummonSlot(first)).toBe(fight.getSummonSlot(second));
  advanceR3F(fight, r3Schedules[0], 7.2);
  expect([first.x, second.x]).toEqual([494, 494]);
  const pets = fight.units.filter(unit => unit.r3?.summonKind === 'wolf');
  expect(pets).toHaveLength(2);
  expect(pets.every(pet => pet.x < front.x && !pet.r3?.shadowStep)).toBe(true);
});

test('R3.1 #1 respects root, stun and freeze and never triggers on a lethal hit', () => {
  for (const status of ['root', 'stun', 'freeze', 'technique stun'] as const) {
    const hunter = assassin();
    const fight = arena(hunter, holdLine('shield', 'enemy', 1, 476), holdLine('shield', 'enemy', 2, 500));
    hunter.hp = 20;
    if (status === 'technique stun') hunter.r3!.stunnedUntil = .5;
    else expect(applyControl(hunter, status, fight.elapsed, .5)).toBe(true);
    advanceR3F(fight, r3Schedules[1], .49);
    expect(hunter.r3!.shadowStep).toBeUndefined();
    fight.step(.02);
    expect(lastTechnique(fight, 'Ám Bộ')).toEqual([hunter.id]);
    expect(applyControl(hunter, 'freeze', fight.elapsed, .5)).toBe(true);
    advanceR3F(fight, r3Schedules[0], .25);
    expect(hunter.x).toBe(452);
    expect(hunter.r3!.shadowStep).not.toHaveProperty('strikeUntil');
  }
  const hunter = assassin();
  const killer = Object.assign(holdLine('axe', 'enemy', 1, 476), { attackIn: 0, engaged: true, damage: 200 });
  const lethal = arena(hunter, killer, holdLine('shield', 'enemy', 2, 500));
  lethal.step(.02);
  expect(hunter.hp).toBe(0);
  expect(lethal.units).not.toContain(hunter);
  expect(hunter.r3!.shadowStep).toBeUndefined();
  expect(lastTechnique(lethal, 'Ám Bộ')).toEqual([]);
});

test('R3.1 #1 resurrection keeps the spent right and clears concealment and strike credit', () => {
  for (const afterLanding of [false, true]) {
    const hunter = assassin([1, 72]);
    const fight = arena(hunter, holdLine('shield', 'enemy', 1, 476), holdLine('shield', 'enemy', 2, 500));
    Object.assign(hunter, { hp: 20, attackIn: 99 });
    fight.step(.02);
    if (afterLanding) advanceR3F(fight, r3Schedules[0], .25);
    const used = hunter.r3!.shadowStep;
    expect(Boolean(used?.strikeUntil)).toBe(afterLanding);
    hunter.r3!.seed = 1;
    hunter.burn = [{ next: fight.elapsed + .01, until: fight.elapsed + .02, interval: 1, damage: 99 }];
    fight.step(.02);
    expect(hunter.hp).toBe(hunter.maxHp);
    expect(lastTechnique(fight, 'Hồi sinh')).toEqual([hunter.id]);
    expect(hunter.r3!.shadowStep).toBe(used);
    expect(used).toEqual(afterLanding ? { flanked: true } : {});
    hunter.hp = 20;
    advanceR3F(fight, r3Schedules[1], 1.25);
    expect(hunter.r3!.shadowStep).toBe(used);
    expect(hunter.x).toBe(afterLanding ? 494 : 452);
  }
});

test('R3.1 #1 concealment blocks new locks for one second but allows AOE, DoT and a flying spell', () => {
  const hunter = assassin();
  const caster = techniqueDuelist('enemy', 1, [], 'spellbook');
  const rear = holdLine('shield', 'enemy', 2, 512);
  const hammer = holdLine('hammer', 'enemy', 3, 480);
  const decoy = holdLine('shield', 'friendly', 4, 453);
  const fight = arena(hunter, caster, rear, hammer);
  hunter.attackIn = 99;
  fight.step(.02);
  expect(fight.projectiles.map(shot => shot.mode)).toEqual(['magic']);
  hunter.hp = hunter.maxHp * .4;
  fight.step(.02);
  const hp = hunter.hp;
  fight.units.push(decoy);
  Object.assign(hammer, { attackIn: 0, engaged: true });
  hunter.burn = [{ next: .06, until: .06, interval: 1, damage: 2 }];
  fight.step(.02);
  expect(decoy.hp).toBe(124);
  expect(hunter.hp).toBeCloseTo(hp - 2 - 9);
  fight.units = fight.units.filter(unit => unit !== decoy);
  // Even if the caster is ready, the hidden hunter does not receive a second lock.
  caster.attackIn = 0;
  fight.step(.02);
  expect(fight.projectiles).toHaveLength(1);
  advanceR3F(fight, r3Schedules[1], .15);
  expect(fight.projectiles).toHaveLength(0);
  expect(hunter.hp).toBeCloseTo(hp - 2 - 9 - 19.32);
  advanceR3F(fight, r3Schedules[0], .03);
  expect(hunter.x).toBe(506);
  Object.assign(rear, { attackIn: 0, engaged: true });
  const beforeReveal = hunter.hp;
  advanceR3F(fight, r3Schedules[1], 1.039 - fight.elapsed);
  expect(hunter.hp).toBe(beforeReveal);
  fight.step(.011);
  expect(hunter.hp).toBeLessThan(beforeReveal);
});

test('R3.1 #1 cancels a dash when its locked rear target dies and revives, without retargeting', () => {
  const hunter = assassin();
  const ally = holdLine('hammer', 'friendly', 1, 452);
  const front = holdLine('shield', 'enemy', 2, 476);
  const rear = techniqueDuelist('enemy', 3, [72]);
  Object.assign(rear, { x: 500, attackIn: 99, hp: 1 });
  rear.r3!.seed = 1;
  const reserve = holdLine('shield', 'enemy', 4, 516);
  const fight = arena(hunter, ally, front, rear, reserve);
  Object.assign(hunter, { hp: 20, attackIn: 99 });
  fight.step(.02);
  expect(hunter.r3!.shadowStep?.dash?.targetId).toBe(rear.id);
  Object.assign(ally, { attackIn: 0, engaged: true });
  fight.step(.02);
  expect(lastTechnique(fight, 'Hồi sinh')).toEqual([rear.id]);
  expect(hunter.r3!.shadowStep?.dash).toBeUndefined();
  advanceR3F(fight, r3Schedules[1], 1.2);
  expect(hunter.x).toBe(452);
  expect(hunter.r3!.shadowStep?.strikeUntil).toBeUndefined();
  expect(hunter.r3!.shadowStep?.flanked).toBeUndefined();
});

test('R3.1 #1 bonus uses native weapon damage, caps at 6 and adds no critical, splash or poison proc', () => {
  for (const [weapon, rawBonus, splashDamage] of [['war_hammer', 5.2, 10], ['two_hand_mace', 6, 0]] as const) {
    const hunter = assassin([1, 25, 32], weapon, 'whetstone');
    const front = holdLine('shield', 'enemy', 1, 478);
    const rear = techniqueDuelist('enemy', 2, []);
    Object.assign(rear, { x: 500, attackIn: 99 });
    const fight = arena(hunter, front, rear);
    Object.assign(hunter, { hp: 20, attackIn: 99 });
    advanceR3F(fight, r3Schedules[1], .25);
    expect(hunter.r3!.shadowStep?.flanked).toBe(true);
    const hp = rear.hp;
    hunter.r3!.seed = 3;
    const ordinary = buildMainStrike(hunter, rear, fight.elapsed);
    expect(ordinary.critical).toBe(true);
    hunter.r3!.seed = 3;
    Object.assign(hunter, { attackIn: 0, engaged: true });
    fight.step(.02);
    expect(hp - rear.hp).toBeCloseTo(ordinary.physical + rawBonus * .9, 6);
    expect(front.hp).toBe(150 - splashDamage);
    expect(rear.r3?.poison).toHaveLength(1);
    expect(front.r3?.poison).toBeUndefined();
    expect(lastTechnique(fight, 'Đột kích')).toEqual([hunter.id]);
    expect(hunter.r3!.shadowStep?.strikeUntil).toBeUndefined();
  }
});

test('R3.1 #1 boost survives a dodge but expires and never applies to buildings', () => {
  const hunter = assassin();
  const front = holdLine('shield', 'enemy', 1, 476);
  const rear = techniqueDuelist('enemy', 2, [69]);
  Object.assign(rear, { x: 500, attackIn: 99 });
  const fight = arena(hunter, front, rear);
  Object.assign(hunter, { hp: 20, attackIn: 99 });
  advanceR3F(fight, r3Schedules[0], .25);
  rear.r3!.seed = 1;
  Object.assign(hunter, { attackIn: 0, engaged: true });
  fight.step(.02);
  expect(lastTechnique(fight, 'Né đòn')).toEqual([rear.id]);
  expect(hunter.r3!.shadowStep?.strikeUntil).toBeDefined();
  fight.units = [hunter];
  Object.assign(hunter, { x: 830, attackIn: 0, engaged: true });
  fight.step(.02);
  expect(DEMO.baseHp - fight.enemyHp).toBe(11);
  expect(hunter.r3!.shadowStep?.strikeUntil).toBeDefined();
  hunter.attackIn = 99;
  advanceR3F(fight, r3Schedules[1], 3);
  Object.assign(hunter, { x: 494, attackIn: 0, engaged: true });
  rear.r3!.seed = 7;
  fight.units.push(rear);
  fight.step(.02);
  expect(rear.maxHp - rear.hp).toBeCloseTo(9.9);
  expect(lastTechnique(fight, 'Đột kích')).toEqual([]);
});

test('R3.1 #1 only enters a clear rear gap within range, including near the base gate', () => {
  for (const [frontX, rearX] of [[476, 481], [476, 538], [832, 836]]) {
    const hunter = assassin();
    hunter.hp = 20;
    if (rearX === 836) hunter.x = 800;
    const fight = arena(hunter, holdLine('shield', 'enemy', 1, frontX), holdLine('shield', 'enemy', 2, rearX));
    fight.step(.02);
    expect(hunter.r3!.shadowStep).toBeUndefined();
  }
  const hunter = assassin();
  Object.assign(hunter, { x: 800, hp: 20, attackIn: 99 });
  const fight = arena(hunter, holdLine('shield', 'enemy', 1, 818), holdLine('shield', 'enemy', 2, 836));
  advanceR3F(fight, r3Schedules[1], .25);
  expect(hunter.x).toBe(830);
  expect(fight.enemyHp).toBe(DEMO.baseHp);
});

test('R3.1 #1 ranged chooses the deepest reachable foe only with live offensive projectile mechanics', () => {
  for (const [weapon, extraCards, flying] of [
    ['spellbook', [], true], ['scepter', [], true], ['javelin', [], true], ['stiletto', [4], true], ['short_sword', [39], true],
    ['spear', [], false], ['spirit', [], false],
  ] as const) {
    const hunter = assassin([1, ...extraCards], weapon);
    const front = holdLine('shield', 'enemy', 1, 472);
    const near = holdLine('gladiator', 'enemy', 2, 486);
    const rear = holdLine('axe', 'enemy', 3, 504);
    const distant = holdLine('shield', 'enemy', 4, 590);
    const rearHp = rear.hp *= .7;
    distant.hp = 1;
    const fight = arena(hunter, front, near, rear, distant);
    if (flying || weapon === 'spirit') hunter.hp = 20;
    fight.step(.02);
    const shot = fight.projectiles[0];
    expect(Boolean(shot)).toBe(flying);
    hunter.attackIn = 99;
    advanceR3F(fight, r3Schedules[0], .35);
    expect(rear.hp < rearHp).toBe(flying);
    expect(distant.hp).toBe(1);
    expect(hunter.r3!.shadowStep).toBeUndefined();
    if (weapon === 'spear') expect(front.hp).toBe(140);
    if (weapon === 'javelin') {
      hunter.hp = 20;
      Object.assign(hunter, { attackIn: 0, engaged: true });
      fight.step(.02);
      expect(fight.projectiles).toHaveLength(0);
      expect(front.hp).toBe(145);
      expect(hunter.r3!.shadowStep).toBeUndefined();
    }
  }
});

test('R3.1 #1 ranged resolves a tie at the deepest position by higher HP percent, then ID', () => {
  for (const reverse of [false, true]) {
    const hunter = assassin([1], 'spellbook');
    const front = holdLine('shield', 'enemy', 1, 476);
    const archer = holdLine('gladiator', 'enemy', 2, 506);
    const wounded = holdLine('shield', 'enemy', 3, 506);
    const peer = holdLine('gladiator', 'enemy', 4, 506);
    wounded.hp *= .7;
    const rear = [archer, wounded, peer];
    const fight = arena(hunter, front, ...(reverse ? rear.reverse() : rear));
    advanceR3F(fight, r3Schedules[1], .38);
    expect([front.hp, archer.hp, wounded.hp, peer.hp]).toEqual([150, 17, 105, 38]);
  }
});

test('R3.1 #1 Solo Mirror and seeded PvE replay identical activations on both step schedules', () => {
  for (const schedule of r3Schedules) for (const mode of ['solo', 'raid', 'line', 'command'] as const) {
    const fight = new Battle();
    expect(fight.setCustomBuild(0, assassin().profile!.build)).toBe(true);
    expect(fight.setMode(mode)).toBe(true);
    function run(seed?: number) {
      fight.start(seed);
      expect(fight.summon('friendly', 0)).toBe(true);
      Object.assign(fight.units[0], { x: 470, hp: 20, speed: 0, attackIn: 99 });
      if (mode === 'solo') {
        expect(fight.getSideSlotProfile('enemy', 0)).toEqual(fight.getSideSlotProfile('friendly', 0));
        expect(fight.summon('enemy', 0)).toBe(true);
        Object.assign(fight.units[1], { x: 490, hp: 20, speed: 0, attackIn: 99 });
      }
      fight.units.push(holdLine('shield', 'enemy', 101, 480), holdLine('shield', 'enemy', 102, 520),
        holdLine('shield', 'friendly', 103, 480), holdLine('shield', 'friendly', 104, 440));
      const hash = createHash('sha256');
      const starts = [];
      for (let i = 0; fight.phase === 'running' && fight.elapsed < 10; i++) {
        fight.step(schedule[i % schedule.length]);
        starts.push(...lastTechnique(fight, 'Ám Bộ'));
        hash.update(JSON.stringify([fight, fight.cardEffects.events, fight.projectiles, fight.challengeRoster]));
      }
      expect(starts).toEqual(mode === 'solo' ? [0, 1] : [0]);
      return hash.digest('hex');
    }
    expect(run(mode === 'solo' ? undefined : 3)).toBe(run());
  }
});

test('Full72 C #4 #26 #39 projectiles have flight, loss, return and real damage', () => {
  for (const schedule of r3Schedules) {
    const actor = techniqueDuelist('friendly', 0, [4, 26], 'javelin');
    const foe = { ...legacy('shield', 'enemy', 1, 480), attackIn: 99, speed: 0 };
    const fight = arena(actor, foe);
    fight.step(schedule[0]);
    expect(fight.projectiles).toHaveLength(1);
    expect(foe.hp).toBe(150);
    expect(droppedWeapon(actor, fight.elapsed)).toBe(true);
    advanceR3F(fight, schedule, .22);
    expect(foe.hp).toBe(129);
    expect(droppedWeapon(actor, 3)).toBe(false);
    const sword = techniqueDuelist('friendly', 0, [39], 'short_sword');
    const far = { ...legacy('shield', 'enemy', 1, 525), attackIn: 99, speed: 0 };
    const remote = arena(sword, far);
    remote.step(schedule[0]);
    expect(remote.projectiles[0].mode).toBe('blade');
    expect(far.hp).toBe(150);
    advanceR3F(remote, schedule, .45);
    expect(far.hp).toBe(142);
  }
});

test('Full72 C #11 #30 #31 magic echo, shield disarm and MDEF expiry', () => {
  const hook = techniqueDuelist('friendly', 0, [30], 'hook_spear');
  hook.r3!.seed = 7; // 25.83%, below the card-enhanced proc but above the weapon-only proc.
  const shield = techniqueDuelist('enemy', 1, [], 'mace', true);
  shield.attackIn = 99;
  const clash = arena(hook, shield);
  clash.step(.02);
  expect(shield.shieldHp).toBe(0);
  expect(clash.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'technique', label: 'Giật khiên' }));
  const mage = techniqueDuelist('friendly', 0, [11, 31], 'spellbook');
  mage.r3!.seed = 137; // 2.89%.
  const target = techniqueDuelist('enemy', 1, []);
  target.attackIn = 99;
  const school = arena(mage, target);
  school.step(.02);
  expect(school.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'technique', label: 'Song pháp' }));
  advanceR3F(school, [.02], .49);
  expect(target.hp).toBeLessThan(target.maxHp - 38);
  mage.r3!.seed = 137;
  applyTechniqueStatus(mage, target, false, school.elapsed, victim => (victim.r3 ??= { cards: [], bornAt: 0, seed: 1 }));
  expect(full72Stats(target, school.elapsed).magicDefense).toBe(-12);
  expect(full72Stats(target, school.elapsed + 3).magicDefense).toBe(8);
});

test('Full72 C #34 #35 paid Tinh Linh heal, bless and cleanse a friendly target', () => {
  const spirit = techniqueDuelist('friendly', 0, [34, 35], 'spirit');
  const ally = Object.assign(techniqueDuelist('friendly', 1, [9], 'short_sword'), { x: 462, hp: 60, attackIn: 99,
    paralyzedUntil: 4, cursedUntil: 3, burn: [{ next: 2, until: 4, interval: 1, damage: 1 }] });
  const fight = arena(spirit, ally);
  advanceR3F(fight, [.02], .22);
  expect(ally.hp).toBe(69); // Curse is applied to the heal before cleansing.
  expect(ally.paralyzedUntil).toBeUndefined();
  expect(ally.cursedUntil).toBeUndefined();
  expect(ally.burn).toBeUndefined();
  expect(ally.r3!.blessedUntil).toBeGreaterThan(3);
});

test('Full72 D #5 #6 #70 pets actually fight, mount HP merges, and summon limits hold', () => {
  const necromancer = techniqueDuelist('friendly', 0, [5]);
  const tamer = techniqueDuelist('enemy', 1, [6, 70], 'mace', false, 'wolf_mount');
  expect(tamer.maxHp).toBe(107);
  expect(tamer.r3).toMatchObject({ mounted: true, sharedMount: true });
  const fight = arena(Object.assign(necromancer, { x: 340, attackIn: 99 }), Object.assign(tamer, { x: 620, attackIn: 99 }));
  advanceR3F(fight, [.013, .027], 9);
  const wolf = fight.units.find(unit => unit.r3?.summonKind === 'wolf')!;
  const skeleton = fight.units.find(unit => unit.r3?.summonKind === 'skeleton')!;
  expect([skeleton.r3?.summoner, wolf.r3?.summoner, wolf.maxHp, wolf.damage]).toEqual([0, 1, 27, 7]);
  expect(fight.units.filter(unit => unit.r3?.summonKind === 'wolf')).toHaveLength(1);
  expect(fight.units.filter(unit => unit.r3?.summonKind === 'skeleton')).toHaveLength(1);
  advanceR3F(fight, [.02], 6.5);
  expect(fight.units.filter(unit => unit.r3?.summonKind === 'wolf')).toHaveLength(1);
});

test('Full72 D #7 #8 #10 #14 #16 #17 #68 aura, allies and guard routing', () => {
  const singer = techniqueDuelist('friendly', 0, [7, 68], 'mace', false, 'battle_banner');
  const gang = techniqueDuelist('friendly', 1, [10]);
  const gangMate = techniqueDuelist('friendly', 2, [10]);
  const leader = techniqueDuelist('friendly', 3, [14, 17]);
  const king = techniqueDuelist('enemy', 4, [16]);
  const guard = techniqueDuelist('friendly', 5, [8], 'mace', true);
  const force = [singer, gang, gangMate, leader, king, guard];
  updateArmyAuras([gang, gangMate], 2, unit => unit.r3!);
  expect(gang.r3!.aura?.attack).toBe(.06);
  updateArmyAuras([singer, gang], 2, unit => unit.r3!);
  expect(singer.r3!.aura?.attack).toBe(.12);
  expect(gang.r3!.aura?.attack).toBe(.15);
  updateArmyAuras(force, 2, unit => unit.r3!);
  expect(king.r3!.aura?.attack).toBe(0);
  expect(gang.r3!.aura?.attack).toBeCloseTo(.05, 8);
  const striker = { ...legacy('axe', 'enemy', 6, 480), engaged: true, speed: 0 };
  const defended = arena(Object.assign(gang, { attackIn: 99 }), Object.assign(guard, { attackIn: 99, x: 445 }), striker);
  defended.step(.02);
  expect(guard.shieldHp).toBeLessThan(30);
  expect(gang.hp).toBeGreaterThan(gang.maxHp - 26);
});

test('Full72 D #12 #43 #44 #58 #59 faction negation, coexistence, armor and periodic costs', () => {
  const canceled = techniqueDuelist('friendly', 0, [43, 59]);
  const combined = techniqueDuelist('friendly', 1, [12, 43, 59]);
  const sacred = techniqueDuelist('friendly', 2, [43, 58]);
  const evil = techniqueDuelist('friendly', 3, [44, 59]);
  expect(factions(canceled)).toEqual({ hero: 0, evil: 0 });
  expect(factions(combined)).toEqual({ hero: 1, evil: 1 });
  expect([canceled.maxHp, combined.maxHp, sacred.maxHp, evil.maxHp]).toEqual([104, 113, 113, 113]);
  expect(full72Stats(combined, 0).magicDefense).toBeGreaterThan(full72Stats(canceled, 0).magicDefense);
  expect(full72Stats(evil, 0).critDamage).toBeGreaterThan(1.9);
  const fight = arena(sacred, evil);
  sacred.hp -= 10;
  sacred.attackIn = evil.attackIn = 99;
  advanceR3F(fight, [.02], 3.1);
  expect(sacred.hp).toBe(sacred.maxHp - 4);
  expect(evil.hp).toBe(evil.maxHp - 2);
});

test('Full72 D #13 #15 #45 #46 kill credit belongs to one attacker and growth is bounded', () => {
  const attacker = techniqueDuelist('friendly', 0, [13, 45, 46]);
  const target = { ...legacy('gladiator', 'enemy', 1, 480), hp: 1, attackIn: 99, speed: 0 };
  const fight = arena(attacker, target);
  fight.step(.02);
  expect(attacker.r3!.tribute).toBe(1);
  expect(attacker.r3!.frenzyUntil).toBeCloseTo(4.02);
  attacker.attackIn = 99;
  advanceR3F(fight, [.02], 10);
  expect(attacker.r3!.offerings).toBe(8);
  expect(attacker.hp).toBe(attacker.maxHp - 20);
  const demon = techniqueDuelist('friendly', 0, [15, 46]);
  const ally = { ...legacy('sword', 'friendly', 1, 460), hp: 2, attackIn: 99, speed: 0 };
  const foe = { ...legacy('shield', 'enemy', 2, 481), attackIn: 99, speed: 0 };
  const field = arena(demon, ally, foe);
  demon.attackIn = 99;
  advanceR3F(field, [.02], 2.1);
  expect(field.units).not.toContain(ally);
  expect(foe.hp).toBe(147);
  expect(demon.r3!.frenzyUntil).toBeCloseTo(8);
  expect(demon.r3!.tribute ?? 0).toBe(0);
});

test('Full72 D lethal Demon pulses remain simultaneous when side and ID order swap', () => {
  for (const schedule of r3Schedules) for (const swap of [false, true]) {
    const left = techniqueDuelist('friendly', swap ? 1 : 0, [15]);
    const right = techniqueDuelist('enemy', swap ? 0 : 1, [15]);
    for (const unit of [left, right]) { unit.attackIn = 99; unit.hp = 3; }
    const fight = arena(left, right);
    advanceR3F(fight, schedule, 2.1);
    expect([fight.units.length, fight.playerHp, fight.enemyHp]).toEqual([0, 240, 240]);
  }
});

test('Full72 D #18 #72 #73 #74 revive once and faction pulses work', () => {
  const saint = techniqueDuelist('friendly', 0, [18, 73], 'mace', false, 'battle_banner');
  saint.r3!.seed = 137;
  const protectedAlly = techniqueDuelist('friendly', 1, [72]);
  protectedAlly.r3!.seed = 7; // First self-revive roll fails; Saint succeeds.
  const dying = { ...protectedAlly, hp: 1, x: 467, attackIn: 99 };
  const killer = { ...legacy('axe', 'enemy', 2, 480), engaged: true, speed: 0 };
  const fight = arena(saint, dying, killer);
  fight.step(.02);
  expect(dying.hp).toBe(dying.maxHp);
  expect(dying.r3!.revived).toBe(true);
  expect(saint.r3!.saintReviveUsed).toBe(true);
  killer.attackIn = 0; dying.hp = 1;
  fight.step(.02);
  expect(fight.units).not.toContain(dying);
  const survivor = techniqueDuelist('friendly', 1, [72]);
  survivor.r3!.seed = 137;
  survivor.hp = 1; survivor.attackIn = 99;
  const attacker = { ...killer, attackIn: 0 };
  const second = arena(survivor, attacker);
  second.step(.02);
  expect(survivor.hp).toBe(survivor.maxHp);
  const banner = techniqueDuelist('enemy', 2, [74], 'mace', false, 'battle_banner');
  const evilAlly = techniqueDuelist('enemy', 3, [44]);
  const ally = techniqueDuelist('friendly', 4, []);
  ally.hp -= 10;
  for (const unit of [saint, banner, evilAlly, ally]) unit.attackIn = 99;
  const pulses = arena(saint, ally, banner, evilAlly);
  advanceR3F(pulses, [.02], 3.1);
  expect(ally.hp).toBe(ally.maxHp - 5);
  expect(ally.r3!.temporaryHp).toBe(8);
  expect(['tempo', 'crit', 'critDamage']).toContain(evilAlly.r3!.blessing?.kind);
});

test('Full72 D #19 #71 distinct enchant types open real additional damage and splash', () => {
  const actor = techniqueDuelist('friendly', 0, [19, 71], 'mace', false, 'vital_charm',
    ['fire_enchant_20', 'ice_enchant_21', 'electric_enchant_22']);
  const target = { ...legacy('shield', 'enemy', 1, 480), speed: 0, attackIn: 99 };
  const secondary = { ...legacy('shield', 'enemy', 2, 506), speed: 0, attackIn: 99 };
  const fight = arena(actor, target, secondary);
  fight.step(.02);
  expect(fight.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'elemental-hit', unitId: 1, element: 'fire', amount: 4.9 }));
  expect(secondary.hp).toBe(143);
  expect(fight.cardEffects.events.filter(effect => effect.kind === 'elemental-hit' && effect.unitId === 2)).toHaveLength(3);
});

const mageEnchantIds = ['fire_enchant_20', 'ice_enchant_21', 'electric_enchant_22', 'light_enchant_23', 'dark_enchant_24'] as const;
const mageWeapons = ['spellbook', 'scepter'] as const;

test('R3.1B mage compatibility preserves 23 originals, socket caps, fees and forbidden equipment', () => {
  for (const weapon of mageWeapons) {
    const kit = equipped(weapon, false, null, 'vital_charm');
    for (const supportCardId of mageEnchantIds) expect(validateBuild({ ...kit, supportCardId }).valid).toBe(true);
    for (const [rarity, max] of Object.entries(SOCKET_CAPACITY)) for (const count of [0, 1, 2, 3, 4]) {
      const cardSockets = { core: ['r3_19'], accessory: ['r3_71'], weapon: mageEnchantIds.slice(0, count) } as const;
      const draft = { ...kit, cardSockets, equipment: { ...kit.equipment, socketRarity: { weapon: rarity as keyof typeof SOCKET_CAPACITY } } };
      expect(validateBuild(draft).valid).toBe(count <= max);
      if (count <= max) {
        const plain = compileBuild(kit);
        const paid = compileBuild(draft);
        expect([paid.cost - plain.cost, paid.cooldown - plain.cooldown]).toEqual([25 + count * 10, expect.closeTo(.85 + count * .3, 8)]);
      }
    }
    const legendary = { ...kit, equipment: { ...kit.equipment, socketRarity: { weapon: 'Truyền Thuyết' as const } } };
    expect(validateBuild({ ...legendary, cardSockets: { weapon: [mageEnchantIds[0], mageEnchantIds[0]] } }).valid).toBe(false);
    expect(validateBuild({ ...build(weapon), cardSockets: { accessory: ['r3_71'] } }).valid).toBe(false);
    expect(validateBuild({ ...equipped(weapon, false, null, 'whetstone'), cardSockets: { accessory: ['r3_71'] } }).valid).toBe(false);
    expect(validateBuild(build(weapon, true)).valid).toBe(false);
    expect(validateBuild({ ...kit, cardSockets: { weapon: ['r3_37'] } }).valid).toBe(false);
  }
  for (const id of mageEnchantIds) {
    const supported = BUILD_WEAPONS.filter(weapon => validateBuild({ ...build(weapon.id), supportCardId: id }).valid).map(w => w.id);
    expect(supported.sort()).toEqual([...ACTIVE_WEAPONS.map(w => w.id), ...mageWeapons].sort());
  }
  for (const weapon of ['javelin', 'hook_spear', 'spirit']) {
    expect(validateBuild({ ...equipped(weapon, false, null, 'vital_charm'), cardSockets: { accessory: ['r3_71'] } }).valid).toBe(false);
    expect(validateBuild({ ...build(weapon), cardSockets: { core: ['r3_19'] } }).valid).toBe(false);
  }
  expect(WEAPON_CATALOG.find(w => w.id === 'staff')).toMatchObject({ damageStyle: 'blunt', implementationStatus: 'catalog_only' });
  expect(WEAPON_CATALOG.find(w => w.id === 'wand')).toMatchObject({ damageStyle: 'magic', implementationStatus: 'catalog_only' });
  expect(validateBuild(build('staff')).valid).toBe(false);
  expect(validateBuild(build('wand')).valid).toBe(false);
});

test('R3.1B mage Book and Scepter each deliver 0/1/2/3 elements and independent #19 and #71', () => {
  for (const [index, weapon] of mageWeapons.entries()) for (const schedule of r3Schedules) {
    for (const cards of [[], [19], [71], [19, 71]]) for (const count of [0, 1, 2, 3]) {
      const mage = techniqueDuelist('friendly', 0, cards, weapon, false, 'vital_charm', mageEnchantIds.slice(0, count));
      const primary = holdLine('shield', 'enemy', 1, 480);
      const secondary = holdLine('shield', 'enemy', 2, 500);
      const fight = arena(mage, primary, secondary);
      fight.step(schedule[0]);
      expect(fight.projectiles.map(shot => shot.mode)).toEqual(['magic']);
      expect(primary.hp).toBe(150);
      mage.attackIn = 99;
      let hits: CardEffect[] = [];
      while (fight.projectiles.length) {
        fight.step(schedule[1] ?? schedule[0]);
        hits = [...fight.cardEffects.events];
      }
      const archmage = cards.includes(19), mastery = cards.includes(71);
      const elements = [3, 2, 2].slice(0, count).map(damage => damage * (archmage && count >= 2 ? 1.3 : 1)
        + (mastery && count >= 2 ? 1 : 0));
      const splash = archmage && count === 3 ? 7 : 0;
      expect(150 - primary.hp).toBeCloseTo([21, 16][index] + elements.reduce((a, b) => a + b, 0));
      expect(150 - secondary.hp).toBeCloseTo([0, 9][index] + splash);
      expect(hits.filter(event => event.kind === 'elemental-hit' && event.unitId === 1)).toHaveLength(count);
      expect(hits.filter(event => event.kind === 'elemental-hit' && event.unitId === 2)).toHaveLength(splash ? 3 : 0);
      expect(secondary.burn).toBeUndefined();
      expect(secondary.frozenUntil).toBeUndefined();
      expect(secondary.paralyzedUntil).toBeUndefined();
      if (!count) expect(hits.filter(event => 'element' in event)).toEqual([]);
    }
  }
});

test('R3.1B mage crit and MDEF apply to neutral magic, elemental resistance caps status rolls and shared shield spill is exact', () => {
  for (const weapon of mageWeapons) for (const [elementSeed, shield] of [[1, false], [2, true]] as const) {
    const mage = techniqueDuelist('friendly', 0, [32], weapon, false, 'vital_charm', ['fire_enchant_20']);
    mage.elementSeed = elementSeed; // 369 or 738 bp, around the 400 bp threshold after the 80% cap.
    const target = techniqueDuelist('enemy', 1, [56], 'mace', shield);
    const kit = target.profile!.build;
    target.profile = compileBuild({ ...kit, cardSockets: { armor: ['r3_56', 'fire_armor_48'],
      accessory: ['fire_accessory_60', 'magic_resistance_67'] } });
    target.attackIn = 99;
    const fight = arena(mage, target);
    const hits: CardEffect[] = [];
    for (let i = 0; i < 14; i++) {
      fight.step(.02);
      hits.push(...fight.cardEffects.events);
    }
    // Vỏ dày suppresses the +15 crit points from Đúc đặc.
    expect(full72Stats(target, 0)).toMatchObject({ defense: 28, magicDefense: 8 });
    const normal = Math.round(((weapon === 'spellbook' ? 21 : 16) + 2) * .92 * 100) / 100;
    const combined = normal + 1.5;
    expect(target.maxHp - target.hp).toBeCloseTo(shield ? 0 : combined);
    expect(hits.some(event => event.kind === 'resistance' && event.prevented)).toBe(shield);
    expect(Boolean(target.burn?.length)).toBe(!shield);
    if (shield) expect(30 - target.shieldHp!).toBe(Math.ceil(combined * .85));
    else expect(hits).toContainEqual(expect.objectContaining({ kind: 'elemental-hit', element: 'fire', amount: 1.5 }));
  }
  const critical = techniqueDuelist('friendly', 0, [32, 42], 'scepter', false, 'vital_charm', ['ice_enchant_21']);
  critical.r3!.seed = 3;
  critical.elementSeed = 1;
  const main = holdLine('shield', 'enemy', 1, 480);
  const secondary = holdLine('shield', 'enemy', 2, 500);
  const fight = arena(critical, main, secondary);
  const events: CardEffect[] = [];
  for (let i = 0; i < 12; i++) { fight.step(.02); events.push(...fight.cardEffects.events); }
  expect(main.hp).toBeCloseTo(150 - 18 * 2.1 - 2);
  expect(secondary.hp).toBe(141);
  expect(events.some(event => event.kind === 'technique' && event.label === 'Chí mạng')).toBe(true);
  expect(events.some(event => event.kind === 'technique' && event.label.startsWith('Sát thương chuẩn'))).toBe(false);
  expect(secondary.frozenUntil).toBeUndefined();
});

test('R3.1B mage area hits up to three live enemies by impact radius, has no secondary procs and respects ward', () => {
  const mage = techniqueDuelist('friendly', 0, [19, 71], 'scepter', false, 'vital_charm', mageEnchantIds.slice(0, 3));
  mage.elementSeed = 1;
  const primary = holdLine('shield', 'enemy', 1, 480);
  const ward = techniqueDuelist('enemy', 2, [75]);
  Object.assign(ward, { x: 485, attackIn: 99 });
  const nearby = holdLine('shield', 'enemy', 3, 500);
  const fringe = holdLine('shield', 'enemy', 4, 516);
  const fourth = holdLine('shield', 'enemy', 5, 514);
  const ally = holdLine('shield', 'friendly', 6, 451);
  const fight = arena(mage, primary, ward, nearby, fringe, fourth, ally);
  fight.elapsed = 6;
  fight.step(.02);
  fourth.x = 516;
  let events: CardEffect[] = [];
  for (let i = 0; i < 12; i++) { fight.step(.02); events.push(...fight.cardEffects.events); }
  expect([ward.hp, nearby.hp, fringe.hp, fourth.hp, ally.hp]).toEqual([ward.maxHp, 134, 143, 150, 150]);
  expect(primary.burn).toHaveLength(1);
  expect(nearby.burn).toBeUndefined();
  expect(events.filter(event => event.kind === 'elemental-hit' && event.unitId === nearby.id)).toHaveLength(3);
  expect(events.filter(event => event.kind === 'elemental-hit' && event.unitId === fringe.id)).toHaveLength(3);
  for (let i = 0; i < 54; i++) {
    fight.step(.02);
    expect(fight.cardEffects.events.filter(event => event.kind === 'elemental-hit')).toEqual([]);
  }
  const blockedMage = techniqueDuelist('friendly', 0, [19], 'scepter', false, 'vital_charm', mageEnchantIds.slice(0, 3));
  Object.assign(ward, { x: 480, attackIn: 99 });
  const bystander = holdLine('shield', 'enemy', 3, 500);
  const blocked = arena(blockedMage, ward, bystander);
  blocked.elapsed = 6;
  advanceR3F(blocked, r3Schedules[1], .35);
  expect([ward.hp, bystander.hp]).toEqual([ward.maxHp, 150]);
});

test('R3.1B mage freeze blocks cast, rooted casts still work, and a dead lock loses the entire projectile', () => {
  for (const weapon of mageWeapons) {
    const mage = techniqueDuelist('friendly', 0, [19], weapon, false, 'vital_charm', mageEnchantIds.slice(0, 3));
    const target = holdLine('shield', 'enemy', 1, 480);
    const rear = holdLine('shield', 'enemy', 2, 498);
    const fight = arena(mage, target, rear);
    applyControl(mage, 'freeze', 0, .12);
    applyControl(mage, 'root', 0, .6);
    advanceR3F(fight, r3Schedules[0], .11);
    expect(fight.projectiles).toHaveLength(0);
    advanceR3F(fight, r3Schedules[0], .04);
    expect(fight.projectiles).toHaveLength(1);
    applyControl(mage, 'freeze', fight.elapsed, .6);
    target.burn = [{ next: .16, until: .17, interval: 1, damage: 200 }];
    advanceR3F(fight, r3Schedules[1], .3);
    expect(fight.projectiles).toHaveLength(0);
    expect(fight.units).not.toContain(target);
    expect(rear.hp).toBe(150);
    expect(mage.x).toBe(452);
  }
});

test('R3.1B mage base hits stay neutral and Spirit stays a healer', () => {
  for (const weapon of mageWeapons) {
    const mage = techniqueDuelist('friendly', 0, [19, 71], weapon, false, 'vital_charm', mageEnchantIds.slice(0, 3));
    mage.x = 820;
    const fight = arena(mage);
    fight.step(.02);
    expect(DEMO.baseHp - fight.enemyHp).toBe(weapon === 'spellbook' ? 21 : 16);
    expect(fight.cardEffects.events).toEqual([]);
  }
  const healer = techniqueDuelist('friendly', 0, [34], 'spirit');
  const friend = holdLine('shield', 'friendly', 1, 456);
  const foe = holdLine('shield', 'enemy', 2, 480);
  friend.hp -= 20;
  const fight = arena(healer, friend, foe);
  fight.step(.02);
  expect(fight.projectiles.map(shot => shot.mode)).toEqual(['heal']);
  advanceR3F(fight, r3Schedules[1], .25);
  expect([friend.hp, foe.hp]).toEqual([140, 150]);
});

test('Batch 01 #67 validates its original accessory position, both charms, sockets and actual purchase', () => {
  const entry = findSupportCard(magicResistance)!;
  expect(entry.definition).toMatchObject({ sourceStt: 67, name: 'Kháng ma thuật', sourceType: 'Phụ kiện',
    sourceRank: 'Siêu hiếm/Cực Phẩm', extraCost: 4, extraCooldown: .2 });
  expect(SUPPORT_CARDS).toHaveLength(72);
  for (const weapon of ACTIVE_WEAPONS) for (const accessory of [null, 'whetstone', 'vital_charm', 'swift_charm']) {
    const plain = equipped(weapon.id, false, 'light_armor', accessory);
    const draft: UnitBuild = { ...plain, cardSockets: { accessory: [magicResistance] } };
    const allowed = accessory === 'vital_charm' || accessory === 'swift_charm';
    expect(validateBuild(draft).valid).toBe(allowed);
    expect(validateBuild({ ...plain, supportCardId: magicResistance }).valid).toBe(allowed);
    if (allowed) {
      const profile = compileBuild(draft);
      expect([profile.cost, profile.cooldown]).toEqual([compileBuild(plain).cost + 4, +(compileBuild(plain).cooldown + .2).toFixed(3)]);
      expect(profile.behavior).toEqual(compileBuild(plain).behavior);
    }
  }
  const plain = equipped('mace', true, 'heavy_armor', 'vital_charm');
  const correct: UnitBuild = { ...plain, cardSockets: { armor: ['fire_armor_48'], accessory: [magicResistance] } };
  const battle = new Battle();
  expect(battle.setCustomBuild(0, correct)).toBe(true);
  for (const cardSockets of [{ armor: [magicResistance] }, { accessory: [magicResistance, 'fire_accessory_60'] },
    { accessory: [magicResistance, magicResistance] }] as const) {
    expect(battle.setCustomBuild(0, { ...correct, cardSockets })).toBe(false);
  }
  expect(validateBuild({ ...correct, equipment: { ...plain.equipment, socketRarity: { accessory: 'Siêu hiếm' } },
    cardSockets: { accessory: [magicResistance, magicResistance] } }).valid).toBe(false);
  expect(battle.getCustomProfile(0)).toEqual(compileBuild(correct));
  battle.start();
  for (const side of ['friendly', 'enemy'] as const) {
    expect(battle.summon(side, 0)).toBe(true);
    expect(battle.gold[side]).toBe(35);
    expect(battle.cooldowns[side][0]).toBe(3);
    expect(battle.summon(side, 0)).toBe(false);
    expect(battle.gold[side]).toBe(35);
  }
});

test('Batch 01 #67 amplifies the existing damage channel, preserving proc odds, physical damage and independent DoT', () => {
  for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) {
    const targetSide = side === 'friendly' ? 'enemy' : 'friendly';
    for (const [element, enchant, armor, accessory, baseDamage] of [
      ['fire', 'fire_enchant_20', 'fire_armor_48', 'fire_accessory_60', 3],
      ['ice', 'ice_enchant_21', 'ice_armor_49', 'ice_accessory_61', 2],
      ['electric', 'electric_enchant_22', 'electric_armor_50', 'electric_accessory_62', 2],
      ['light', 'light_enchant_23', 'light_armor_51', 'light_accessory_63', 2],
      ['dark', 'dark_enchant_24', 'dark_armor_52', 'dark_accessory_64', 2],
    ] as const) for (const level of [0, 1, 2] as const) for (const hasNewCard of [false, true]) {
      const b = new Battle();
      expect(b.setCustomBuild(0, { ...equipped('mace', false, 'light_armor', 'vital_charm'),
        equipment: { ...equipped('mace', false, 'light_armor', 'vital_charm').equipment, socketRarity: { accessory: 'Siêu hiếm' } },
        cardSockets: { armor: level ? [armor] : ['regeneration_57'],
          accessory: [...(hasNewCard ? [magicResistance] : []), ...(level === 2 ? [accessory] : [])] } })).toBe(true);
      b.start();
      expect(b.summon(targetSide, 0)).toBe(true);
      const foe = { ...b.units[0], id: 1, x: targetSide === 'friendly' ? 452 : 480, speed: 0, attackIn: 99 };
      const attacker = { ...elementUnit(side, 0, enchant), elementSeed: 3 }; // 1107 bp above the fire/timed-control proc thresholds with armor.
      const duel = arena(attacker, foe);
      duel.step(schedule[0]);
      const resist = [0, .25, .4][level] * (hasNewCard ? 1.25 : 1);
      const effective = Math.round(baseDamage * (1 - resist) * 100) / 100;
      expect(foe.hp).toBeCloseTo(foe.maxHp - 19 - effective, 8);
      const hits = duel.cardEffects.events;
      expect(hits).toContainEqual(expect.objectContaining({ kind: 'elemental-hit', element, amount: effective }));
      expect(hits.some(cue => cue.kind === 'resistance' && cue.prevented)).toBe(level > 0 && element !== 'light');
      if (element === 'fire' && level === 1) {
        for (let i = 0; i < 2; i++) {
          attacker.attackIn = 0;
          attacker.elementSeed = 137; // Effective proc with or without #67.
          duel.step(schedule[0]);
        }
        expect(foe.burn).toHaveLength(2);
        const hp = foe.hp;
        attacker.attackIn = 99;
        advanceR3F(duel, schedule, 1.1);
        expect(hp - foe.hp).toBeCloseTo(hasNewCard ? 1.38 : 1.5, 8);
      }
    }
  }
});

test('Batch 01 #67 preserves shield overflow, native splash and the shared Gold cap', () => {
  const tank = equipped('mace', true, 'light_armor', 'vital_charm');
  const b = new Battle();
  expect(b.setCustomBuild(0, { ...tank, cardSockets: { armor: ['fire_armor_48'], accessory: [magicResistance] } })).toBe(true);
  const max = equipped('war_hammer', true, 'heavy_armor', 'vital_charm');
  expect(b.setCustomBuild(1, { ...max, equipment: { ...max.equipment,
    socketRarity: { weapon: 'Truyền Thuyết', armor: 'Truyền Thuyết', accessory: 'Truyền Thuyết' } },
    cardSockets: { weapon: ['fire_enchant_20', 'ice_enchant_21', 'light_enchant_23'],
      armor: ['regeneration_57', 'fire_armor_48', 'ice_armor_49'],
      accessory: [magicResistance, 'fire_accessory_60', 'ice_accessory_61'] } })).toBe(true);
  expect(b.setCustomBuild(2, cardBuild(build('war_hammer'), 'fire_enchant_20'))).toBe(true);
  b.start();
  for (const side of ['friendly', 'enemy'] as const) {
    b.gold[side] = DEMO.maxGold;
    expect(b.getSideSlotProfile(side, 1).cost).toBe(134);
    expect(b.summon(side, 1)).toBe(false);
    expect(b.gold[side]).toBe(125);
    expect(b.cooldowns[side][1]).toBe(0);
  }
  expect(b.units).toHaveLength(0);
  expect(b.summon('enemy', 0)).toBe(true);
  const target = { ...b.units[0], id: 1, x: 480, speed: 0, attackIn: 99, shieldHp: 5 };
  const attacker = { ...elementUnit('friendly', 0, 'fire_enchant_20'), elementSeed: 7 };
  const fight = arena(attacker, target);
  fight.step(.02);
  expect(target.shieldHp).toBe(0);
  expect(target.hp).toBeCloseTo(target.maxHp - 16.06, 8);
  attacker.attackIn = 0;
  target.hp = 1;
  fight.step(.02);
  expect(fight.units).not.toContain(target);

  expect(b.summon('friendly', 2)).toBe(true);
  const hammer = Object.assign(b.units.at(-1)!, { id: 0, x: 452, speed: 0, engaged: true, elementSeed: 7 });
  const primary = { ...legacy('shield', 'enemy', 1, 480), speed: 0, attackIn: 99 };
  const secondary = { ...b.units[0], id: 2, x: 500, speed: 0, attackIn: 99 };
  const splash = arena(hammer, primary, secondary);
  splash.step(.02);
  expect(primary.hp).toBe(primary.maxHp - 29);
  expect(secondary.hp).toBe(secondary.maxHp);
  expect(secondary.shieldHp).toBe(19);
  expect(splash.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'resistance', unitId: 2, amount: .94 }));
  expect(splash.cardEffects.events.filter(effect => effect.kind === 'elemental-hit').map(effect => effect.unitId)).toEqual([1, 2]);
});

test('R3-18 pays for mixed-card lineups in Solo and all three PvE modes and repeats on Replay', async ({}, info) => {
  const cards: NonNullable<UnitBuild['cardSockets']>[] = [
    { weapon: ['fire_enchant_20'], armor: ['fire_armor_48'], accessory: ['fire_accessory_60'] },
    { weapon: ['ice_enchant_21'], armor: ['ice_armor_49'], accessory: ['ice_accessory_61'] },
    { weapon: ['electric_enchant_22'], armor: ['electric_armor_50'], accessory: ['electric_accessory_62'] },
    { weapon: ['light_enchant_23'], armor: ['regeneration_57'], accessory: ['dark_accessory_64'] },
    { weapon: ['dark_enchant_24'], armor: ['light_armor_51'], accessory: ['light_accessory_63'] },
    { weapon: ['lifesteal_41'], armor: ['dark_armor_52'], accessory: ['dark_accessory_64'] },
  ];
  const results = [];
  for (const schedule of r3Schedules) for (const mode of ['solo', 'raid', 'line', 'command'] as const) {
    // Two rotations cover the trial builds without changing the five-slot rule.
    for (const slots of [[0, 1, 2, 3, 4], [5, 4, 3, 1, 0]]) {
      const battle = new Battle();
      expect(battle.setMode(mode)).toBe(true);
      for (const [slot, index] of slots.entries()) expect(battle.setCustomBuild(slot, {
        ...equipped('mace', false, 'light_armor', 'vital_charm'), cardSockets: cards[index],
      })).toBe(true);
      const profiles = slots.map((_, slot) => battle.getSideSlotProfile('friendly', slot));
      const bots = slots.map((_, slot) => battle.getSideSlotProfile('enemy', slot));
      if (mode === 'solo') expect(bots).toEqual(profiles);
      else for (let slot = 0; slot < slots.length; slot++) {
        expect(profileCards(battle.getSideCustomProfile('enemy', slot))).toHaveLength(0);
      }
      function play() {
        battle.start();
        const hash = createHash('sha256');
        const effects = new Map<string, number>();
        const purchases: number[] = [];
        let next = 0;
        for (let tick = 0; battle.phase === 'running' && battle.elapsed < 75; tick++) {
          const slot = purchases.length % slots.length;
          if (battle.elapsed + 1e-7 >= next) {
            const gold = battle.gold.friendly;
            if (battle.summon('friendly', slot)) {
              expect(battle.gold.friendly).toBeCloseTo(gold - profiles[slot].cost, 8);
              expect(battle.cooldowns.friendly[slot]).toBe(profiles[slot].cooldown);
              purchases.push(slot);
            }
            next += .15;
          }
          battle.step(schedule[tick % schedule.length]);
          for (const effect of battle.cardEffects.events) {
            const key = effect.side + ':' + effect.kind;
            effects.set(key, (effects.get(key) ?? 0) + 1);
          }
          hash.update(JSON.stringify([battle, battle.cardEffects.events]));
        }
        expect(purchases.slice(0, 2)).toEqual([0, 1]);
        expect(effects.get('enemy:elemental-hit') ?? 0).toBeGreaterThan(0);
        if (mode === 'solo') expect(effects.get('friendly:elemental-hit') ?? 0).toBeGreaterThan(0);
        else for (const key of ['friendly:elemental-hit', 'enemy:light-heal', 'enemy:regeneration', 'enemy:lifesteal']) {
          expect(effects.has(key)).toBe(false);
        }
        return { sha256: hash.digest('hex'), purchases, effects: Object.fromEntries(effects), phase: battle.phase,
          seconds: Number(battle.elapsed.toFixed(3)), bases: [battle.playerHp, battle.enemyHp] };
      }
      const first = play();
      expect(play()).toEqual(first);
      results.push({ mode, schedule, slots, ...first });
    }
  }
  writeFileSync(info.outputPath('r3-18-playtest-smoke.json'), JSON.stringify(results, null, 2) + '\n');
});

function thermalArena(on: boolean, ...units: Unit[]): Battle {
  const b = new Battle({ thermalShock: on });
  b.start(); b.units = units; b.cooldowns.enemy.fill(999);
  return b;
}

test('Alignment Thermal Shock same-tick result is stable across attacker permutations, both sides and both step schedules', () => {
  for (const schedule of r3Schedules) for (const side of ['friendly', 'enemy'] as const) {
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) for (const reverse of [false, true]) for (const on of [false, true]) {
      const opponent: Side = side === 'friendly' ? 'enemy' : 'friendly';
      const casts = (['fire_enchant_20', 'ice_enchant_21', 'fire_enchant_20'] as const)
        .map((card, i) => ({ ...elementUnit(side, order[i], card), elementSeed: 1 }));
      const target = { ...legacy('axe', opponent, 3, opponent === 'friendly' ? 452 : 480), engaged: true, speed: 0, hp: 80 };
      const b = thermalArena(on, ...(reverse ? [target, ...casts.reverse()] : [...casts, target]));
      b.step(schedule[0]);
      expect(target.hp).toBe(on ? 13 : 15);
      expect(target.burn).toHaveLength(2);
      expect(target.frozenUntil === undefined).toBe(on);
      expect(casts.some(unit => unit.hp === unit.maxHp - target.damage)).toBe(true);
      const effects = b.cardEffects.events.filter(event => event.kind === 'thermal-shock');
      expect(effects).toEqual(on ? [expect.objectContaining({ side: opponent, unitId: 3, amount: 2, barrierDamage: 0 })] : []);
    }
  }
});

test('Alignment Thermal Shock preserves residual control, handles resistance and shield, and excludes DoT and overkill', () => {
  expect(effectiveElement(0, 19, 19)).toBe(0); // Fully blocked Fire with surviving physical contact.
  for (const schedule of r3Schedules) {
    const fire = () => ({ ...elementUnit('friendly', 0, 'fire_enchant_20'), elementSeed: 1 });
    const frozen = (hp: number) => ({ ...legacy('axe', 'enemy', 1, 480), hp, speed: 0, engaged: true,
      frozenUntil: .4, paralyzedUntil: .25, rootedUntil: .6, attackIn: .15 });
    const target = frozen(50);
    const caster = fire();
    const b = thermalArena(true, caster, target);
    b.step(schedule[0]);
    expect(target.hp).toBe(26);
    expect([target.frozenUntil, target.paralyzedUntil, target.rootedUntil, target.attackIn]).toEqual([undefined, .25, .60, .15]);
    expect(b.cardEffects.events.filter(e => e.kind === 'thermal-shock')).toHaveLength(1);
    caster.attackIn = 99;
    advanceR3F(b, schedule, .15);
    expect(target.attackIn).toBe(.15);

    const shield = { ...elementUnit('enemy', 1, 'fire_armor_48', true), frozenUntil: .4, attackIn: 99 };
    const covered = thermalArena(true, fire(), shield);
    covered.step(schedule[0]);
    expect(shield.hp).toBe(shield.maxHp);
    expect(shield.shieldHp).toBe(10);
    expect(shield.frozenUntil).toBeUndefined();
    expect(covered.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'thermal-shock', amount: 0, barrierDamage: 1 }));

    const damageOnly = { ...frozen(50), burn: [burnStack(schedule[0])] };
    const burn = thermalArena(true, damageOnly);
    burn.step(schedule[0]);
    expect(damageOnly.hp).toBe(49);
    expect(damageOnly.frozenUntil).toBe(.4);
    expect(burn.cardEffects.events.every(e => e.kind !== 'thermal-shock')).toBe(true);
    const cold = thermalArena(true, elementUnit('friendly', 0, 'light_enchant_23'), frozen(50));
    cold.step(schedule[0]);
    expect(cold.cardEffects.events.some(e => e.kind === 'thermal-shock')).toBe(false);

    const nearlyDead = frozen(22.5);
    const lethal = thermalArena(true, fire(), nearlyDead);
    lethal.step(schedule[0]);
    expect(lethal.units).not.toContain(nearlyDead);
    expect(lethal.cardEffects.events).toContainEqual(expect.objectContaining({ kind: 'thermal-shock', amount: .5 }));
    const directDeath = thermalArena(true, fire(), frozen(22));
    directDeath.step(schedule[0]);
    expect(directDeath.cardEffects.events.every(e => e.kind !== 'thermal-shock')).toBe(true);
    const tiny = thermalArena(true, fire(), frozen(0));
    tiny.step(schedule[0]);
    expect(tiny.cardEffects.events).toEqual([]);
  }
});

test('Alignment Thermal Shock attributes no bonus to Hấp huyết or secondary elemental procs', () => {
  for (const schedule of r3Schedules) {
    const b = new Battle({ thermalShock: true });
    expect(b.setCustomBuild(0, { ...build('mace'), equipment: { ...build('mace').equipment, socketRarity: { weapon: 'Siêu hiếm' } },
      cardSockets: { weapon: ['fire_enchant_20', 'lifesteal_41'] } })).toBe(true);
    b.start(); expect(b.summon('friendly', 0)).toBe(true);
    b.cooldowns.enemy.fill(999);
    const source = b.units[0];
    Object.assign(source, { hp: 40, x: 452, speed: 0, engaged: true, elementSeed: 1 });
    const target = { ...legacy('axe', 'enemy', 1, 480), hp: 23.5, frozenUntil: .4, speed: 0, attackIn: 99 };
    b.units.push(target);
    b.step(schedule[0]);
    expect(target.hp).toBe(0);
    expect(target.burn).toBeUndefined();
    expect(source.hp).toBe(43);
    expect(b.cardEffects.events.filter(e => e.kind === 'lifesteal')).toEqual([
      expect.objectContaining({ kind: 'lifesteal', amount: 3 }),
    ]);
    expect(b.cardEffects.events.filter(e => e.kind === 'thermal-shock')).toEqual([
      expect.objectContaining({ kind: 'thermal-shock', amount: 1.5 }),
    ]);
  }
});

test('R2B catalog: all 43 source rows stay intact; 15 R2A, eight R2B, five Full72, 15 catalog-only', () => {
  expect(WEAPON_CATALOG).toHaveLength(43);
  expect(WEAPON_CATALOG.map(w => w.sourceIndex)).toEqual(Array.from({ length: 43 }, (_, i) => i + 1));
  expect(new Set(WEAPON_CATALOG.map(w => w.id)).size).toBe(43);
  const original = ['spear','estoc','ji','stiletto','club','mace','war_hammer','arming_sword','sabre','katana_taichi','battle_axe','axe','bardiche','longsword','greatsword'];
  const added = ['pike','trident','morning_star','two_hand_mace','scimitar','falchion','short_sword','nodachi'];
  expect(WEAPON_CATALOG.filter(w => w.implementationStatus === 'active_r2a').map(w => w.id)).toEqual(original);
  expect(WEAPON_CATALOG.filter(w => w.implementationStatus === 'active_r2b').map(w => w.id)).toEqual(added);
  expect(WEAPON_CATALOG.filter(w => w.implementationStatus === 'catalog_only')).toHaveLength(15);
  expect(WEAPON_CATALOG.filter(w => w.implementationStatus === 'active_full72')).toHaveLength(5);
  expect(ACTIVE_WEAPONS.map(w => w.id)).toEqual(WEAPON_CATALOG.filter(w => w.implementationStatus === 'active_r2a' || w.implementationStatus === 'active_r2b').map(w => w.id));
  const names = ['Spear – Thương','Lance – Kỵ thương','Pike – Trường thương','Javelin – Lao phóng','Estoc - Liễu kiếm','Ji - Kích','Đinh Ba','Lao móc','Stiletto - Dao đục','Club – Chùy gỗ','Mace – Chùy chiến','Morning Star - Chùy sao','War Hammer – Búa chiến','Pollaxe','Bec de Corbin','Flail- Chùy xích','Côn nhị khúc','Trường côn-Côn','Búa chiến cán dài','Chùy 2 tay','Arming Sword','Sabre – Kiếm cong','Scimitar','Falchion- - Đao','Katana-Taichi','Đoản kiếm','Machete','Rìu chiến- Battle Axe','Rìu','Mâu','Rìu cán dài-Bardiche','Longsword','Greatsword','Đại đao  ','Nodachi / Ōdachi','Cung','Nỏ','Quyền trượng','Đũa phép','Bùa chú/ Vật tổ','Cầu phép','Tinh Linh','Sách phép'];
  expect(WEAPON_CATALOG.map(w => w.sourceName)).toEqual(names);
  const groups: [number[], string | null][] = [
    [[1,2,3,4,6,7,8,15,18,19,30,31], 'Vũ khí cán dài (hai tay)'],
    [[5,9,10,11,12,13,14,21,22,23,24,25,26,27,28,29], 'Vũ khí 1 tay'],
    [[16,17], 'Vũ khí xích'], [[20,32,33,34,35], 'Vũ khí 2 tay'], [[36,37], 'Cung 2 tay'],
    [[38,39,40,41,42,43], null],
  ];
  for (const [indices, group] of groups) for (const i of indices) expect(WEAPON_CATALOG[i - 1].sourceAnimationGroup).toBe(group);
  expect(WEAPON_CATALOG[13]).toMatchObject({ sourceDamageCategory: 'Đập/đâm', reviewStatus: 'OPEN_REVIEW' });
  expect(WEAPON_CATALOG[24]).toMatchObject({ sourceAnimationGroup: 'Vũ khí 1 tay', reviewStatus: 'OPEN_REVIEW' });
  for (const w of WEAPON_CATALOG) {
    expect(w.sourceNote.length).toBeGreaterThan(5);
    expect(w.proposedFamily).toBe(w.animationFamily);
    if (w.implementationStatus === 'catalog_only') expect(validateBuild(build(w.id)).valid).toBe(false);
  }
  // Source-only golden digest includes every original damage category, animation group and note.
  expect(createHash('sha256').update(JSON.stringify(WEAPON_CATALOG.map(w => [w.sourceIndex, w.sourceName, w.sourceDamageCategory, w.sourceAnimationGroup, w.sourceNote]))).digest('hex')).toBe('d9276dd5707e94721c7e4ba12ed8fa7bdbc313250092a8dc71b82c76a640647c');
});

test('R2A validator: malformed/unsupported builds and slots are rejected before economy or loadout changes', () => {
  const invalid: unknown[] = [null, undefined, {}, [], 'axe', { ...build(), coreId: 'titan' },
    { ...build(), armor: 'demo' }, { coreId: 'infantry_demo', equipment: null },
    { coreId: 'infantry_demo', equipment: { mainHand: null, offHand: { kind: 'empty' } } },
    { coreId: 'infantry_demo', equipment: { mainHand: 'missing', offHand: { kind: 'empty' } } },
    { coreId: 'infantry_demo', equipment: { mainHand: 'axe', offHand: { kind: 'weapon', weaponId: 'sabre' } } },
    { coreId: 'infantry_demo', equipment: { mainHand: 'axe', offHand: { kind: 'shield', shieldId: 'other' } } },
    { coreId: 'infantry_demo', equipment: { mainHand: 'axe', offHand: { kind: 'empty', damage: 999 } } },
    { coreId: 'infantry_demo', equipment: { mainHand: 'axe', offHand: null } },
    build('greatsword', true), build('spear', true), build('ji', true), build('longsword', true), build('bardiche', true),
  ];
  const b = new Battle(); expect(b.setCustomBuild(2, build())).toBe(true);
  const before = state(b);
  for (const item of invalid) {
    const validation = validateBuild(item);
    expect(validation.valid).toBe(false); expect(validation.errors.length).toBeGreaterThan(0);
    expect(() => compileBuild(item as UnitBuild)).toThrow(RangeError);
    expect(b.setCustomBuild(0, item)).toBe(false); expect(state(b)).toBe(before);
  }
  for (const slot of [-1, 5, .5, NaN, Infinity]) { expect(b.setCustomBuild(slot, build())).toBe(false); expect(state(b)).toBe(before); }
  b.start(); const running = state(b);
  expect(b.setCustomBuild(1, build('club'))).toBe(false); expect(b.clearCustomBuild(2)).toBe(false);
  expect(state(b)).toBe(running);
});

test('R2A compiler: pure immutable snapshots and component-only grip rounding, no legacy mutation', () => {
  const originals = JSON.stringify([WEAPON_CATALOG, ACTIVE_WEAPONS, TEMP_R1D_UNITS]);
  const input = build(); const p = compileBuild(input);
  expect(compileBuild(input)).toEqual(p);
  expect(p).toMatchObject({ hp: 60, shieldHp: 0, damagePhysicalCore: 0, damagePhysicalWeaponBase: 26,
    damagePhysicalWeapon: 34, weaponBonus: 8, damage: 34, attackInterval: 1.2, windup: .6, cost: 35, gripMode: 'two_hand_grip' });
  expect(compileBuild(build('axe', true))).toMatchObject({ hp: 60, shieldHp: 30, damage: 26, weaponBonus: 0, cost: 45, gripMode: 'one_hand', attackInterval: 1.2 });
  expect(compileBuild(build('stiletto'))).toMatchObject({ damage: 7, weaponBonus: 0, gripMode: 'one_hand' });
  expect(compileBuild(build('greatsword'))).toMatchObject({ damage: 34, weaponBonus: 0, gripMode: 'fixed_two_hand', cost: 45 });
  expect(Math.ceil(60 / 26)).toBe(3); expect(Math.ceil(60 / 34)).toBe(2);
  for (const value of [p, p.build, p.build.equipment, p.build.equipment.offHand, WEAPON_CATALOG, ...WEAPON_CATALOG, ACTIVE_WEAPONS, ...ACTIVE_WEAPONS]) expect(Object.isFrozen(value)).toBe(true);
  (input.equipment as { mainHand: string }).mainHand = 'club';
  expect(p.weaponId).toBe('axe'); expect(p.build.equipment.mainHand).toBe('axe');
  expect(JSON.stringify([WEAPON_CATALOG, ACTIVE_WEAPONS, TEMP_R1D_UNITS])).toBe(originals);
  expect(TEMP_R2A_CORE.damagePhysical).toBe(0);
});

test('R2B behavior metadata is closed, immutable and present only on explicit weapons', () => {
  expect(compileBuild(build('spear')).behavior).toMatchObject({kind:'support_retreat',retreatSpeed:48,kiteDistance:52});
  expect(compileBuild(build('war_hammer')).behavior).toMatchObject({kind:'splash',damage:10,radius:40});
  for (const weapon of ACTIVE_WEAPONS.filter(w => !['spear','war_hammer'].includes(w.id))) {
    expect(compileBuild(build(weapon.id)).behavior).toBe(SINGLE_TARGET);
  }
  for (const value of [null,{}, {kind:'splash',damage:10,radius:NaN},
    {kind:'splash',damage:10,radius:40.001}, {kind:'splash',damage:10,radius:40,bonus:1},
    {kind:'support_retreat',retreatSpeed:999,kiteDistance:52,supportOffset:30,nearbyMelee:96},
    Object.create({kind:'single_target'}), {get kind(){return 'single_target';}}]) {
    expect(() => compileCombatBehavior(value)).toThrow(RangeError);
  }
  const mutable = {kind:'splash',damage:10,radius:40};
  const compiled = compileCombatBehavior(mutable);
  mutable.radius = 100;
  expect(compiled).toMatchObject({kind:'splash',damage:10,radius:40});
  expect(Object.isFrozen(compiled)).toBe(true);
  expect(Object.isFrozen(compileBuild(build('war_hammer')).behavior)).toBe(true);
  expect(compileBuild(build('axe')).damage).toBe(34);
  expect(compileBuild(build('axe',true)).damage).toBe(26);
});

test('R2B provisional grip and price rules apply to all eight additions without passive bleed', () => {
  const added = WEAPON_CATALOG.filter(w => w.implementationStatus === 'active_r2b');
  expect(added).toHaveLength(8);
  for (const row of added) {
    const weapon = ACTIVE_WEAPONS.find(w => w.id === row.id)!;
    const bare = compileBuild(build(row.id));
    expect(bare.cost).toBe(weapon.cost + TEMP_R2A_CORE.cost);
    expect(bare.cooldown).toBe(weapon.cooldown);
    expect(bare.attackRange).toBe(weapon.attackRange);
    expect(bare.behavior).toBe(SINGLE_TARGET);
    if (weapon.gripClass === 'one_hand') {
      const shield = compileBuild(build(row.id,true));
      expect(shield.shieldHp).toBe(30);
      expect(shield.cost).toBe(bare.cost+10);
      expect(shield.damage).toBe(weapon.damagePhysicalWeapon);
      expect(bare.damage).toBe(Math.round(weapon.damagePhysicalWeapon*(weapon.canTwoHandGrip?1.3:1)));
    } else {
      expect(validateBuild(build(row.id,true)).valid).toBe(false);
      expect(bare.damage).toBe(weapon.damagePhysicalWeapon);
      expect(bare.gripMode).toBe('fixed_two_hand');
    }
  }
  expect(compileBuild(build('falchion')).damage).toBe(26);
  expect(compileBuild(build('falchion',true)).damage).toBe(20);
});

test('R2B custom Spear retreats at 52, attacks at 58, supports an ally and stops at its own gate', () => {
  for (const side of ['friendly','enemy'] as const) {
    const d = side === 'friendly' ? 1 : -1;
    const foeSide = side === 'friendly' ? 'enemy' : 'friendly';
    const spear = custom('spear',false,side); spear.id=100; spear.x=480;
    const foe = legacy('shield',foeSide,200,480+d*120); foe.speed=0; foe.attackIn=999;
    const battle=arena(spear,foe);
    battle.step(.05); expect((spear.x-480)*d).toBeCloseTo(85*.05,8);
    spear.x=480; foe.x=480+d*58;
    battle.step(.05); expect(spear.x).toBe(480);
    foe.x=480+d*52.001; battle.step(.05); expect(spear.x).toBe(480);
    foe.x=480+d*52; battle.step(.05); expect((480-spear.x)*d).toBeCloseTo(2.4,8);
    foe.x=spear.x+d*58; spear.attackIn=0; spear.engaged=true; battle.step(.01);
    expect(foe.hp).toBe(140);
    const ally=legacy('shield',side,101,spear.x+d*30); ally.speed=0; ally.attackIn=999;
    battle.units.push(ally); foe.x=ally.x+d*28; const before=spear.x;
    battle.step(.05); expect(spear.x).toBeCloseTo(before,8);
    expect(ally.hp).toBe(150);
    battle.units=[spear,foe]; spear.x=side==='friendly'?124:836; foe.x=spear.x+d*52;
    battle.step(.05); expect(spear.x).toBe(side==='friendly'?124:836);
  }
});

test('R2B custom Spear contact windup and repeat cooldown survive a brief target handoff', () => {
  for(const side of ['friendly','enemy'] as const){
    const d=side==='friendly'?1:-1,opposite=side==='friendly'?'enemy':'friendly';
    const spear=custom('spear',false,side);spear.id=100;spear.x=480;spear.speed=0;
    const foe=legacy('shield',opposite,200,480+d*58);foe.speed=0;foe.attackIn=999;
    const battle=arena(spear,foe);
    for(let i=0;i<15;i++)battle.step(.01);
    expect(foe.hp).toBe(150);
    battle.step(.01);expect(foe.hp).toBe(140);
    foe.x=480+d*59;battle.step(.01);expect(foe.hp).toBe(140);
    foe.x=480+d*58;
    for(let i=0;i<88;i++)battle.step(.01);
    expect(foe.hp).toBe(140);
    battle.step(.01);expect(foe.hp).toBe(130);
  }
});

test('R2B custom Spear can be caught by a pursuing Gladiator; movement and hits mirror with uneven steps', () => {
  for (const schedule of [[.01],[.013,.027,.041],[.05]]) {
    let reference: unknown;
    for (const side of ['friendly','enemy'] as const) for (const reverse of [false,true]) {
      const d=side==='friendly'?1:-1;
      const spear=custom('spear',false,side); spear.id=100; spear.x=480-d*70;
      const pursuer=legacy('gladiator',side==='friendly'?'enemy':'friendly',200,480+d*70);
      const battle=arena(...(reverse?[pursuer,spear]:[spear,pursuer]));
      let retreats=0, fired=false, firstHitX:number|undefined;
      for(let i=0;i<3000&&spear.hp>0&&pursuer.hp>0;i++){
        const previous=spear.x, foeHp=pursuer.hp, hp=spear.hp;
        const dt=schedule[i%schedule.length]; battle.step(dt);
        const retreat=(previous-spear.x)*d;
        if(retreat>1e-7){retreats++;expect(retreat).toBeLessThanOrEqual(48*Math.min(dt,.05)+1e-7);if(pursuer.hp<foeHp)fired=true;}
        if(spear.hp<hp&&firstHitX===undefined)firstHitX=(spear.x-480)*d;
      }
      expect(retreats).toBeGreaterThan(0); expect(fired).toBe(true);
      expect(firstHitX).toBeDefined(); expect(spear.hp).toBeLessThan(60);
      expect(spear.hp===0||pursuer.hp===0).toBe(true);
      const result=[spear.hp,pursuer.hp,+battle.elapsed.toFixed(6),+firstHitX!.toFixed(6)];
      if(!reference) reference=result; else expect(result).toEqual(reference);
    }
  }
});

test('R2B custom Hammer windup, uncapped splash, boundary, dead/ally/base exclusion and barrier mirror', () => {
  for (const count of [1,2,3,4,7]) for (const side of ['friendly','enemy'] as const) for (const reverse of [false,true]) {
    const d=side==='friendly'?1:-1, opposite=side==='friendly'?'enemy':'friendly';
    const hammer=custom('war_hammer',false,side); hammer.id=100; hammer.x=480; hammer.speed=0;
    const primary=legacy('shield',opposite,200,480+d*28); primary.speed=0; primary.attackIn=999;
    const secondaries=Array.from({length:count-1},(_,i)=>{const u=legacy('shield',opposite,201+i,primary.x+d*10);u.speed=0;u.attackIn=999;return u;});
    const edge=legacy('shield',opposite,300,primary.x+d*40); edge.speed=0;edge.attackIn=999;
    const outside=legacy('shield',opposite,301,primary.x+d*40.001); outside.speed=0;outside.attackIn=999;
    const dead=legacy('shield',opposite,302,primary.x+d*10);dead.hp=0;
    const ally=legacy('shield',side,303,480);ally.speed=0;ally.attackIn=999;
    const units=[hammer,primary,...secondaries,edge,outside,dead,ally];
    const battle=arena(...(reverse?units.reverse():units));
    for(let i=0;i<90;i++)battle.step(.01);
    expect(primary.hp).toBe(150); expect(secondaries.every(u=>u.hp===150)).toBe(true);
    battle.step(.01);
    expect(primary.hp).toBe(124);
    expect(secondaries.every(u=>u.hp===140)).toBe(true);
    expect([edge.hp,outside.hp,dead.hp,ally.hp]).toEqual([140,150,0,150]);
    expect([battle.playerHp,battle.enemyHp]).toEqual([240,240]);
  }
  const hammer=custom('war_hammer');hammer.id=100;hammer.x=466;hammer.speed=0;
  const primary=custom('axe',true,'enemy');primary.id=200;primary.x=494;primary.speed=0;primary.attackIn=999;
  const splash=custom('axe',true,'enemy');splash.id=201;splash.x=504;splash.speed=0;splash.attackIn=999;
  const battle=arena(hammer,primary,splash);
  for(let i=0;i<91;i++)battle.step(.01);
  expect([primary.shieldHp,primary.hp,splash.shieldHp,splash.hp]).toEqual([7,60,21,60]);
  battle.units=[hammer];hammer.engaged=false;hammer.attackIn=0;hammer.x=822;
  for(let i=0;i<180;i++)battle.step(.01);
  expect(battle.enemyHp).toBe(214);
});

test('R2B custom Hammer simultaneous mutual lethal keeps both splash snapshots across side, ID and order', () => {
  for (const mirror of [false,true]) for (const swap of [false,true]) for (const reverse of [false,true]) {
    const left=custom('war_hammer');left.id=swap?200:100;left.x=466;left.hp=26;left.speed=0;left.engaged=true;left.attackIn=0;
    const right=custom('war_hammer',false,'enemy');right.id=swap?100:200;right.x=494;right.hp=26;right.speed=0;right.engaged=true;right.attackIn=0;
    const ally=legacy('shield','friendly',301,455);ally.speed=0;ally.attackIn=999;
    const foe=legacy('shield','enemy',302,505);foe.speed=0;foe.attackIn=999;
    const units=[left,right,ally,foe];
    if(mirror) for(const unit of units){unit.x=960-unit.x;unit.side=unit.side==='friendly'?'enemy':'friendly';}
    const battle=arena(...(reverse?units.reverse():units));battle.step(.01);
    expect([left.hp,right.hp,ally.hp,foe.hp]).toEqual([0,0,140,140]);
    expect([battle.playerHp,battle.enemyHp]).toEqual([240,240]);
  }
});

test('R2C slots: independent replacements, same paid profile on both sides, CD/funds/gates/restart/setup', () => {
  const b = new Battle(); b.setCustomBuild(2, build('axe', true)); b.setCustomBuild(0, build('axe', true));
  expect(b.getCustomProfile(0)?.weaponId).toBe('axe'); expect(b.getCustomProfile(2)?.weaponId).toBe('axe');
  expect(b.loadout).toEqual(DEFAULT_LOADOUT); b.start();
  for (const side of ['friendly', 'enemy'] as const) {
    expect(b.summon(side, 0)).toBe(true); expect(b.gold[side]).toBe(55); expect(b.cooldowns[side][0]).toBe(3.2);
    expect(b.units.at(-1)).toMatchObject({ side, hp: 60, maxHp: 60, shieldHp: 30, damage: 26 });
    const before = JSON.stringify(b); expect(b.summon(side, 0)).toBe(false); expect(JSON.stringify(b)).toBe(before);
    b.cooldowns[side][0] = 0; b.gold[side] = 44; const low = JSON.stringify(b);
    expect(b.summon(side, 0)).toBe(false); expect(JSON.stringify(b)).toBe(low);
  }
  expect(b.units[0].profile).toEqual(b.units[1].profile);
  b.start(); expect(b.getCustomProfile(0)?.weaponId).toBe('axe'); expect(b.units).toEqual([]);
  b.units = [legacy('sword', 'enemy', 100, 123)];
  expect(b.summon('friendly', 0)).toBe(false); expect(b.gold.friendly).toBe(100);
  b.prepare(); expect(b.setCustomBuild(4, build('greatsword'))).toBe(true);
  expect(b.getCustomProfile(0)?.weaponId).toBe('axe');
  expect(b.clearCustomBuild(4)).toBe(true); expect(b.getCustomProfile(4)).toBeUndefined();
  expect(b.getCustomProfile(0)?.weaponId).toBe('axe'); expect(b.getCustomProfile(2)?.weaponId).toBe('axe');
  expect(b.clearCustomBuild(0)).toBe(true); expect(b.clearCustomBuild(2)).toBe(true);
  for (let i = 0; i < 5; i++) expect(b.getSlotProfile(i)).toEqual(TEMP_R1D_UNITS[DEFAULT_LOADOUT[i]]);
});

for (const count of [0, 1, 2, 3, 4, 5]) test(`R2C model: ${count} identical custom builds coexist with presets and isolated set/clear`, () => {
  const b = new Battle();
  for (let slot = 0; slot < count; slot++) expect(b.setCustomBuild(slot, build())).toBe(true);
  expect(b.loadout).toEqual(DEFAULT_LOADOUT);
  expect(effectiveDeck(b)).toHaveLength(5);
  for (let slot = 0; slot < 5; slot++) {
    expect(b.getSlotProfile(slot)).toEqual(slot < count ? compileBuild(build()) : TEMP_R1D_UNITS[DEFAULT_LOADOUT[slot]]);
    const others = effectiveDeck(b).map(p => JSON.stringify(p));
    expect(b.setCustomBuild(slot, build('axe', true))).toBe(true);
    expect(b.getCustomProfile(slot)).toMatchObject({ damage: 26, cost: 45, shieldHp: 30 });
    for (let i = 0; i < 5; i++) if (i !== slot) expect(JSON.stringify(b.getSlotProfile(i))).toBe(others[i]);
    expect(b.clearCustomBuild(slot)).toBe(true);
    expect(b.getSlotProfile(slot)).toBe(TEMP_R1D_UNITS[DEFAULT_LOADOUT[slot]]);
    for (let i = 0; i < 5; i++) if (i !== slot) expect(JSON.stringify(b.getSlotProfile(i))).toBe(others[i]);
    if (slot < count) b.setCustomBuild(slot, build());
  }
  b.start();
  for (let slot = 0; slot < 5; slot++) {
    b.start();
    for (const side of ['friendly', 'enemy'] as const) {
      const p = b.getSlotProfile(slot);
      expect(b.summon(side, slot)).toBe(true);
      expect(b.gold[side]).toBe(100 - p.cost);
      expect(b.units.at(-1)).toMatchObject({ side, damage: p.damage, hp: p.hp, attackInterval: p.attackInterval });
      expect(b.units.at(-1)?.profile).toBe(b.getCustomProfile(slot));
      expect(b.cooldowns[side]).toEqual(Array.from({ length: 5 }, (_, i) => i === slot ? p.cooldown : 0));
    }
  }
});

const fiveBuilds = [build('spear'), build('war_hammer'), build('axe', true), build('axe'), build('greatsword')];
function assembled(builds: readonly (UnitBuild | undefined)[] = fiveBuilds): Battle {
  const b = new Battle();
  builds.forEach((draft, slot) => { if (draft) expect(b.setCustomBuild(slot, draft)).toBe(true); });
  return b;
}

test('R2C model: atomic validation, immutable drafts/spawns, selected presets and reset of five builds', () => {
  const b = assembled();
  const draft = { coreId: 'infantry_demo', equipment: { mainHand: 'axe', offHand: { kind: 'shield', shieldId: 'demo_shield' } } };
  expect(b.setCustomBuild(2, draft)).toBe(true);
  const profiles = effectiveDeck(b), bytes = JSON.stringify(profiles);
  draft.equipment.mainHand = 'club'; draft.equipment.offHand.shieldId = 'invalid';
  expect(JSON.stringify(effectiveDeck(b))).toBe(bytes);
  for (const p of profiles) {
    expect(Object.isFrozen(p)).toBe(true);
    const custom = p as ReturnType<typeof compileBuild>;
    expect(Object.isFrozen(custom.build.equipment.offHand)).toBe(true);
    expect(() => Object.assign(p, { damage: 999 })).toThrow(TypeError);
  }
  const before = state(b);
  for (const slot of [-1, 5, .5, NaN, Infinity, '0', undefined, null]) {
    expect(b.setCustomBuild(slot as number, build())).toBe(false);
    expect(b.clearCustomBuild(slot as number)).toBe(false);
    expect(b.getCustomProfile(slot as number)).toBeUndefined();
    expect(() => b.getSlotProfile(slot as number)).toThrow(RangeError);
    expect(state(b)).toBe(before);
  }
  for (let slot = 0; slot < 5; slot++) {
    expect(b.setCustomBuild(slot, build('greatsword', true))).toBe(false);
    expect(b.setCustomBuild(slot, { ...build(), damage: 999 })).toBe(false);
    expect(state(b)).toBe(before);
  }
  expect(b.setLoadout(['sword', 'axe', 'shield', 'spear', 'hammer'])).toBe(true);
  expect(JSON.stringify(effectiveDeck(b))).toBe(bytes);
  const underlying = [...b.loadout];
  expect(b.setLoadout(['axe', 'axe', 'axe', 'axe', 'axe'])).toBe(false);
  b.start(); expect(b.summon('friendly', 2)).toBe(true); const spawned = b.units[0];
  for (const phase of ['running', 'won', 'lost'] as const) {
    b.phase = phase; const locked = state(b);
    for (let slot = 0; slot < 5; slot++) {
      expect(b.setCustomBuild(slot, build('club'))).toBe(false);
      expect(b.clearCustomBuild(slot)).toBe(false);
      expect(b.setLoadout(DEFAULT_LOADOUT)).toBe(false);
      expect(state(b)).toBe(locked);
    }
  }
  b.start();
  expect(effectiveDeck(b)).toEqual(profiles); expect(b.loadout).toEqual(underlying);
  expect([b.playerHp, b.enemyHp, b.elapsed, b.hits]).toEqual([240, 240, 0, 0]);
  expect(b.gold).toEqual({ friendly: 100, enemy: 100 }); expect(b.units).toEqual([]);
  expect(b.cooldowns).toEqual({ friendly: [0,0,0,0,0], enemy: [0,0,0,0,0] }); expect(b.botChoice).toBeUndefined();
  expect(b.summon('friendly', 2)).toBe(true); expect(b.units[0].id).toBe(0);
  b.prepare(); expect(b.phase).toBe('ready'); expect(effectiveDeck(b)).toEqual(profiles);
  expect(b.setCustomBuild(2, build('club'))).toBe(true);
  expect(spawned.profile).toBe(profiles[2]); expect(spawned).toMatchObject({ damage: 26, shieldHp: 30 });
  expect(b.clearCustomBuild(4)).toBe(true); expect(b.getSlotProfile(4)).toBe(TEMP_R1D_UNITS.hammer);
  for (const slot of [0, 1, 3]) expect(b.getSlotProfile(slot)).toBe(profiles[slot]);
});

test('R2C model: all five profiles retain exact behavior and independent paid cooldowns on both sides', () => {
  const b = assembled();
  expect(effectiveDeck(b)).toEqual(fiveBuilds.map(compileBuild));
  expect(b.getCustomProfile(0)?.behavior).toMatchObject({ kind: 'support_retreat', retreatSpeed: 48, kiteDistance: 52 });
  expect(b.getCustomProfile(1)?.behavior).toEqual({ kind: 'splash', damage: 10, radius: 40 });
  expect(b.getCustomProfile(2)).toMatchObject({ damage: 26, cost: 45, shieldHp: 30 });
  expect(b.getCustomProfile(3)).toMatchObject({ damage: 34, cost: 35, shieldHp: 0, weaponBonus: 8 });
  expect(b.getCustomProfile(4)).toMatchObject({ damage: 34, weaponBonus: 0, gripMode: 'fixed_two_hand' });
  for (const side of ['friendly', 'enemy'] as const) for (let slot = 0; slot < 5; slot++) {
    b.start(); const p = b.getSlotProfile(slot), opposite = side === 'friendly' ? 'enemy' : 'friendly';
    expect(b.summon(side, slot)).toBe(true);
    const unit = b.units[0]; expect(unit).toMatchObject({ sourceSlot: slot, side, damage: p.damage, attackRange: p.attackRange });
    expect(unit.profile).toBe(p); expect(b.gold[side]).toBe(100 - p.cost);
    expect(b.cooldowns[side]).toEqual(Array.from({ length: 5 }, (_, i) => i === slot ? p.cooldown : 0));
    expect(b.cooldowns[opposite]).toEqual([0,0,0,0,0]); expect(b.gold[opposite]).toBe(100);
    let previous = state(b); expect(b.summon(side, slot)).toBe(false); expect(state(b)).toBe(previous);
    b.cooldowns[side][slot] = 0; b.gold[side] = p.cost - 1;
    previous = state(b); expect(b.summon(side, slot)).toBe(false); expect(state(b)).toBe(previous);
    b.gold[side] = 100; b.units = [legacy('sword', opposite, 100, side === 'friendly' ? 123 : 837)];
    previous = state(b); expect(b.summon(side, slot)).toBe(false); expect(state(b)).toBe(previous);
    for (const bad of [-1, 5, .5, NaN]) { expect(b.summon(side, bad)).toBe(false); expect(state(b)).toBe(previous); }
  }
  b.start(); expect(b.summon('friendly', 2)).toBe(true); expect(b.summon('friendly', 3)).toBe(true);
  expect(b.gold.friendly).toBe(20); expect(b.cooldowns.friendly).toEqual([0,0,3.2,3.2,0]);
  expect(b.units.map(u => [u.sourceSlot, u.damage, u.shieldHp])).toEqual([[2,26,30],[3,34,0]]);
});

test('R2C Bot: same-weapon builds and identical builds are counted by source slot, at unchanged price/CD', () => {
  for (const shield of [false, true]) {
    const b = assembled(Array.from({ length: 5 }, (_, slot) => build('axe', shield && slot === 1)));
    b.start(); expect(b.summon('enemy', 0)).toBe(true);
    const original = b.units[0]; original.x = 800; original.speed = 0;
    b.units.push({ ...original, id: 100 }, { ...original, id: 101 });
    const foe = legacy('shield', 'friendly', 102, 600); foe.speed = 0; b.units.push(foe);
    const gold = b.gold.enemy;
    for (let i = 0; i < 15; i++) b.step(.05);
    expect(b.botChoice?.slot).toBe(1);
    const p = b.getCustomProfile(1)!;
    expect(b.gold.enemy).toBeCloseTo(gold + 5 * .75 - p.cost, 8);
    expect(b.cooldowns.enemy[1]).toBe(p.cooldown);
    expect(b.units.at(-1)).toMatchObject({ sourceSlot: 1, profile: p, shieldHp: p.shieldHp, damage: p.damage });
    expect(b.botChoice?.reason).toBe('Cận chiến thử nghiệm');
  }
});

test('R2C teams: five-slot paid formations mirror side, paired IDs, insertion order and six dt schedules', async () => {
  const rows = [];
  for (const schedule of frames) {
    let reference: unknown;
    for (const mirror of [false, true]) for (const swap of [false, true]) for (const reverse of [false, true]) {
      const b = assembled(); b.start();
      // Only turn off autonomous decisions: paired inputs still use the real funds/CD/spawn gates.
      (b as unknown as { botDecisionIn: number }).botDecisionIn = Infinity;
      let nextSlot = 0;
      for (let frame = 0; b.elapsed < 40 && b.phase === 'running'; frame++) {
        const a: Side = mirror ? 'enemy' : 'friendly', z: Side = mirror ? 'friendly' : 'enemy';
        if (nextSlot < 5 && b.canSummon(a, nextSlot) && b.canSummon(z, nextSlot)) {
          expect(b.summon(a, nextSlot)).toBe(true); const first = b.units.at(-1)!;
          expect(b.summon(z, nextSlot)).toBe(true); const second = b.units.at(-1)!;
          first.id = 100 + nextSlot * 2 + (swap ? 1 : 0);
          second.id = 100 + nextSlot * 2 + (swap ? 0 : 1);
          nextSlot++;
        }
        if (reverse) b.units.reverse();
        b.step(schedule[frame % schedule.length]);
        const friendly = b.units.filter(u => u.side === 'friendly'), enemy = b.units.filter(u => u.side === 'enemy');
        assert.ok(Math.max(...friendly.map(u => u.x)) <= Math.min(...enemy.map(u => u.x)) + 1e-7);
        for (const u of friendly) {
          const paired = enemy.find(v => v.sourceSlot === u.sourceSlot);
          assert.ok(paired); assert.equal(u.hp, paired.hp); assert.equal(u.shieldHp, paired.shieldHp);
          assert.ok(Math.abs(u.x + paired.x - 960) < 1e-7);
        }
        assert.equal(friendly.length, enemy.length);
      }
      expect(nextSlot).toBe(5); expect([b.playerHp, b.enemyHp]).toEqual([240, 240]);
      const result = [b.phase, +b.elapsed.toFixed(6), b.units.map(u => [u.sourceSlot,u.hp,u.shieldHp]).sort()];
      if (!reference) { reference = result; rows.push({ schedule, result }); } else expect(result).toEqual(reference);
    }
  }
  await test.info().attach('r2c-five-slot-mirrors', { body: JSON.stringify(rows), contentType: 'application/json' });
});

test('R2C playtest: mixed/all-custom/identical teams complete legal battles with audited Bot spending', async () => {
  const decks = [fiveBuilds, [build('spear'), build('war_hammer'), undefined, build('axe', true), undefined],
    Array.from({ length: 5 }, () => build('axe')), Array.from({ length: 5 }, () => build('short_sword'))];
  const rows = [];
  for (const [deck, builds] of decks.entries()) for (const strategy of ['idle', 'cycle'] as const) for (const schedule of [[.02], [.013,.027,.041]]) {
    const b = assembled(builds); b.start(); let cursor = 0, next = 0, paid = 0;
    const botSlots = new Set<number>();
    for (let frame = 0; b.phase === 'running' && b.elapsed < 360; frame++) {
      if (strategy === 'cycle' && b.elapsed >= next) {
        if (b.summon('friendly', [2,0,1,3,4][cursor % 5])) cursor++;
        next += .1;
      }
      const gold = b.gold.enemy, choice = b.botChoice, dt = schedule[frame % schedule.length];
      b.step(dt);
      let expected = Math.min(125, gold + 5 * dt);
      if (b.botChoice !== choice) {
        const slot = b.botChoice!.slot, p = b.getSlotProfile(slot), unit = b.units.at(-1)!;
        expected -= p.cost; paid += p.cost; botSlots.add(slot);
        assert.equal(unit.profile, b.getCustomProfile(slot)); assert.equal(unit.damage, p.damage);
        assert.equal(b.cooldowns.enemy[slot], p.cooldown);
        if (unit.profile) assert.equal(unit.sourceSlot, slot);
      }
      assert.ok(Math.abs(b.gold.enemy - expected) < 1e-7);
      assert.ok(b.gold.friendly >= 0 && b.gold.friendly <= 125 && b.gold.enemy >= 0);
      assert.equal(b.cooldowns.friendly.length, 5); assert.equal(b.cooldowns.enemy.length, 5);
    }
    expect(['won','lost']).toContain(b.phase); expect(paid).toBeGreaterThan(0);
    expect(b.playerHp === 0 && b.enemyHp === 0).toBe(false);
    rows.push({ deck, strategy, schedule, outcome: b.phase, seconds: +b.elapsed.toFixed(2), hp: [b.playerHp,b.enemyHp], playerPurchases: cursor, botPaid: paid, botSlots: [...botSlots] });
  }
  expect(rows.some(row => row.outcome === 'won')).toBe(true); expect(rows.some(row => row.outcome === 'lost')).toBe(true);
  await test.info().attach('r2c-team-sample-not-win-rates', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
});

test('R2C multiple custom Hammers keep separate windup/repeat and one splash per swing', () => {
  for (const side of ['friendly', 'enemy'] as const) for (const reverse of [false, true]) for (const swap of [false, true]) {
    const d = side === 'friendly' ? 1 : -1, opposite = side === 'friendly' ? 'enemy' : 'friendly';
    const b = assembled([build('war_hammer'), build('war_hammer', true)]); b.start();
    expect(b.summon(side, 0)).toBe(true); expect(b.summon(side, 1)).toBe(true);
    const [first, second] = b.units;
    first.id = swap ? 101 : 100; second.id = swap ? 100 : 101;
    first.x = second.x = 480; first.speed = second.speed = 0;
    first.engaged = true; first.attackIn = 0; second.engaged = true; second.attackIn = .9;
    const target = legacy('shield', opposite, 200, 480 + d * 28), splash = legacy('shield', opposite, 201, 480 + d * 40);
    for (const u of [target, splash]) { u.speed = 0; u.attackIn = 999; }
    b.units.push(target, splash); if (reverse) b.units.reverse(); b.cooldowns.enemy.fill(9999);
    b.step(.01); expect([target.hp, splash.hp]).toEqual([124,140]);
    for (let i = 0; i < 88; i++) b.step(.01);
    expect([target.hp, splash.hp]).toEqual([124,140]);
    b.step(.01); expect([target.hp, splash.hp]).toEqual([98,130]);
    for (let i = 0; i < 90; i++) b.step(.01);
    expect([target.hp, splash.hp]).toEqual([98,130]);
    b.step(.01); expect([target.hp, splash.hp]).toEqual([72,120]);
  }
});

test('R2BAL1 barrier: mitigates before body, spills over, stays broken; primary and uncapped R1D AOE are symmetric', () => {
  for (const mirror of [false, true]) for (const reverse of [false, true]) {
    const a = legacy('hammer', 'friendly', 100, 466);
    const target = custom('stiletto', true, 'enemy'); target.id = 200; target.x = 494;
    const splash = custom('stiletto', true, 'enemy'); splash.id = 300; splash.x = 510;
    const refs = [a, target, splash];
    if (mirror) for (const u of refs) { u.x = 960 - u.x; u.side = u.side === 'friendly' ? 'enemy' : 'friendly'; }
    a.speed = 0; a.engaged = true;
    target.speed = splash.speed = 0; target.attackIn = splash.attackIn = 999;
    const b = arena(...(reverse ? [...refs].reverse() : refs));
    b.step(.01); expect([target.shieldHp,target.hp,splash.shieldHp,splash.hp]).toEqual([7,60,21,60]);
    a.attackIn = 0; b.step(.01); expect([target.shieldHp,target.hp,splash.shieldHp,splash.hp]).toEqual([0,42,12,60]);
    a.attackIn = 0; b.step(.01); expect([target.shieldHp,target.hp,splash.shieldHp,splash.hp]).toEqual([0,16,3,60]);
    a.attackIn = 0; b.step(.01); expect([target.shieldHp,target.hp,splash.shieldHp,splash.hp]).toEqual([0,0,0,53]);
    expect(target.maxHp).toBe(60); expect(splash.maxHp).toBe(60);
  }
});

test('R2BAL1 shield rounding, overflow, one speed bonus, immutable profile and fresh barrier on replay', () => {
  for (const side of ['friendly', 'enemy'] as const) {
    const direction = side === 'friendly' ? 1 : -1;
    const foeSide = side === 'friendly' ? 'enemy' : 'friendly';
    for (const scenario of [
      { barrier: 30, hits: [1], hp: 92, left: 29 },
      { barrier: 30, hits: [6], hp: 92, left: 24 },
      { barrier: 30, hits: [7], hp: 92, left: 24 },
      { barrier: 30, hits: [35], hp: 92, left: 0 },
      { barrier: 30, hits: [36, 1, 1], hp: 89, left: 0 },
      { barrier: 30, hits: [100], hp: 27, left: 0 },
      { barrier: 1, hits: [40], hp: 53, left: 0 },
      { barrier: 1, hits: [100], hp: 0, left: 0 },
      { barrier: 0, hits: [40], hp: 52, left: 0 },
    ]) {
      const withShield = scenario.barrier > 0;
      const battle = new Battle();
      expect(battle.setCustomBuild(0, equipped('axe', withShield, 'heavy_armor', 'swift_charm'))).toBe(true);
      const profile = battle.getCustomProfile(0)!;
      const snapshot = JSON.stringify(profile);
      battle.start();
      expect(battle.summon(side, 0)).toBe(true);
      battle.cooldowns.enemy.fill(9999);
      const defender = battle.units[0];
      expect(defender).toMatchObject({ hp: 92, maxHp: 92, speed: 81, shieldHp: withShield ? 30 : 0 });
      defender.x = 480;
      defender.attackIn = 999;
      defender.shieldHp = scenario.barrier;
      const attacker = legacy('axe', foeSide, 100, 480 + direction * 28);
      attacker.engaged = true;
      battle.units.push(attacker);
      for (const damage of scenario.hits) {
        attacker.damage = damage;
        attacker.attackIn = 0;
        battle.step(.02);
      }
      const speed = withShield && scenario.left === 0 ? 89 : 81;
      expect(defender).toMatchObject({ hp: scenario.hp, maxHp: 92, speed, shieldHp: scenario.left,
        damage: withShield ? 26 : 34, attackInterval: 1.2 });
      expect(defender.profile).toBe(profile);
      expect(profile.gripMode).toBe(withShield ? 'one_hand' : 'two_hand_grip');
      expect(Object.isFrozen(profile)).toBe(true);
      expect(JSON.stringify(profile)).toBe(snapshot);
      if (defender.hp > 0) {
        battle.units = [defender];
        const before = defender.x;
        battle.step(.02);
        expect((defender.x - before) * direction).toBeCloseTo(speed * .02, 8);
        expect(defender.shieldHp).toBe(scenario.left);
      }
      battle.start();
      expect(battle.summon(side, 0)).toBe(true);
      expect(battle.units[0]).toMatchObject({ hp: 92, shieldHp: withShield ? 30 : 0, speed: 81, profile });
    }
  }
});

test('R2BAL1 simultaneous primary and splash round per target regardless of attacking order or side', () => {
  for (const mirror of [false, true]) for (const reverse of [false, true]) {
    const side = mirror ? 'enemy' : 'friendly', foeSide = mirror ? 'friendly' : 'enemy';
    const d = mirror ? -1 : 1;
    const attackers = [
      legacy('hammer', side, reverse ? 102 : 100, 480),
      legacy('hammer', side, 101, 480),
      legacy('sword', side, reverse ? 100 : 102, 480),
    ];
    for (const unit of attackers) unit.engaged = true;
    const primary = custom('axe', true, foeSide);
    const secondary = custom('axe', true, foeSide);
    primary.id = 200; primary.x = 480 + d * 28; primary.attackIn = 999;
    secondary.id = 201; secondary.x = 480 + d * 40; secondary.attackIn = 999; secondary.shieldHp = 8;
    secondary.speed = 0;
    const units = [...attackers, primary, secondary];
    const battle = arena(...(reverse ? units.reverse() : units));
    battle.step(.01);
    expect(primary).toMatchObject({ hp: 31, shieldHp: 0, speed: 93 }); // 64 raw, 35 covered
    expect(secondary).toMatchObject({ hp: 49, shieldHp: 0, speed: 93 }); // 20 splash, 9 covered

    const smallHits = [legacy('shield', side, 100, 480), legacy('shield', side, 101, 480)];
    const guarded = custom('axe', true, foeSide);
    guarded.id = 200; guarded.x = 480 + d * 28; guarded.attackIn = 999;
    arena(...smallHits, guarded).step(.01);
    expect(guarded).toMatchObject({ hp: 60, shieldHp: 21, speed: 85 }); // 5 + 5 in one step
  }
});

test('R2B combat: real axe hit threshold, fixed greatsword and explicit custom hammer AOE', async () => {
  const rows = [];
  for (const [weapon, shield] of [['axe', true], ['axe', false], ['greatsword', false]] as const) {
    const a = custom(weapon, shield); a.id = 100; a.x = 466;
    const target = legacy('sword', 'enemy', 200, 494); target.speed = 0; target.attackIn = 999;
    const b = arena(a, target); const hits: number[] = [];
    while (target.hp > 0 && b.elapsed < 10) { const hp = target.hp; b.step(.01); if (hp !== target.hp) hits.push(+b.elapsed.toFixed(2)); }
    expect(hits).toHaveLength(shield ? 3 : 2);
    for (let i = 1; i < hits.length; i++) expect(hits[i] - hits[i - 1]).toBeGreaterThanOrEqual(a.attackInterval - 1e-7);
    rows.push({ weapon, shield, damage: a.damage, hits, targetHp: target.hp, bodyHp: a.hp, shieldHp: a.shieldHp });
  }
  const hammer = custom('war_hammer'); hammer.x = 466;
  const targets = [legacy('sword', 'enemy', 200, 494), legacy('sword', 'enemy', 300, 500)];
  for (const u of targets) { u.speed = 0; u.attackIn = 999; }
  const b = arena(hammer, ...targets);
  while (b.elapsed < 1) b.step(.01);
  expect(targets.map(u => u.hp)).toEqual([34, 50]);
  await test.info().attach('axe-shield-two-hand-greatsword-hits', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
});

test('R2A comparison: axe shield / axe two-hand / greatsword real duels mirror across IDs, arrays and six frame schedules', async () => {
  const builds = [['axe',true],['axe',false],['greatsword',false]] as const;
  const rows = [];
  for (let left = 0; left < 3; left++) for (let right = left + 1; right < 3; right++) for (const dt of frames) {
    let reference: unknown;
    for (const mirror of [false,true]) for (const swap of [false,true]) for (const reverse of [false,true]) {
      const a = custom(builds[left][0], builds[left][1]); const z = custom(builds[right][0], builds[right][1], 'enemy');
      a.id = swap ? 200 : 100; z.id = swap ? 100 : 200; a.x = 466; z.x = 494;
      if (mirror) for (const u of [a,z]) { u.x = 960-u.x; u.side = u.side === 'friendly' ? 'enemy' : 'friendly'; }
      const b = arena(...(reverse ? [z,a] : [a,z])); const trace = [];
      for (let f = 0; a.hp > 0 && z.hp > 0 && f < 2000; f++) {
        const hp = [a.hp,a.shieldHp,z.hp,z.shieldHp]; b.step(dt[f % dt.length]);
        if (JSON.stringify(hp) !== JSON.stringify([a.hp,a.shieldHp,z.hp,z.shieldHp])) trace.push([+b.elapsed.toFixed(6),a.hp,a.shieldHp,z.hp,z.shieldHp]);
      }
      const result = { hp: [a.hp,z.hp], shieldHp: [a.shieldHp,z.shieldHp], seconds: +b.elapsed.toFixed(6), trace };
      expect(a.hp === 0 || z.hp === 0).toBe(true);
      if (!reference) { reference = result; rows.push({ left: builds[left], right: builds[right], dt, ...result }); }
      else expect(result).toEqual(reference);
    }
  }
  await test.info().attach('three-build-duels', { body: JSON.stringify(rows,null,2), contentType:'application/json' });
});

test('R2B representative new-weapon pairwise duels mirror across side, ID, array and uneven delta', async () => {
  const pairs = [['pike','spear'],['trident','ji'],['morning_star','mace'],['scimitar','sabre'],
    ['falchion','axe'],['short_sword','stiletto'],['two_hand_mace','greatsword'],['nodachi','longsword']] as const;
  const rows=[];
  for(const [first,second] of pairs)for(const schedule of [[.01],[.013,.027,.041]]){
    let reference:unknown;
    for(const mirror of [false,true])for(const swap of [false,true])for(const reverse of [false,true]){
      const a=custom(first);const z=custom(second,false,'enemy');
      a.id=swap?200:100;z.id=swap?100:200;
      const distance=Math.min(a.attackRange,z.attackRange);
      a.x=480-distance/2;z.x=480+distance/2;
      if(mirror)for(const u of [a,z]){u.x=960-u.x;u.side=u.side==='friendly'?'enemy':'friendly';}
      const battle=arena(...(reverse?[z,a]:[a,z]));
      for(let i=0;i<5000&&a.hp>0&&z.hp>0;i++)battle.step(schedule[i%schedule.length]);
      expect(a.hp===0||z.hp===0).toBe(true);
      expect([battle.playerHp,battle.enemyHp]).toEqual([240,240]);
      const result={hp:[a.hp,z.hp],seconds:+battle.elapsed.toFixed(6)};
      if(!reference){reference=result;rows.push({first,second,schedule,...result});}
      else expect(result).toEqual(reference);
    }
  }
  await test.info().attach('r2b-pairwise-duels',{body:JSON.stringify(rows,null,2),contentType:'application/json'});
});

for (const weapon of ACTIVE_WEAPONS) test(`R2A model ${weapon.id}: finite compile, paid mirror summons, simultaneous replies, ID/order/dt symmetry and completed real matches`, async () => {
  const variants = weapon.gripClass === 'one_hand' ? [false, true] : [false];
  let combinations = 0;
  for (const shield of variants) {
    const p = compileBuild(build(weapon.id, shield));
    for (const value of [p.hp,p.shieldHp,p.damage,p.speed,p.attackInterval,p.windup,p.attackRange,p.cost,p.cooldown]) expect(Number.isFinite(value)).toBe(true);
    for (const dt of frames) {
      let reference: unknown;
      for (const mirror of [false, true]) for (const swap of [false, true]) for (const reverse of [false, true]) {
        const a = custom(weapon.id, shield); const z = custom(weapon.id, shield, 'enemy');
        a.id = swap ? 200 : 100; z.id = swap ? 100 : 200;
        a.x = 480 - p.attackRange / 2; z.x = 480 + p.attackRange / 2;
        if (mirror) for (const u of [a,z]) { u.x = 960 - u.x; u.side = u.side === 'friendly' ? 'enemy' : 'friendly'; }
        const b = arena(...(reverse ? [z,a] : [a,z])); const trace = [];
        for (let f = 0; a.hp > 0 && f < 2000; f++) {
          const hp = a.hp, barrier = a.shieldHp;
          b.step(dt[f % dt.length]);
          assert.equal(a.hp, z.hp); assert.equal(a.shieldHp, z.shieldHp);
          assert.ok(Math.abs(a.x + z.x - 960) < 1e-8);
          if (a.hp !== hp || a.shieldHp !== barrier) trace.push([+b.elapsed.toFixed(8), a.hp, a.shieldHp]);
        }
        expect(a.hp).toBe(0); expect(z.hp).toBe(0); expect(b.phase).toBe('running');
        expect([b.playerHp,b.enemyHp]).toEqual([240,240]);
        if (!reference) reference = trace; else expect(trace).toEqual(reference);
        combinations++;
      }
    }
  }
  const outcomes = [];
  for (const strategy of ['single', 'mixed'] as const) {
    const b = new Battle(); b.setCustomBuild(1, build(weapon.id)); b.start();
    let cursor = 0, next = 0;
    const order = [2,4,1,0,3];
    for (let f = 0; b.phase === 'running' && f < 18000; f++) {
      if (strategy === 'single' && f === 0) expect(b.summon('friendly', 1)).toBe(true);
      if (strategy === 'mixed' && b.elapsed >= next) { if (b.summon('friendly', order[cursor % 5])) cursor++; next += .1; }
      b.step(.02);
      assert.ok(b.units.every(u => Number.isFinite(u.hp + u.x + u.damage + (u.shieldHp ?? 0))));
    }
    expect(['won','lost']).toContain(b.phase);
    expect(b.playerHp === 0 && b.enemyHp === 0).toBe(false);
    outcomes.push({ strategy, result: b.phase, seconds: +b.elapsed.toFixed(2), hp: [b.playerHp,b.enemyHp], playerSpawns: strategy === 'single' ? 1 : cursor, botChoice: b.botChoice });
  }
  await test.info().attach(`model-${weapon.id}`, { body: JSON.stringify({ combinations, outcomes }, null, 2), contentType: 'application/json' });
});

test('R2A mixed frontlines: all custom families respect blockers, no crossing/base shortcut, and support beside legacy spear', () => {
  for (const weapon of ACTIVE_WEAPONS) for (const mirror of [false,true]) {
    const a = custom(weapon.id); a.id = 100; a.x = 780;
    const ally = legacy('spear','friendly',101,750);
    const blocker = custom('axe',true,'enemy'); blocker.id = 200; blocker.x = 808;
    if (mirror) for (const u of [a,ally,blocker]) { u.x = 960 - u.x; u.side = u.side === 'friendly' ? 'enemy' : 'friendly'; }
    const b = arena(a,ally,blocker); const home = mirror ? 'playerHp' : 'enemyHp';
    for (let f = 0; blocker.hp > 0 && a.hp > 0 && f < 1000; f++) {
      b.step(.01); expect(b[home]).toBe(240);
      const friendly = b.units.filter(u => u.side === 'friendly'), enemy = b.units.filter(u => u.side === 'enemy');
      if (friendly.length && enemy.length) expect(Math.max(...friendly.map(u => u.x))).toBeLessThanOrEqual(Math.min(...enemy.map(u => u.x)) + 1e-7);
    }
  }
});

test('R2A compatibility: default R1D battle traces match the preflight source golden digest', () => {
  const hash = createHash('sha256');
  const orders = [[0], [2,4,1,0,3], [], [2,4,3,0,1]];
  for (let scenario = 0; scenario < orders.length; scenario++) {
    const b = new Battle(); if (scenario === 3) b.setLoadout(['sword','axe','shield','spear','hammer']);
    b.start(); let cursor = 0;
    for (let f = 0; f < 5000 && b.phase === 'running'; f++) {
      if (f % 5 === 0 && orders[scenario].length && b.summon('friendly', orders[scenario][cursor % orders[scenario].length])) cursor++;
      b.step(.02); hash.update(JSON.stringify(b));
    }
  }
  expect(hash.digest('hex')).toBe('9306f6dc4c6e5ee39645ea463e3cbf108f6bb9353a484fb08a6e4c8234c84b85');
});

async function gotoAnalysis(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('laneforge.ui-mode', 'dev');
    // Legacy browser fixtures exercise R4's reference team. Seeded variants have their own cases.
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = values => {
      if (values instanceof Uint32Array && values.length === 1) {
        values[0] = 0;
        return values;
      }
      return random(values);
    };
  });
  await page.goto('./');
}

function observe(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', r => errors.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4173/') && !r.url().startsWith('data:')) errors.push('External request'); });
  return errors;
}

test.describe('R3B browser', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop keyboard'} Chấn động draft, Apply, spawn and replay`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
    const card = page.getByLabel('Thẻ hỗ trợ');
    const weapon = page.locator('#custom-weapon');
    const editorSlot = page.locator('#custom-slot');
    const slots = (side: 'player' | 'bot', index: number) => page.locator(`#${side}-slots .slot`).nth(index);
    const mark = '#40 Chấn động';
    await activate('#workshop summary');
    await expect(card.locator(`option[value="${TEMP_R3A.id}"]`)).toBeDisabled();
    await expect(page.locator('#support-card-note')).toContainText('chỉ gắn cho Club, Mace và Morning Star');
    await weapon.selectOption('mace');
    await expect(card).toBeEnabled();
    expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('#custom-stats')).toContainText('Giá 30 Vàng · CD 2.6s');
    if (!mobile) { await card.focus(); await expect(card).toBeFocused(); }
    await card.selectOption(TEMP_R3A.id);
    await expect(card).toHaveValue(TEMP_R3A.id);
    await expect(page.locator('#support-card-note')).toContainText('Lan +4 sát thương tới lính địch phụ trong bán kính 32');
    await expect(page.locator('#support-card-price')).toContainText('30 → 42 Vàng · 2.6s → 3.1s CD triệu hồi. Phụ phí +12 Vàng / +0.5s CD.');
    await expect(page.locator('#support-card-note')).toContainText('Cực Phẩm');
    await expect(page.locator('#custom-stats')).toContainText('Giá 42 Vàng · CD 3.1s');
    await weapon.selectOption('club');
    await expect(card).toHaveValue(TEMP_R3A.id);
    await expect(page.locator('#custom-stats')).toContainText('Giá 34 Vàng · CD 2.5s');
    await weapon.selectOption('morning_star');
    await expect(card).toHaveValue(TEMP_R3A.id);
    await expect(page.locator('#custom-stats')).toContainText('Giá 46 Vàng · CD 3.7s');
    await expect(slots('player', 0)).not.toContainText(mark);
    await activate('#apply-custom');
    for (const side of ['player', 'bot'] as const) {
      await expect(slots(side, 0)).toContainText(mark);
      await expect(slots(side, 0).locator('.slot-price')).toHaveText('46 Vàng · 3.7s CD');
    }
    await expect(page.locator('#slot-summaries button').first()).toContainText('46 Vàng · CD 3.7s · #40 Chấn động');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('preview.png') });

    await editorSlot.selectOption('1');
    await weapon.selectOption('mace');
    await expect(card).toHaveValue('');
    await activate('#apply-custom');
    await expect(slots('player', 1).locator('.slot-price')).toHaveText('30 Vàng · 2.6s CD');
    for (const index of [2, 3, 4]) {
      await editorSlot.selectOption(String(index));
      await expect(card).toHaveValue('');
      await expect(slots('player', index)).not.toContainText(mark);
    }
    await editorSlot.selectOption('0');
    await expect(card).toHaveValue(TEMP_R3A.id);
    await weapon.selectOption('war_hammer');
    await expect(page.locator('#draft-status')).toContainText('Đã bỏ Chấn động khỏi nháp');
    await expect(page.locator('#support-card-note')).toContainText('Búa chiến đã có AOE');
    await expect(card).toHaveValue('');
    await expect(card.locator(`option[value="${TEMP_R3A.id}"]`)).toBeDisabled();
    await expect(card.locator('option[value="fire_enchant_20"]')).toBeEnabled();
    await expect(slots('player', 0)).toContainText(mark);
    await weapon.selectOption('club');
    await expect(card).toBeEnabled();
    await expect(card).toHaveValue('');

    await activate('#start');
    await expect(weapon).toBeDisabled();
    await activate('#summon');
    await expect(slots('player', 0)).toHaveAttribute('data-state', 'cooling');
    expect(Number(await page.locator('#gold').textContent())).toBeGreaterThanOrEqual(54);
    expect(Number(await page.locator('#gold').textContent())).toBeLessThan(60);
    const battlefield = page.locator('#battlefield canvas');
    await expect.poll(async () => JSON.parse((await battlefield.getAttribute('data-rigs')) ?? '[]') as RigReading[]).toContainEqual(
      expect.objectContaining({ weaponId: 'morning_star', facing: 'right' }),
    );
    await page.locator('#player-slots').screenshot({ path: info.outputPath('combat-slots.png') });
    await activate('#start');
    await expect(slots('player', 0)).toContainText(mark);
    await activate('#setup');
    await expect(card).toHaveValue(TEMP_R3A.id);
    await page.locator('#battle-mode').selectOption('raid');
    await expect(slots('player', 0)).toContainText(mark);
    await expect(page.locator('#bot-slots')).not.toContainText(mark);

    await card.selectOption('');
    await expect(slots('player', 0)).toContainText(mark);
    await activate('#apply-custom');
    await expect(slots('player', 0).locator('.slot-price')).toHaveText('34 Vàng · 3.2s CD');
    await activate('#clear-custom');
    await expect(slots('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    await expect(slots('player', 1)).toHaveAttribute('data-unit-type', 'custom:mace:0');
    await weapon.selectOption('club'); await card.selectOption(TEMP_R3A.id); await activate('#apply-custom');
    await page.reload();
    await expect(page.locator('#battle-mode')).toHaveValue('solo');
    await expect(slots('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    await expect(slots('player', 1)).toHaveAttribute('data-unit-type', 'axe');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('R3C browser', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop keyboard'} Tái tạo draft, separate sockets, spawn and replay`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
    const card = page.getByLabel('Thẻ hỗ trợ');
    const armor = page.locator('#custom-armor');
    const weapon = page.locator('#custom-weapon');
    const editorSlot = page.locator('#custom-slot');
    const slot = (side: 'player' | 'bot', index: number) => page.locator(`#${side}-slots .slot`).nth(index);
    const mark = '#57 Tái tạo';
    await activate('#workshop summary');
    await expect(card.locator(`option[value="${TEMP_R3C.id}"]`)).toBeDisabled();
    await weapon.selectOption('mace');
    expect(await card.locator(`option[value="${TEMP_R3C.id}"]`).evaluate((option: HTMLOptionElement) => option.disabled)).toBe(true);
    await armor.selectOption('chain_armor');
    await card.selectOption(TEMP_R3A.id);
    if (!mobile) { await card.focus(); await expect(card).toBeFocused(); }
    await card.selectOption(TEMP_R3C.id);
    await expect(card).toHaveValue(TEMP_R3C.id);
    await expect(page.locator('#support-card-note')).toContainText('Hồi 6 HP thân mỗi 3s từ khi triệu hồi. Thử nghiệm · Hạng nguồn Cực Phẩm (Giáp).');
    await expect(page.locator('#support-card-price')).toContainText('36 → 56 Vàng · 2.6s → 3.4s CD triệu hồi. Phụ phí +20 Vàng / +0.8s CD.');
    await page.getByRole('button', { name: 'Gỡ #40 Chấn động' }).click();
    await expect(page.locator('#support-card-price')).toContainText('36 → 44 Vàng · 2.6s → 2.9s CD triệu hồi. Phụ phí +8 Vàng / +0.3s CD.');
    await expect(page.locator('#custom-stats')).toContainText('Giá 44 Vàng · CD 2.9s');
    await expect(slot('player', 0)).not.toContainText(mark);
    await activate('#apply-custom');
    for (const side of ['player', 'bot'] as const) {
      await expect(slot(side, 0)).toContainText(mark);
      await expect(slot(side, 0).locator('.slot-price')).toHaveText('44 Vàng · 2.9s CD');
      await expect(slot(side, 0)).not.toContainText('#40');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('preview.png') });
    for (const index of [1, 2, 3, 4]) {
      await editorSlot.selectOption(String(index));
      await expect(card).toHaveValue('');
      await expect(slot('player', index)).not.toContainText(mark);
    }
    await editorSlot.selectOption('0');
    await weapon.selectOption('war_hammer');
    await expect(card).toHaveValue(TEMP_R3C.id);
    expect(await card.locator(`option[value="${TEMP_R3A.id}"]`).evaluate((option: HTMLOptionElement) => option.disabled)).toBe(true);
    await armor.selectOption('');
    await expect(card).toHaveValue('');
    await expect(card.locator(`option[value="${TEMP_R3C.id}"]`)).toBeDisabled();
    await expect(page.locator('#draft-status')).toContainText('Đã bỏ Tái tạo khỏi nháp vì thiếu Giáp');
    await armor.selectOption('light_armor');
    await expect(card).toHaveValue('');
    await expect(slot('player', 0)).toContainText(mark);

    await activate('#start');
    await expect(card).toBeDisabled();
    await activate('#summon');
    await expect(slot('player', 0)).toHaveAttribute('data-state', 'cooling');
    const battlefield = page.locator('#battlefield canvas');
    await expect.poll(async () => JSON.parse((await battlefield.getAttribute('data-rigs')) ?? '[]') as RigReading[]).toContainEqual(
      expect.objectContaining({ weaponId: 'mace', armor: 'chain_armor', facing: 'right' }),
    );
    if (!mobile) {
      // Keep browser frames running while the scene sees a hidden document.
      const [before, after] = await page.evaluate(async () => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        const readGold = () => document.getElementById('gold')!.textContent;
        const before = readGold();
        await new Promise(resolve => setTimeout(resolve, 450));
        const after = readGold();
        Reflect.deleteProperty(document, 'hidden');
        return [before, after];
      });
      expect(after).toEqual(before);
    }
    await page.locator('#player-slots').screenshot({ path: info.outputPath('combat-slots.png') });
    await activate('#start');
    await activate('#setup');
    await expect(card).toHaveValue(TEMP_R3C.id);
    await expect(armor).toHaveValue('chain_armor');
    await page.locator('#battle-mode').selectOption('raid');
    await expect(page.locator('#bot-slots')).not.toContainText(mark);
    await card.selectOption(TEMP_R3A.id);
    await expect(slot('player', 0)).toContainText(mark);
    await activate('#apply-custom');
    await expect(slot('player', 0)).toContainText('#40 Chấn động');
    await expect(slot('player', 0)).toContainText(mark);
    await expect(slot('player', 0).locator('.slot-price')).toHaveText('56 Vàng · 3.4s CD');
    await activate('#clear-custom');
    await expect(slot('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    await armor.selectOption('light_armor'); await card.selectOption(TEMP_R3C.id); await activate('#apply-custom');
    await page.reload();
    await expect(page.locator('#battle-mode')).toHaveValue('solo');
    await expect(slot('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('R3D browser', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop keyboard'} Hấp huyết draft, replacement, spawn and replay`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
    const card = page.getByLabel('Thẻ hỗ trợ');
    const weapon = page.locator('#custom-weapon');
    const armor = page.locator('#custom-armor');
    const editorSlot = page.locator('#custom-slot');
    const slot = (side: 'player' | 'bot', index: number) => page.locator(`#${side}-slots .slot`).nth(index);
    const mark = '#41 Hấp huyết';
    await activate('#workshop summary');
    await expect(card.locator(`option[value="${TEMP_R3D.id}"]`)).toBeDisabled();
    await weapon.selectOption('club');
    expect(await card.locator(`option[value="${TEMP_R3D.id}"]`).evaluate((option: HTMLOptionElement) => option.disabled)).toBe(true);
    await weapon.selectOption('mace');
    if (mobile) await card.selectOption(TEMP_R3D.id);
    else { await card.focus(); await expect(card).toBeFocused(); await card.press('ArrowDown'); }
    await expect(card).toHaveValue(TEMP_R3D.id);
    await expect(page.locator('#visual-behavior')).toHaveText('Đòn cơ bản · Đơn mục tiêu');
    await expect(page.locator('#support-card-note')).toContainText('Thẻ đang gắn · #41 Hấp huyết. Hồi HP thân bằng 20% sát thương thực lên HP thân lính địch');
    await expect(page.locator('#support-card-note')).toContainText('Thử nghiệm · Hạng nguồn Cực Phẩm (Vũ khí).');
    await expect(page.locator('#support-card-price')).toContainText('30 → 40 Vàng · 2.6s → 2.9s CD triệu hồi. Phụ phí +10 Vàng / +0.3s CD.');
    await expect(slot('player', 0)).not.toContainText(mark);
    await expect(page.locator('#custom-stats')).toContainText('Giá 40 Vàng · CD 2.9s');
    await activate('#apply-custom');
    for (const side of ['player', 'bot'] as const) {
      await expect(slot(side, 0)).toContainText(mark);
      await expect(slot(side, 0).locator('.slot-price')).toHaveText('40 Vàng · 2.9s CD');
    }
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('preview.png') });
    for (const index of [1, 2, 3, 4]) {
      await editorSlot.selectOption(String(index));
      await expect(card).toHaveValue('');
      await expect(slot('player', index)).not.toContainText(mark);
    }
    await editorSlot.selectOption('0');
    await weapon.selectOption('war_hammer');
    await expect(card.locator(`option[value="${TEMP_R3D.id}"]`)).toBeDisabled();
    await expect(card).toHaveValue('');
    await expect(page.locator('#draft-status')).toContainText('Đã bỏ Hấp huyết khỏi nháp vì thẻ cần Mace.');
    await weapon.selectOption('mace');
    await expect(card).toHaveValue('');
    await expect(slot('player', 0)).toContainText(mark);

    await activate('#start');
    await activate('#summon');
    await expect(slot('player', 0)).toHaveAttribute('data-state', 'cooling');
    const battlefield = page.locator('#battlefield canvas');
    await expect.poll(async () => JSON.parse((await battlefield.getAttribute('data-rigs')) ?? '[]') as RigReading[]).toContainEqual(
      expect.objectContaining({ weaponId: 'mace', facing: 'right' }),
    );
    if (!mobile) {
      const goldWhileHidden = await page.evaluate(async () => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        const current = () => document.getElementById('gold')!.textContent;
        const before = current();
        await new Promise(resolve => setTimeout(resolve, 450));
        const after = current();
        Reflect.deleteProperty(document, 'hidden');
        return [before, after];
      });
      expect(goldWhileHidden[1]).toEqual(goldWhileHidden[0]);
    }
    await page.locator('#player-slots').screenshot({ path: info.outputPath('combat-slots.png') });
    await activate('#start');
    await expect(slot('player', 0)).toContainText(mark);
    await activate('#setup');
    await expect(card).toHaveValue(TEMP_R3D.id);
    await page.locator('#battle-mode').selectOption('raid');
    await expect(page.locator('#bot-slots')).not.toContainText(mark);

    await card.selectOption(TEMP_R3A.id); await activate('#apply-custom');
    await expect(slot('player', 0)).toContainText('#40 Chấn động');
    await expect(slot('player', 0)).not.toContainText(mark);
    await expect(slot('player', 0).locator('.slot-price')).toHaveText('42 Vàng · 3.1s CD');
    await armor.selectOption('light_armor');
    await card.selectOption(TEMP_R3C.id); await activate('#apply-custom');
    await expect(slot('player', 0)).toContainText('#57 Tái tạo');
    await expect(slot('player', 0)).toContainText('#40 Chấn động');
    await expect(slot('player', 0).locator('.slot-price')).toHaveText('52 Vàng · 3.4s CD');
    await activate('#clear-custom');
    await expect(slot('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    await page.reload();
    await expect(page.locator('#battle-mode')).toHaveValue('solo');
    await expect(slot('player', 0)).toHaveAttribute('data-unit-type', 'sword');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('R3D.1 real combat cues', () => {
  test.use({ hasTouch: true });
  const cards = [
    { kind: 'lifesteal', card: TEMP_R3D, weapon: 'mace', shield: false, cap: 3 },
    { kind: 'regeneration', card: TEMP_R3C, weapon: 'mace', shield: true, cap: 6 },
    { kind: 'shockwave', card: TEMP_R3A, weapon: 'club', shield: true, cap: 0 },
  ] as const;
  for (const mobile of [false, true]) for (const scenario of cards) {
    test(`${mobile ? 'mobile' : 'desktop'} ${scenario.kind} appears on a paid Raid summon`, async ({ page }, info) => {
      const errors = observe(page);
      const capture = `${mobile ? 'mobile' : 'desktop'}-${scenario.kind}`;
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
      if (mobile) await page.emulateMedia({ reducedMotion: 'reduce' });
      await gotoAnalysis(page);
      const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
      await activate('#workshop summary');
      await page.locator('#custom-weapon').selectOption(scenario.weapon);
      await page.locator('#custom-armor').selectOption('heavy_armor');
      if (scenario.shield) await page.locator('#custom-offhand').selectOption('shield');
      await page.locator('#custom-support-card').selectOption(scenario.card.id);
      await expect(page.locator('#visual-behavior')).toHaveText('Đòn cơ bản · Đơn mục tiêu');
      await expect(page.locator('#support-card-note')).toContainText(`Thẻ đang gắn · #${scenario.card.sourceStt} ${scenario.card.name}`);
      await expect(page.locator('#support-card-price')).toContainText(`+${scenario.card.extraCost} Vàng / +${scenario.card.extraCooldown}s CD`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.locator('.equipment-editor').screenshot({ path: info.outputPath(`${capture}-workshop.png`) });
      await activate('#apply-custom');
      await expect(page.locator('#summon .slot-card')).toBeVisible();
      await expect(page.locator('#bot-slots .slot-card').first()).toHaveText(`#${scenario.card.sourceStt} ${scenario.card.name}`);
      await page.locator('#battle-mode').selectOption('raid');
      await expect(page.locator('#bot-slots .slot-card:visible')).toHaveCount(0);
      await activate('#start');
      await activate('#summon');
      const visible = await page.waitForFunction(kind => {
        const canvas = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
        const cues = JSON.parse(canvas.dataset.cardEffects ?? '[]');
        const cue = cues.find((entry: { kind: string; side: string }) => entry.kind === kind && entry.side === 'friendly');
        if (!cue) return false;
        // Pause through the existing hidden-tab gate only after the live engine renders the cue.
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        return { cue, cues, labels: JSON.parse(canvas.dataset.labels ?? '[]'), width: canvas.width, height: canvas.height };
      }, scenario.kind, { timeout: 14000 });
      const proof = await visible.jsonValue();
      assert.ok(proof);
      if (scenario.kind === 'shockwave') {
        expect(proof.cue.secondaryCount).toBeGreaterThan(0);
        expect(proof.cue.text).toBe(`Chấn động · ${proof.cue.secondaryCount} lính`);
      } else {
        expect(proof.cue.amount).toBeGreaterThan(0);
        expect(proof.cue.amount).toBeLessThanOrEqual(scenario.cap);
        expect(proof.cue.text).toBe(`${scenario.kind === 'lifesteal' ? '♥ Hấp huyết' : '✦ Tái tạo'} +${proof.cue.amount} HP`);
      }
      expect(proof.cues.length).toBeLessThanOrEqual(6);
      for (const cue of proof.cues) {
        expect(cue.x).toBeGreaterThanOrEqual(0);
        expect(cue.x + cue.width).toBeLessThanOrEqual(proof.width);
        expect(cue.y + cue.height).toBeLessThanOrEqual(proof.height);
        for (const label of proof.labels) {
          expect(cue.x + cue.width <= label.x || label.x + label.width <= cue.x
            || cue.y + cue.height <= label.y || label.y + label.height <= cue.y).toBe(true);
        }
      }
      const canvas = page.locator('#battlefield canvas');
      await canvas.screenshot({ path: info.outputPath(`${capture}-combat.png`) });
      writeFileSync(info.outputPath(`${capture}-cue.json`), JSON.stringify(proof, null, 2) + '\n');
      await info.attach('visible-cue', { body: JSON.stringify(proof), contentType: 'application/json' });
      await expect(canvas).toHaveAttribute('data-card-effects', JSON.stringify(proof.cues));
      await activate('#start');
      await expect(canvas).toHaveAttribute('data-card-effects', '[]');
      await expect(canvas).toHaveAttribute('data-card-cue-count', '0');
      await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('R3F live elemental cues', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) for (const [id, stt, sourceType, gold, cd] of r3fCards) {
    test(`${mobile ? 'mobile' : 'desktop'} #${stt} renders after a paid hit`, async ({ page }, info) => {
      const errors = observe(page);
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
      if (mobile) await page.emulateMedia({ reducedMotion: 'reduce' });
      await gotoAnalysis(page);
      const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
      const card = page.locator('#custom-support-card'), slot = page.locator('#custom-slot');
      const weapon = page.locator('#custom-weapon'), armor = page.locator('#custom-armor');
      const accessory = page.locator('#custom-accessory'), offHand = page.locator('#custom-offhand');
      const attack = sourceType === 'Vũ khí';
      const element = id.startsWith('fire') ? 'fire' : 'ice';
      const playerSlot = stt === 21 ? 3 : 0;
      const prefix = `${mobile ? 'mobile' : 'desktop'}-${stt}`;
      await activate('#workshop summary');
      if (!attack) {
        // Solo shares applied slots. Reserve the protected slot for Player and give Bot paid enchant choices.
        for (const index of [1, 2, 3, 4]) {
          await slot.selectOption(String(index));
          await weapon.selectOption('club');
          await card.selectOption(element === 'fire' ? 'fire_enchant_20' : 'ice_enchant_21');
          await activate('#apply-custom');
        }
      }
      await slot.selectOption(String(playerSlot));
      // Give the Raid target time to survive the first fire tick and still be visibly burning.
      await weapon.selectOption(stt === 20 ? 'club' : 'mace');
      if (!attack) {
        await expect(card.locator(`option[value="${id}"]`)).toHaveAttribute('disabled', '');
        if (sourceType === 'Giáp') await expect(card.locator(`option[value="${id}"]`)).toContainText('Giáp');
        else await expect(card.locator(`option[value="${id}"]`)).toContainText('Phụ kiện');
      }
      await armor.selectOption('heavy_armor');
      await accessory.selectOption('vital_charm');
      if (!attack) await offHand.selectOption('shield');
      await card.selectOption(id);
      await expect(page.locator('#support-card-note')).toContainText('TEMP_R3F');
      await expect(page.locator('#support-card-note')).toContainText(`#${stt}`);
      await expect(page.locator('#support-card-price')).toContainText(`+${gold} Vàng / +${cd}s CD`);
      await activate('#apply-custom');
      const summon = playerSlot ? `#summon-${playerSlot + 1}` : '#summon';
      await expect(page.locator(`${summon} .slot-card`)).toBeVisible();
      if (attack) {
        await page.locator('#battle-mode').selectOption('raid');
        await expect(page.locator('#bot-slots .slot-card:visible')).toHaveCount(0);
      }
      await page.locator('.equipment-editor').screenshot({ path: info.outputPath(`${prefix}-workshop.png`) });
      await activate('#start');
      await activate(summon);
      const canvas = page.locator('#battlefield canvas');
      if (attack && element === 'fire') {
        const hit = await page.waitForFunction(({ side, element }) => {
          const cues = JSON.parse(document.querySelector<HTMLCanvasElement>('#battlefield canvas')!.dataset.cardEffects ?? '[]');
          return cues.find((cue: { kind: string; element: string; side: string }) => cue.kind === 'elemental-hit' && cue.side === side && cue.element === element);
        }, { side: 'enemy', element }, { timeout: 14000 });
        expect((await hit.jsonValue()).amount).toBeGreaterThan(0);
      }
      const kind = attack ? (element === 'fire' ? 'burn' : 'freeze') : 'resistance';
      const result = await page.waitForFunction(({ kind, element, side }) => {
        const node = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
        const cues = JSON.parse(node.dataset.cardEffects ?? '[]');
        const cue = cues.find((entry: { kind: string; element: string; side: string }) => entry.kind === kind && entry.element === element && entry.side === side);
        if (!cue) return false;
        const rigs = JSON.parse(node.dataset.rigs ?? '[]') as RigReading[];
        const rig = rigs.find(entry => entry.id === cue.unitId);
        if (!rig || (kind !== 'resistance' && !rig.actorTexture.endsWith(`-a${rig.actorFrame}-${kind}`))) return false;
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        return { cue, cues, rig, rigs, canvas: [node.width, node.height] };
      }, { kind, element, side: attack ? 'enemy' : 'friendly' }, { timeout: 17000 });
      const proof = await result.jsonValue();
      assert.ok(proof);
      expect(proof.cues.length).toBeLessThanOrEqual(6);
      expect(proof.cue.text).toContain(kind === 'burn' ? 'Thiêu đốt' : kind === 'freeze' ? 'Đóng băng' : 'Kháng');
      if (kind === 'resistance') {
        expect(proof.cue.amount).toBe(sourceType === 'Giáp'
          ? (element === 'fire' ? .75 : .5) : (element === 'fire' ? .45 : .3));
        expect(proof.rig).toMatchObject({ facing: 'right', weaponId: 'mace', armor: 'heavy_armor', accessory: 'vital_charm' });
        if (proof.cue.prevented) expect(proof.rig.actorTexture).toBe('lf-actor');
      } else {
        expect(proof.rig.facing).toBe('left');
        expect(proof.rigs.find(rig => rig.id === 0)?.actorTexture).toBe('lf-actor');
        if (kind === 'freeze') {
          expect(proof.cue.duration).toBe(.4);
          expect(proof.cues.some((cue: CardEffect) => cue.kind === 'elemental-hit'
            && cue.element === element && cue.side === 'enemy' && cue.unitId === proof.cue.unitId && cue.amount > 0)).toBe(true);
        } else expect(proof.cue.amount).toBe(1);
      }
      await canvas.screenshot({ path: info.outputPath(`${prefix}-combat.png`) });
      writeFileSync(info.outputPath(`${prefix}-cue.json`), JSON.stringify(proof, null, 2) + '\n');
      await activate('#start');
      await expect(canvas).toHaveAttribute('data-card-cue-count', '0');
      await expect(canvas).toHaveAttribute('data-rig-count', '0');
      await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
      await expect(page.locator(`${summon} .slot-card`)).toContainText(`#${stt}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('R3G live elemental cues', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) for (const [id, stt, category, gold, cd] of r3gCards) {
    test(`${mobile ? 'mobile' : 'desktop'} #${stt} applies from Xưởng and renders after a paid summon`, async ({ page }, info) => {
      const errors = observe(page);
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
      if (mobile) await page.emulateMedia({ reducedMotion: 'reduce' });
      await gotoAnalysis(page);
      const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
      const card = page.locator('#custom-support-card'), slot = page.locator('#custom-slot');
      const weapon = page.locator('#custom-weapon'), armour = page.locator('#custom-armor');
      const accessory = page.locator('#custom-accessory'), offHand = page.locator('#custom-offhand');
      const element = id.split('_')[0];
      const attack = category === 'Vũ khí';
      const cast = r3gCards.find(([candidate, , type]) => type === 'Vũ khí' && candidate.startsWith(`${element}_`))![0];
      const prefix = `${mobile ? 'mobile' : 'desktop'}-${stt}`;
      await activate('#workshop summary');
      if (!attack) {
        // Solo mirrors paid enchant options. Player buys only the protected slot.
        for (const index of [1, 2, 3, 4]) {
          await slot.selectOption(String(index));
          await weapon.selectOption('club');
          await card.selectOption(cast);
          await activate('#apply-custom');
        }
      }
      await slot.selectOption(attack ? '3' : '0');
      const option = card.locator(`option[value="${id}"]`);
      if (attack) {
        await weapon.selectOption('war_hammer');
        await expect(option).toBeEnabled();
      }
      await weapon.selectOption('mace');
      if (!attack) {
        await (category === 'Giáp' ? accessory.selectOption('vital_charm') : armour.selectOption('heavy_armor'));
        await expect(option).toHaveAttribute('disabled', '');
        await expect(option).toContainText(category);
      }
      await armour.selectOption('heavy_armor');
      await accessory.selectOption('vital_charm');
      if (!attack) await offHand.selectOption('shield');
      await card.selectOption(id);
      const note = page.locator('#support-card-note');
      await expect(note).toContainText('TEMP_R3G');
      await expect(note).toContainText(`#${stt}`);
      await expect(note).toContainText(`Siêu hiếm (${category})`);
      await expect(page.locator('#support-card-price')).toContainText(`+${gold} Vàng / +${cd}s CD`);
      const summon = attack ? '#summon-4' : '#summon';
      await expect(page.locator(`${summon} .slot-card`)).toBeHidden();
      await activate('#apply-custom');
      await expect(page.locator(`${summon} .slot-card`)).toContainText(`#${stt}`);
      if (attack) {
        await page.locator('#battle-mode').selectOption('raid');
        await expect(page.locator('#bot-slots .slot-card:visible')).toHaveCount(0);
        if (stt === 23) await page.locator('.equipment-editor').screenshot({ path: info.outputPath(`${prefix}-workshop.png`) });
      }
      await activate('#start');
      await activate(summon);
      const canvas = page.locator('#battlefield canvas');
      if (attack && element === 'light') {
        const landed = await page.waitForFunction(element => {
          const node = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
          const cues = JSON.parse(node.dataset.cardEffects ?? '[]');
          return cues.find((cue: { kind: string; element: string; side: string }) =>
            cue.kind === 'elemental-hit' && cue.element === element && cue.side === 'enemy');
        }, element, { timeout: 14000 });
        expect((await landed.jsonValue()).amount).toBeGreaterThan(0);
      }
      const kind = !attack ? 'resistance' : element === 'electric' ? 'paralysis' : element === 'dark' ? 'curse' : 'light-heal';
      const result = await page.waitForFunction(({ kind, element, side }) => {
        const node = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
        const cues = JSON.parse(node.dataset.cardEffects ?? '[]');
        const cue = cues.find((entry: { kind: string; element?: string; side: string }) => entry.kind === kind
          && (kind === 'light-heal' || entry.element === element) && entry.side === side);
        if (!cue) return false;
        const rigs = JSON.parse(node.dataset.rigs ?? '[]') as RigReading[];
        const rig = rigs.find(entry => entry.id === cue.unitId);
        if (!rig || ((kind === 'paralysis' || kind === 'curse') && !rig.actorTexture.endsWith(`-a${rig.actorFrame}-${kind}`))) return false;
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        return { cue, cues, rig, viewport: [innerWidth, innerHeight] };
      }, { kind, element, side: kind === 'resistance' || kind === 'light-heal' ? 'friendly' : 'enemy' }, { timeout: 16000 });
      const proof = await result.jsonValue();
      assert.ok(proof);
      expect(proof.cues.length).toBeLessThanOrEqual(6);
      if (kind === 'resistance') {
        expect(proof.cue.amount).toBe(category === 'Giáp' ? .5 : .3);
        expect(proof.cue.text).toContain('Kháng');
        expect(proof.rig).toMatchObject({ facing: 'right', armor: 'heavy_armor', accessory: 'vital_charm' });
        if (element === 'light') expect(proof.cue.prevented).toBe(false);
      } else if (kind === 'light-heal') {
        expect(proof.cue.amount).toBeGreaterThan(0);
        expect(proof.cue.amount).toBeLessThanOrEqual(2);
        expect(proof.cue.text).toBe(`✦ Ánh sáng +${proof.cue.amount} HP`);
        expect(proof.rig.facing).toBe('right');
      } else {
        expect(proof.cue.duration).toBe(kind === 'paralysis' ? .25 : 2);
        expect(proof.cue.text).toContain(kind === 'paralysis' ? 'Tê liệt' : 'Nguyền rủa');
        expect(proof.rig.facing).toBe('left');
        // The first hit can be the only proc. Check the damage and the live tint in one frame.
        expect(proof.cues.some((cue: CardEffect) => cue.kind === 'elemental-hit'
          && cue.element === element && cue.side === 'enemy' && cue.unitId === proof.cue.unitId && cue.amount > 0)).toBe(true);
      }
      await canvas.screenshot({ path: info.outputPath(`${prefix}-combat.png`) });
      writeFileSync(info.outputPath(`${prefix}-cue.json`), JSON.stringify(proof, null, 2) + '\n');
      if (kind === 'paralysis') {
        await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
        await expect.poll(() => canvas.evaluate((node, unitId) => {
          const rigs = JSON.parse(node.dataset.rigs ?? '[]') as RigReading[];
          const rig = rigs.find(entry => entry.id === unitId);
          return Boolean(rig && !rig.actorTexture.endsWith('-paralysis'));
        }, proof.rig.id)).toBe(true);
      }
      await activate('#start');
      await expect(canvas).toHaveAttribute('data-card-cue-count', '0');
      await expect(canvas).toHaveAttribute('data-rig-count', '0');
      await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
      await expect(page.locator(`${summon} .slot-card`)).toContainText(`#${stt}`);
      if (stt === 23) {
        await page.reload();
        await expect(page.locator('.slot-card:visible')).toHaveCount(0);
        await expect(page.locator('#battle-mode')).toHaveValue('solo');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test('desktop paid Raid #24 and #20 visibly overlap on the same Bot', async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await gotoAnalysis(page);
    await page.locator('#workshop summary').press('Enter');
    for (const [slot, card] of [['3', 'dark_enchant_24'], ['4', 'fire_enchant_20']] as const) {
      await page.locator('#custom-slot').selectOption(slot);
      await page.locator('#custom-weapon').selectOption('club');
      await page.locator('#custom-armor').selectOption('light_armor');
      await page.locator('#custom-accessory').selectOption('vital_charm');
      await page.locator('#custom-support-card').selectOption(card);
      await page.locator('#apply-custom').press('Enter');
    }
    await page.locator('#battle-mode').selectOption('raid');
    await page.locator('#workshop summary').press('Enter');
    await page.locator('#start').press('Enter');
    await page.locator('#summon-4').press('Enter');
    await page.locator('#summon-5').press('Enter');
    const result = await page.waitForFunction(() => {
      const node = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
      const cues = JSON.parse(node.dataset.cardEffects ?? '[]');
      const rigs = JSON.parse(node.dataset.rigs ?? '[]') as RigReading[];
      const curse = cues.find((cue: { kind: string; side: string }) => cue.kind === 'curse' && cue.side === 'enemy');
      const burning = rigs.find(rig => rig.id === curse?.unitId && rig.actorTexture.endsWith('-burn'));
      if (!burning) return false;
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      return { curse, burning, cues };
    }, undefined, { timeout: 14000 });
    const proof = await result.jsonValue();
    assert.ok(proof);
    expect(proof.curse.duration).toBe(2);
    expect(proof.burning.facing).toBe('left');
    await page.locator('#battlefield canvas').screenshot({ path: info.outputPath('desktop-overlap-combat.png') });
    writeFileSync(info.outputPath('desktop-overlap-cue.json'), JSON.stringify(proof, null, 2) + '\n');
    expect(errors).toEqual([]);
  });
});

test.describe('ART72 Card Library', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test((mobile ? 'mobile' : 'desktop') + ' browses all 72 illustrated cards without touching the draft', async ({ page }, info) => {
    const errors = observe(page);
    const artRequests: string[] = [];
    page.on('request', req => {
      if (req.resourceType() === 'image' && /\/card-0\d\d-[^/]+\.webp$/.test(new URL(req.url()).pathname)) artRequests.push(req.url());
    });
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    await page.locator('#workshop summary').click();
    const picker = page.locator('#custom-support-card');
    await page.locator('#custom-weapon').selectOption('mace');
    await picker.selectOption('shockwave_40');
    await page.locator('#custom-armor').selectOption('heavy_armor');
    await picker.selectOption('regeneration_57');
    const draft = page.locator('#draft-status'), cost = page.locator('#support-card-price');
    const initialCost = await cost.textContent();
    const workshopState = () => page.locator('#gold, #card-sockets, #summon .slot-price, #summon .slot-cooldown, #custom-status').allTextContents();
    const beforeGallery = await workshopState();
    await expect(draft).toContainText('Nháp chưa áp dụng');
    expect(artRequests).toEqual([]);

    const opener = page.locator('#open-card-library');
    if (mobile) await opener.tap();
    else await opener.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Thư viện thẻ' });
    const close = dialog.getByRole('button', { name: 'Đóng', exact: true });
    await expect(close).toBeFocused();
    await expect(dialog).toContainText('72 thẻ thử nghiệm · 0 thẻ chưa triển khai');
    await expect(picker.locator('option')).toHaveCount(73);
    const tiles = dialog.locator('[data-card-stt]');
    const ids = SUPPORT_CARDS.map(card => card.definition.sourceStt).sort((a, b) => a - b);
    expect(await tiles.evaluateAll(nodes => nodes.map(node => +(node.getAttribute('data-card-stt') ?? 0))))
      .toEqual(SUPPORT_CARDS.map(card => card.definition.sourceStt).sort((a, b) => a - b));
    await expect(tiles.locator('strong')).toHaveCount(72);
    await expect(tiles.locator('[data-art="fallback"]')).toHaveCount(0);
    await expect(tiles.locator('[data-art="illustration"]')).toHaveCount(ids.length);
    await expect(tiles.locator('img[loading="lazy"][alt=""]')).toHaveCount(ids.length);
    await expect(tiles.first().locator('img')).toHaveAttribute('fetchpriority', 'high');
    await expect(tiles.last().locator('img')).not.toHaveAttribute('src', /.+/);
    expect(await tiles.locator('strong').allTextContents()).toEqual([...SUPPORT_CARDS]
      .sort((a, b) => a.definition.sourceStt - b.definition.sourceStt)
      .map(({ definition }) => '#' + definition.sourceStt + ' ' + definition.name));
    const prefix = mobile ? 'mobile' : 'desktop';
    const scroll = dialog.locator('.card-library-scroll');
    await expect.poll(() => scroll.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth <= node.clientWidth)).toBe(true);
    await tiles.last().scrollIntoViewIfNeeded();
    await expect.poll(() => scroll.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    for (const id of ids) {
      const tile = dialog.locator('[data-card-stt="' + id + '"]');
      await tile.scrollIntoViewIfNeeded();
      const image = tile.locator('img');
      await expect(image).toHaveAttribute('src', new RegExp('/card-' + String(id).padStart(3, '0') + '-[^/]+\\.webp$'));
      await expect.poll(() => image.evaluate((node: HTMLImageElement) => [node.naturalWidth, node.naturalHeight])).toEqual([448, 448]);
    }
    await scroll.evaluate(node => { node.scrollTop = 0; });
    await dialog.screenshot({ path: info.outputPath(prefix + '-gallery.png') });

    const category = dialog.getByRole('combobox', { name: 'Trang bị', exact: true });
    const search = dialog.getByRole('searchbox', { name: 'Tìm thẻ' });
    for (const position of CARD_POSITIONS) {
      await category.selectOption(position);
      const count = SUPPORT_CARDS.filter(card => card.equipment.kind === position).length;
      await expect(tiles).toHaveCount(count);
      await expect(tiles.locator('[data-category="' + position + '"]')).toHaveCount(count);
      if (position === 'accessory') {
        await expect(tiles.locator('[data-art="illustration"]')).toHaveCount(count);
        for (const tile of await tiles.all()) {
          await tile.scrollIntoViewIfNeeded();
          await expect.poll(() => tile.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(448);
        }
        const illustrated = dialog.locator('[data-card-stt="64"]');
        await illustrated.scrollIntoViewIfNeeded();
        const browseTop = await scroll.evaluate(node => node.scrollTop);
        await illustrated.click();
        await expect(dialog.getByRole('heading', { name: '#64 Kháng phép (Bóng tối)' })).toBeFocused();
        await dialog.getByRole('button', { name: 'Danh sách thẻ' }).click();
        await expect(illustrated).toBeFocused();
        expect(await scroll.evaluate(node => node.scrollTop)).toBe(browseTop);
        await scroll.evaluate(node => { node.scrollTop = 0; });
        await dialog.screenshot({ path: info.outputPath(prefix + '-accessory-gallery.png') });
      }
    }
    await search.fill('#40');
    await expect(dialog.getByRole('status')).toHaveText('Không tìm thấy thẻ phù hợp.');
    await category.selectOption('');
    await search.fill('chan dong');
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAttribute('data-card-stt', '40');

    const entries = [
      [20, 'card-020-yem-phep-lua', 'Yểm phép (Lửa)', 'Vũ khí', 10, .3],
      [21, 'card-021-yem-phep-bang', 'Yểm phép (Băng)', 'Vũ khí', 10, .3],
      [22, 'card-022-yem-phep-dien', 'Yểm phép (Điện)', 'Vũ khí', 10, .3],
      [23, 'card-023-yem-phep-anh-sang', 'Yểm phép (Ánh sáng)', 'Vũ khí', 10, .3],
      [24, 'card-024-yem-phep-bong-toi', 'Yểm phép (Bóng tối)', 'Vũ khí', 10, .3],
      [40, 'card-040-chan-dong', 'Chấn động', 'Vũ khí', 12, .5],
      [41, 'card-041-hap-huyet', 'Hấp huyết', 'Vũ khí', 10, .3],
      [48, 'card-048-khang-phep-lua-giap', 'Kháng phép (Lửa)', 'Giáp', 6, .2],
      [49, 'card-049-khang-phep-bang-giap', 'Kháng phép (Băng)', 'Giáp', 6, .2],
      [50, 'card-050-khang-phep-dien-giap', 'Kháng phép (Điện)', 'Giáp', 6, .2],
      [51, 'card-051-khang-phep-anh-sang-giap', 'Kháng phép (Ánh sáng)', 'Giáp', 6, .2],
      [52, 'card-052-khang-phep-bong-toi-giap', 'Kháng phép (Bóng tối)', 'Giáp', 6, .2],
      [57, 'card-057-tai-tao', 'Tái tạo', 'Giáp', 8, .3],
      [60, 'card-060-khang-phep-lua-phu-kien', 'Kháng phép (Lửa)', 'Phụ kiện', 5, .2, /dây chuyền đá đỏ.*lửa/],
      [61, 'card-061-khang-phep-bang-phu-kien', 'Kháng phép (Băng)', 'Phụ kiện', 5, .2, /dây chuyền.*bông tuyết.*băng xanh/],
      [62, 'card-062-khang-phep-dien-phu-kien', 'Kháng phép (Điện)', 'Phụ kiện', 5, .2, /Nhẫn vàng.*tia điện/],
      [63, 'card-063-khang-phep-anh-sang-phu-kien', 'Kháng phép (Ánh sáng)', 'Phụ kiện', 5, .2, /mặt trời.*ngọc sáng/],
      [64, 'card-064-khang-phep-bong-toi-phu-kien', 'Kháng phép (Bóng tối)', 'Phụ kiện', 5, .2, /trăng khuyết.*đá tím.*bóng tối/],
    ] as const;
    for (const [stt, stem, name, type, gold, cd, alt] of entries) {
      await search.fill('#' + stt);
      const tile = tiles.first();
      const thumbnail = tile.locator('img');
      await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(448);
      expect(Math.round((await tile.locator('.card-art').boundingBox())!.width)).toBe(mobile ? 64 : 96);
      await tile.click();
      await expect(dialog.getByRole('heading', { name: '#' + stt + ' ' + name })).toBeFocused();
      const image = dialog.locator('#card-detail-art img');
      await expect(image).toHaveAttribute('alt', alt ?? /.+/);
      await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalHeight)).toBe(448);
      expect(await image.evaluate((node: HTMLImageElement) => new URL(node.currentSrc).pathname))
        .toMatch(new RegExp('^/laneforge-game/(?:src/assets/cards/|assets/)' + stem + '(?:-[A-Za-z0-9_-]+)?\\.webp$'));
      await expect(dialog.locator('#card-detail-art figcaption')).toHaveText('Minh họa AI · Đã duyệt');
      await expect(dialog.locator('#card-detail-source')).toHaveText(type + ' · Hạng nguồn ' + ([40, 41, 57].includes(stt) ? 'Cực Phẩm' : 'Siêu hiếm'));
      await expect(dialog.locator('#card-detail-gold')).toHaveText('+' + gold + ' Vàng');
      await expect(dialog.locator('#card-detail-cd')).toHaveText('+' + cd + 's');
      await expect(dialog.locator('#card-detail-draft')).toContainText('Nháp hiện tại');
      if (stt === 40) await expect(dialog.locator('#card-detail-eligibility')).toContainText('Morning Star');
      if (stt === 41) await expect(dialog.locator('#card-detail-effect')).toContainText('20% sát thương thực lên HP thân');
      if (stt === 23 || stt === 57) await expect(dialog.locator('#card-detail-effect')).toContainText('HP Regen chung');
      if (stt >= 48 && stt <= 52) await expect(dialog.locator('#card-detail-effect')).toContainText('Giảm 25% sát thương');
      if (type === 'Phụ kiện') {
        await expect(dialog.locator('#card-detail-effect')).toContainText('Giảm 15% sát thương');
        await expect(dialog.locator('#card-detail-eligibility')).toContainText('Có phụ kiện hợp lệ');
      }
      expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await dialog.screenshot({ path: info.outputPath(prefix + '-detail-' + stt + '.png') });
      await dialog.getByRole('button', { name: 'Danh sách thẻ' }).click();
      await expect(tile).toBeFocused();
    }
    await search.fill('#24');
    await tiles.first().click();
    await expect(dialog.locator('#card-detail-effect')).toContainText('Giảm 10% mọi hồi HP');
    await expect(dialog).toContainText('Sốc nhiệt chỉ bật trong fixture kiểm thử');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await page.mouse.click(3, 3);
    await expect(dialog).toBeVisible();
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(cost).toHaveText(initialCost!);
    expect(await workshopState()).toEqual(beforeGallery);
    await expect(picker).toHaveValue('regeneration_57');
    await expect(draft).toContainText('Nháp chưa áp dụng');
    await expect(page.locator('#summon .slot-card')).toBeHidden();
    await page.locator('#card-sockets').screenshot({ path: info.outputPath(prefix + '-sockets.png') });
    await page.locator('#apply-custom').click();
    await expect(page.locator('#summon .slot-card')).toContainText('#40');
    await expect(page.locator('#summon .slot-card')).toContainText('#57');
    await page.locator('#custom-slot').selectOption('1');
    await expect(picker).toHaveValue('');
    await page.locator('#custom-slot').selectOption('0');
    await expect(page.locator('#card-sockets')).toContainText('#57');
    await page.locator('#clear-custom').click();
    await expect(page.locator('#summon .slot-card')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    const urls = [...new Set(artRequests)];
    expect(urls).toHaveLength(ids.length);
    writeFileSync(info.outputPath(prefix + '-art-urls.json'), JSON.stringify(urls, null, 2));
  });

  test('uses the elemental icon when a mapped artwork cannot decode', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/\/card-060-khang-phep-lua-phu-kien(?:-[\w-]+)?\.webp$/, route => route.fulfill({
      status: 200, contentType: 'image/webp', body: 'invalid image',
    }));
    await gotoAnalysis(page);
    await page.locator('#workshop summary').click();
    await page.locator('#open-card-library').click();
    const tile = page.locator('[data-card-stt="60"]');
    await tile.scrollIntoViewIfNeeded();
    await expect(tile.locator('[data-art="fallback"][data-motif="fire"][data-category="accessory"]')).toBeVisible();
    await expect(tile.locator('.card-art-status')).toContainText('Ảnh chưa khả dụng');
    await expect(tile.locator('img')).toHaveCount(0);
    await tile.click();
    await expect(page.locator('#card-detail-art [data-art="fallback"][data-motif="fire"]')).toBeVisible();
    await expect(page.locator('#card-detail-art figcaption')).toContainText('Icon dự phòng');
    await expect(page.locator('#card-detail-effect')).toContainText('thiêu đốt');
    await page.getByRole('dialog').screenshot({ path: info.outputPath('mobile-broken-art-fallback.png') });
  });
});

test.describe('Alignment workshop', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile' : 'desktop'} drafts, applies, pays and replays cards on three equipped items`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
    const card = page.locator('#custom-support-card');
    await activate('#workshop summary');
    await page.locator('#custom-weapon').selectOption('mace');
    await card.selectOption('light_enchant_23');
    await page.locator('#custom-armor').selectOption('heavy_armor');
    await card.selectOption('regeneration_57');
    await page.locator('#custom-accessory').selectOption('vital_charm');
    await card.selectOption('fire_accessory_60');
    const rows = page.locator('#card-sockets');
    await expect(rows.locator('[data-position="weapon"]')).toContainText('1/1 ô');
    await expect(rows.locator('[data-position="armor"]')).toContainText('1/1 ô');
    await expect(rows.locator('[data-position="accessory"]')).toContainText('1/1 ô');
    await expect(page.locator('#support-card-price')).toContainText('+23 Vàng / +0.8s CD');
    await expect(page.locator('#summon .slot-card')).toBeHidden();
    await activate('#apply-custom');
    const player = page.locator('#summon .slot-card'), enemy = page.locator('#bot-slots .slot-card').first();
    for (const id of [23, 57, 60]) {
      await expect(player).toContainText(`#${id}`);
      await expect(enemy).toContainText(`#${id}`);
    }
    const prefix = mobile ? 'mobile' : 'desktop';
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath(`${prefix}-sockets.png`) });
    await activate('#start');
    await activate('#summon');
    await expect(page.locator('#allies')).toHaveText('1');
    await expect(page.locator('#summon')).toHaveAttribute('data-state', 'cooling');
    await expect(page.locator('#battlefield canvas')).toHaveAttribute('data-rig-count', /[1-9]/);
    await expect(page.locator('#battlefield canvas')).toHaveAttribute('data-card-effects', /"element":"light"/, { timeout: 15_000 });
    await page.locator('.battle-panel').screenshot({ path: info.outputPath(`${prefix}-solo-playtest.png`) });
    await activate('#start');
    await expect(player).toContainText('#57');
    await expect(player).toContainText('#60');
    await activate('#setup');
    await page.getByRole('button', { name: /Gỡ #57/ }).click();
    await expect(rows.locator('[data-position="armor"]')).toContainText('0/1 ô');
    await expect(page.locator('#support-card-price')).toContainText('+15 Vàng / +0.5s CD');
    await expect(player).toContainText('#57');
    await activate('#apply-custom');
    await expect(player).not.toContainText('#57');
    await page.reload();
    await expect(page.locator('#summon .slot-card')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test('R4A mode selection locks during play and replay, and returning to Solo restores the baseline trace', () => {
  const battle = new Battle(), solo = new Battle();
  const draft = { ...equipped('axe', true, 'heavy_armor', 'swift_charm'), appearanceId: APPEARANCES[3].id };
  expect(battle.mode).toBe('solo');
  expect(battle.setMode('toString')).toBe(false);
  expect(battle.setMode('raid')).toBe(true);
  expect(battle.setCustomBuild(0, draft)).toBe(true);
  expect(solo.setCustomBuild(0, draft)).toBe(true);
  const applied = battle.getCustomProfile(0);
  battle.start();
  expect(battle.event).toContain(BATTLE_MODES.raid.name);
  expect(battle.setMode('line')).toBe(false);
  expect(battle.summon('friendly', 0)).toBe(true);
  battle.start();
  expect(battle.mode).toBe('raid');
  expect(battle.getCustomProfile(0)).toBe(applied);
  expect(battle.units).toEqual([]);
  battle.prepare();
  expect(battle.mode).toBe('raid');
  expect(battle.setMode('solo')).toBe(true);
  battle.start(); solo.start();
  assert.ok(battle.summon('friendly', 0) && solo.summon('friendly', 0));
  for (let i = 0; i < 500; i++) {
    battle.step(.02); solo.step(.02);
    assert.equal(state(battle), state(solo));
  }
});

test('R4A Bot changes tactics with mode, holds a short reserve and reacts to the actual frontline', () => {
  for (const schedule of [[.02], [.013, .027]]) {
    const board = (mode: BattleMode, own: UnitKind[] = [], foes: UnitKind[] = [], gold = 100,
      ownX = 610, foeX = 560) => {
      const battle = new Battle();
      assert.ok(battle.setMode(mode));
      battle.start();
      battle.gold.enemy = gold;
      const defenders = own.map((kind, i) => legacy(kind, 'enemy', 100 + i, ownX + i * 8));
      const attackers = foes.map((kind, i) => legacy(kind, 'friendly', 200 + i, foeX - i * 12));
      battle.units = [...defenders, ...attackers];
      for (const unit of battle.units) { unit.speed = 0; unit.attackIn = 999; }
      return battle;
    };
    const advance = (battle: Battle, seconds: number) => {
      for (let tick = 0; battle.elapsed < seconds; tick++) battle.step(schedule[tick % schedule.length]);
      return battle.botChoice;
    };
    expect(advance(board('raid'), .75)).toMatchObject({ slot: 0 });
    expect(advance(board('line'), .75)).toMatchObject({ slot: 2 });
    expect(advance(board('command'), .75)).toMatchObject({ slot: 1 });
    const saving = board('line', [], [], 32.25);
    expect(advance(saving, .75)).toBeUndefined();
    expect(advance(saving, 2.25)).toMatchObject({ slot: 2 });
    expect(advance(board('raid', [], [], 32.25), .75)).toMatchObject({ slot: 0 });
    expect(advance(board('line', ['shield'], ['sword']), .75)).toMatchObject({ slot: 1, reason: 'Hỗ trợ sau tuyến trước' });
    expect(advance(board('line', ['shield', 'spear'], ['sword'], 100, 440, 397), .75))
      .toMatchObject({ reason: 'Phản công sau tuyến trước' });
    expect(advance(board('command', ['shield'], ['sword', 'axe', 'gladiator']), .75))
      .toMatchObject({ slot: 4, reason: 'Đánh cụm quân bằng AOE' });
    expect(advance(board('command', ['shield', 'hammer'], ['shield', 'axe', 'gladiator']), .75))
      .toMatchObject({ slot: 1, reason: 'Phá tuyến bền' });
    expect(advance(board('command', [], ['shield']), .75)).toMatchObject({ slot: 1, reason: 'Phá tuyến bền' });
    expect(advance(board('command', [], ['sword'], 17, 610, 739), .75))
      .toMatchObject({ slot: 0, reason: 'Ứng cứu căn cứ' });

    const duplicates = new Battle();
    const duplicate = equipped('short_sword', false, 'light_armor', 'swift_charm');
    assert.ok(duplicates.setMode('command'));
    for (let slot = 0; slot < 5; slot++) assert.ok(duplicates.setCustomBuild(slot, duplicate));
    duplicates.start();
    const cluster: UnitKind[] = ['shield', 'axe', 'gladiator'];
    duplicates.units = cluster.map((kind, i) => legacy(kind, 'friendly', 100 + i, 475 - i * 8));
    for (const unit of duplicates.units) { unit.attackIn = 999; unit.speed = 0; }
    const ordinary = board('command', [], cluster, 100, 610, 475);
    ordinary.units = duplicates.units.map(unit => ({ ...unit }));
    expect(advance(duplicates, .75)).toEqual(advance(ordinary, .75));
    const firstSlot = duplicates.botChoice!.slot;
    expect(advance(duplicates, 1.5)).toEqual(advance(ordinary, 1.5));
    expect(duplicates.botChoice!.slot).not.toBe(firstSlot);
    expect(duplicates.units.filter(unit => unit.side === 'enemy')).toEqual(ordinary.units.filter(unit => unit.side === 'enemy'));
  }
});

test('R4A.1 Commander reserves for a counter during a push and spends immediately under pressure', () => {
  for (const schedule of [[.02], [.013, .027]]) {
    const setup = (pushing: boolean) => {
      const battle = new Battle();
      assert.ok(battle.setMode('command'));
      battle.start();
      battle.gold.enemy = 16.25;
      battle.units = [
        legacy('shield', 'friendly', 100, pushing ? 225 : 700),
        legacy('gladiator', 'enemy', 200, pushing ? 253 : 728),
        legacy('gladiator', 'enemy', 201, pushing ? 310 : 755),
      ];
      for (const unit of battle.units) { unit.speed = 0; unit.attackIn = 999; }
      return battle;
    };
    const pushing = setup(true), defending = setup(false);
    let tick = 0;
    while (pushing.elapsed < .75) {
      const dt = schedule[tick++ % schedule.length];
      pushing.step(dt);
      defending.step(dt);
    }
    expect(pushing.canSummon('enemy', 0)).toBe(true);
    expect(pushing.botChoice).toBeUndefined();
    expect(defending.botChoice).toMatchObject({ slot: 0, reason: 'Ứng cứu căn cứ' });
    while (pushing.elapsed < 4 && !pushing.botChoice) pushing.step(schedule[tick++ % schedule.length]);
    expect(pushing.botChoice).toMatchObject({ slot: 1, reason: 'Phá tuyến bền' });
    expect(pushing.gold.enemy).toBeCloseTo(16.25 + pushing.elapsed * DEMO.goldPerSecond - TEMP_R1D_UNITS.axe.cost, 8);
    expect(pushing.cooldowns.enemy[1]).toBe(TEMP_R1D_UNITS.axe.cooldown);
  }
});

test.describe('R4A.2 Commander bank deadline', () => {
  const schedules = [[.02], [.013, .027]];
  function commander() {
    const battle = new Battle();
    assert.ok(battle.setMode('command'));
    assert.ok(battle.setLoadout(['gladiator', 'axe', 'shield', 'sword', 'hammer']));
    return battle;
  }
  function startAtContact(battle: Battle, gold: number, schedule: number[]) {
    battle.start();
    assert.ok(battle.summon('friendly', 2) && battle.summon('enemy', 2));
    const [foe, screen] = battle.units;
    foe.x = 156; screen.x = 184;
    // Keep the Player Shield durable while the new Bot screen absorbs the clustered hits.
    screen.attackIn = 999;
    battle.gold.enemy = gold;
    battle.cooldowns.enemy[2] = 0;
    let tick = 0, time = 0;
    const decide = () => {
      time += .75;
      while (battle.elapsed + 1e-7 < time) battle.step(schedule[tick++ % schedule.length]);
    };
    return { decide, foe, screen };
  }
  function retarget(battle: Battle, schedule: number[], gold: number, switchBack: boolean) {
    const { decide } = startAtContact(battle, gold, schedule);
    while (!battle.canSummon('enemy', 0) && battle.elapsed < 4) decide();
    assert.ok(battle.canSummon('enemy', 0));
    expect(battle.botChoice).toBeUndefined();
    const start = battle.elapsed;
    decide();
    assert.ok(battle.summon('friendly', 0));
    const recruit = battle.units.at(-1)!;
    decide();
    expect(battle.botChoice).toBeUndefined();
    if (switchBack) {
      // Show the isolated Shield again for one decision, then restore the cluster.
      recruit.x = 124; recruit.speed = 0;
      decide();
      expect(battle.botChoice).toBeUndefined();
      recruit.x = 156; recruit.speed = TEMP_R1D_UNITS.gladiator.speed;
    }
    while (!battle.botChoice && battle.elapsed < start + 6) decide();
    const bought = battle.botChoice!;
    expect(bought).toMatchObject({ slot: 1, reason: 'Phá tuyến bền' });
    expect(bought.at - start).toBeLessThanOrEqual(5);
    expect(battle.gold.enemy).toBeCloseTo(gold + battle.elapsed * DEMO.goldPerSecond - TEMP_R1D_UNITS.axe.cost, 8);
    expect(battle.cooldowns.enemy[1]).toBe(TEMP_R1D_UNITS.axe.cooldown);
    return { start, bought, snapshot: state(battle) };
  }

  test('one deadline survives the live Axe-to-Hammer repro and repeated target changes', () => {
    for (const schedule of schedules) {
      const battle = commander();
      const before = retarget(battle, schedule, 16.25, false);
      expect(retarget(battle, schedule, 16.25, false)).toEqual(before);
      retarget(battle, schedule, 16.25, true);
    }
  });

  test('R3B applying and removing Chấn động preserves the deadline after retargeting', () => {
    for (const schedule of schedules) {
      const battle = commander();
      const plain = retarget(battle, schedule, 16.25, true);
      for (const { weapon } of shockwaveCases) {
        battle.prepare(); assert.ok(battle.setCustomBuild(3, withShockwave(build(weapon))));
        const equipped = retarget(battle, schedule, 16.25, true);
        expect([equipped.start, equipped.bought]).toEqual([plain.start, plain.bought]);
        battle.prepare(); assert.ok(battle.clearCustomBuild(3));
        expect(retarget(battle, schedule, 16.25, true)).toEqual(plain);
      }
    }
  });

  test('pressure overrides an active reserve and replay starts an independent reserve', () => {
    for (const schedule of schedules) {
      const battle = commander();
      const { decide, foe, screen } = startAtContact(battle, 16.25, schedule);
      decide();
      expect(battle.botChoice).toBeUndefined();
      foe.x = 700; screen.x = 728;
      decide();
      expect(battle.botChoice).toMatchObject({ slot: 0, reason: 'Ứng cứu căn cứ' });

      const interrupted = startAtContact(battle, 16.25, schedule);
      interrupted.decide();
      expect(battle.botChoice).toBeUndefined();
      const fresh = retarget(commander(), schedule, 8.8, false);
      expect(retarget(battle, schedule, 8.8, false)).toEqual(fresh);
      battle.prepare();
      expect(battle.setMode('solo') && battle.setMode('command')).toBe(true);
      expect(retarget(battle, schedule, 8.8, false)).toEqual(fresh);
    }
  });

  test('unaffordable decisions do not start a reserve and cooldown can block a purchase past the deadline', () => {
    for (const schedule of schedules) {
      const battle = commander();
      const { decide } = startAtContact(battle, 5.05, schedule);
      for (let i = 0; i < 3; i++) {
        decide();
        expect(battle.loadout.some((_, slot) => battle.canSummon('enemy', slot))).toBe(false);
        expect(battle.botChoice).toBeUndefined();
      }
      decide();
      expect(battle.canSummon('enemy', 0)).toBe(true);
      expect(battle.botChoice).toBeUndefined();
      const started = battle.elapsed;
      battle.cooldowns.enemy.fill(20);
      while (battle.elapsed < started + 5) decide();
      expect(battle.botChoice).toBeUndefined();
      assert.ok(battle.summon('friendly', 0));
      battle.units.at(-1)!.x = 156;
      battle.cooldowns.enemy.fill(0);
      decide();
      expect(battle.botChoice).toMatchObject({ slot: 1 });
    }
  });
});

test('R4B Solo mirror keeps paid equipment, cooldown and shield break for both sides', () => {
  const battle = new Battle();
  expect(battle.mode).toBe('solo');
  const input = { ...equipped('axe', true, 'heavy_armor', 'swift_charm'), appearanceId: APPEARANCES[2].id };
  const profile = compileBuild(input);
  assert.ok(battle.setCustomBuild(0, input));
  battle.start();
  for (const side of ['friendly', 'enemy'] as const) {
    assert.ok(battle.summon(side, 0));
    assert.equal(battle.gold[side], 100 - profile.cost);
    assert.equal(battle.cooldowns[side][0], profile.cooldown);
    assert.equal(battle.summon(side, 0), false);
  }
  const [left, right] = battle.units;
  left.x = 466; right.x = 494;
  for (const unit of battle.units) expect(unit).toMatchObject({ profile, shieldHp: 30, hp: 92, speed: 81, damage: 26 });
  battle.cooldowns.enemy.fill(9999);
  while (battle.elapsed < 3) battle.step(.02);
  for (const unit of [left, right]) expect(unit).toMatchObject({ profile, shieldHp: 0, hp: 74, speed: 89, damage: 26 });
  expect(battle.getCustomProfile(0)).toMatchObject({ hp: 92, shieldHp: 30, speed: 81, gripMode: 'one_hand' });
  expect(Object.isFrozen(battle.getCustomProfile(0))).toBe(true);
});

const challengeSlots = {
  raid: ['gladiator', 'custom:short_sword:0', 'sword', 'custom:sabre:0', 'custom:axe:0'],
  line: ['sword', 'custom:spear:0', 'shield', 'custom:falchion:30', 'hammer'],
  command: ['gladiator', 'axe', 'custom:short_sword:30', 'custom:spear:0', 'custom:war_hammer:0'],
} as const;

test('R4B fixed decks survive Player edits and replay; all 15 slots charge and spawn their own profiles', () => {
  const battle = new Battle();
  const slots = [0, 1, 2, 3, 4];
  const modes = ['raid', 'line', 'command'] as const;
  const botDeck = () => slots.map(slot => battle.getSideSlotProfile('enemy', slot));
  const decks = modes.map(mode => {
    expect(battle.setMode(mode)).toBe(true);
    return botDeck();
  });
  for (const slot of slots) expect(battle.setCustomBuild(slot, equipped('longsword', false, 'heavy_armor', 'swift_charm'))).toBe(true);
  expect(battle.clearCustomBuild(2)).toBe(true);
  expect(battle.setLoadout(['shield', 'hammer', 'axe', 'gladiator', 'spear'])).toBe(true);
  const players = slots.map(slot => battle.getSlotProfile(slot));
  for (const [index, mode] of modes.entries()) {
    expect(battle.setMode(mode)).toBe(true);
    for (const slot of slots) {
      const kind = battle.getSideSlotKind('enemy', slot);
      const custom = battle.getSideCustomProfile('enemy', slot);
      expect(custom ? `custom:${custom.weaponId}:${custom.shieldHp}` : kind).toBe(challengeSlots[mode][slot]);
      expect(battle.getSideSlotProfile('enemy', slot)).toBe(decks[index][slot]);
      if (custom) {
        expect(Object.isFrozen(custom) && Object.isFrozen(custom.build.equipment)).toBe(true);
        expect(compileBuild(custom.build)).toEqual(custom);
      }
      battle.start();
      expect(battle.setMode('solo')).toBe(false);
      expect(battle.getSideSlotProfile('enemy', slot)).toBe(decks[index][slot]);
      expect(battle.getSideSlotProfile('friendly', slot)).toBe(players[slot]);
      for (const side of ['friendly', 'enemy'] as const) {
        const profile = battle.getSideSlotProfile(side, slot);
        const applied = battle.getSideCustomProfile(side, slot);
        battle.gold[side] = profile.cost - 1;
        expect(battle.summon(side, slot)).toBe(false);
        expect(battle.gold[side]).toBe(profile.cost - 1);
        battle.gold[side] = 100;
        expect(battle.summon(side, slot)).toBe(true);
        expect(battle.gold[side]).toBe(100 - profile.cost);
        expect(battle.cooldowns[side][slot]).toBe(profile.cooldown);
        expect(battle.summon(side, slot)).toBe(false);
        const unit = battle.units.at(-1)!;
        expect(unit).toMatchObject({ side, kind: applied ? 'sword' : battle.getSideSlotKind(side, slot),
          hp: profile.hp, damage: profile.damage, speed: profile.speed,
          attackInterval: profile.attackInterval, attackRange: profile.attackRange });
        expect(unit.profile).toBe(applied);
        expect(unit.sourceSlot).toBe(applied ? slot : undefined);
        expect(unit.shieldHp).toBe(applied?.shieldHp);
      }
      expect([battle.playerHp, battle.enemyHp]).toEqual([240, 240]);
    }
    battle.prepare();
    expect(botDeck()).toEqual(decks[index]);
  }
  expect(battle.setMode('solo')).toBe(true);
  for (const slot of slots) {
    expect(battle.getSideSlotProfile('enemy', slot)).toBe(players[slot]);
    expect(battle.clearCustomBuild(slot)).toBe(true);
    expect(battle.getSideSlotProfile('enemy', slot)).toBe(TEMP_R1D_UNITS[battle.loadout[slot]]);
  }
});

test('R4A scripted comparison reuses legal side-specific purchases and is repeatable under fixed and uneven steps', async ({}, info) => {
  class AuditedBattle extends Battle {
    purchases: { side: Side; slot: number; cost: number; reason?: string }[] = [];
    override summon(side: Side, slot: number): boolean {
      const permitted = this.canSummon(side, slot), gold = this.gold[side];
      const bought = super.summon(side, slot);
      assert.equal(bought, permitted);
      if (bought) {
        const profile = this.getSideSlotProfile(side, slot);
        const custom = this.getSideCustomProfile(side, slot);
        const unit = this.units.at(-1)!;
        assert.equal(this.gold[side], gold - profile.cost);
        assert.equal(this.cooldowns[side][slot], profile.cooldown);
        assert.equal(unit.side, side);
        assert.equal(unit.x, side === 'friendly' ? DEMO.playerBaseX + DEMO.spawnOffset : DEMO.enemyBaseX - DEMO.spawnOffset);
        assert.deepEqual([unit.hp, unit.damage, unit.speed, unit.shieldHp ?? 0],
          [profile.hp, profile.damage, profile.speed, custom?.shieldHp ?? 0]);
        assert.equal(unit.profile, custom);
        this.purchases.push({ side, slot, cost: profile.cost });
      }
      return bought;
    }
  }
  function play(mode: BattleMode, mixed: boolean, schedule: number[]) {
    const battle = new AuditedBattle();
    assert.ok(battle.setMode(mode));
    if (mixed) {
      assert.ok(battle.setCustomBuild(0, equipped('axe', true, 'heavy_armor', 'swift_charm')));
      assert.ok(battle.setCustomBuild(1, equipped('war_hammer', false, null, 'vital_charm')));
      assert.ok(battle.setCustomBuild(4, equipped('spear', false, 'chain_armor', 'whetstone')));
    } else assert.ok(battle.setLoadout(['sword', 'axe', 'shield', 'gladiator', 'hammer']));
    const deck = JSON.stringify(effectiveDeck(battle));
    battle.start();
    assert.deepEqual([battle.gold.friendly, battle.gold.enemy, battle.playerHp, battle.enemyHp], [100, 100, 240, 240]);
    const order = mixed ? [0, 3, 4, 1, 2, 3] : [2, 3, 1, 0, 4];
    const hash = createHash('sha256');
    let cursor = 0, nextBuy = 0, firstPressure: number | null = null;
    let botFront: number = DEMO.enemyBaseX;
    for (let tick = 0; battle.elapsed < 90 && battle.phase === 'running'; tick++) {
      if (battle.elapsed + 1e-7 >= nextBuy) {
        if (battle.summon('friendly', order[cursor % order.length])) cursor++;
        nextBuy += .4;
      }
      const dt = schedule[tick % schedule.length];
      const prior = { ...battle.gold }, purchaseCount = battle.purchases.length;
      battle.step(dt);
      const newPurchases = battle.purchases.slice(purchaseCount);
      if (newPurchases.length) {
        assert.equal(newPurchases.length, 1);
        assert.equal(newPurchases[0].side, 'enemy');
        assert.equal(newPurchases[0].slot, battle.botChoice?.slot);
        newPurchases[0].reason = battle.botChoice?.reason;
      }
      for (const side of ['friendly', 'enemy'] as const) {
        const cost = side === 'enemy' ? newPurchases[0]?.cost ?? 0 : 0;
        assert.ok(Math.abs(battle.gold[side] - (Math.min(125, prior[side] + 5 * dt) - cost)) < 1e-7);
        assert.ok(battle.gold[side] >= 0 && battle.gold[side] <= 125 && battle.cooldowns[side].every(Number.isFinite));
      }
      for (const unit of battle.units) {
        assert.ok(Number.isFinite(unit.hp + unit.x + unit.speed + unit.attackIn + (unit.shieldHp ?? 0)));
        if (unit.side === 'enemy') botFront = Math.min(botFront, unit.x);
      }
      if (battle.playerHp < 240) firstPressure ??= +battle.elapsed.toFixed(2);
      hash.update(JSON.stringify([battle.phase, battle.gold, battle.cooldowns, battle.playerHp, battle.enemyHp, battle.botChoice,
        battle.units.map(unit => [unit.id, unit.x, unit.hp, unit.shieldHp, unit.attackIn, unit.engaged])]));
    }
    assert.equal(JSON.stringify(effectiveDeck(battle)), deck);
    const purchases = battle.purchases.filter(purchase => purchase.side === 'enemy');
    assert.ok(purchases.length > 1 && cursor > 1);
    return { mode, deck: mixed ? 'mixed' : 'preset', phase: battle.phase, elapsed: +battle.elapsed.toFixed(2),
      bases: [battle.playerHp, battle.enemyHp], firstPressure, botFront: +botFront.toFixed(2), purchases: purchases.length,
      spent: purchases.reduce((gold, purchase) => gold + purchase.cost, 0),
      playerSpent: battle.purchases.filter(purchase => purchase.side === 'friendly').reduce((gold, purchase) => gold + purchase.cost, 0),
      choices: purchases.slice(0, 5).map(purchase => ({ slot: purchase.slot, reason: purchase.reason })),
      digest: hash.digest('hex') };
  }
  const readings = [];
  for (const schedule of [[.02], [.013, .027]]) for (const mixed of [false, true]) {
    for (const mode of Object.keys(BATTLE_MODES) as BattleMode[]) {
      const result = play(mode, mixed, schedule);
      assert.deepEqual(play(mode, mixed, schedule), result);
      readings.push({ schedule, ...result });
    }
  }
  await info.attach('r4a-scripted-comparison', { body: JSON.stringify(readings, null, 2), contentType: 'application/json' });
});

test.describe('R4B browser', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop'} challenge roster, combat, replay and setup`, async ({ page }, info) => {
    const errors = observe(page);
    await page.addInitScript(() => {
      localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":2}');
      localStorage.setItem('laneforge.ui-mode', 'dev');
    });
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    if (!mobile) await page.clock.install();
    await gotoAnalysis(page);
    const mode = page.locator('#battle-mode'), status = page.locator('#battle-status');
    const botSlots = page.locator('#bot-slots .slot');
    const playerFirst = page.locator('#player-slots .slot').first();
    const activate = (id: string) => mobile ? page.locator(id).tap() : page.locator(id).press('Enter');
    await expect(mode).toHaveValue('solo');
    await expect(mode.locator('option')).toHaveCount(5);
    await expect(page.locator('#mode-loadout')).toContainText('Solo dùng cùng năm slot');
    await expect(botSlots).toHaveCount(5);
    for (const value of ['line', 'command', 'raid'] as const) {
      await mode.selectOption(value);
      await expect(status).toContainText(BATTLE_MODES[value].name);
      await expect(page.locator('#mode-description')).toHaveText(BATTLE_MODES[value].description);
      await expect(page.locator('#mode-loadout')).toContainText('Mỗi ải PvE có năm slot Bot riêng.');
      await expect(page.locator('#bot-title')).toContainText(BATTLE_MODES[value].name);
      expect(await botSlots.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.unitType))).toEqual(challengeSlots[value]);
    }
    await activate('#workshop summary');
    await page.locator('#custom-appearance').selectOption('actor_2_1');
    await page.locator('#custom-armor').selectOption('heavy_armor');
    await page.locator('#custom-accessory').selectOption('swift_charm');
    await page.locator('#custom-offhand').selectOption('shield');
    await activate('#apply-custom');
    await expect(playerFirst).toHaveAttribute('data-unit-type', 'custom:axe:30');
    await expect(page.locator('#custom-status')).toContainText('chỉ áp dụng cho Player');
    await page.locator('#custom-accessory').selectOption('vital_charm'); // Unapplied draft.
    await expect(botSlots.nth(1).locator('.slot-note')).toContainText('Custom');
    await expect(botSlots.nth(1).locator('.slot-note')).toContainText('Swift Charm');
    await expect(botSlots.first().locator('.slot-note')).toContainText('Preset');
    expect(await botSlots.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.unitType))).toEqual(challengeSlots.raid);
    await activate('#workshop summary');
    await page.locator('.bot-deployment').screenshot({ path: info.outputPath('prepare.png') });
    await activate('#start');
    await expect(status).toHaveAttribute('data-phase', 'running');
    await expect(mode).toBeDisabled();
    await expect(status).toContainText('Đột Kích');
    await expect(page.locator('#bot-choice')).toContainText('Bot: Kiếm Giác Đấu');
    await activate('#summon');
    const canvas = page.locator('#battlefield canvas');
    await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => JSON.parse(node.dataset.rigs ?? '[]'))).toContainEqual(
      expect.objectContaining({ weaponId: 'axe', facing: 'right', shield: true, appearanceId: 'actor_2_1', armor: 'heavy_armor', accessory: 'swift_charm' }),
    );
    await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => {
      const rigs: RigReading[] = JSON.parse(node.dataset.rigs ?? '[]');
      const labels: { side: Side; members: number[] }[] = JSON.parse(node.dataset.labels ?? '[]');
      const onScreen = (rig: RigReading, side: Side) => labels.some(label => label.side === side && label.members.includes(rig.id));
      return {
        fighting: Number(document.querySelector('#hits')?.textContent) > 0,
        player: rigs.some(rig => onScreen(rig, 'friendly') && rig.facing === 'right' && rig.weaponId === 'axe'
          && rig.appearanceId === 'actor_2_1' && rig.armor === 'heavy_armor' && rig.accessory === 'swift_charm'),
        bot: rigs.some(rig => onScreen(rig, 'enemy') && rig.facing === 'left' && rig.armor === 'light_armor'
          && ((rig.weaponId === 'sabre' && rig.appearanceId === 'actor_3_6' && rig.accessory === 'whetstone')
            || (rig.weaponId === 'short_sword' && rig.appearanceId === 'actor_2_7' && rig.accessory === 'swift_charm'))),
      };

    }), { timeout: 10_000 }).toEqual({ fighting: true, player: true, bot: true });
    await page.locator('.battle-panel').screenshot({ path: info.outputPath('combat.png') });
    if (!mobile) {
      await page.clock.runFor(25_000);
      await expect(status).toHaveAttribute('data-phase', 'lost');
      await expect(status).toContainText('Đột Kích');
      await expect(status).toContainText('Thua');
    }
    await activate('#start');
    await expect(status).toHaveAttribute('data-phase', 'running');
    await expect(mode).toHaveValue('raid');
    expect(await botSlots.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.unitType))).toEqual(challengeSlots.raid);
    await activate('#setup');
    await expect(mode).toBeEnabled();
    await expect(page.locator('#custom-accessory')).toHaveValue('swift_charm');
    await mode.selectOption('solo');
    await expect(status).toHaveText('Sẵn sàng — bấm Bắt đầu');
    await expect(botSlots.first()).toHaveAttribute('data-unit-type', 'custom:axe:30');
    await expect(botSlots.first().locator('.slot-note')).toContainText('Swift Charm');
    await expect(page.locator('#mode-loadout')).toContainText('Solo dùng cùng năm slot');
    expect(await mode.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test('R3-18 seeded PvE picks legal stage variants, preserves replay and rejects a full mirror', () => {
  const hash = (b: Battle) => createHash('sha256').update(JSON.stringify(b.challengeRoster)).digest('hex');
  for (const mode of ['raid', 'line', 'command'] as const) {
    const hashes = new Set<string>();
    const signatures = new Set<string>();
    for (const seed of [0, 1, 2, 3]) {
      const b = new Battle();
      expect(b.setMode(mode)).toBe(true);
      b.start(seed);
      const roster = b.challengeRoster!;
      expect(Object.isFrozen(roster.slots)).toBe(true);
      expect(roster).toMatchObject({ mode, seed, variant: seed });
      const signature = JSON.stringify(roster.slots);
      hashes.add(hash(b));
      signatures.add(signature);
      expect(roster.slots).toHaveLength(5);
      expect(roster.slots.filter(slot => slot.custom).length).toBeGreaterThan(0);
      expect(roster.slots.filter(slot => !slot.custom).length).toBeGreaterThan(0);
      expect(roster.slots.some(slot => profileCards(slot.custom).length > 0)).toBe(seed !== 0);
      for (const [slot, { custom, kind }] of roster.slots.entries()) {
        const expected = custom ? compileBuild(custom.build) : TEMP_R1D_UNITS[kind];
        expect(b.getSideSlotProfile('enemy', slot)).toEqual(expected);
        if (custom) expect(validateBuild(custom.build).valid).toBe(true);
        expect(expected.cost).toBeLessThanOrEqual(DEMO.maxGold);
        expect(b.gold.enemy).toBe(DEMO.initialGold);
        expect(b.summon('enemy', slot)).toBe(true);
        expect(b.gold.enemy).toBe(DEMO.initialGold - expected.cost);
        expect(b.cooldowns.enemy[slot]).toBe(expected.cooldown);
        expect(b.units[0].profile).toBe(custom);
        b.start(seed + 1); // A seed supplied during Replay cannot replace the active roster.
        expect(b.challengeRoster).toBe(roster);
      }
      const second = new Battle();
      second.setMode(mode);
      second.start(seed);
      expect(second.challengeRoster).toEqual(roster);
      b.prepare();
      b.start(seed + 1);
      expect(b.challengeRoster?.seed).toBe(seed + 1);
    }
    expect(hashes.size).toBe(4);
    expect(signatures.size).toBe(4);

    const candidate = new Battle();
    candidate.setMode(mode);
    candidate.start(3);
    const original = candidate.challengeRoster!.slots;
    const unused = UNIT_KINDS.filter(kind => !original.some(slot => !slot.custom && slot.kind === kind));
    const changed = new Battle();
    changed.setMode(mode);
    expect(changed.setLoadout(original.map(slot => slot.custom ? unused.shift()! : slot.kind))).toBe(true);
    for (const [slot, { custom }] of original.entries()) if (custom) expect(changed.setCustomBuild(slot, custom.build)).toBe(true);
    changed.start(3);
    expect(changed.challengeRoster).toMatchObject({ seed: 3, variant: 0 });
  }
});

test('R3-18 Solo mirrors all five full builds with independent summons and no PvE seed', () => {
  const b = new Battle();
  for (const [slot, [weapon, card]] of ([
    ['mace', 'dark_enchant_24'], ['club', 'fire_enchant_20'], ['arming_sword', 'electric_enchant_22'],
    ['morning_star', 'shockwave_40'], ['mace', 'lifesteal_41'],
  ] as const).entries()) {
    expect(b.setCustomBuild(slot, { ...equipped(weapon, true, 'chain_armor', 'vital_charm'),
      cardSockets: { weapon: [card], armor: ['regeneration_57'], accessory: ['ice_accessory_61'] } })).toBe(true);
  }
  for (const seed of [0, 3, 99]) {
    b.start(seed);
    expect(b.challengeRoster).toBeUndefined();
    for (let slot = 0; slot < 5; slot++) {
      expect(b.getSideSlotKind('enemy', slot)).toBe(b.getSideSlotKind('friendly', slot));
      expect(b.getSideSlotProfile('enemy', slot)).toBe(b.getSideSlotProfile('friendly', slot));
    }
    expect(b.summon('friendly', 1)).toBe(true);
    expect(b.summon('enemy', 3)).toBe(true);
    expect(b.units.map(unit => unit.sourceSlot)).toEqual([1, 3]);
    expect(b.cooldowns.friendly[3]).toBe(0);
    expect(b.cooldowns.enemy[1]).toBe(0);
  }
});

test('R3-18 seeded PvE replays the same combat, including card cues, on both step schedules', () => {
  for (const mode of ['raid', 'line', 'command'] as const) for (const schedule of r3Schedules) {
    const b = new Battle();
    b.setMode(mode);
    const run = (seed?: number) => {
      b.start(seed);
      const digest = createHash('sha256').update(JSON.stringify(b.challengeRoster));
      for (let frame = 0; b.phase === 'running' && b.elapsed < 45; frame++) {
        if (frame % 20 === 0) for (const slot of [0, 2, 4, 1, 3]) if (b.summon('friendly', slot)) break;
        b.step(schedule[frame % schedule.length]);
        digest.update(JSON.stringify([b, b.cardEffects.events]));
      }
      return digest.digest('hex');
    };
    expect(run(3)).toBe(run());
  }
});

test.describe('Batch 01 #67 browser', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(mobile ? 'mobile' : 'desktop', async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).click();
    const switchMode = async (mode: 'dev' | 'player') => {
      await activate('#open-settings');
      await page.locator(`input[name="ui-mode"][value="${mode}"]`).check();
      await activate('#close-settings');
      await expect(page.locator('body')).toHaveAttribute('data-ui-mode', mode);
    };
    await activate('#workshop summary');
    for (const index of [1, 2, 3, 4]) {
      await page.locator('#custom-slot').selectOption(String(index));
      await page.locator('#custom-weapon').selectOption('club');
      await page.locator('#custom-support-card').selectOption('fire_enchant_20');
      await activate('#apply-custom');
    }
    await page.locator('#custom-slot').selectOption('0');
    await switchMode('player');
    await page.getByRole('tab', { name: 'Xưởng', exact: true }).click();
    const equippedChoice = async (position: string, value: string) => {
      await activate(`[data-equipment="${position}"]`);
      await activate(`#equipment-choices [data-choice="${value}"]`);
    };
    await equippedChoice('weapon', 'mace');
    await equippedChoice('armor', 'heavy_armor');
    await equippedChoice('offhand', 'shield');
    await equippedChoice('accessory', 'whetstone');
    await activate('[data-inventory="cards"]');
    const tile = page.locator('#inline-cards [data-card-stt="67"]');
    await expect(tile).toBeDisabled();
    await equippedChoice('accessory', 'vital_charm');
    await activate('[data-inventory="cards"]');
    await activate('#inline-cards [data-card-stt="48"]');
    const detail = page.getByRole('button', { name: 'Chi tiết #67 Kháng ma thuật' });
    await detail.click();
    const library = page.locator('#card-library');
    await expect(library.locator('#card-detail-art [data-art="illustration"] img')).toHaveAttribute('src', /\/card-067-khang-ma-thuat(?:-[\w-]+)?\.webp$/);
    await expect(library.locator('#card-detail-eligibility')).toContainText('Vital Charm, Swift Charm');
    await expect(library.locator('#card-detail-play-effect')).toContainText('25% thành 31,25%');
    await expect(library.locator('#card-detail-gold')).toHaveText('+4 Vàng');
    await expect(library.locator('#card-detail-cd')).toHaveText('+0.2s');
    await library.screenshot({ path: info.outputPath('library-67.png') });
    await activate('#close-card-library');
    await activate('#inline-cards [data-card-stt="67"]');
    const slot = page.locator('#summon');
    await expect(slot).not.toContainText('#67');
    await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    await activate('#apply-custom');
    await expect(slot.locator('.slot-card')).toContainText('#67 Kháng ma thuật');
    await expect(slot.locator('.slot-price')).toHaveText('65 Vàng · 3s CD');
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('workshop-67.png') });
    await activate('#go-battle');
    await activate('#play-start');
    await activate('#summon');
    const canvas = page.locator('#battlefield canvas');
    const hit = await page.waitForFunction(() => {
      const element = document.querySelector<HTMLCanvasElement>('#battlefield canvas')!;
      const effect = JSON.parse(element.dataset.cardEffects ?? '[]').find((cue: CardEffect) =>
        cue.kind === 'resistance' && cue.element === 'fire' && cue.side === 'friendly' && cue.amount === .94);
      if (effect) Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      return effect;
    }, undefined, { timeout: 18_000 });
    await canvas.screenshot({ path: info.outputPath('combat-67.png') });
    writeFileSync(info.outputPath('effect-67.json'), JSON.stringify(await hit.jsonValue(), null, 2) + '\n');
    await switchMode('dev');
    await expect(page.locator('#bot-slots .slot-card').first()).toContainText('#67');
    await switchMode('player');
    await expect(slot.locator('.slot-card')).toContainText('#67');
    await activate('#play-replay');
    await expect(page.locator('#gold')).toHaveText('100');
    await expect(slot.locator('.slot-price')).toHaveText('65 Vàng · 3s CD');
    expect(errors).toEqual([]);
  });
});

test.describe('Full72 E inline Core browser', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) test(`${width}x${height}`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize({ width, height });
    await page.goto('./');
    const use = (selector: string) => width < 1000 ? page.locator(selector).tap() : page.locator(selector).click();
    await use('#go-workshop');
    await use('[data-equipment="weapon"]');
    await use('#equipment-choices [data-choice="short_sword"]');
    await use('[data-inventory="cards"]');
    const list = page.locator('#inline-cards');
    await list.getByRole('combobox', { name: 'Trang bị' }).selectOption('core');
    await expect(list.locator('[data-card-stt]')).toHaveCount(19);
    await use('#inline-cards [data-card-stt="9"]');
    const socket = page.locator('[data-position="core"]');
    await expect(socket).toContainText('#9 Kiếm sư');
    await socket.getByRole('combobox').selectOption('Siêu hiếm');
    await expect(socket).toContainText('1/2 ô');
    await page.locator('#inline-cards').screenshot({ path: info.outputPath('library.png') });
    await list.getByRole('combobox', { name: 'Trang bị' }).selectOption('weapon');
    await use('#inline-cards [data-card-stt="25"]');
    await expect(page.locator('#summon .slot-card')).not.toContainText('#9');
    await use('#apply-custom');
    await expect(page.locator('#summon .slot-card')).toContainText('#9 Kiếm sư');
    await expect(page.locator('#summon .slot-price')).toHaveText('36 Vàng · 2.45s CD');
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('workshop.png') });
    await use('#go-battle');
    await use('#play-start');
    await use('#summon');
    const canvas = page.locator('#battlefield canvas');
    await page.waitForFunction(() => {
      const events = document.querySelector<HTMLCanvasElement>('#battlefield canvas')?.dataset.cardEffects ?? '';
      return events.includes('Độc −');
    });
    await canvas.screenshot({ path: info.outputPath('combat.png') });
    await use('#play-replay');
    await expect(page.locator('#gold')).toHaveText('100');
    await expect(page.locator('#summon .slot-card')).toContainText('#25 Tẩm độc');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('R3.1B mage workshop in Player and Analysis', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) test(`${width}x${height}`, async ({ page }, info) => {
    const errors = observe(page);
    const weapon = width === 390 || width === 667 ? 'spellbook' : 'scepter';
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":2}'));
    await page.goto('./');
    const use = (selector: string) => width < 1000 ? page.locator(selector).tap() : page.locator(selector).click();
    const weaponPicker = async (id: string) => {
      await use('[data-equipment="weapon"]');
      await use(`#equipment-choices [data-choice="${id}"]`);
    };
    await use('#go-workshop');
    await weaponPicker(weapon);
    await expect(page.locator('#visual-behavior')).toContainText('Phép vô hệ nếu không gắn Yểm phép');
    if (weapon === 'scepter') await expect(page.locator('#visual-behavior')).toContainText('tối đa 3 địch phụ');
    await use('[data-inventory="cards"]');
    const list = page.locator('#inline-cards');
    const filter = list.getByRole('combobox', { name: 'Trang bị' });
    await filter.selectOption('core');
    await list.getByRole('button', { name: /^Chi tiết #19 / }).click();
    await expect(page.locator('#card-detail-play-effect')).toContainText('hai Yểm phép khác hệ');
    await expect(page.locator('#card-detail-play-effect')).toContainText('Ba hệ');
    await use('#close-card-library');
    await filter.selectOption('weapon');
    await use('#inline-cards [data-card-stt="20"]');
    await expect(page.locator('[data-position="weapon"]')).toContainText('#20');
    await weaponPicker('javelin');
    await expect(page.locator('#draft-status')).toContainText('Đã bỏ Yểm phép');
    await weaponPicker(weapon);
    await use('[data-inventory="cards"]');
    await filter.selectOption('weapon');
    await use('#inline-cards [data-card-stt="20"]');
    const applied = page.locator('#summon .slot-card');
    await expect(applied).toBeHidden();
    await use('#apply-custom');
    await expect(applied).toContainText('#20');
    await page.locator('.equipment-editor').screenshot({ path: info.outputPath('mage-build.png') });
    await use('#go-battle');
    await use('#play-start');
    await expect(page.locator('#bot-slots .slot-card').first()).toHaveText(await applied.innerText());
    await use('#summon');
    await page.waitForFunction(() => JSON.parse(document.querySelector<HTMLCanvasElement>('#battlefield canvas')
      ?.dataset.cardEffects ?? '[]').some((event: CardEffect) => event.kind === 'elemental-hit'
        && event.element === 'fire' && event.side === 'enemy'), undefined, { timeout: 15_000 });
    await page.locator('#battlefield canvas').screenshot({ path: info.outputPath('mage-combat.png') });
    await use('#play-replay');
    await expect(applied).toContainText('#20');
    for (const mode of width === 1440 ? ['raid', 'line', 'command'] : ['raid']) {
      await use('#play-prepare');
      await use(`#play-stage-list [data-stage="${mode}"]`);
      await use('#tab-battle');
      await use('#play-start');
      await expect(page.locator('#battle-status')).toHaveAttribute('data-mode', mode);
      const roster = page.locator('#bot-roster-info');
      const seed = await roster.textContent();
      expect(seed).toMatch(/Seed \d+/);
      await use('#summon');
      await expect(page.locator('#summon')).toHaveAttribute('data-state', 'cooling');
      await use('#play-replay');
      await expect(roster).toHaveText(seed!);
    }
    await use('#play-prepare');
    await use('#open-settings');
    await page.locator('input[name="ui-mode"][value="dev"]').check();
    await use('#close-settings');
    const panel = page.locator('#workshop');
    if (!(await panel.evaluate(node => (node as HTMLDetailsElement).open))) await use('#workshop summary');
    const select = page.locator('#custom-weapon');
    await select.selectOption(weapon === 'scepter' ? 'spellbook' : 'scepter');
    await page.locator('#custom-support-card').selectOption('ice_enchant_21');
    await expect(page.locator('[data-position="weapon"]')).toContainText('#21');
    await expect(applied).toContainText('#20');
    await use('#apply-custom');
    await expect(applied).toContainText('#21');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe('R3-18 Player and Dev views', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile' : 'desktop'} keeps workshop and live combat through both views`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const errors = observe(page);
    const size = mobile ? 'mobile' : 'desktop';
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await page.addInitScript(() => {
      localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":2}');
      const random = crypto.getRandomValues.bind(crypto);
      let seed = 0;
      crypto.getRandomValues = values => {
        if (values instanceof Uint32Array && values.length === 1) {
          values[0] = ++seed;
          return values;
        }
        return random(values);
      };
    });
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.goto('./');
    const body = page.locator('body');
    const settings = page.getByRole('dialog', { name: 'Cài đặt' });
    const openSettings = page.getByRole('button', { name: 'Cài đặt', exact: true });
    const activate = (target: ReturnType<Page['locator']>) => mobile ? target.tap() : target.click();
    const nav = page.getByRole('tablist', { name: 'Khu vực chơi' });
    const tab = (name: string) => nav.getByRole('tab', { name, exact: true });
    const switchTo = async (mode: 'player' | 'dev') => {
      await activate(openSettings);
      await expect(settings).toBeVisible();
      if (mode === 'dev') await settings.screenshot({ path: info.outputPath(`${size}-settings.png`) });
      const choice = settings.getByRole('radio', { name: mode === 'dev' ? /Phân tích/ : /Chơi/ });
      await activate(choice);
      await expect(choice).toBeChecked();
      await expect(body).toHaveAttribute('data-ui-mode', mode);
      if (mobile) await activate(settings.getByRole('button', { name: 'Đóng' }));
      else await page.keyboard.press('Escape');
      await expect(openSettings).toBeFocused();
      await expect(settings).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    };
    await expect(body).toHaveAttribute('data-ui-mode', 'player');
    await expect(page.locator('.bot-deployment')).toBeHidden();
    await expect(tab('Chuẩn bị')).toHaveAttribute('aria-selected', 'true');
    if (!mobile) {
      await tab('Chuẩn bị').press('End');
      await expect(tab('Chiến đấu')).toBeFocused();
      await expect(tab('Chiến đấu')).toHaveAttribute('aria-selected', 'true');
    } else await activate(tab('Chiến đấu'));
    await expect(page.locator('#battle-preview')).toBeVisible();
    await activate(page.locator('#go-prepare'));
    await expect(page.locator('#prepare-heading')).toBeFocused();
    const armory = page.locator('#armory-choices');
    await activate(page.locator('#go-workshop'));
    await activate(page.locator('#open-presets'));
    await activate(armory.locator('[data-kind="gladiator"]'));
    await activate(armory.locator('[data-kind="hammer"]'));
    const selected = () => armory.locator('[aria-pressed="true"]').allTextContents();
    const team = await selected();
    await activate(page.locator('#preset-picker [data-close]'));
    await activate(tab('Chuẩn bị'));
    await page.locator('#view-prepare').screenshot({ path: info.outputPath(`${size}-prepare.png`) });
    await activate(page.locator('#go-workshop'));
    await expect(tab('Xưởng')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#workshop-heading')).toBeFocused();
    const picker = page.locator('#custom-support-card');
    const sockets = page.locator('#card-sockets');
    const gear = async (position: string, value: string) => {
      await activate(page.locator(`[data-equipment="${position}"]`));
      await activate(page.locator(`#equipment-choices [data-choice="${value}"]`));
    };
    const attach = async (number: number) => {
      await activate(page.locator('[data-inventory="cards"]'));
      await activate(page.locator(`[data-card-stt="${number}"]`));
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    };
    await gear('weapon', 'mace');
    await expect(picker.locator('option[value="fire_accessory_60"]')).toBeDisabled();
    await attach(24);
    await gear('armor', 'light_armor');
    await attach(57);
    await gear('accessory', 'vital_charm');
    await attach(60);
    await activate(page.locator('#apply-custom'));
    const applied = page.locator('#summon .slot-card');
    await expect(applied).toHaveText('#24 Yểm phép (Bóng tối) · #57 Tái tạo · #60 Kháng phép (Lửa)');
    await attach(62);
    const draft = await sockets.textContent();
    const price = await page.locator('#visual-stats dd').allTextContents();
    expect(price.slice(-2)).toEqual(['59', '3.4s']);
    await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    await activate(tab('Chuẩn bị'));
    await activate(tab('Xưởng'));
    expect(await sockets.textContent()).toBe(draft);

    const library = page.getByRole('dialog', { name: 'Thư viện thẻ' });
    const inspectView = async (mode: 'player' | 'dev') => {
      const dev = mode === 'dev';
      await expect(page.locator('#custom-stats'))[dev ? 'toBeVisible' : 'toBeHidden']();
      await expect(page.locator('#bot-slots'))[dev ? 'toBeVisible' : 'toBeHidden']();
      await expect(page.locator('#support-card-price'))[dev ? 'toBeVisible' : 'toBeHidden']();
      expect(await selected()).toEqual(team);
      expect(await sockets.textContent()).toBe(draft);
      expect(await page.locator('#visual-stats dd').allTextContents()).toEqual(price);
      await expect(applied).toContainText('#60');
      await expect(applied).not.toContainText('#62');
      const preview = page.locator('#workshop-preview');
      if (dev) expect((await preview.boundingBox())?.height).toBe(mobile ? 230 : 290);
      await expect.poll(async () => (await preview.locator('canvas').boundingBox())?.height ?? 0).toBeGreaterThan(90);
      await page.locator('.visual-workshop').screenshot({ path: info.outputPath(`${size}-${mode}-workshop.png`) });
      await activate(page.locator(dev ? '#open-card-library' : '[data-inventory="cards"]'));
      const browser = dev ? library : page.locator('#inline-cards');
      const tiles = browser.locator('[data-card-stt]');
      await expect(tiles).toHaveCount(72);
      await expect(tiles.locator('[data-art="illustration"]')).toHaveCount(72);
      await expect(tiles.locator('img')).toHaveCount(72);
      const category = browser.getByRole('combobox', { name: 'Trang bị' });
      await category.selectOption('accessory');
      await expect(tiles).toHaveCount(SUPPORT_CARDS.filter(card => card.equipment.kind === 'accessory').length);
      for (const tile of await tiles.all()) await tile.scrollIntoViewIfNeeded();
      await expect.poll(() => tiles.locator('img').evaluateAll(nodes =>
        nodes.every(node => (node as HTMLImageElement).naturalWidth === 448))).toBe(true);
      await page.locator(dev ? '.card-library-scroll' : '#inventory-scroll').evaluate(node => { node.scrollTop = 0; });
      await browser.screenshot({ path: info.outputPath(`${size}-${mode}-library.png`) });
      await category.selectOption('');
      const search = browser.getByRole('searchbox');
      await search.fill('#24');
      const detailOpener = dev ? tiles.first() : browser.getByRole('button', { name: /^Chi tiết #24/ });
      await activate(detailOpener);
      await expect(library.locator('#card-detail-draft')).toContainText('Đã gắn thẻ này trong nháp');
      await expect(library.locator('#card-detail-gold')).toHaveText('+10 Vàng');
      await expect(library.locator('#card-detail-cd')).toHaveText('+0.3s');
      if (dev) {
        await expect(library.locator('#card-detail-source')).toBeVisible();
        await expect(library.locator('#card-detail-effect')).toContainText('TEMP_R3_ALIGN');
        await expect(library.getByText(/BALANCE_HOLD/)).toBeVisible();
      } else {
        await expect(library.locator('#card-detail-source')).toBeHidden();
        await expect(library.locator('#card-detail-effect')).toBeHidden();
        await expect(library.getByText(/BALANCE_HOLD/)).toBeHidden();
        await expect(library.locator('#card-detail-play-effect')).toHaveText(/Giảm 10% mọi hồi HP/);
        expect(await library.innerText()).not.toMatch(/TEMP_R3|Hạng nguồn|BALANCE_HOLD/);
      }
      expect(await library.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
      await library.screenshot({ path: info.outputPath(`${size}-${mode}-detail.png`) });
      if (dev) {
        await activate(library.getByRole('button', { name: 'Danh sách thẻ' }));
        await expect(tiles.first()).toBeFocused();
        await search.fill('');
        await activate(library.getByRole('button', { name: 'Đóng', exact: true }));
      } else {
        await page.keyboard.press('Escape');
        await expect(detailOpener).toBeFocused();
        await search.fill('');
      }
    };
    await inspectView('player');
    await switchTo('dev');
    await inspectView('dev');
    await switchTo('player');

    await activate(tab('Chiến đấu'));
    const canvas = page.locator('#battlefield canvas');
    await expect(canvas).toBeVisible();
    const mounted = await canvas.elementHandle();
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    await page.clock.runFor(300);
    const status = page.locator('#battle-status');
    const modeSelect = page.locator('#battle-mode');
    const gameReadings = () => page.locator('#gold, #bot-gold, #player-hp, #enemy-hp, #hits, #allies, .slot-cooldown, #battle-status, #pve-progress').allTextContents();
    const toggleInCombat = async () => {
      const before = await gameReadings();
      const cues = await canvas.getAttribute('data-card-effects');
      const selectedMode = await modeSelect.inputValue();
      await switchTo('dev');
      await expect(status).toHaveAttribute('data-phase', 'running');
      expect(await gameReadings()).toEqual(before);
      expect(await canvas.getAttribute('data-card-effects')).toBe(cues);
      expect(await canvas.evaluate((node, original) => node === original, mounted)).toBe(true);
      expect(await modeSelect.inputValue()).toBe(selectedMode);
      await switchTo('player');
      expect(await gameReadings()).toEqual(before);
    };
    const startApplied = async () => {
      await activate(tab('Chiến đấu'));
      await activate(page.locator('#play-start'));
      await activate(page.locator('#use-applied'));
    };
    await startApplied();
    await expect(tab('Chiến đấu')).toHaveAttribute('aria-selected', 'true');
    await activate(page.locator('#summon'));
    await expect(page.locator('#summon')).toHaveAttribute('data-state', 'cooling');
    await toggleInCombat();
    await activate(openSettings);
    const beforeModal = Number(await page.locator('#gold').textContent());
    await page.clock.runFor(600);
    expect(Number(await page.locator('#gold').textContent())).toBeGreaterThan(beforeModal);
    await activate(settings.getByRole('button', { name: 'Đóng' }));
    await activate(tab('Xưởng'));
    await expect(page.locator('#workshop-controls')).toHaveJSProperty('disabled', true);
    await page.clock.runFor(8_000);
    await activate(tab('Chiến đấu'));
    expect(await canvas.evaluate((node, original) => node === original, mounted)).toBe(true);
    await expect.poll(async () => Number(await page.locator('#hits').textContent())).toBeGreaterThan(0);
    await page.locator('#battle-panel').screenshot({ path: info.outputPath(`${size}-player-combat.png`) });
    await switchTo('dev');
    await expect(page.locator('#bot-slots .slot-card').first()).toHaveText(await applied.innerText());
    await page.locator('.bot-deployment').screenshot({ path: info.outputPath(`${size}-solo-mirror.png`) });
    await page.locator('#battle-panel').screenshot({ path: info.outputPath(`${size}-dev-combat.png`) });
    await switchTo('player');
    await activate(page.locator('#play-replay'));
    await expect(page.locator('#gold')).toHaveText('100');
    await expect(page.locator('#hits')).toHaveText('0');
    await expect(applied).toContainText('#60');
    await activate(page.locator('#play-prepare'));
    for (const mode of ['raid', 'line', 'command']) {
      await activate(page.locator(`#play-stage-list [data-stage="${mode}"]`));
      await startApplied();
      await expect(status).toHaveAttribute('data-mode', mode);
      await activate(page.locator('#summon'));
      await toggleInCombat();
      const roster = page.locator('#bot-roster-info');
      const signature = () => page.locator('#bot-slots .slot').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.buildKey));
      const seed = await roster.textContent();
      const lineup = await signature();
      expect(seed).toMatch(/Seed \d+/);
      await activate(page.locator('#play-replay'));
      await expect(status).toHaveAttribute('data-mode', mode);
      await expect(roster).toHaveText(seed!);
      expect(await signature()).toEqual(lineup);
      if (mode === 'raid') {
        await switchTo('dev');
        await expect(page.locator('#bot-slots .slot-card:visible')).toHaveCount(1);
        await page.locator('.bot-deployment').screenshot({ path: info.outputPath(`${size}-pve-roster-a.png`) });
        await switchTo('player');
        await activate(page.locator('#play-prepare'));
        await startApplied();
        await expect(roster).not.toHaveText(seed!);
        expect(await signature()).not.toEqual(lineup);
        await switchTo('dev');
        await page.locator('.bot-deployment').screenshot({ path: info.outputPath(`${size}-pve-roster-b.png`) });
        await switchTo('player');
      }
      await expect(applied).toContainText('#60');
      await activate(page.locator('#play-prepare'));
    }
    expect(errors).toEqual([]);
  });

  test('remembers Dev and safely falls back with stale or unavailable storage', async ({ page }) => {
    const errors = observe(page);
    const view = page.locator('body');
    const settings = page.getByRole('dialog', { name: 'Cài đặt' });
    const selectDev = async () => {
      await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
      await settings.getByRole('radio', { name: /Phân tích/ }).check();
      await settings.getByRole('button', { name: 'Đóng' }).click();
      await expect(view).toHaveAttribute('data-ui-mode', 'dev');
    };
    await page.goto('./');
    await selectDev();
    await page.reload();
    await expect(view).toHaveAttribute('data-ui-mode', 'dev');
    await page.evaluate(() => localStorage.setItem('laneforge.ui-mode', 'obsolete'));
    await page.reload();
    await expect(view).toHaveAttribute('data-ui-mode', 'player');
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage disabled', 'SecurityError'); },
    }));
    await page.reload();
    await expect(view).toHaveAttribute('data-ui-mode', 'player');
    await selectDev();
    await page.reload();
    await expect(view).toHaveAttribute('data-ui-mode', 'player');
    await page.getByRole('tab', { name: 'Chiến đấu', exact: true }).click();
    await expect(page.locator('#battlefield canvas')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test('R3 Player preparation shows match cards, five distinct skins and the legacy preset picker', async ({ page }) => {
  const errors = observe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":1}'));
  await page.goto('./');
  const mode = page.locator('#battle-mode');
  const progress = page.locator('#play-stage-list');
  const count = page.locator('#play-roster-count');
  await expect(page.getByRole('heading', { name: 'Đội hình ra trận', exact: true })).toBeVisible();
  await expect(page.getByText('Mang năm loại từ kho sáu quân', { exact: true })).toBeHidden();
  await expect(mode).toBeHidden();
  await expect(page.locator('#start')).toBeHidden();
  await expect(progress.getByRole('button')).toHaveCount(5);
  const panel = page.locator('.match-controls');
  expect((await panel.boundingBox())?.width).toBe((await page.locator('.intro').boundingBox())?.width);
  await expect(count).toHaveText('5/5 vị trí');
  const characters = page.locator('[data-character-slot]');
  const skins = () => characters.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.skin));
  expect(await skins()).toEqual(APPEARANCES.map(actor => actor.id));
  const builds = () => page.locator('#player-slots .slot').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.buildKey));
  const before = await builds();
  await characters.first().press('Enter');
  await page.locator('[data-skin-choice="actor_2_1"]').click();
  await expect(page.locator('#skin-swap-note')).toContainText('vị trí 1 và 2');
  await page.locator('#confirm-skin').click();
  expect((await skins()).slice(0, 2)).toEqual(['actor_2_1', 'actor_1_1']);
  expect(await builds()).toEqual(before);
  await expect(characters.first()).toBeFocused();
  const raid = progress.getByRole('button', { name: /Đột Kích/ });
  const line = progress.getByRole('button', { name: /Phòng Tuyến/ });
  const command = progress.getByRole('button', { name: /Chỉ Huy/ });
  await expect(raid).toContainText('Đã vượt');
  await expect(line).toContainText('Sẵn sàng');
  await expect(command).toBeDisabled();
  await expect(command).toContainText('Thắng ải 2 để mở');
  await line.press('Enter');
  await expect(mode).toHaveValue('line');
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#battle-status')).toHaveAttribute('data-phase', 'ready');
  await page.locator('#go-workshop').click();
  await expect(page.locator('#custom-slot')).toBeHidden();
  await page.locator('#open-presets').click();
  const cards = page.locator('#armory-choices').getByRole('button');
  await expect(cards).toHaveCount(6);
  const sword = cards.filter({ hasText: 'Trường Kiếm' });
  await expect(sword.locator('.roster-card small')).toHaveText('25 Vàng');
  await expect(sword).toHaveAttribute('aria-pressed', 'true');
  await sword.press('Space');
  await expect(page.locator('#preset-count')).toHaveText('Đã chọn 4/5');
  await page.keyboard.press('Escape');
  await page.locator('#go-battle').click();
  await expect(page.locator('#play-start')).toBeDisabled();
  await expect(page.locator('#battle-readiness')).toContainText('Cần đủ 5 preset');
  await page.locator('#tab-workshop').click();
  await page.locator('#open-presets').click();
  await cards.filter({ hasText: 'Búa Chiến' }).click();
  await expect(cards.filter({ hasText: 'Búa Chiến' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.locator('#go-battle').click();
  await expect(page.locator('#play-start')).toBeEnabled();
  await expect(page.locator('#battle-mode-title')).toHaveText('Ải 2 · Phòng Tuyến');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('R4C validates saved progress and rejects locked choices even when options are edited', async ({ page }) => {
  const errors = observe(page);
  await page.goto('./');
  const mode = page.locator('#battle-mode');
  const progress = page.locator('#play-stage-list');
  const forgeChoice = (value: string) => mode.evaluate((select: HTMLSelectElement, next) => {
    select.querySelector<HTMLOptionElement>(`option[value="${next}"]`)!.disabled = false;
    select.value = next;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await expect(progress).toBeVisible();
  await expect(mode.locator('[value="line"]')).toBeDisabled();
  await expect(mode.locator('[value="command"]')).toBeDisabled();
  await forgeChoice('line');
  await expect(mode).toHaveValue('solo');
  await expect(mode.locator('[value="line"]')).toBeDisabled();
  for (const raw of ['{', '{"version":2,"completed":3}', '{"version":1,"completed":"3"}', ...[-1, 1.5, 4].map(completed => JSON.stringify({ version: 1, completed }))]) {
    await page.evaluate(value => localStorage.setItem('laneforge.pve-progress', value), raw);
    await page.reload();
    await expect(progress).toBeVisible();
    await expect(mode.locator('[value="line"]')).toBeDisabled();
    await progress.locator('[data-stage="raid"]').click();
    await expect(progress.getByRole('button', { name: /Đột Kích/ })).toContainText('Sẵn sàng');
    await expect(progress.getByRole('button', { name: /Phòng Tuyến/ })).toBeDisabled();
  }
  await page.evaluate(() => localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":1}'));
  await page.reload();
  await expect(mode).toHaveValue('solo');
  await expect(progress).toBeVisible();
  await progress.locator('[data-stage="line"]').press('Enter');
  await expect(mode).toHaveValue('line');
  await expect(progress.getByRole('button', { name: /Đột Kích/ })).toContainText('Đã vượt');
  await expect(mode.locator('[value="command"]')).toBeDisabled();
  await page.locator('#tab-battle').press('Enter');
  await page.locator('#play-start').press('Enter');
  await forgeChoice('raid');
  await expect(mode).toHaveValue('line');
  await expect(mode).toBeDisabled();
  expect(errors).toEqual([]);
});

test('R4C mobile fresh progress works when storage access is blocked', async ({ browser, baseURL }, info) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
      get: () => { throw new DOMException('Storage blocked', 'SecurityError'); },
    }));
    const errors = observe(page);
    await page.goto('./');
    const mode = page.locator('#battle-mode');
    await expect(mode).toHaveValue('solo');
    await expect(mode.locator('[value="raid"]')).toBeEnabled();
    await expect(mode.locator('[value="line"]')).toBeDisabled();
    await page.locator('#play-stage-list [data-stage="raid"]').tap();
    await page.locator('.intro').screenshot({ path: info.outputPath('mobile-progress.png') });
    await page.locator('#tab-battle').tap();
    await page.locator('#play-start').tap();
    await expect(page.locator('#battle-status')).toHaveAttribute('data-phase', 'running');
    await page.locator('#play-prepare').tap();
    await page.locator('#go-workshop').tap();
    await expect(page.locator('[data-equipment="weapon"]')).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

test('R4E training spends normal gold, cycles presets and repeats the same opening on Replay', () => {
  const battle = new Battle();
  expect(battle.setMode('training')).toBe(true);
  const play = (seed?: number) => {
    battle.start(seed);
    expect(battle.challengeRoster).toBeUndefined();
    expect(battle.gold).toEqual({ friendly: 100, enemy: 100 });
    expect(battle.cooldowns.enemy).toEqual([0, 0, 0, 0, 0]);
    expect(battle.getSideSlotKind('enemy', 0)).toBe('sword');
    expect(battle.setMode('raid')).toBe(false);
    const purchases = [];
    let previous;
    for (let frame = 0; frame < 1100 && battle.phase === 'running'; frame++) {
      const before = battle.gold.enemy;
      battle.step(.025);
      const current = battle.botChoice;
      if (!current || current === previous) continue;
      previous = current;
      const profile = battle.getSideSlotProfile('enemy', current.slot);
      expect(battle.gold.enemy).toBeCloseTo(Math.min(125, before + .125) - profile.cost, 9);
      expect(battle.cooldowns.enemy[current.slot]).toBe(profile.cooldown);
      expect(battle.units.at(-1)).toMatchObject({ hp: profile.hp, damage: profile.damage, speed: profile.speed, side: 'enemy' });
      purchases.push([current.slot, +current.at.toFixed(3)]);
    }
    expect(battle.phase).toBe('lost');
    return purchases;
  };
  const opening = play(14);
  expect(opening).toEqual([[0, 4.5], [1, 9], [2, 13.5], [3, 18]]);
  expect(play()).toEqual(opening);
  battle.prepare();
  expect(play(13)).toEqual(opening);
});

test.describe('R4F Gold Storage', () => {
  test('both sides pay identical exact prices and keep independent levels, caps, slots and bases', () => {
    const battle = new Battle();
    battle.start();
    for (const [level, cost] of [40, 60, 80].entries()) {
      battle.gold = { friendly: cost, enemy: cost };
      battle.cooldowns.friendly.fill(5);
      battle.cooldowns.enemy.fill(5);
      expect(battle.getStorageUpgradeCost('friendly')).toBe(cost);
      expect(battle.getStorageUpgradeCost('enemy')).toBe(cost);
      expect(battle.upgradeStorage('friendly')).toBe(true);
      expect([battle.gold.friendly, battle.getStorageLevel('friendly'), battle.getGoldLimit('friendly')])
        .toEqual([0, level + 1, 125 + (level + 1) * 50]);
      expect([battle.gold.enemy, battle.getStorageLevel('enemy'), battle.getGoldLimit('enemy')])
        .toEqual([cost, level, 125 + level * 50]);
      expect(battle.upgradeStorage('enemy')).toBe(true);
      expect(battle.gold.enemy).toBe(0);
      expect(battle.getGoldLimit('enemy')).toBe(battle.getGoldLimit('friendly'));
      expect(battle.cooldowns).toEqual({ friendly: [5, 5, 5, 5, 5], enemy: [5, 5, 5, 5, 5] });
      expect([battle.playerHp, battle.enemyHp, battle.units.length, battle.hits, battle.goldLimit]).toEqual([240, 240, 0, 0, 125]);
    }
    battle.gold.friendly = battle.getGoldLimit('friendly');
    expect(battle.getStorageUpgradeCost('friendly')).toBeUndefined();
    expect(battle.upgradeStorage('friendly')).toBe(false);
    expect(battle.gold.friendly).toBe(275);
  });

  test('rejects invalid inputs, shortfalls and both non-running phases without a partial transaction', () => {
    const battle = new Battle();
    expect(battle.upgradeStorage('friendly')).toBe(false);
    battle.start();
    for (const gold of [39.99, 0, -1, NaN, Infinity]) {
      battle.gold.friendly = gold;
      const event = battle.event;
      expect(battle.canUpgradeStorage('friendly')).toBe(false);
      expect(battle.upgradeStorage('friendly')).toBe(false);
      expect(battle.gold.friendly).toBe(gold);
      expect(battle.event).toBe(event);
      expect(battle.getStorageLevel('friendly')).toBe(0);
    }
    battle.gold.friendly = 100;
    for (const forged of ['bot', '__proto__', 'constructor', null]) {
      const side = forged as Side;
      expect(battle.canUpgradeStorage(side)).toBe(false);
      expect(battle.upgradeStorage(side)).toBe(false);
      expect(() => battle.getGoldLimit(side)).toThrow(RangeError);
    }
    expect(battle.gold).toEqual({ friendly: 100, enemy: 100 });
    expect(battle.upgradeStorage('friendly')).toBe(true);
    expect(battle.upgradeStorage('friendly')).toBe(true);
    expect(battle.upgradeStorage('friendly')).toBe(false);
    battle.gold.friendly = 100;
    battle.enemyHp = 0;
    battle.step(.02);
    expect(battle.phase).toBe('won');
    expect(battle.upgradeStorage('friendly')).toBe(false);
    expect(battle.getStorageLevel('friendly')).toBe(2);
  });

  test('income stays five per second, each pool clamps to its cap, and stockpiling respects the spawn and CD gates', () => {
    const battle = new Battle();
    battle.start();
    battle.cooldowns.enemy.fill(99);
    expect(battle.upgradeStorage('friendly')).toBe(true);
    advanceR3F(battle, [.02], 1);
    expect(battle.gold.friendly).toBeCloseTo(65);
    expect(battle.gold.enemy).toBeCloseTo(105);
    advanceR3F(battle, [.02], 25);
    expect(battle.gold).toEqual({ friendly: 175, enemy: 125 });
    battle.units.push(holdLine('sword', 'enemy', 99, DEMO.playerBaseX));
    expect(battle.summon('friendly', 0)).toBe(false);
    expect(battle.gold.friendly).toBe(175);
    expect(battle.upgradeStorage('friendly')).toBe(true);
    battle.units.length = 0;
    for (const slot of [0, 2, 3, 4]) {
      expect(battle.summon('friendly', slot)).toBe(true);
      expect(battle.summon('friendly', slot)).toBe(false);
      expect(battle.cooldowns.friendly[slot]).toBe(battle.getSlotProfile(slot).cooldown);
    }
    expect(battle.gold.friendly).toBe(0);
    expect(battle.units).toHaveLength(4);
    expect(battle.getGoldLimit('enemy')).toBe(125);
  });

  test('keeps the expensive legal purchase ceiling at level zero for both teams', () => {
    const battle = new Battle();
    const heavy = equipped('war_hammer', true, 'heavy_armor', 'vital_charm');
    expect(battle.setCustomBuild(0, { ...heavy,
      equipment: { ...heavy.equipment, socketRarity: { core: 'Truyền Thuyết', weapon: 'Truyền Thuyết', armor: 'Truyền Thuyết', accessory: 'Truyền Thuyết' } },
      cardSockets: { core: ['r3_8', 'r3_14', 'r3_18'], weapon: ['r3_37', 'r3_43', 'r3_45'], armor: ['r3_56', 'r3_58', 'regeneration_57'],
        accessory: ['r3_69', 'r3_72', 'r3_75'] } })).toBe(true);
    const cost = battle.getSlotProfile(0).cost;
    expect(cost).toBeGreaterThan(125);
    expect(battle.getGoldLimit('enemy')).toBe(cost);
    battle.start();
    battle.cooldowns.enemy.fill(99);
    advanceR3F(battle, [.02], (cost - 100) / 5 + .1);
    expect(battle.gold).toEqual({ friendly: cost, enemy: cost });
    expect(battle.upgradeStorage('friendly')).toBe(true);
    expect(battle.getGoldLimit('friendly')).toBe(cost + 50);
    expect(battle.getGoldLimit('enemy')).toBe(cost);
    battle.cooldowns.enemy[0] = 0;
    expect(battle.summon('enemy', 0)).toBe(true);
    expect(battle.gold.enemy).toBe(0);
  });

  test('Bot invests at cap only in safe eligible modes and spends at most once per decision', () => {
    function fixture(mode: BattleMode, seed: number, foeX?: number) {
      const battle = new Battle();
      battle.setMode(mode);
      battle.start(seed);
      const front = foeX === undefined ? 445 : Math.max(445, foeX + 20);
      battle.units = [holdLine('shield', 'enemy', 100, front), holdLine('sword', 'enemy', 101, front + 25),
        holdLine('spear', 'enemy', 102, front + 60)];
      if (foeX !== undefined) battle.units.push(holdLine('axe', 'friendly', 103, foeX));
      battle.gold.enemy = 125;
      return battle;
    }
    for (const mode of ['solo', 'line', 'command'] as const) {
      const battle = fixture(mode, 0);
      advanceR3F(battle, [.025], .75);
      expect(battle.getStorageLevel('enemy')).toBe(1);
      expect(battle.gold.enemy).toBe(85);
      expect(battle.units).toHaveLength(3);
      expect(battle.botChoice).toBeUndefined();
    }
    const dearCounter = fixture('command', 1);
    advanceR3F(dearCounter, [.025], .75);
    expect(dearCounter.getStorageLevel('enemy')).toBe(0);
    expect(dearCounter.gold.enemy).toBe(125);
    const approaching = fixture('command', 0, 405);
    approaching.units.at(-1)!.speed = TEMP_R1D_UNITS.gladiator.speed;
    approaching.cooldowns.enemy.fill(99);
    advanceR3F(approaching, [.025], .75);
    expect(approaching.getStorageLevel('enemy')).toBe(0);
    for (const mode of ['solo', 'line', 'command', 'raid', 'training'] as const) {
      const defense = fixture(mode, 0, 745);
      advanceR3F(defense, [.025], mode === 'training' ? 4.5 : .75);
      expect(defense.getStorageLevel('enemy')).toBe(0);
      expect(defense.units.filter(unit => unit.id < 100)).toHaveLength(1);
      const bought = defense.botChoice!;
      expect(defense.gold.enemy).toBe(125 - defense.getSideSlotProfile('enemy', bought.slot).cost);
    }
    for (const mode of ['training', 'raid'] as const) {
      const quiet = fixture(mode, 0);
      quiet.cooldowns.enemy.fill(99);
      advanceR3F(quiet, [.025], 10);
      expect(quiet.getStorageLevel('enemy')).toBe(0);
      expect(quiet.gold.enemy).toBe(125);
    }
  });

  test('replay and prepare reset both levels, then replaying the same paid inputs is deterministic', () => {
    const battle = new Battle();
    battle.setMode('line');
    const opening = (seed?: number) => {
      battle.start(seed);
      expect(battle.gold).toEqual({ friendly: 100, enemy: 100 });
      expect([battle.getStorageLevel('friendly'), battle.getStorageLevel('enemy')]).toEqual([0, 0]);
      expect(battle.upgradeStorage('friendly')).toBe(true);
      expect(battle.upgradeStorage('enemy')).toBe(true);
      expect(battle.summon('friendly', 0)).toBe(true);
      advanceR3F(battle, [.013, .027], 5);
      return { roster: battle.challengeRoster, battle: JSON.stringify(battle), levels: [battle.getStorageLevel('friendly'), battle.getStorageLevel('enemy')] };
    };
    expect(opening(1234)).toEqual(opening());
    battle.prepare();
    expect(battle.phase).toBe('ready');
    expect([battle.getGoldLimit('friendly'), battle.getGoldLimit('enemy')]).toEqual([125, 125]);
    expect(battle.challengeRoster).toBeUndefined();
    expect(battle.upgradeStorage('friendly')).toBe(false);
  });

  test.use({ hasTouch: true });
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) {
    test(`${width}x${height} HUD, keyboard or touch, MAX, defeat and Replay`, async ({ page }, info) => {
      const errors = observe(page);
      await page.setViewportSize({ width, height });
      await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
      await page.goto('./');
      await page.locator('[data-stage="training"]').click();
      await page.locator('#tab-battle').click();
      const economy = page.locator('#battle-economy');
      const upgrade = page.getByRole('button', { name: /Nâng cấp Kho Vàng/ });
      const level = page.locator('#storage-level'), limit = page.locator('#gold-limit');
      const description = page.locator('#storage-upgrade-status');
      const shot = (name: string) => economy.screenshot({ path: info.outputPath(`r4f-${width}x${height}-${name}.png`) });
      const activate = () => width < 1000 ? upgrade.tap() : upgrade.press('Enter');
      await expect(upgrade).toBeDisabled();
      await expect(upgrade).toHaveAccessibleDescription('Trần mới 175 · Chờ bắt đầu');
      await shot('ready');
      await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
      await page.locator('#play-start').click();
      await expect(upgrade).toBeEnabled();
      await expect(page.locator('#gold')).toHaveText('100');
      await activate();
      await expect(level).toHaveText('Kho cấp 1 · +5/giây');
      await expect(limit).toHaveText('175');
      await expect(page.locator('#gold')).toHaveText('60');
      await expect(upgrade).toHaveText(/60 Vàng/);
      await shot('level1');
      await activate();
      await expect(level).toHaveText('Kho cấp 2 · +5/giây');
      await expect(limit).toHaveText('225');
      await expect(upgrade).toBeDisabled();
      await expect(description).toHaveText('Trần mới 275 · Thiếu Vàng');
      await shot('shortfall');
      await page.clock.runFor(16_200);
      await expect(upgrade).toBeEnabled();
      await expect(upgrade).toHaveText(/80 Vàng/);
      await shot('affordable');
      await activate();
      await expect(level).toHaveText('Kho cấp 3 · MAX · +5/giây');
      await expect(limit).toHaveText('275');
      await expect(upgrade).toBeDisabled();
      await expect(page.locator('#bot-gold-limit')).toHaveText('125');
      await expect(page.locator('#bot-storage-level')).toHaveText('Kho cấp 0 · +5/giây');
      await shot('max');
      await page.clock.runFor(21_000);
      await expect(page.locator('#battle-status')).toHaveAttribute('data-phase', 'lost');
      await expect(description).toContainText('Trận đã kết thúc');
      await shot('ended');
      await page.locator('#play-replay').click();
      await expect(level).toHaveText('Kho cấp 0 · +5/giây');
      await expect(limit).toHaveText('125');
      await expect(page.locator('#gold')).toHaveText('100');
      await expect(upgrade).toBeEnabled();
      await shot('replay');
      if (width === 1440) {
        await page.clock.runFor(37_200);
        await expect(page.locator('#battle-status')).toHaveAttribute('data-phase', 'lost');
        await expect(page.locator('#gold')).toHaveText('125');
        await expect(upgrade).toBeDisabled();
      }
      const box = await upgrade.boundingBox(), canvas = await page.locator('#battlefield canvas').boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      if (width > height && width <= 900) {
        expect(box!.x).toBeGreaterThanOrEqual(canvas!.x + canvas!.width);
        expect(box!.y).toBeLessThan(canvas!.y + canvas!.height);
        expect(box!.y + box!.height).toBeGreaterThan(canvas!.y);
      } else {
        expect(box!.y).toBeGreaterThanOrEqual(canvas!.y + canvas!.height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('R4E Tập trận', () => {
  test.use({ hasTouch: true });

  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) {
    test(`${width}x${height} selects optional Training, pays a summon and resets with Replay`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      const errors = observe(page);
      await page.goto('./');
      const matches = page.locator('#play-stage-list');
      const training = matches.locator('[data-stage="training"]');
      const activate = (id: string) => width === 1440 ? page.locator(id).press('Enter') : page.locator(id).tap();
      await expect(matches.locator('[data-stage="solo"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(training).toBeEnabled();
      await expect(training).toContainText('Có thể bỏ qua');
      await expect(matches.locator('[data-stage="raid"]')).toBeEnabled();
      await expect(matches.locator('[data-stage="line"]')).toBeDisabled();
      await expect(matches.locator('[data-stage="command"]')).toBeDisabled();
      await activate('[data-stage="training"]');
      await expect(training).toHaveAttribute('aria-pressed', 'true');
      await page.locator('.intro').screenshot({ path: info.outputPath('training-selection.png') });
      await activate('#tab-battle');
      await expect(page.locator('#training-hint')).toContainText('4,5 giây');
      await activate('#play-start');
      await expect(page.locator('#battle-status')).toHaveAttribute('data-mode', 'training');
      await expect(page.locator('#bot-roster-info')).toHaveText('Đội hình tập trận cố định.');
      await activate('#summon-3');
      await expect(page.locator('#summon-3')).toHaveAttribute('data-state', 'cooling');
      await expect(page.locator('#bot-choice')).toContainText('Ra quân theo thứ tự tập trận', { timeout: 12000 });
      await page.locator('#battle-panel').screenshot({ path: info.outputPath('training-opening.png') });
      await activate('#play-replay');
      await expect(page.locator('#player-hp')).toHaveText('240 / 240');
      await expect(page.locator('#summon-3')).toHaveAttribute('data-state', 'ready');
      await expect(page.locator('#bot-choice')).toContainText('chưa triệu hồi');
      await activate('#play-prepare');
      await activate('[data-stage="raid"]');
      await expect(matches.locator('[data-stage="raid"]')).toHaveAttribute('aria-pressed', 'true');
      await activate('#tab-battle');
      await expect(page.locator('#training-hint')).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(errors).toEqual([]);
    });
  }

  test('persists a real Training clear without changing legacy stage progress', async ({ page }) => {
    const errors = observe(page);
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.goto('./');
    await page.evaluate(() => localStorage.setItem('laneforge.pve-progress', '{"version":1,"completed":1}'));
    await page.reload();
    const stage = page.locator('[data-stage="training"]');
    const raid = page.locator('[data-stage="raid"]');
    const line = page.locator('[data-stage="line"]');
    const command = page.locator('[data-stage="command"]');
    await expect(raid).toHaveAttribute('data-stage-state', 'completed');
    await expect(line).toBeEnabled();
    await expect(command).toBeDisabled();
    await stage.click();
    await page.locator('#tab-battle').click();
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    await page.locator('#play-start').click();
    const status = page.locator('#battle-status');
    const order = [2, 4, 0, 1, 3];
    let i = 0;
    await page.clock.runFor(3000);
    for (let step = 0; step < 150 && await status.getAttribute('data-phase') === 'running'; step++) {
      const paid = await page.locator('#player-slots .slot').nth(order[i % order.length]).evaluate((button: HTMLButtonElement) => {
        if (button.disabled) return false;
        button.click();
        return true;
      });
      if (paid) i++;
      await page.clock.runFor(500);
    }
    await expect(status).toHaveAttribute('data-phase', 'won');
    await expect(page.locator('#enemy-hp')).toHaveText('0 / 240');
    expect(await page.evaluate(() => [localStorage.getItem('laneforge.training-complete'), localStorage.getItem('laneforge.pve-progress')]))
      .toEqual(['1', '{"version":1,"completed":1}']);
    await page.clock.resume();
    await page.reload();
    await expect(stage).toHaveAttribute('data-stage-state', 'completed');
    await expect(raid).toHaveAttribute('data-stage-state', 'completed');
    await expect(line).toBeEnabled();
    await expect(command).toBeDisabled();
    expect(errors).toEqual([]);
  });
});

test.describe('R4C preset sprites', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop'} all six aliases, decorative shield and rig cleanup`, async ({ page }, info) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
    const canvas = page.locator('#battlefield canvas');
    await expect(canvas).toHaveAttribute('data-rig-count', '0');
    const textures = await canvas.getAttribute('data-texture-count');
    const rigs = () => canvas.evaluate(c => JSON.parse(c.dataset.rigs!) as RigReading[]);
    const labels = () => canvas.evaluate(c => JSON.parse(c.dataset.labels!) as { side: Side; text: string; maxHp: number; maxShield: number }[]);
    const aliases = (entries: [string, string, string, boolean][]) => entries.map(([weaponId, appearanceId, grip, shield]) =>
      expect.objectContaining({ weaponId, appearanceId, grip, shield, facing: 'right', armor: null, accessory: null }));
    await activate('#start');
    for (const button of ['#summon-3', '#summon', '#summon-4']) await activate(button);
    await expect.poll(rigs).toEqual(expect.arrayContaining(aliases([
      ['short_sword', 'actor_2_4', 'one_hand', true], ['arming_sword', 'actor_2_1', 'one_hand', false], ['estoc', 'actor_2_7', 'one_hand', false],
    ])));
    await activate('[data-view="overview"]');
    await expect.poll(async () => (await labels()).some(label => label.side === 'friendly' && label.maxHp >= 150)).toBe(true);
    expect((await labels()).every(label => label.maxShield === 0 && !label.text.includes('◇'))).toBe(true);
    if (!mobile) {
      await expect(page.locator('#hits')).not.toHaveText('0');
      await page.locator('.battle-panel').screenshot({ path: info.outputPath('desktop-presets.png') });
    }
    await activate('#setup');
    await expect(canvas).toHaveAttribute('data-rig-count', '0');
    await expect(canvas).toHaveAttribute('data-display-objects', '4');
    await expect(canvas).toHaveAttribute('data-texture-count', textures!);
    await activate('[data-kind="gladiator"]');
    await activate('[data-kind="hammer"]');
    await activate('[data-view="follow"]');
    await activate('#start');
    for (const button of ['#summon-2', '#summon-4', '#summon-5']) {
      await expect(page.locator(button)).toBeEnabled();
      await activate(button);
    }
    await expect.poll(rigs).toEqual(expect.arrayContaining(aliases([
      ['axe', 'actor_1_1', 'two_hand_grip', false], ['spear', 'actor_2_1', 'fixed_two_hand', false], ['war_hammer', 'actor_3_6', 'one_hand', false],
    ])));
    await expect(canvas).toHaveAttribute('data-camera-zoom', mobile ? '1.5' : '1.15');
    if (mobile) {
      await expect(page.locator('#hits')).not.toHaveText('0');
      await page.locator('.battle-panel').screenshot({ path: info.outputPath('mobile-presets.png') });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await activate('#start');
    await expect(canvas).toHaveAttribute('data-display-objects', '4');
    await activate('#setup');
    await activate('#workshop summary');
    await page.locator('#custom-weapon').selectOption('bardiche');
    await activate('#apply-custom');
    await activate('#workshop summary');
    await activate('#start');
    await activate('#summon');
    await expect.poll(async () => (await labels()).some(label => label.side === 'friendly' && label.text.includes('◇'))).toBe(true);
    expect((await rigs()).every(rig => rig.facing !== 'right')).toBe(true);
    expect(errors).toEqual([]);
  });
});

test('R2BAL1 workshop distinguishes compiled movement from movement after shield break', async ({ page }) => {
  const errors = observe(page);
  await gotoAnalysis(page);
  await page.locator('#workshop summary').click();
  await page.locator('#custom-weapon').selectOption('axe');
  await page.locator('#custom-offhand').selectOption('shield');
  await page.locator('#custom-armor').selectOption('heavy_armor');
  await page.locator('#custom-accessory').selectOption('swift_charm');
  await expect(page.locator('#grip-note')).toContainText('Giảm 15% phần đòn Khiên đỡ. Tốc khi còn Khiên 81 · khi vỡ 89.');
  await expect(page.locator('#custom-stats')).toContainText('HP thân 92 / HP Khiên 30');
  await expect(page.locator('#custom-stats')).toContainText('Tốc 81 · Giá 60 Vàng · CD 3.2s');
  await page.locator('#custom-offhand').selectOption('empty');
  await expect(page.locator('#grip-note')).toContainText('Cầm hai tay (+30% damage vũ khí)');
  await expect(page.locator('#custom-stats')).toContainText('HP thân 92 / HP Khiên 0');
  await expect(page.locator('#custom-stats')).toContainText('Tốc 81 · Giá 50 Vàng · CD 3.2s');
  expect(errors).toEqual([]);
});

test.describe('R2W1 visual integration', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile 390x844' : 'desktop'}: draft, real frames, grips, flip, keyboard and touch panel`, async ({ page }) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page);
    await page.locator('#workshop summary').focus(); await page.keyboard.press('Enter');
    const canvas = page.locator('#workshop-preview canvas');
    await expect(canvas).toHaveAttribute('data-visual-id', 'axe');
    await page.locator('#still-preview').check();
    const read = async (): Promise<RigReading> => JSON.parse((await canvas.getAttribute('data-visual'))!);
    for (const [id, offhand, hands, grip] of [
      ['short_sword', 'empty', 1, 'one_hand'], ['axe', 'shield', 1, 'one_hand'],
      ['axe', 'empty', 2, 'two_hand_grip'], ['spear', 'empty', 2, 'fixed_two_hand'],
      ['war_hammer', 'shield', 1, 'one_hand'],
    ] as const) {
      await page.locator('#custom-weapon').selectOption(id);
      await page.locator('#custom-offhand').selectOption(offhand);
      await expect.poll(read).toMatchObject({ weaponId: id, grip, hands, shield: offhand === 'shield', facing: 'right' });
      const initial = await read();
      expect(initial.anchorError).toBeLessThan(1e-9); expect(initial.supportError).toBeLessThan(1e-9);
      await page.locator('#flip-preview').tap();
      await expect.poll(read).toMatchObject({ weaponId: id, facing: 'left', hands });
      await page.locator('#flip-preview').focus(); await page.keyboard.press('Space');
      await expect.poll(read).toMatchObject({ facing: 'right' });
      // Sample actual RAF-rendered poses; do not replace the scene clock or create fake hit events.
      const frames = await page.evaluate(async () => {
        const output: RigReading[] = [], c = document.querySelector<HTMLCanvasElement>('#workshop-preview canvas')!;
        document.querySelector<HTMLButtonElement>('#try-attack')!.click();
        const started = performance.now();
        await new Promise<void>(resolve => {
          const next = () => { output.push(JSON.parse(c.dataset.visual!)); performance.now() - started < 760 ? requestAnimationFrame(next) : resolve(); };
          requestAnimationFrame(next);
        });
        return output;
      });
      expect([...new Set(frames.map(p => p.weaponFrame))].sort()).toEqual([0, 1, 2]);
      expect(frames.every(p => p.hands === hands && p.anchorError < 1e-9 && p.supportError < 1e-9)).toBe(true);
      await expect(page.locator('#summon')).toHaveAttribute('data-unit-type', 'sword');
    }
    await page.locator('[data-equipment="weapon"]').focus(); await page.keyboard.press('Enter');
    await expect(page.locator('.equipment-choice')).toHaveCount(28);
    await expect(page.locator('#equipment-choices .equipment-picture canvas')).toHaveCount(22);
    const fallbacks = page.locator('.equipment-choice').filter({ hasText: 'Chưa có sprite' });
    await expect(fallbacks).toHaveCount(6);
    expect((await fallbacks.evaluateAll(items => items.map(item => item.getAttribute('data-choice')))).sort())
      .toEqual(['bardiche', 'hook_spear', 'javelin', 'scepter', 'spellbook', 'spirit']);
    const spear = page.locator('[data-choice="spear"]');
    await spear.focus(); await page.keyboard.press('Space');
    await expect(page.locator('[data-choice="spear"]')).toBeFocused();
    await expect(canvas).toHaveAttribute('data-visual-id', 'spear');
    await expect(page.locator('#custom-offhand')).toHaveValue('empty');
    await expect(page.locator('#custom-offhand option[value="shield"]')).toHaveJSProperty('disabled', true);
    await page.locator('#close-equipment').click();
    await page.locator('#apply-custom').tap();
    for (const side of ['player', 'bot']) await expect(page.locator(`#${side}-slots .slot`).first()).toHaveAttribute('data-unit-type', 'custom:spear:0');
    await page.locator('[data-equipment="armor"]').tap();
    await expect(page.locator('#equipment-title')).toHaveText('Giáp');
    await page.locator('[data-choice="heavy_armor"]').tap();
    await expect.poll(read).toMatchObject({ weaponId: 'spear', armor: 'heavy_armor' });
    await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    await page.locator('#close-equipment').click();
    await expect(page.locator('[data-equipment="armor"]')).toBeFocused();
    await page.locator('#workshop').screenshot({ path: `test-results/r2w1-workshop-${mobile ? 'mobile' : 'desktop'}.png` });
    await expect(page.locator('.build-summary')).toHaveCount(5);
    for (const button of await page.locator('.preview-actions button, .equipment-position > button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('every unmapped active weapon has explicit fallback; only the 27 R2W3 approved PNGs load', async ({ page }) => {
    const errors = observe(page), pngs = new Set<string>();
    page.on('response', response => { if (/\.png(?:\?|$)/.test(response.url())) pngs.add(new URL(response.url()).pathname); });
    await gotoAnalysis(page); await page.locator('#workshop summary').click();
    const mapped = new Set(ACTIVE_WEAPONS.filter(w=>w.id!=='bardiche').map(w=>w.id));
    expect(mapped.size).toBe(22);
    for (const w of ACTIVE_WEAPONS) {
      await page.locator('#custom-weapon').selectOption(w.id);
      await expect(page.locator('#workshop-preview canvas')).toHaveAttribute('data-visual-id', w.id);
      await expect(page.locator('#workshop-preview canvas')).toHaveAttribute('data-fallback', String(!mapped.has(w.id)));
      if (!mapped.has(w.id)) { await expect(page.locator('#visual-caption')).toContainText('Chưa có sprite'); await expect(page.locator('#try-attack')).toBeDisabled(); }
    }
    expect([...pngs].map(path => path.split('/').pop()!.replace(/-[A-Za-z0-9_-]+\.png$/, '')).sort()).toEqual([
      'Actor1_1', 'Actor2_1', 'Actor2_4', 'Actor2_7', 'Actor3_6', 'Axe1', 'ShortSword1', 'Spear1', 'elemental_hammer_1',
      'Blades1','Spear2','Blades7','elemental_mace_1','Scepter10','ShortSword4','ExSword2','Katana4','Axe4',
      'Greatsword10','Greatsword3','Lance6','Spear9','elemental_mace_10','elemental_mace_5','ExSword4','ExSword6','Katana6',
    ].sort());
    expect(pngs.size).toBe(27); expect(errors).toEqual([]);
  });

  for (const [weapon, shield, mobile] of [
    ['short_sword', false, false], ['axe', true, false], ['axe', false, true],
    ['spear', false, true], ['war_hammer', true, false],
    ['estoc', false, false], ['club', true, true], ['trident', false, true],
    ['battle_axe', true, false], ['battle_axe', false, true], ['greatsword', false, true],
    ['morning_star', true, false], ['two_hand_mace', false, false],
  ] as const) test(`real clock ${weapon}/${shield ? 'shield' : 'empty'}: both teams, attack, camera and rig cleanup`, async ({ page }) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page); await page.locator('#workshop summary').click();
    for (let slot = 0; slot < 5; slot++) {
      await page.locator('#custom-slot').selectOption(String(slot));
      await page.locator('#custom-weapon').selectOption(weapon); await page.locator('#custom-offhand').selectOption(shield ? 'shield' : 'empty');
      await page.locator('#apply-custom').click();
    }
    await page.locator('#workshop summary').click();
    const canvas = page.locator('#battlefield canvas');
    const textureCount = await canvas.getAttribute('data-texture-count');
    await canvas.evaluate(node => {
      const frames = new Set<number>();
      // Record frames when the scene paints them, even when host polling skips a short pose.
      const observer = new MutationObserver(() => {
        const rigs: RigReading[] = JSON.parse(node.dataset.rigs ?? '[]');
        const count = frames.size;
        for (const rig of rigs) frames.add(rig.weaponFrame);
        if (frames.size !== count) node.dataset.observedWeaponFrames = JSON.stringify([...frames]);
      });
      observer.observe(node, { attributes: true, attributeFilter: ['data-rigs'] });
    });
    await page.locator('#start').click(); await page.locator('#summon').click();
    const seen = new Set<string>(); let maxUnits = 0, captured = false, shieldSeen = false;
    const started = Date.now();
    while (Date.now() - started < 14000) {
      const result = await canvas.evaluate(c => ({ rigs: JSON.parse(c.dataset.rigs!) as RigReading[], count: Number(c.dataset.unitCount), objects: Number(c.dataset.displayObjects), textures: Number(c.dataset.textureCount) }));
      maxUnits = Math.max(maxUnits, result.count);
      expect(result.rigs.length).toBe(result.count);
      expect(new Set(result.rigs.map(r => r.id)).size).toBe(result.count);
      expect(result.objects).toBe(4 + result.count * 2);
      // Phaser Text owns one canvas texture per unit label; sprite sheets stay shared.
      expect(result.textures).toBe(Number(textureCount) + result.count);
      for (const rig of result.rigs) {
        expect(rig.weaponId).toBe(weapon); seen.add(rig.facing);
        expect(rig.anchorError).toBeLessThan(1e-9); expect(rig.supportError).toBeLessThan(1e-9);
        expect(rig.hands).toBe(compileBuild(build(weapon, shield)).gripMode === 'one_hand' ? 1 : 2);
        expect(rig.anatomicalSupportError).toBeLessThan(.5);
        if (!shield) expect(rig.shield).toBe(false); else if (rig.shield) shieldSeen = true;
      }
      if (!captured && result.rigs.some(r => r.facing === 'right') && result.rigs.some(r => r.facing === 'left') && Number(await page.locator('#hits').textContent()) > 0) {
        await page.locator('.battle-panel').screenshot({ path: `test-results/r2w1-combat-${weapon}-${shield ? 'shield' : 'empty'}-${mobile ? 'mobile' : 'desktop'}.png` }); captured = true;
      }
      await page.locator('#player-slots .slot').evaluateAll(nodes => { const ready = nodes.find(n => !(n as HTMLButtonElement).disabled); if (ready) (ready as HTMLButtonElement).click(); });
      await page.waitForTimeout(40);
    }
    const frames: number[] = JSON.parse(await canvas.getAttribute('data-observed-weapon-frames') ?? '[]');
    expect([...seen].sort()).toEqual(['left', 'right']); expect(frames.sort()).toEqual([0, 1, 2]);
    expect(captured).toBe(true); expect(maxUnits).toBeGreaterThanOrEqual(3);
    if (shield) expect(shieldSeen).toBe(true);
    await expect(canvas).toHaveAttribute('data-camera-zoom', mobile ? '1.5' : '1.15');
    for (const view of ['friendly', 'enemy', 'overview', 'follow']) {
      await page.locator(`[data-view="${view}"]`).tap(); await expect(canvas).toHaveAttribute('data-camera-view', view);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // The scene still paints while paused, so Bot purchases cannot race exact teardown/rebuild counts.
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
    for (let cycle = 0; cycle < 3; cycle++) {
      await page.locator('#start').click();
      await expect(canvas).toHaveAttribute('data-rig-count', '0');
      await expect(canvas).toHaveAttribute('data-display-objects', '4');
      await expect(canvas).toHaveAttribute('data-texture-count', textureCount!);
      await page.locator('#summon').click(); await expect(canvas).toHaveAttribute('data-rig-count', '1');
    }
    await page.locator('#setup').click(); await expect(canvas).toHaveAttribute('data-rig-count', '0');
    await page.locator('#workshop summary').click(); await page.locator('#custom-slot').selectOption('0');
    await page.locator('#custom-weapon').selectOption('bardiche'); await page.locator('#apply-custom').click();
    await page.locator('#start').click(); await page.locator('#summon').click();
    await expect(canvas).toHaveAttribute('data-rig-count', '0'); // ID 0 is reused, now with fallback art.
    await expect(canvas).toHaveAttribute('data-unit-count', '1');
    await expect(canvas).toHaveAttribute('data-texture-count', String(Number(textureCount) + 1));
    await test.info().attach('r2w1-live-rigs', { body: JSON.stringify({ weapon, shield, mobile, maxUnits, textureCount, frames: [...frames], facings: [...seen] }), contentType: 'application/json' });
    expect(errors).toEqual([]);
  });
});

test('R2W2 validation: legacy default, closed appearance IDs, hostile fields and immutable snapshots', () => {
  expect(APPEARANCES.map(a => a.id)).toEqual(['actor_1_1','actor_2_1','actor_2_4','actor_2_7','actor_3_6']);
  expect(Object.isFrozen(APPEARANCES)).toBe(true);
  expect(APPEARANCES.every(Object.isFrozen)).toBe(true);
  const legacy = compileBuild(build());
  expect(legacy.appearanceId).toBe(DEFAULT_APPEARANCE);
  expect(Object.hasOwn(legacy.build, 'appearanceId')).toBe(false);
  let getterCalls = 0;
  const bad = [undefined, null, '', 'Actor2_1.png', 'actor_0_0', 'actor_2_1 ', 1, [], {}, '__proto__']
    .map(appearanceId => ({...build(), appearanceId}));
  bad.push({ ...build(), get appearanceId() { getterCalls++; return 'actor_1_1'; } });
  const b = new Battle(); b.setCustomBuild(0, build()); const before = state(b);
  for (const input of [...bad, {...build(), appearanceId: 'actor_2_1', power: 999},
    Object.assign(Object.create({appearanceId:'actor_2_1'}),build()), {...build(), [Symbol('appearanceId')]:'actor_2_1'}]) {
    expect(validateBuild(input).valid).toBe(false); expect(b.setCustomBuild(0,input)).toBe(false);
    expect(state(b)).toBe(before); expect(() => compileBuild(input as UnitBuild)).toThrow(RangeError);
  }
  expect(getterCalls).toBe(0);
  const input = {...equipped('axe',true,'heavy_armor','vital_charm'), appearanceId:'actor_2_4'};
  const p = compileBuild(input); input.appearanceId = 'actor_3_6';
  expect(p.appearanceId).toBe('actor_2_4'); expect(p.build.appearanceId).toBe('actor_2_4');
  for (const value of [p,p.build,p.build.equipment,p.build.equipment.offHand]) expect(Object.isFrozen(value)).toBe(true);
  expect(() => Object.assign(p.build,{appearanceId:'actor_3_6'})).toThrow(TypeError);
});

test('R2W2 all appearances preserve every compiled combat field for all weapons, grips, armor and accessories', () => {
  const combat = ({build: _build, appearanceId: _appearance, ...fields}: ReturnType<typeof compileBuild>) => fields;
  let cases = 0;
  for (const w of ACTIVE_WEAPONS) for (const shield of w.gripClass === 'one_hand' ? [false,true] : [false])
    for (const armor of [null,...TEMP_R2D_ARMORS.map(a=>a.id)]) for (const accessory of [null,...TEMP_R2D_ACCESSORIES.map(a=>a.id)]) {
      const input = equipped(w.id,shield,armor,accessory), expected = combat(compileBuild(input));
      for (const a of APPEARANCES) { assert.deepEqual(combat(compileBuild({...input,appearanceId:a.id})),expected); cases++; }
    }
  expect(ACTIVE_WEAPONS.filter(w=>w.gripClass==='one_hand')).toHaveLength(14);
  expect(cases).toBe(2960); // (23 empty-hand + 14 shield variants) x 16 equipment pairs x 5 actors.
});

for (const count of [0,1,2,3,4,5]) test(`R2W2 ${count} appearances: independent slots, duplicate actors, paid teams, replay and restore`, () => {
  const b = new Battle();
  for (let i=0;i<count;i++) expect(b.setCustomBuild(i,{...fiveBuilds[i],appearanceId:APPEARANCES[i].id})).toBe(true);
  const deck = effectiveDeck(b);
  for (let i=0;i<5;i++) expect(b.getCustomProfile(i)?.appearanceId).toBe(i<count?APPEARANCES[i].id:undefined);
  for (let slot=0;slot<5;slot++) {
    b.start(); for (const side of ['friendly','enemy'] as const) {
      const p = b.getSlotProfile(slot); expect(b.summon(side,slot)).toBe(true);
      expect(b.units.at(-1)?.profile).toBe(b.getCustomProfile(slot));
      expect(b.gold[side]).toBe(100-p.cost); expect(b.cooldowns[side][slot]).toBe(p.cooldown);
    }
    expect(effectiveDeck(b)).toEqual(deck);
  }
  b.prepare(); expect(effectiveDeck(b)).toEqual(deck);
  b.setCustomBuild(2,{...build('spear'),appearanceId:APPEARANCES[0].id});
  for (const i of [0,1,3,4]) expect(b.getSlotProfile(i)).toBe(deck[i]);
  b.setCustomBuild(0,{...build('axe',true),appearanceId:APPEARANCES[0].id});
  expect(b.getCustomProfile(0)?.appearanceId).toBe(b.getCustomProfile(2)?.appearanceId);
  const first = b.getCustomProfile(0); b.clearCustomBuild(2);
  expect(b.getCustomProfile(0)).toBe(first); expect(b.getCustomProfile(2)).toBeUndefined();
});

test('R2W2 appearance changes leave paid live combat traces, AI, HP, Gold and outcome identical', () => {
  const withoutAppearance = (b: Battle) => JSON.stringify(b, (key,value) => key==='appearanceId'?undefined:value);
  for (const schedule of [[.02],[.013,.027,.041]]) {
    const plain=assembled(), dressed=assembled(fiveBuilds.map((b,i)=>({...b,appearanceId:APPEARANCES[i].id})));
    plain.start();dressed.start();let cursor=0,next=0;
    for (let tick=0;plain.phase==='running'&&plain.elapsed<180;tick++) {
      if (plain.elapsed>=next) {
        const slot=[2,0,1,3,4][cursor%5], paid=plain.summon('friendly',slot);
        assert.equal(dressed.summon('friendly',slot),paid);if(paid)cursor++;next+=.1;
      }
      plain.step(schedule[tick%schedule.length]);dressed.step(schedule[tick%schedule.length]);
      assert.equal(withoutAppearance(dressed),withoutAppearance(plain));
    }
    expect(['won','lost']).toContain(plain.phase);expect(dressed.phase).toBe(plain.phase);
  }
});

test.describe('R2W2 appearance browser', () => {
  test.use({hasTouch:true});
  for (const mobile of [false,true]) test(`${mobile?'mobile':'desktop'} real clock: all five actors on both paying teams, camera and replay cleanup`, async ({page}) => {
    const errors=observe(page);await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:1000});
    await gotoAnalysis(page);await page.locator('#workshop summary').click();
    for(const [i,a]of APPEARANCES.entries()){
      await page.locator('#custom-slot').selectOption(String(i));await page.locator('#custom-appearance').selectOption(a.id);
      await page.locator('#custom-weapon').selectOption('short_sword');await page.locator('#apply-custom').click();
    }
    await page.locator('#workshop summary').click();const canvas=page.locator('#battlefield canvas');
    const textureCount=Number(await canvas.getAttribute('data-texture-count'));
    await page.locator('#start').click();
    for(let i=0;i<5;i++)await page.locator('#player-slots .slot').nth(i).click();
    const seen=new Set<string>();let peak=0;const started=Date.now();
    while(Date.now()-started<11000){
      const reading=await canvas.evaluate(c=>({rigs:JSON.parse(c.dataset.rigs!) as RigReading[],units:Number(c.dataset.unitCount),textures:Number(c.dataset.textureCount),objects:Number(c.dataset.displayObjects)}));
      peak=Math.max(peak,reading.units);expect(reading.rigs).toHaveLength(reading.units);
      expect(reading.objects).toBe(4+reading.units*2);expect(reading.textures).toBe(textureCount+reading.units);
      for(const rig of reading.rigs){seen.add(rig.facing+':'+rig.appearanceId);expect(rig.anchorError).toBeLessThan(1e-9);expect(rig.supportError).toBeLessThan(1e-9);}
      await page.waitForTimeout(40);
    }
    expect([...seen].sort()).toEqual(['left','right'].flatMap(face=>APPEARANCES.map(a=>face+':'+a.id)).sort());
    expect(peak).toBeGreaterThanOrEqual(5);expect(Number(await page.locator('#hits').textContent())).toBeGreaterThan(0);
    await page.locator('.battle-panel').screenshot({path:`test-results/r2w2-combat-${mobile?'mobile':'desktop'}.png`});
    for(const view of ['friendly','enemy','overview','follow']){await page.locator(`[data-view="${view}"]`).tap();await expect(canvas).toHaveAttribute('data-camera-view',view);}
    await expect(canvas).toHaveAttribute('data-camera-zoom',mobile?'1.5':'1.15');
    await page.locator('#start').click();await expect(canvas).toHaveAttribute('data-rig-count','0');
    await expect(canvas).toHaveAttribute('data-texture-count',String(textureCount));
    await page.locator('#setup').click();await page.locator('#workshop summary').click();
    await page.locator('#custom-slot').selectOption('0');await page.locator('#custom-appearance').selectOption('actor_3_6');await page.locator('#apply-custom').click();
    await page.locator('#start').click();await page.locator('#summon').click();
    await expect.poll(async()=>JSON.parse((await canvas.getAttribute('data-rigs'))!) as RigReading[]).toContainEqual(expect.objectContaining({id:0,appearanceId:'actor_3_6'}));
    expect(errors).toEqual([]);
  });
  for (const mobile of [false,true]) test(`${mobile?'mobile 390x844 touch':'desktop keyboard'}: five independent drafts and duplicate actor apply/restore/replay`, async ({page}) => {
    const errors=observe(page);await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:1000});
    await gotoAnalysis(page);await page.locator('#workshop summary').click();
    await expect(page.locator('.appearance-choice')).toHaveCount(5);await expect(page.locator('#custom-appearance option')).toHaveCount(5);
    const activate=async(selector:string)=>{if(mobile)await page.locator(selector).tap();else{await page.locator(selector).focus();await page.keyboard.press('Space');}};
    for (const [i,a] of APPEARANCES.entries()) {
      await page.locator('#custom-slot').selectOption(String(i));
      await page.locator('#custom-offhand').selectOption('shield');
      await page.locator('#custom-armor').selectOption('heavy_armor');await page.locator('#custom-accessory').selectOption('vital_charm');
      const stats=await page.locator('#custom-stats').textContent();await activate(`[data-appearance="${a.id}"]`);
      await expect(page.locator('#custom-appearance')).toHaveValue(a.id);
      await expect(page.locator('#workshop-preview canvas')).toHaveAttribute('data-appearance-id',a.id);
      expect(await page.locator('#custom-stats').textContent()).toBe(stats);
      await expect(page.locator('#player-slots .slot').nth(i)).toHaveAttribute('data-appearance-id','');
      await activate('#apply-custom');
      for(const side of ['player','bot'])await expect(page.locator(`#${side}-slots .slot`).nth(i)).toHaveAttribute('data-appearance-id',a.id);
    }
    const applied=()=>page.locator('#player-slots .slot').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.appearanceId));
    const expected=APPEARANCES.map(a=>a.id);expect(await applied()).toEqual(expected);
    await page.locator('#custom-slot').selectOption('2');await activate('[data-appearance="actor_3_6"]');
    expect(await applied()).toEqual(expected);await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    await page.locator('#custom-slot').selectOption('0');await expect(page.locator('#draft-status')).toContainText('Đã bỏ nháp');
    await page.locator('#custom-slot').selectOption('2');await expect(page.locator('#custom-appearance')).toHaveValue('actor_2_4');
    await activate('[data-appearance="actor_1_1"]');await activate('#apply-custom');expected[2]='actor_1_1';expect(await applied()).toEqual(expected);
    await page.locator('#workshop').screenshot({path:`test-results/r2w2-workshop-${mobile?'mobile':'desktop'}.png`});
    await activate('#start');await expect(page.locator('#custom-appearance')).toBeDisabled();
    for(const button of await page.locator('.appearance-choice').all())await expect(button).toBeDisabled();
    await activate('#start');await activate('#setup');expect(await applied()).toEqual(expected);
    await expect(page.locator('#custom-appearance')).toHaveValue('actor_1_1');
    await activate('#clear-custom');expected[2]='' as typeof expected[number];expect(await applied()).toEqual(expected);
    await expect(page.locator('#custom-armor')).toHaveValue('');await expect(page.locator('#custom-accessory')).toHaveValue('');
    for(const button of await page.locator('.appearance-choice').all())expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.reload();expect(await applied()).toEqual(['','','','','']);expect(errors).toEqual([]);
  });

  for (const a of APPEARANCES) test(`${a.id}: real sprites, two grips, shields, idle and full attacks in both directions`, async ({page}) => {
    const errors=observe(page);
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await gotoAnalysis(page);await page.locator('#workshop summary').click();
    await page.locator('#custom-appearance').selectOption(a.id);
    const canvas=page.locator('#workshop-preview canvas');
    await expect(canvas).toHaveAttribute('data-visual', /.+/);
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    await page.clock.runFor(50);
    for(const [weapon,offhand,hands] of [['short_sword','empty',1],['axe','shield',1],['axe','empty',2],['spear','empty',2],['war_hammer','shield',1]] as const){
      await page.locator('#custom-weapon').selectOption(weapon);await page.locator('#custom-offhand').selectOption(offhand);
      for(const face of ['right','left']){
        if(face==='left')await page.locator('#flip-preview').click();
        const probe = await canvas.evaluateHandle(c => ({ readings: (async () => {
          const idle:RigReading[]=[],attack:RigReading[]=[];
          const sample=async(out:RigReading[],ms:number)=>{const start=performance.now();await new Promise<void>(resolve=>{const next=()=>{out.push(JSON.parse(c.dataset.visual!));performance.now()-start<ms?requestAnimationFrame(next):resolve();};requestAnimationFrame(next);});};
          await sample(idle,820);document.querySelector<HTMLButtonElement>('#try-attack')!.click();await sample(attack,760);return{idle,attack};
        })() }));
        await page.clock.runFor(1664);
        const samples = await probe.evaluate(value => value.readings);
        await probe.dispose();
        expect([...new Set(samples.idle.map(r=>r.actorFrame))].sort()).toEqual([0,1,2]);
        expect([...new Set(samples.attack.map(r=>r.weaponFrame))].sort()).toEqual([0,1,2]);
        for(const r of [...samples.idle,...samples.attack]){
          expect(r).toMatchObject({appearanceId:a.id,actorTexture:a.id==='actor_1_1'?'lf-actor':`lf-${a.id}`,weaponId:weapon,facing:face,hands,shield:offhand==='shield'});
          expect(r.anchorError).toBeLessThan(1e-9);expect(r.supportError).toBeLessThan(1e-9);
        }
        if(face==='left')await page.locator('#flip-preview').click();
      }
    }
    await page.locator('#custom-weapon').selectOption('bardiche');await page.locator('#apply-custom').click();
    await page.clock.runFor(50);
    await expect(canvas).toHaveAttribute('data-fallback','true');
    await expect(page.locator('#player-slots .slot').first()).toHaveAttribute('data-appearance-id',a.id);
    expect(errors).toEqual([]);
  });
});

for (const actor of APPEARANCES) test(`R2W3 ${actor.id}: 22 mapped weapons, 36 legal grips, both facings and full preview attacks`, async ({page}) => {
  test.setTimeout(120000);
  const errors = observe(page);
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await gotoAnalysis(page); await page.locator('#workshop summary').click();
  await page.locator('#custom-appearance').selectOption(actor.id);
  await expect(page.locator('#workshop-preview canvas')).toHaveAttribute('data-visual', /.+/);
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  await page.clock.runFor(50);
  const variants = ACTIVE_WEAPONS.filter(w=>w.id!=='bardiche').flatMap(w =>
    (w.gripClass==='one_hand' ? [false,true] : [false]).map(shield => ({weapon:w.id,shield,grip:compileBuild(build(w.id,shield)).gripMode})));
  expect(variants).toHaveLength(36);
  // Drive each preview through browser RAF on a fixed clock to avoid dropping poses under host load.
  const probe = await page.evaluateHandle(variants => {
    const c = document.querySelector<HTMLCanvasElement>('#workshop-preview canvas')!;
    const select = (id: string, value: string) => {
      const input = document.querySelector<HTMLSelectElement>(id)!;
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const read = (): RigReading => JSON.parse(c.dataset.visual!);
    const rows: { variant: typeof variants[number]; face: string; idle: RigReading; attack: RigReading[] }[] = [];
    const finished = (async () => {
      for (const variant of variants) {
        select('#custom-weapon', variant.weapon);
        select('#custom-offhand', variant.shield ? 'shield' : 'empty');
        for (const face of ['right', 'left']) {
          await nextFrame();
          await nextFrame();
          const idle = read(), attack: RigReading[] = [];
          document.querySelector<HTMLButtonElement>('#try-attack')!.click();
          const start = performance.now();
          await new Promise<void>(resolve => {
            let swung = false;
            const next = () => {
              const reading = read();
              attack.push(reading);
              const inAttack = reading.actorFrame > 2;
              if ((swung && !inAttack) || performance.now() - start >= 760) { resolve(); return; }
              swung ||= inAttack;
              requestAnimationFrame(next);
            };
            requestAnimationFrame(next);
          });
          rows.push({ variant, face, idle, attack });
          document.querySelector<HTMLButtonElement>('#flip-preview')!.click();
        }
      }
    })();
    return { rows, finished };
  }, variants);
  // Advance only through the actual attacks, including their first recovery frame.
  for (let elapsed = 0; elapsed < 61_000; elapsed += 1_000) {
    await page.clock.runFor(1_000);
    if (await probe.evaluate(value => value.rows.length) === 72) break;
  }
  const rows = await probe.evaluate(value => value.rows);
  expect(rows).toHaveLength(72);
  await probe.evaluate(value => value.finished);
  await probe.dispose();
  for(const {variant,face,idle,attack} of rows){
    expect([...new Set(attack.map(r=>r.weaponFrame))].sort(),`${variant.weapon}/${face}`).toEqual([0,1,2]);
    expect(attack.at(-1)?.actorFrame, `${variant.weapon}/${face} returns to idle`).toBeLessThanOrEqual(2);
    for(const r of [idle,...attack]){
      expect(r).toMatchObject({appearanceId:actor.id,weaponId:variant.weapon,grip:variant.grip,facing:face,shield:variant.shield,hands:variant.grip==='one_hand'?1:2});
      expect(r.anchorError).toBeLessThan(1e-9);expect(r.supportError).toBeLessThan(1e-9);expect(r.anatomicalSupportError).toBeLessThan(.5);
    }
  }
  // A full catalogue preview remains a draft until Apply is explicitly pressed.
  for(const side of ['player','bot'])await expect(page.locator(`#${side}-slots .slot`).first()).toHaveAttribute('data-unit-type','sword');
  expect(errors).toEqual([]);
});

test('R2A.1: the R1D strategy outcome depends on input schedule, with unchanged real economy and combat', async () => {
  const cases = [{ gap: .1, phase: 'won', digest: '274af461da88d87c96054cebe8b56cb7ee5544f2258250fe1364a29b700fcb86' },
    { gap: .2, phase: 'lost', digest: '869e942c182d6f38264bd37147f99909e2ad0d514125cf5579bf2f1f3a5746b7' }];
  const rows = [];
  for (const scenario of cases) {
    const b = new Battle(); b.setLoadout(['sword','axe','shield','spear','hammer']); b.start();
    const order = [2,3,4,0,1], hash = createHash('sha256'); let cursor = 0, next = 0;
    while (b.phase === 'running' && b.elapsed < 180) {
      if (b.elapsed + 1e-9 >= next) { if (b.summon('friendly', order[cursor % 5])) cursor++; next += scenario.gap; }
      b.step(.01); hash.update(JSON.stringify(b));
    }
    expect(b.phase).toBe(scenario.phase);
    // Goldens come from the preserved public R1D source, not a new balance rule.
    expect(hash.digest('hex')).toBe(scenario.digest);
    rows.push({ inputSeconds:scenario.gap, dt:.01, phase:b.phase, elapsed:b.elapsed, hp:[b.playerHp,b.enemyHp], purchases:cursor });
  }
  await test.info().attach('r2a1-schedule-regression', { body:JSON.stringify(rows,null,2),contentType:'application/json' });
});

test('R2A.1: real browser combat and paid input remain deterministic across host delays with a controlled RAF clock', async ({ page }) => {
  test.setTimeout(120000);
  const errors = observe(page);
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await gotoAnalysis(page); await expect(page.locator('#battlefield canvas')).toBeVisible();
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z')); await page.clock.runFor(1000);
  await page.locator('#armory-choices [data-kind="gladiator"]').click();
  await page.locator('#armory-choices [data-kind="hammer"]').click();
  await page.locator('#start').click();
  const order = [2,3,4,0,1], purchases: number[] = []; let ticks = 0, hostDelays = 0;
  while (await page.locator('#battle-status').getAttribute('data-phase') === 'running' && ticks < 105000) {
    if (ticks % 10000 === 0) {
      const before = await page.locator('#battle-status, #gold, #bot-gold, #player-hp, #enemy-hp, #hits, #allies').allTextContents();
      await new Promise(resolve => setTimeout(resolve, 125)); // Host time only; no game state is written.
      expect(await page.locator('#battle-status, #gold, #bot-gold, #player-hp, #enemy-hp, #hits, #allies').allTextContents()).toEqual(before);
      hostDelays++;
    }
    const slot = order[purchases.length % 5];
    const result = await page.locator('#player-slots .slot').nth(slot).evaluate(node => {
      const button = node as HTMLButtonElement, before = Number(document.querySelector('#gold')!.textContent);
      if (button.disabled) return {clicked:false,paid:0};
      button.click(); return {clicked:true,paid:before - Number(document.querySelector('#gold')!.textContent)};
    });
    if (result.clicked) { expect(result.paid).toBe([25,35,40,30,45][slot]); purchases.push(slot); }
    await page.clock.runFor(100); ticks += 100;
  }
  await expect(page.locator('#battle-status')).toHaveAttribute('data-phase','won');
  await expect(page.locator('#enemy-hp')).toHaveText('0 / 240');
  expect(Number(await page.locator('#hits').textContent())).toBeGreaterThan(0);
  expect(purchases).toEqual([2,3,4,0,1,2,3,4,0,1]); expect(hostDelays).toBeGreaterThan(0);
  for (const button of await page.locator('.slot').all()) await expect(button).toBeDisabled();
  await page.locator('#start').click();
  await expect(page.locator('#gold')).toHaveText('100'); await expect(page.locator('#bot-gold')).toHaveText('100');
  await expect(page.locator('#player-hp')).toHaveText('240 / 240'); await expect(page.locator('#enemy-hp')).toHaveText('240 / 240');
  await expect(page.locator('#allies')).toHaveText('0'); await expect(page.locator('#hits')).toHaveText('0');
  await expect(page.locator('#bot-choice')).toHaveText('Bot chưa triệu hồi.');
  for (let i=0;i<5;i++) {
    await expect(page.locator('#player-slots .slot').nth(i)).toHaveAttribute('data-state','ready');
    await expect(page.locator('#bot-slots .slot').nth(i)).toHaveAttribute('data-state','ready');
    await expect(page.locator('#bot-slots .slot').nth(i)).toBeDisabled();
  }
  await expect(page.locator('#player-slots .slot').nth(4)).toHaveAttribute('data-unit-type','hammer');
  await expect(page.locator('#bot-slots .slot').nth(4)).toHaveAttribute('data-unit-type','hammer');
  expect(errors).toEqual([]);
  await test.info().attach('r2a1-clock-host-delay', { body:JSON.stringify({ticks,hostDelays,purchases}),contentType:'application/json' });
});

test.describe('R2W4 presentation', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`${mobile ? 'mobile' : 'desktop'}: paid crowd HUD, preset sprite, panel focus and shield depletion`, async ({ page }) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page); await page.locator('#workshop summary').click();
    for (let slot = 0; slot < 5; slot++) {
      await page.locator('#custom-slot').selectOption(String(slot));
      await page.locator('#custom-weapon').selectOption('short_sword');
      await page.locator('#custom-armor').selectOption('heavy_armor');
      await page.locator('#custom-accessory').selectOption('vital_charm');
      await page.locator('#apply-custom').click();
    }
    await page.locator('[data-equipment="armor"]').focus(); await page.keyboard.press('Enter');
    await expect(page.locator('#equipment-title')).toBeFocused();
    await expect(page.locator('#equipment-panel')).toBeInViewport();
    await page.locator('[data-choice="light_armor"]').tap();
    await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    await expect(page.locator('#equipment-summary')).toContainText('Light Armor · Vital Charm');
    await page.locator('#close-equipment').tap();
    await expect(page.locator('[data-equipment="armor"]')).toBeFocused();
    for (const select of await page.locator('.equipment-position select').all()) expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.locator('#workshop summary').click(); await page.locator('#start').click();
    const canvas = page.locator('#battlefield canvas');
    type Label = { id: number; side: string; members: number[]; text: string; x: number; y: number; width: number; height: number; hp: number; maxHp: number; shieldHp: number; maxShield: number };
    let grouped = false, peak = 0;
    const started = Date.now(), samples: Label[][] = [];
    while (Date.now() - started < 8500) {
      await page.locator('#player-slots .slot').evaluateAll(nodes => { const ready = nodes.find(n => !(n as HTMLButtonElement).disabled); if (ready) (ready as HTMLButtonElement).click(); });
      const { labels, units } = await canvas.evaluate(c => ({ labels: JSON.parse(c.dataset.labels!) as Label[], units: Number(c.dataset.unitCount) }));
      peak = Math.max(peak, units); samples.push(labels);
      expect(new Set(labels.flatMap(l => l.members)).size).toBe(labels.flatMap(l => l.members).length);
      for (const [i, a] of labels.entries()) {
        grouped ||= a.members.length > 1;
        expect(a.text).toContain(a.side === 'friendly' ? 'TA' : 'BOT');
        if (a.members.length > 1) expect(a.text).toContain(`×${a.members.length}`);
        expect(a.maxHp).toBe(compileBuild({ ...build('short_sword'), equipment: { ...build('short_sword').equipment, armor: 'heavy_armor', accessory: 'vital_charm' } }).hp * a.members.length);
        expect(a.hp).toBeGreaterThan(0); expect(a.hp).toBeLessThanOrEqual(a.maxHp);
        for (const b of labels.slice(i + 1)) expect(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y).toBe(false);
      }
      await page.waitForTimeout(80);
    }
    expect(grouped).toBe(true); expect(peak).toBeGreaterThanOrEqual(4);
    await page.locator('.battle-panel').screenshot({ path: test.info().outputPath('crowd.png') });
    await page.locator('#start').click(); await page.locator('#setup').click(); await page.locator('#workshop summary').click();
    for (let slot = 0; slot < 5; slot++) { await page.locator('#custom-slot').selectOption(String(slot)); await page.locator('#clear-custom').click(); }
    await page.locator('#start').click(); await page.locator('#summon').click();
    await expect.poll(async () => JSON.parse((await canvas.getAttribute('data-rigs'))!) as RigReading[]).toContainEqual(
      expect.objectContaining({ weaponId: 'arming_sword', facing: 'right' }),
    );
    await expect.poll(async () => (JSON.parse((await canvas.getAttribute('data-labels'))!) as Label[]).some(l => l.side === 'friendly' && l.text.includes('TK') && !l.text.includes('◇'))).toBe(true);
    await page.locator('#start').click(); await page.locator('#setup').click();
    for (let slot = 0; slot < 5; slot++) {
      await page.locator('#custom-slot').selectOption(String(slot)); await page.locator('#custom-weapon').selectOption('short_sword');
      await page.locator('#custom-armor').selectOption('heavy_armor');
      await page.locator('#custom-accessory').selectOption('vital_charm');
      await page.locator('#custom-offhand').selectOption('shield'); await page.locator('#apply-custom').click();
    }
    await page.locator('#start').click(); await page.locator('#summon').click();
    let shieldSeen = false, depleted = false;
    const shieldStart = Date.now();
    while (Date.now() - shieldStart < 9000 && !depleted) {
      const state = await canvas.evaluate(c => ({ labels: JSON.parse(c.dataset.labels!) as Label[], rigs: JSON.parse(c.dataset.rigs!) as RigReading[] }));
      for (const l of state.labels) {
        expect(l.maxShield).toBe(30 * l.members.length);
        shieldSeen ||= l.shieldHp > 0;
        if (l.shieldHp === 0) {
          depleted = true;
          for (const id of l.members) expect(state.rigs.find(r => r.id === id))
            .toMatchObject({ shield: false, armor: 'heavy_armor', accessory: 'vital_charm' });
        }
      }
      await page.waitForTimeout(60);
    }
    expect(shieldSeen).toBe(true); expect(depleted).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    await test.info().attach('crowd-hud', { body: JSON.stringify({ peak, samples, shieldSeen, depleted }), contentType: 'application/json' });
  });
});

test('R2W5 desktop: equipment changes canvas pixels, follows five actors through attacks and clears for None', async ({ page }) => {
  const errors = observe(page);
  await gotoAnalysis(page);
  await page.locator('#workshop summary').click();
  await page.locator('#still-preview').check();
  const canvas = page.locator('#workshop-preview canvas');
  const read = () => canvas.evaluate(c => JSON.parse(c.dataset.visual!) as RigReading);
  const pixelImage = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.locator('#custom-weapon').selectOption('short_sword');
  await expect.poll(read).toMatchObject({ weaponId: 'short_sword', armor: null, accessory: null });
  const bare = await pixelImage();
  const images = new Set<string>();
  for (const armor of ['', ...TEMP_R2D_ARMORS.map(item => item.id)]) {
    await page.locator('#custom-armor').selectOption(armor);
    for (const accessory of ['', ...TEMP_R2D_ACCESSORIES.map(item => item.id)]) {
      await page.locator('#custom-accessory').selectOption(accessory);
      await expect.poll(read).toMatchObject({ armor: armor || null, accessory: accessory || null });
      images.add(await pixelImage());
    }
  }
  expect(images.size).toBe(16);
  await page.locator('#custom-armor').selectOption('');
  await page.locator('#custom-accessory').selectOption('');
  await expect.poll(read).toMatchObject({ armor: null, accessory: null });
  expect(await pixelImage()).toBe(bare);

  for (const [i, [weaponId, offhand, grip, hands]] of ([
    ['short_sword', 'shield', 'one_hand', 1], ['axe', 'empty', 'two_hand_grip', 2],
    ['spear', 'empty', 'fixed_two_hand', 2], ['short_sword', 'empty', 'one_hand', 1],
    ['spear', 'empty', 'fixed_two_hand', 2],
  ] as const).entries()) {
    const appearanceId = APPEARANCES[i].id;
    const armor = TEMP_R2D_ARMORS[i % 3].id, accessory = TEMP_R2D_ACCESSORIES[i % 3].id;
    await page.locator('#custom-appearance').selectOption(appearanceId);
    await page.locator('#custom-weapon').selectOption(weaponId);
    await page.locator('#custom-offhand').selectOption(offhand);
    await page.locator('#custom-armor').selectOption(armor);
    await page.locator('#custom-accessory').selectOption(accessory);
    for (const facing of ['right', 'left']) {
      const expected = { appearanceId, armor, accessory, weaponId, grip, hands, facing, shield: offhand === 'shield' };
      await expect.poll(read).toMatchObject({ ...expected, actorFrame: 0 });
      const idle = await pixelImage();
      const attack = await canvas.evaluate((node: HTMLCanvasElement) => new Promise<{ pose: RigReading; pixels: string }>(resolve => {
        const deadline = performance.now() + 1500;
        document.querySelector<HTMLButtonElement>('#try-attack')!.click();
        const sample = () => {
          const pose = JSON.parse(node.dataset.visual!) as RigReading;
          if (pose.weaponFrame === 1 || performance.now() > deadline) resolve({ pose, pixels: node.toDataURL() });
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }));
      expect(attack.pose).toMatchObject({ ...expected, weaponFrame: 1 });
      expect(attack.pose.actorFrame).not.toBe(0);
      expect(attack.pose.anchorError).toBeLessThan(1e-9);
      expect(attack.pose.supportError).toBeLessThan(1e-9);
      expect(attack.pixels).not.toBe(idle);
      await expect.poll(read).toMatchObject({ actorFrame: 0 });
      await page.locator('#flip-preview').click();
    }
  }
  await expect(page.locator('#custom-status')).toContainText('0/5 Custom');
  expect(errors).toEqual([]);
});

test.describe('R2W5 mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('five applied gear profiles, paid Player/Bot, draft isolation and rig cleanup', async ({ page }) => {
    const errors = observe(page);
    await gotoAnalysis(page);
    await page.locator('#workshop summary').tap();
    const preview = page.locator('#workshop-preview canvas');
    const fight = page.locator('#battlefield canvas');
    const readPreview = () => preview.evaluate(node => JSON.parse(node.dataset.visual!) as RigReading);
    const readFight = () => fight.evaluate(node => JSON.parse(node.dataset.rigs!) as RigReading[]);
    const profiles = APPEARANCES.map(({ id }, i) => ({
      appearanceId: id, weaponId: i === 1 ? 'spear' : 'short_sword',
      armor: TEMP_R2D_ARMORS[i]?.id ?? null, accessory: TEMP_R2D_ACCESSORIES[(i + 1) % 3].id,
    }));
    for (const [slot, profile] of profiles.entries()) {
      await page.locator('#custom-slot').selectOption(String(slot));
      await page.locator('#custom-appearance').selectOption(profile.appearanceId);
      await page.locator('#custom-weapon').selectOption(profile.weaponId);
      await page.locator('#custom-offhand').selectOption(slot === 0 ? 'shield' : 'empty');
      await page.locator('#custom-armor').selectOption(profile.armor ?? '');
      await page.locator('#custom-accessory').selectOption(profile.accessory);
      await expect.poll(readPreview).toMatchObject(profile);
      await page.locator('#apply-custom').tap();
      for (const side of ['player', 'bot']) await expect(page.locator(`#${side}-slots .slot`).nth(slot))
        .toHaveAttribute('data-appearance-id', profile.appearanceId);
    }
    const summaries = page.locator('.build-summary small');
    const applied = await summaries.allTextContents();
    await page.locator('#custom-slot').selectOption('0');
    await page.locator('#custom-armor').selectOption('heavy_armor');
    await page.locator('#custom-accessory').selectOption('');
    await expect.poll(readPreview).toMatchObject({ armor: 'heavy_armor', accessory: null });
    await expect(page.locator('#draft-status')).toContainText('Nháp chưa áp dụng');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#start').tap();
    await page.locator('#summon').tap();
    await expect.poll(readFight).toEqual(expect.arrayContaining([expect.objectContaining({ ...profiles[0], facing: 'right', shield: true })]));
    await expect.poll(async () => (await readFight()).some(r => r.facing === 'left')).toBe(true);
    for (const rig of await readFight()) expect(rig).toMatchObject(profiles.find(p => p.appearanceId === rig.appearanceId)!);
    await page.locator('#start').tap();
    await expect(fight).toHaveAttribute('data-rig-count', '0');
    await page.locator('#setup').tap();
    expect(await summaries.allTextContents()).toEqual(applied);
    for (const [slot, profile] of profiles.entries()) {
      await page.locator('#custom-slot').selectOption(String(slot));
      await expect.poll(readPreview).toMatchObject(profile);
    }
    await page.locator('#clear-custom').tap();
    await expect.poll(readPreview).toMatchObject({ armor: null, accessory: null });
    expect((await summaries.allTextContents()).slice(0, 4)).toEqual(applied.slice(0, 4));
    expect(errors).toEqual([]);
  });
});

test.describe('R2A production workshop', () => {
  test.use({ hasTouch: true });
  for (const mobile of [false, true]) test(`R2D ${mobile ? 'mobile touch 390x844' : 'desktop keyboard'}: equipment per slot, duplicates, restore, paid summon and replay`, async ({ page }) => {
    const errors = observe(page);
    await page.setViewportSize(mobile ? {width:390,height:844} : {width:1440,height:1000});
    await gotoAnalysis(page);
    await page.locator('#workshop summary').focus(); await page.keyboard.press('Enter');
    const activate = async (selector: string) => {
      if (mobile) await page.locator(selector).tap();
      else { await page.locator(selector).focus(); await page.keyboard.press('Enter'); }
    };
    const armors = ['heavy_armor','light_armor','chain_armor','','heavy_armor'];
    const accessories = ['vital_charm','whetstone','swift_charm','','vital_charm'];
    await expect(page.locator('#custom-armor option')).toHaveCount(4);
    await expect(page.locator('#custom-accessory option')).toHaveCount(6);
    for (let i=0;i<5;i++) {
      await page.locator('#custom-slot').selectOption(String(i));
      await page.locator('#custom-offhand').selectOption('shield');
      await page.locator('#custom-armor').selectOption(armors[i]);
      await page.locator('#custom-accessory').selectOption(accessories[i]);
      const p=compileBuild(equipped('axe',true,armors[i]||null,accessories[i]||null));
      await expect(page.locator('#custom-stats')).toContainText(`HP thân ${p.hp} / HP Khiên 30`);
      await expect(page.locator('#custom-stats')).toContainText(`Tốc ${p.speed} · Giá ${p.cost} Vàng · CD ${p.cooldown}s`);
      await activate('#apply-custom');
      for (const side of ['player','bot']) await expect(page.locator(`#${side}-slots .slot`).nth(i)).toContainText(`${p.cost}`);
    }
    const summaries = page.locator('#slot-summaries .build-summary');
    const summaryData = () => summaries.evaluateAll(nodes => nodes.map(n => Array.from(n.querySelectorAll('strong,.summary-name,small.dev-only')).map(c=>c.textContent).join('|')));
    const before = await summaryData();
    await page.locator('#custom-slot').selectOption('1');
    await page.locator('#custom-armor').selectOption('heavy_armor'); // Unapplied draft must not leak.
    await page.locator('#custom-slot').selectOption('0');
    await expect(page.locator('#custom-armor')).toHaveValue('heavy_armor');
    await expect(page.locator('#custom-accessory')).toHaveValue('vital_charm');
    await page.locator('#custom-slot').selectOption('1');
    await expect(page.locator('#custom-armor')).toHaveValue('light_armor');
    expect(await summaryData()).toEqual(before);
    await activate('#clear-custom');
    for (const slot of [0,2,3,4]) expect((await summaryData())[slot]).toBe(before[slot]);
    await expect(page.locator('#custom-armor')).toHaveValue('');
    await expect(page.locator('#custom-accessory')).toHaveValue('');
    await page.locator('#custom-offhand').selectOption('shield');
    await page.locator('#custom-armor').selectOption('light_armor');
    await page.locator('#custom-accessory').selectOption('whetstone');
    await activate('#apply-custom');
    expect(await summaryData()).toEqual(before);
    await page.screenshot({path:`test-results/r2d-${mobile?'mobile':'desktop'}-equipment.png`,fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await activate('#start');
    await expect(page.locator('#custom-armor')).toBeDisabled();
    await expect(page.locator('#custom-accessory')).toBeDisabled();
    const button = page.locator('#summon');
    await button.evaluate(node => {
      node.addEventListener('click',()=>{(node as HTMLElement).dataset.before=document.querySelector('#gold')!.textContent!;},{capture:true,once:true});
      node.addEventListener('click',()=>{(node as HTMLElement).dataset.after=document.querySelector('#gold')!.textContent!;},{once:true});
    });
    await activate('#summon');
    expect(await button.evaluate(n=>Number((n as HTMLElement).dataset.before)-Number((n as HTMLElement).dataset.after))).toBe(60);
    await expect(button).toHaveAttribute('data-state','cooling');
    await activate('#start'); // Replay while running retains all five equipped builds.
    await activate('#setup');
    expect(await summaryData()).toEqual(before);
    for (let i=0;i<5;i++) {
      await page.locator('#custom-slot').selectOption(String(i));
      await expect(page.locator('#custom-armor')).toHaveValue(armors[i]);
      await expect(page.locator('#custom-accessory')).toHaveValue(accessories[i]);
    }
    expect(errors).toEqual([]);
  });
  for (const mobile of [false, true]) test(`R2C production ${mobile ? '390x844 touch' : 'desktop keyboard'}: five drafts, exact mirror, isolated restore, purchases and replay`, async ({ page }) => {
    test.setTimeout(90000);
    const errors = observe(page);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await gotoAnalysis(page); await expect(page.locator('#battlefield canvas')).toBeVisible();
    await expect(page.locator('#workshop')).not.toHaveAttribute('open');
    await page.locator('#workshop summary').focus(); await page.keyboard.press('Enter');
    const summaries = page.locator('#slot-summaries .build-summary');
    await expect(summaries).toHaveCount(5);
    await expect(page.locator('#custom-weapon')).toHaveCount(1);
    await page.locator('#custom-weapon').selectOption('club');
    await page.locator('#custom-slot').selectOption('1');
    await expect(page.locator('#draft-status')).toContainText('Đã bỏ nháp chưa áp dụng của slot 1');
    await expect(page.locator('#custom-weapon')).toHaveValue('axe');
    await expect(page.locator('#summon')).toHaveAttribute('data-unit-type','sword');
    for (let slot = 0; slot < 5; slot++) {
      if (mobile) await summaries.nth(slot).tap();
      else { await summaries.nth(slot).focus(); await page.keyboard.press('Enter'); }
      await expect(summaries.nth(slot)).toHaveAttribute('aria-pressed','true');
      const p = compileBuild(fiveBuilds[slot]);
      await page.locator('#custom-weapon').selectOption(p.weaponId);
      await page.locator('#custom-offhand').selectOption(p.shieldHp ? 'shield' : 'empty');
      await page.locator('#apply-custom').click();
      await expect(summaries.nth(slot)).toContainText('Custom');
      await expect(summaries.nth(slot)).toContainText(p.name);
      await expect(summaries.nth(slot)).toContainText(`${p.cost} Vàng`);
      await expect(page.locator('#draft-status')).toContainText('Đang xem bản đã áp dụng');
    }
    await expect(page.locator('#custom-status')).toContainText('5/5 Custom');
    const applied = await summaries.allTextContents();
    await page.locator('#custom-slot').selectOption('2');
    await expect(page.locator('#custom-offhand')).toHaveValue('shield');
    await page.locator('#custom-weapon').selectOption('club');
    await page.locator('#custom-slot').selectOption('0');
    await expect(page.locator('#custom-weapon')).toHaveValue('spear');
    await expect(page.locator('#custom-offhand')).toHaveValue('empty');
    expect(await summaries.allTextContents()).toEqual(applied.map((text, slot) => text.replace(slot === 4 ? 'Đang sửa slot này' : `Sửa slot ${slot + 1}`, slot === 0 ? 'Đang sửa slot này' : `Sửa slot ${slot + 1}`)));
    await page.locator('#custom-slot').selectOption('2');
    await expect(page.locator('#custom-weapon')).toHaveValue('axe');
    // An unapplied draft must not enter combat, even when Start is pressed.
    await page.locator('#custom-weapon').selectOption('club');
    await page.screenshot({ path: `test-results/r2c-${mobile ? 'mobile' : 'desktop'}-workshop.png`, fullPage: true });
    for (let slot = 0; slot < 5; slot++) {
      await page.locator('#start').click();
      await expect(page.locator('#workshop-controls')).toHaveJSProperty('disabled', true);
      await expect(summaries.nth(slot)).toBeDisabled();
      const p = compileBuild(fiveBuilds[slot]);
      for (const side of ['player', 'bot']) {
        const cards = page.locator(`#${side}-slots .slot`); await expect(cards).toHaveCount(5);
        for (let i = 0; i < 5; i++) {
          const q = compileBuild(fiveBuilds[i]);
          await expect(cards.nth(i)).toHaveAttribute('data-unit-type', `custom:${q.weaponId}:${q.shieldHp}`);
          await expect(cards.nth(i)).toContainText(`DMG ${q.damage}`);
          await expect(cards.nth(i)).toContainText(`${q.cost} Vàng`);
          if (side === 'bot') await expect(cards.nth(i)).toBeDisabled();
        }
      }
      const button = page.locator('#player-slots .slot').nth(slot);
      const purchase = await button.evaluate(node => {
        const before = Number(document.querySelector('#gold')!.textContent);
        (node as HTMLButtonElement).click();
        return { paid: before - Number(document.querySelector('#gold')!.textContent), state: (node as HTMLElement).dataset.state };
      });
      expect(purchase).toEqual({ paid: p.cost, state: 'cooling' });
      await expect(page.locator('#allies')).toHaveText('1');
      await button.dispatchEvent('click'); await expect(page.locator('#allies')).toHaveText('1');
    }
    await expect(page.locator('#bot-choice')).toContainText('Bot:', { timeout: 3000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/r2c-${mobile ? 'mobile' : 'desktop'}-battle.png`, fullPage: true });
    await page.locator('#setup').click();
    await expect(page.locator('#custom-slot')).toHaveValue('2');
    await expect(page.locator('#custom-weapon')).toHaveValue('axe');
    await expect(page.locator('#custom-offhand')).toHaveValue('shield');
    await page.locator('#custom-weapon').selectOption('club'); await page.locator('#apply-custom').click();
    for (const side of ['player','bot']) {
      await expect(page.locator(`#${side}-slots .slot`).nth(0)).toHaveAttribute('data-unit-type','custom:spear:0');
      await expect(page.locator(`#${side}-slots .slot`).nth(2)).toHaveAttribute('data-unit-type','custom:club:30');
    }
    await page.locator('#clear-custom').click();
    await expect(page.locator('#custom-status')).toContainText('4/5 Custom');
    for (let i = 0; i < 5; i++) for (const side of ['player','bot']) {
      const p = compileBuild(fiveBuilds[i]);
      await expect(page.locator(`#${side}-slots .slot`).nth(i)).toHaveAttribute('data-unit-type', i === 2 ? 'shield' : `custom:${p.weaponId}:${p.shieldHp}`);
    }
    for (const button of await summaries.all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    expect(await page.locator('#player-slots .slot').evaluateAll(nodes => nodes.map(n => (n as HTMLElement).dataset.unitType))).toEqual(DEFAULT_LOADOUT);
    expect(errors).toEqual([]);
  });

  test('R2C real clock: five custom builds fight the paying Bot to a terminal outcome without state injection', async ({ page }) => {
    test.setTimeout(150000);
    const errors = observe(page); await gotoAnalysis(page); await page.locator('#workshop summary').click();
    for (let slot = 0; slot < 5; slot++) {
      const p = compileBuild(fiveBuilds[slot]);
      await page.locator('#custom-slot').selectOption(String(slot));
      await page.locator('#custom-weapon').selectOption(p.weaponId);
      await page.locator('#custom-offhand').selectOption(p.shieldHp ? 'shield' : 'empty');
      await page.locator('#apply-custom').click();
    }
    await page.locator('#start').click(); const started = Date.now(); let cursor = 0, botSeen = false;
    const purchases: number[] = [];
    while (await page.locator('#battle-status').getAttribute('data-phase') === 'running' && Date.now() - started < 125000) {
      const slot = [2,0,1,3,4][cursor % 5];
      const paid = await page.locator('#player-slots .slot').nth(slot).evaluate(node => {
        const button = node as HTMLButtonElement; if (button.disabled) return undefined;
        const gold = Number(document.querySelector('#gold')!.textContent); button.click();
        return gold - Number(document.querySelector('#gold')!.textContent);
      });
      if (paid !== undefined) { expect(paid).toBe(compileBuild(fiveBuilds[slot]).cost); purchases.push(slot); cursor++; }
      if ((await page.locator('#bot-choice').textContent())!.startsWith('Bot:')) botSeen = true;
      await page.waitForTimeout(100);
    }
    const outcome = await page.locator('#battle-status').getAttribute('data-phase');
    expect(['won','lost']).toContain(outcome); expect(botSeen).toBe(true); expect(purchases.length).toBeGreaterThan(5);
    expect(Number(await page.locator('#hits').textContent())).toBeGreaterThan(0);
    await page.screenshot({ path: 'test-results/r2c-real-clock-outcome.png', fullPage: true });
    await test.info().attach('r2c-real-clock', { body: JSON.stringify({ outcome, wallSeconds: (Date.now()-started)/1000, purchases }), contentType: 'application/json' });
    expect(errors).toEqual([]);
  });

  test('R2B mobile grouped select, special previews, draft/apply/replay/setup and keyboard/touch', async ({ page }) => {
    const errors=observe(page);await page.setViewportSize({width:390,height:844});await gotoAnalysis(page);
    await page.locator('#workshop summary').focus();await page.keyboard.press('Enter');
    await expect(page.locator('#custom-weapon optgroup')).toHaveCount(6);
    await expect(page.locator('#custom-weapon option')).toHaveCount(28);
    await page.locator('#custom-slot').selectOption('3');
    await page.locator('#custom-weapon').selectOption('spear');
    await expect(page.locator('#custom-behavior')).toContainText('Tự lùi 48/s');
    await expect(page.locator('#custom-stats')).toContainText('Tầm 58');
    await page.locator('#custom-weapon').selectOption('war_hammer');
    await expect(page.locator('#custom-behavior')).toContainText('AOE +10 trong 40');
    await page.locator('#custom-weapon').selectOption('falchion');
    await expect(page.locator('#custom-behavior')).toContainText('Đơn mục tiêu');
    await expect(page.locator('#custom-stats')).toContainText('Damage mỗi hit 26');
    await page.locator('#custom-offhand').selectOption('shield');
    await expect(page.locator('#custom-stats')).toContainText('Damage mỗi hit 20');
    await expect(page.locator('#player-slots .slot').nth(3)).toHaveAttribute('data-unit-type','gladiator');
    await page.locator('#apply-custom').tap();
    for(const side of ['player','bot']) await expect(page.locator(`#${side}-slots .slot`).nth(3)).toHaveAttribute('data-unit-type','custom:falchion:30');
    await page.locator('#start').tap();
    await expect(page.locator('#custom-weapon')).toBeDisabled();
    await page.locator('#start').tap();
    await expect(page.locator('#player-slots .slot').nth(3)).toHaveAttribute('data-unit-type','custom:falchion:30');
    await page.locator('#setup').tap();
    await expect(page.locator('#custom-weapon')).toHaveValue('falchion');
    await expect(page.locator('#custom-offhand')).toHaveValue('shield');
    await expect(page.locator('#custom-slot')).toHaveValue('3');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
  test('desktop: a greatsword custom formation beats the live Bot and preserves its build on replay', async ({ page }) => {
    test.setTimeout(100000);
    const errors = observe(page); await gotoAnalysis(page);
    await page.locator('#workshop summary').click();
    await page.locator('#custom-slot').selectOption('1'); await page.locator('#custom-weapon').selectOption('greatsword');
    await page.locator('#apply-custom').click(); await page.locator('#start').click();
    let cursor = 0, captured = false; const order = [2,4,1,0,3]; const started = Date.now();
    while (await page.locator('#battle-status').getAttribute('data-phase') === 'running' && Date.now()-started < 85000) {
      const clicked = await page.locator('#player-slots .slot').nth(order[cursor % 5]).evaluate(node => {
        const b = node as HTMLButtonElement; if (b.disabled) return false; b.click(); return true;
      });
      if (clicked) cursor++;
      if (!captured && Date.now()-started > 8000) { await page.screenshot({path:'test-results/r2a-desktop-battle.png',fullPage:true}); captured = true; }
      await page.waitForTimeout(100);
    }
    await expect(page.locator('#battle-status')).toHaveAttribute('data-phase','won');
    await page.screenshot({path:'test-results/r2a-desktop-win.png',fullPage:true});
    await page.locator('#start').click();
    await expect(page.locator('#summon-2')).toHaveAttribute('data-unit-type','custom:greatsword:0');
    await expect(page.locator('#gold')).toHaveText('100'); await expect(page.locator('#bot-gold')).toHaveText('100');
    await expect(page.locator('#player-hp')).toHaveText('240 / 240');
    expect(errors).toEqual([]);
  });
  for (const [i, weapon] of ACTIVE_WEAPONS.entries()) test(`UI ${weapon.id}: one replacement, real summon/CD/gold, symmetric Bot slot and completed match`, async ({ page }) => {
    const errors = observe(page); await gotoAnalysis(page);
    await expect(page.locator('#workshop')).not.toHaveAttribute('open');
    await page.locator('#workshop summary').click();
    await expect(page.locator('#custom-weapon option')).toHaveCount(28);
    const slot = i % 5;
    await page.locator('#custom-slot').selectOption(String(slot));
    await page.locator('#custom-weapon').selectOption(weapon.id);
    const shield = weapon.id === 'axe';
    if (shield) await page.locator('#custom-offhand').selectOption('shield');
    const p = compileBuild(build(weapon.id, shield));
    if (weapon.gripClass !== 'one_hand') {
      await expect(page.locator('#custom-offhand option[value="shield"]')).toHaveJSProperty('disabled', true);
      await expect(page.locator('#grip-note')).toContainText('Vũ khí hai tay cố định');
    }
    await expect(page.locator('#custom-stats')).toContainText(`Damage mỗi hit ${p.damage}`);
    await page.locator('#apply-custom').click();
    for (const side of ['player','bot']) {
      const slots = page.locator(`#${side}-slots .slot`); await expect(slots).toHaveCount(5);
      await expect(slots.nth(slot)).toHaveAttribute('data-unit-type', `custom:${weapon.id}:${p.shieldHp}`);
      for (let j = 0; j < 5; j++) if (j !== slot) await expect(slots.nth(j)).toHaveAttribute('data-unit-type', DEFAULT_LOADOUT[j]);
    }
    await page.locator('#start').click();
    await expect(page.locator('#workshop-controls')).toHaveJSProperty('disabled', true);
    await expect(page.locator('#custom-weapon')).toBeDisabled();
    await expect(page.locator('#apply-custom')).toBeDisabled();
    const button = page.locator('#player-slots .slot').nth(slot);
    // Observe both sides of this native click in the same event task, excluding income between browser round trips.
    await button.evaluate(node => {
      const b = node as HTMLButtonElement;
      b.addEventListener('click', () => { b.dataset.paidBefore = document.querySelector('#gold')!.textContent!; }, {capture:true,once:true});
      b.addEventListener('click', () => { b.dataset.paidAfter = document.querySelector('#gold')!.textContent!; }, {once:true});
    });
    await button.click(); await expect(page.locator('#allies')).toHaveText('1');
    await expect(button).toHaveAttribute('data-state','cooling');
    const paid = await button.evaluate(node => Number((node as HTMLElement).dataset.paidBefore) - Number((node as HTMLElement).dataset.paidAfter));
    expect(paid).toBe(p.cost);
    await button.dispatchEvent('click'); await expect(page.locator('#allies')).toHaveText('1');
    await expect(page.locator('#battle-status')).toHaveAttribute('data-phase','lost',{timeout:35000});
    expect(Number(await page.locator('#hits').textContent())).toBeGreaterThan(0);
    await page.locator('#start').click();
    await expect(button).toHaveAttribute('data-unit-type',`custom:${weapon.id}:${p.shieldHp}`);
    await page.locator('#setup').click(); await expect(page.locator('#workshop-controls')).toHaveJSProperty('disabled', false);
    await expect(page.locator('#custom-weapon')).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('R2C mobile 390x844: keyboard/touch grip preview, shield lock, independent slots, restart and restore one preset', async ({ page }) => {
    const errors = observe(page); await page.setViewportSize({width:390,height:844}); await gotoAnalysis(page);
    await page.locator('#workshop summary').focus(); await page.keyboard.press('Enter');
    await page.locator('#custom-weapon').selectOption('axe');
    await expect(page.locator('#custom-stats')).toContainText('Damage mỗi hit 34');
    await expect(page.locator('#grip-note')).toContainText('Cầm hai tay (+30%');
    await page.locator('#custom-offhand').selectOption('shield');
    await expect(page.locator('#custom-stats')).toContainText('HP thân 60 / HP Khiên 30');
    await expect(page.locator('#custom-stats')).toContainText('Damage mỗi hit 26');
    await page.locator('#apply-custom').tap();
    await page.locator('#custom-slot').selectOption('4');
    await expect(page.locator('#custom-offhand')).toHaveValue('empty');
    await page.locator('#custom-offhand').selectOption('shield');
    await page.locator('#apply-custom').focus(); await page.keyboard.press('Space');
    await expect(page.locator('#summon')).toHaveAttribute('data-unit-type','custom:axe:30');
    await expect(page.locator('#summon-5')).toHaveAttribute('data-unit-type','custom:axe:30');
    await page.screenshot({path:'test-results/r2a-workshop-mobile-shield.png',fullPage:true});
    await page.locator('#custom-weapon').selectOption('greatsword');
    await expect(page.locator('#custom-offhand')).toHaveValue('empty');
    await expect(page.locator('#custom-offhand option[value="shield"]')).toHaveJSProperty('disabled', true);
    await page.locator('#apply-custom').tap();
    await page.screenshot({path:'test-results/r2a-workshop-mobile-greatsword.png',fullPage:true});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#start').tap(); await page.locator('#summon-5').tap();
    await expect(page.locator('#allies')).toHaveText('1');
    await page.screenshot({path:'test-results/r2a-battle-mobile.png',fullPage:true});
    await page.locator('#start').tap();
    await expect(page.locator('#summon-5')).toHaveAttribute('data-unit-type','custom:greatsword:0');
    await page.locator('#setup').tap(); await page.locator('#clear-custom').tap();
    for (const side of ['player','bot']) expect(await page.locator(`#${side}-slots .slot`).evaluateAll(nodes => nodes.map(n => (n as HTMLElement).dataset.unitType))).toEqual(['custom:axe:30', ...DEFAULT_LOADOUT.slice(1)]);
    expect(errors).toEqual([]);
  });
});

test.describe('R5 Card Guide', () => {
  test('all 72 entries have compiler-verified installation examples and validator-sourced results', () => {
    const cards = [...SUPPORT_CARDS];
    expect(cards).toHaveLength(72);
    for (const card of cards) {
      const rules = cardEquipmentGuide(card);
      expect(shortCardEffect(card)).toBe(card.description.replace(/\bTEMP_R3[A-Z0-9_]* · /g, '')
        .replace('stack thiêu đốt', 'lượt thiêu đốt').replace('Giày hoặc trang sức cho ', 'Cho '));
      expect(cardActivation(card)).not.toBe('');
      expect(validateBuild(rules.allowed).valid).toBe(true);
      expect(profileCards(compileBuild(rules.allowed)).map(entry => entry.id)).toContain(card.definition.id);
      if (rules.denied) {
        expect(validateBuild(rules.denied).valid).toBe(false);
        expect(cardFit(rules.denied, card).reason).not.toBe('');
      }
      for (const weapon of BUILD_WEAPONS) {
        const build = { ...rules.allowed, equipment: { ...rules.allowed.equipment, mainHand: weapon.id } };
        const actual = cardFit(build, card);
        expect(actual.valid).toBe(validateBuild(build).valid);
        if (!actual.valid) expect(actual.reason).not.toContain('trang bị đúng điều kiện');
      }
    }
    const spell = findSupportCard('r3_19')!;
    const near = cardFit(equipped('spellbook'), spell);
    expect(near.valid).toBe(true);
    expect(missingActivation(spell, near.candidate)).toContain('ít nhất hai hệ');
    const armed = { ...near.candidate, equipment: { ...near.candidate.equipment, socketRarity: { weapon: 'Siêu hiếm' as const } },
      cardSockets: { ...near.candidate.cardSockets, weapon: ['fire_enchant_20', 'ice_enchant_21'] as const } };
    expect(validateBuild(armed).valid).toBe(true);
    expect(missingActivation(spell, armed)).toContain('hệ thứ ba');
  });

  test('the library exposes all 72 quick descriptions without opening Details or leaving extra tooltips', async ({ page }) => {
    await gotoAnalysis(page);
    await page.locator('#workshop summary').click();
    await page.locator('#open-card-library').click();
    const dialog = page.locator('#card-library');
    const tooltip = page.locator('#card-quick-view');
    for (const card of [...SUPPORT_CARDS].sort((a, b) => a.definition.sourceStt - b.definition.sourceStt)) {
      const quick = dialog.getByRole('button', { name: 'Xem nhanh #' + card.definition.sourceStt + ' ' + card.definition.name, exact: true });
      await quick.click();
      await expect(tooltip).toBeVisible();
      await expect(tooltip.locator('p')).toHaveText(shortCardEffect(card));
      await expect(dialog.locator('#card-library-detail')).toBeHidden();
      await expect(tooltip).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(tooltip).toBeHidden();
      await expect(dialog).toBeVisible();
    }
  });

  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) {
    test(`${width}x${height} quick view, draft compatibility and input isolation`, async ({ browser, baseURL }, info) => {
      const desktop = width >= 1000;
      const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: !desktop, isMobile: !desktop, reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        const errors = observe(page);
        await page.goto('./');
        await page.locator('#go-workshop').click();
        await page.locator('[data-inventory="cards"]').click();
        const panel = page.locator('#inline-cards'), tooltip = page.locator('#card-quick-view');
        const search = panel.getByRole('searchbox');
        const tile = (n: number) => panel.locator(`[data-card-stt="${n}"]`);
        const quick = (n: number) => tile(n).locator('..').locator('.card-quick-button');
        const detail = (n: number) => tile(n).locator('..').locator('.card-info');
        await search.fill('#3');
        const initial = await page.locator('#draft-status').innerText();
        if (desktop) {
          await tile(3).hover();
          await expect(tooltip).toBeVisible();
          await page.mouse.move(1, 1);
          await expect(tooltip).toBeHidden();
          await search.focus();
          await page.keyboard.press('Tab');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Tab');
          await expect(tile(3)).toBeFocused();
          await expect(tooltip).toBeVisible();
        } else {
          await quick(3).tap();
          await expect(tooltip).toBeVisible();
        }
        await expect(tooltip).toContainText('Giảm 90% tầm đánh, tối thiểu 18.');
        expect(await tooltip.evaluate(node => {
          const r = node.getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
            && node.scrollHeight <= node.clientHeight + 1;
        })).toBe(true);
        await page.screenshot({ path: info.outputPath(`r5-${width}x${height}-quick.png`) });
        await page.keyboard.press('Escape');
        await expect(tooltip).toBeHidden();
        await expect(page.locator('#draft-status')).toHaveText(initial);
        await search.fill('#41');
        await expect(tile(41)).toBeDisabled();
        await expect(tile(41)).toContainText('không hỗ trợ thẻ này');
        await panel.getByLabel('Chỉ hiện thẻ tương thích').check();
        await expect(tile(41)).toHaveCount(0);
        await panel.getByLabel('Chỉ hiện thẻ tương thích').uncheck();
        await page.locator('[data-equipment="weapon"]').click();
        await page.locator('#equipment-choices [data-choice="mace"]').click();
        await page.locator('[data-inventory="cards"]').click();
        await search.fill('#41');
        await expect(tile(41)).toBeEnabled();
        await tile(41).click();
        const socket = page.locator('#card-sockets').getByRole('button', { name: /^Xem nhanh #41 / });
        if (desktop) await socket.click();
        else await socket.tap();
        await expect(tooltip).toContainText('20% sát thương thực');
        await expect(page.getByRole('button', { name: /^Gỡ #41 / })).toHaveCount(1);
        await page.locator('#tab-prepare').click();
        await expect(tooltip).toBeHidden();
        await page.locator('#go-workshop').click();
        await page.locator('[data-inventory="cards"]').click();
        await search.fill('#19');
        await expect(tile(19)).toContainText('Kích hoạt nếu gắn');
        await detail(19).click();
        const dialog = page.locator('#card-library');
        await expect(dialog.locator('#card-detail-activation-note')).toContainText('ít nhất hai hệ');
        await expect(dialog.locator('#card-detail-action')).toBeEnabled();
        await expect(dialog.locator('#card-detail-interactions')).toContainText('#71');
        await dialog.locator('#card-detail-activation-note').scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`r5-${width}x${height}-guide.png`) });
        await expect(tooltip).toHaveCount(1);
        expect(errors).toEqual([]);
      } finally { await context.close(); }
    });
  }
});

test.describe('R5 Mobile and Combat Readability', () => {
  test('HUD glyphs follow the living instance and clear on reset', () => {
    const graphics = { setDepth() { return this; }, clear() {}, destroy() {} };
    const fixture = { add: { graphics: () => graphics } } as unknown as ConstructorParameters<typeof CombatVFX>[0];
    const vfx = new CombatVFX(fixture);
    const unit = assassin();
    const other = { ...assassin(), id: 1 };
    unit.frozenUntil = .5;
    unit.burn = [{ next: .4, until: 1, interval: 1, damage: 1 }];
    unit.r3!.poison = [{ next: .4, ticks: 1, sourceId: other.id }];
    const read = (round: number, time: number) => {
      vfx.begin(round === 1 ? [unit, other] : [], { round, time, events: [] }, time, 0, DEMO.width, true, true, true);
      return [vfx.hudStatusMask(unit.id), vfx.hudStatusMask(other.id)];
    };
    expect(read(1, 0)).toEqual([7, 0]);
    expect(read(1, .5)).toEqual([6, 0]);
    unit.hp = 0;
    expect(read(1, .5)).toEqual([0, 0]);
    expect(read(2, 0)).toEqual([0, 0]);
    vfx.destroy();
  });

  for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [667, 375]]) {
    test(`${width}x${height} keeps combat actions accessible and input isolated during resize`, async ({ browser, baseURL }, info) => {
      const touch = width < 1000;
      const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch, isMobile: touch });
      try {
        const page = await context.newPage(), errors = observe(page);
        const activate = (selector: string) => touch ? page.locator(selector).tap() : page.locator(selector).press('Enter');
        await page.goto('./');
        await activate('#open-settings');
        await expect(page.locator('#settings')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#open-settings')).toBeFocused();
        await activate('[data-stage="training"]');
        await activate('#tab-battle');
        const upgrade = page.locator('#upgrade-storage'), summon = page.locator('#summon');
        await expect(upgrade).toBeDisabled();
        await expect(summon).toBeDisabled();
        await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
        await activate('#play-start');
        await expect(page.locator('#battle-status')).toHaveAttribute('data-phase', 'running');
        const canvas = page.locator('#battlefield canvas');
        const board = page.locator('#battle-panel'), economy = page.locator('#battle-economy');
        await board.scrollIntoViewIfNeeded();
        if (touch && width > height) {
          await expect(board).toBeInViewport({ ratio: .7 });
          await expect(summon).toBeInViewport();
          expect((await economy.boundingBox())!.x).toBeGreaterThan((await board.boundingBox())!.x);
        }
        for (const id of ['#summon', '#upgrade-storage', '[data-view="overview"]']) {
          expect((await page.locator(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await activate('[data-view="overview"]');
        await expect(canvas).toHaveAttribute('data-camera-view', 'overview');
        await expect(page.locator('#gold')).toHaveText('100');
        await expect(canvas).toHaveAttribute('data-unit-count', '0');
        await activate('#summon');
        await expect(canvas).toHaveAttribute('data-unit-count', '1');
        await expect(page.locator('#gold')).toHaveText('75');
        await activate('#upgrade-storage');
        await expect(page.locator('#gold')).toHaveText('35');
        await expect(page.locator('#gold-limit')).toHaveText('175');
        await board.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`r5-layout-${width}x${height}.png`) });
        const canvasSize = () => canvas.evaluate(node => [node.getAttribute('width'), node.getAttribute('height')]);
        const previous = await canvasSize();
        await page.setViewportSize(touch ? { width: height, height: width } : { width: 1280, height: 768 });
        await expect.poll(canvasSize).not.toEqual(previous);
        await activate('#tab-workshop');
        await activate('#tab-battle');
        await expect(page.locator('#gold')).toHaveText('35');
        await expect(canvas).toHaveAttribute('data-unit-count', '1');
        await expect(canvas).toHaveAttribute('data-camera-view', 'overview');
        await expect(page.locator('#gold-limit')).toHaveText('175');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(errors).toEqual([]);
      } finally { await context.close(); }
    });
  }
});
