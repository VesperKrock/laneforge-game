// Source transcription supplied by Owner from “Dự án legend army (1).xlsx”, sheet “Vũ khí”.
// Original workbook was unavailable locally; notes are provenance, never executable passives.
export type AnimationFamily = 'one_hand_slash' | 'one_hand_pierce' | 'one_hand_blunt' | 'polearm' | 'two_hand_heavy' | 'chain' | 'ranged' | 'magic';
export type GripClass = 'one_hand' | 'polearm_two_hand' | 'two_hand' | 'chain' | 'ranged_two_hand' | 'focus';
export const FAMILY_LABELS: Readonly<Record<AnimationFamily, string>> = Object.freeze({
  one_hand_slash: 'Chém một tay', one_hand_pierce: 'Đâm một tay', one_hand_blunt: 'Đập một tay',
  polearm: 'Cán dài hai tay', two_hand_heavy: 'Hai tay hạng nặng', chain: 'Vũ khí xích', ranged: 'Cung/nỏ', magic: 'Pháp khí',
});

// R2B explicitly opts into the approved R1D behaviors. Source notes never enable effects.
export type CombatBehavior = Readonly<{ kind: 'single_target' }
  | { kind: 'support_retreat'; retreatSpeed: number; kiteDistance: number; supportOffset: number; nearbyMelee: number }
  | { kind: 'splash'; damage: number; radius: number }>;
export const SINGLE_TARGET = Object.freeze({ kind: 'single_target' } as const);
export const SUPPORT_RETREAT = Object.freeze({ kind: 'support_retreat', retreatSpeed: 48, kiteDistance: 52, supportOffset: 30, nearbyMelee: 96 } as const);
export const POSITIONAL_SPLASH = Object.freeze({ kind: 'splash', damage: 10, radius: 40 } as const);

// Closed schema: reject extra/inherited/accessor keys and every unapproved numerical effect.
// Return a canonical frozen value, never retain the caller's mutable object.
export function compileCombatBehavior(value: unknown): CombatBehavior {
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new RangeError('Invalid combat behavior');
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const approved of [SINGLE_TARGET, SUPPORT_RETREAT, POSITIONAL_SPLASH]) {
    const entries = Object.entries(approved);
    if (Reflect.ownKeys(value).length === entries.length && entries.every(([key, expected]) =>
      Object.hasOwn(descriptors, key) && Object.hasOwn(descriptors[key], 'value') && descriptors[key].value === expected)) return approved;
  }
  throw new RangeError('Unsupported combat behavior');
}

export function describeCombatBehavior(behavior: CombatBehavior): string {
  if (behavior.kind === 'support_retreat') return `Tự lùi ${behavior.retreatSpeed}/s để giữ tầm · ngưỡng ${behavior.kiteDistance} · hỗ trợ sau đồng minh ${behavior.supportOffset} (trong ${behavior.nearbyMelee}).`;
  if (behavior.kind === 'splash') return `AOE +${behavior.damage} trong ${behavior.radius} đơn vị quanh mục tiêu chính · mọi địch phụ · không trúng đồng minh hoặc căn cứ.`;
  return 'Đơn mục tiêu · không có hiệu ứng phụ.';
}
export interface WeaponCatalogRecord {
  readonly id: string;
  readonly sourceIndex: number;
  readonly sourceName: string;
  readonly sourceDamageCategory: string;
  readonly sourceAnimationGroup: string | null;
  readonly sourceNote: string;
  readonly proposedFamily: AnimationFamily;
  readonly damageStyle: 'slash' | 'pierce' | 'blunt' | 'mixed' | 'ranged' | 'magic';
  readonly gripClass: GripClass;
  readonly animationFamily: AnimationFamily;
  readonly implementationStatus: 'active_r2a' | 'active_r2b' | 'active_full72' | 'catalog_only';
  readonly reviewStatus: 'PROPOSED' | 'OPEN_REVIEW';
}
export interface WeaponDefinition {
  readonly id: string;
  readonly animationFamily: AnimationFamily;
  readonly gripClass: 'one_hand' | 'polearm_two_hand' | 'two_hand';
  readonly canTwoHandGrip: boolean;
  readonly damagePhysicalWeapon: number;
  readonly attackInterval: number;
  readonly windup: number;
  readonly attackRange: number;
  readonly cost: number;
  readonly cooldown: number;
  readonly mark: string;
  readonly assetPlaceholder: string;
  readonly behavior: CombatBehavior;
  readonly roleNote?: string;
  readonly spell?: Readonly<{ splash?: Readonly<{ damage: number; radius: number }> }>;
}
export const SPELL_SECONDARY_LIMIT = 3;

export const WEAPON_CATALOG: readonly WeaponCatalogRecord[] = Object.freeze([
  Object.freeze({"id":"spear","sourceIndex":1,"sourceName":"Spear – Thương","sourceDamageCategory":"Đâm/Chém","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Cán dài, có thể đâm và chém","proposedFamily":"polearm","damageStyle":"mixed","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"lance","sourceIndex":2,"sourceName":"Lance – Kỵ thương","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Thương chuyên dụng của kỵ binh, chuyên về đâm","proposedFamily":"polearm","damageStyle":"pierce","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"pike","sourceIndex":3,"sourceName":"Pike – Trường thương","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Cán rất dài, nặng, chỉ dùng để đâm","proposedFamily":"polearm","damageStyle":"pierce","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"javelin","sourceIndex":4,"sourceName":"Javelin – Lao phóng","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Nhẹ, phù hợp để đâm và ném","proposedFamily":"polearm","damageStyle":"pierce","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_full72","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"estoc","sourceIndex":5,"sourceName":"Estoc - Liễu kiếm","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm nhẹ, tốc đánh cao, chuyên dụng để đâm","proposedFamily":"one_hand_pierce","damageStyle":"pierce","gripClass":"one_hand","animationFamily":"one_hand_pierce","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"ji","sourceIndex":6,"sourceName":"Ji - Kích","sourceDamageCategory":"Đâm/Chém","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Giống như thương nhưng nặng hơn","proposedFamily":"polearm","damageStyle":"mixed","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"trident","sourceIndex":7,"sourceName":"Đinh Ba","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Cán dài, chỉ có thể đâm","proposedFamily":"polearm","damageStyle":"pierce","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"hook_spear","sourceIndex":8,"sourceName":"Lao móc","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Cán dài, chỉ có thể đâm, kèm hiệu ứng","proposedFamily":"polearm","damageStyle":"pierce","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_full72","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"stiletto","sourceIndex":9,"sourceName":"Stiletto - Dao đục","sourceDamageCategory":"Đâm","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Một loại dao chuyên dụng để đâm xuyên giáp","proposedFamily":"one_hand_pierce","damageStyle":"pierce","gripClass":"one_hand","animationFamily":"one_hand_pierce","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"club","sourceIndex":10,"sourceName":"Club – Chùy gỗ","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Gậy, chuyên dùng để đập","proposedFamily":"one_hand_blunt","damageStyle":"blunt","gripClass":"one_hand","animationFamily":"one_hand_blunt","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"mace","sourceIndex":11,"sourceName":"Mace – Chùy chiến","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Vũ khí dạng gậy, đầu có gờ hoặc cạnh nổi để tăng sát thương","proposedFamily":"one_hand_blunt","damageStyle":"blunt","gripClass":"one_hand","animationFamily":"one_hand_blunt","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"morning_star","sourceIndex":12,"sourceName":"Morning Star - Chùy sao","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Vũ khí dạng gậy, đầu có khối cầu để gia tăng sát thương","proposedFamily":"one_hand_blunt","damageStyle":"blunt","gripClass":"one_hand","animationFamily":"one_hand_blunt","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"war_hammer","sourceIndex":13,"sourceName":"War Hammer – Búa chiến","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Búa chiến, đầu nặng để gia tăng sát thương","proposedFamily":"one_hand_blunt","damageStyle":"blunt","gripClass":"one_hand","animationFamily":"one_hand_blunt","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"pollaxe","sourceIndex":14,"sourceName":"Pollaxe","sourceDamageCategory":"Đập/đâm","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"1 loại búa chiến nhưng vừa có khả năng đậm, vừa có khả năng đâm xuyên","proposedFamily":"one_hand_blunt","damageStyle":"mixed","gripClass":"one_hand","animationFamily":"one_hand_blunt","implementationStatus":"catalog_only","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"bec_de_corbin","sourceIndex":15,"sourceName":"Bec de Corbin","sourceDamageCategory":"Đập/đâm","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Giống Pollaxe nhưng cán dài hơn","proposedFamily":"polearm","damageStyle":"mixed","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"flail","sourceIndex":16,"sourceName":"Flail- Chùy xích","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí xích","sourceNote":"Vũ khí dạng xích, có khả năng đập","proposedFamily":"chain","damageStyle":"blunt","gripClass":"chain","animationFamily":"chain","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"nunchaku","sourceIndex":17,"sourceName":"Côn nhị khúc","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí xích","sourceNote":"Vũ khí dạng xích, có khả năng đập","proposedFamily":"chain","damageStyle":"blunt","gripClass":"chain","animationFamily":"chain","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"staff","sourceIndex":18,"sourceName":"Trường côn-Côn","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Vũ khí dạng gậy, chuyên về đập","proposedFamily":"polearm","damageStyle":"blunt","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"pole_hammer","sourceIndex":19,"sourceName":"Búa chiến cán dài","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Búa chiến có cán dài, đầu nặng để gia tăng sát thương (nặng và chậm)","proposedFamily":"polearm","damageStyle":"blunt","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"two_hand_mace","sourceIndex":20,"sourceName":"Chùy 2 tay","sourceDamageCategory":"Đập","sourceAnimationGroup":"Vũ khí 2 tay","sourceNote":"Chùy nặng, phải dùng hai tay","proposedFamily":"two_hand_heavy","damageStyle":"blunt","gripClass":"two_hand","animationFamily":"two_hand_heavy","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"arming_sword","sourceIndex":21,"sourceName":"Arming Sword","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm 1 tay, thường có 2 lưỡi","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"sabre","sourceIndex":22,"sourceName":"Sabre – Kiếm cong","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm 1 tay, lưỡi cong","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"scimitar","sourceIndex":23,"sourceName":"Scimitar","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm 1 tay, tương tự Saber","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"falchion","sourceIndex":24,"sourceName":"Falchion- - Đao","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm 1 tay, rộng bản","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"katana_taichi","sourceIndex":25,"sourceName":"Katana-Taichi","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiếm 1 tay nhật bổn","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2a","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"short_sword","sourceIndex":26,"sourceName":"Đoản kiếm","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Kiêm ngắn, 1 tay","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"machete","sourceIndex":27,"sourceName":"Machete","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Các loại dao chặt, dao chiến đấu, lưỡi nặng","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"battle_axe","sourceIndex":28,"sourceName":"Rìu chiến- Battle Axe","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Rìu 1 tay, to bản hơn rìu","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"axe","sourceIndex":29,"sourceName":"Rìu","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 1 tay","sourceNote":"Rìu 1 tay","proposedFamily":"one_hand_slash","damageStyle":"slash","gripClass":"one_hand","animationFamily":"one_hand_slash","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"glaive","sourceIndex":30,"sourceName":"Mâu","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Đai có cán dài như thương, tương tự như kích nhưng không chuyên dụng để đâm (đao quan vũ)","proposedFamily":"polearm","damageStyle":"slash","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"bardiche","sourceIndex":31,"sourceName":"Rìu cán dài-Bardiche","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí cán dài (hai tay)","sourceNote":"Rìu có cán dài","proposedFamily":"polearm","damageStyle":"slash","gripClass":"polearm_two_hand","animationFamily":"polearm","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"longsword","sourceIndex":32,"sourceName":"Longsword","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 2 tay","sourceNote":"Kiếm dài, phải dùng 2 tay","proposedFamily":"two_hand_heavy","damageStyle":"slash","gripClass":"two_hand","animationFamily":"two_hand_heavy","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"greatsword","sourceIndex":33,"sourceName":"Greatsword","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 2 tay","sourceNote":"Đại kiếm 2 lưỡi, nặng, phải dùng 2 tay","proposedFamily":"two_hand_heavy","damageStyle":"slash","gripClass":"two_hand","animationFamily":"two_hand_heavy","implementationStatus":"active_r2a","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"great_dao","sourceIndex":34,"sourceName":"Đại đao  ","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 2 tay","sourceNote":"Đại kiếm 1 lưỡi, nặng, phải dùng 2 tay","proposedFamily":"two_hand_heavy","damageStyle":"slash","gripClass":"two_hand","animationFamily":"two_hand_heavy","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"nodachi","sourceIndex":35,"sourceName":"Nodachi / Ōdachi","sourceDamageCategory":"Chém","sourceAnimationGroup":"Vũ khí 2 tay","sourceNote":"Kiếm dài 1 lưỡi nhật bản","proposedFamily":"two_hand_heavy","damageStyle":"slash","gripClass":"two_hand","animationFamily":"two_hand_heavy","implementationStatus":"active_r2b","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"bow","sourceIndex":36,"sourceName":"Cung","sourceDamageCategory":"Cung","sourceAnimationGroup":"Cung 2 tay","sourceNote":"Tầm tấn công xa nhất, dame cung thiên về tỉ lệ tri mạng và sát thương tri mạng thay vì sát thương gốc to","proposedFamily":"ranged","damageStyle":"ranged","gripClass":"ranged_two_hand","animationFamily":"ranged","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"crossbow","sourceIndex":37,"sourceName":"Nỏ","sourceDamageCategory":"Cung","sourceAnimationGroup":"Cung 2 tay","sourceNote":"Tương tự như cung nhưng  đánh đổi tầm tấn công và sát thương cơ bản lấy tốc độ tấn công và sát thương chí mạng. Tỉ lệ chí mạng cao như nhau","proposedFamily":"ranged","damageStyle":"ranged","gripClass":"ranged_two_hand","animationFamily":"ranged","implementationStatus":"catalog_only","reviewStatus":"PROPOSED"}),
  Object.freeze({"id":"scepter","sourceIndex":38,"sourceName":"Quyền trượng","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, tốc đánh chậm, cast lâu nhưng dame aoe","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"active_full72","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"wand","sourceIndex":39,"sourceName":"Đũa phép","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, tốc đánh cao hơn trượng, dame aoe nhưng cả tầm lẫn dame đều bé hơn","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"catalog_only","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"totem","sourceIndex":40,"sourceName":"Bùa chú/ Vật tổ","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, tốc đánh cao, dame trung bình nhưng đơn mục tiêu.","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"catalog_only","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"orb","sourceIndex":41,"sourceName":"Cầu phép","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, có khả năng hồi máu aoe cho đồng minh nhưng tốc độ chậm và hồi ít","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"catalog_only","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"spirit","sourceIndex":42,"sourceName":"Tinh Linh","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, có khả năng hồi máu đơn mục tiêu cho đồng minh nhưng tốc độ trung bình và hồi nhiều","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"active_full72","reviewStatus":"OPEN_REVIEW"}),
  Object.freeze({"id":"spellbook","sourceIndex":43,"sourceName":"Sách phép","sourceDamageCategory":"Phép","sourceAnimationGroup":null,"sourceNote":"Vũ khí chuyên dụng cho pháp sư, tốc đánh chậm, dame to nhưng đơn mục tiêu.","proposedFamily":"magic","damageStyle":"magic","gripClass":"focus","animationFamily":"magic","implementationStatus":"active_full72","reviewStatus":"OPEN_REVIEW"}),
]);

// TEMP_R2A: experimental per-weapon values; shared melee rules, no source passives.
// R2B behavior metadata below changes only the explicit spear/hammer behaviors, not R2A stats.
export const TEMP_R2A_WEAPONS: readonly WeaponDefinition[] = Object.freeze([
  Object.freeze({"id":"spear","animationFamily":"polearm","gripClass":"polearm_two_hand","canTwoHandGrip":false,"damagePhysicalWeapon":10,"attackInterval":0.9,"windup":0.15,"attackRange":58,"cost":20,"cooldown":2.8,"mark":"TH","assetPlaceholder":"family:polearm", behavior: SUPPORT_RETREAT}),
  Object.freeze({"id":"estoc","animationFamily":"one_hand_pierce","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":11,"attackInterval":0.55,"windup":0.1,"attackRange":32,"cost":15,"cooldown":2,"mark":"ES","assetPlaceholder":"family:one_hand_pierce", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"ji","animationFamily":"polearm","gripClass":"polearm_two_hand","canTwoHandGrip":false,"damagePhysicalWeapon":22,"attackInterval":1.3,"windup":0.5,"attackRange":54,"cost":28,"cooldown":3.4,"mark":"JI","assetPlaceholder":"family:polearm", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"stiletto","animationFamily":"one_hand_pierce","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":7,"attackInterval":0.35,"windup":0.05,"attackRange":24,"cost":10,"cooldown":1.5,"mark":"ST","assetPlaceholder":"family:one_hand_pierce", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"club","animationFamily":"one_hand_blunt","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":13,"attackInterval":0.8,"windup":0.2,"attackRange":28,"cost":12,"cooldown":2,"mark":"CL","assetPlaceholder":"family:one_hand_blunt", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"mace","animationFamily":"one_hand_blunt","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":19,"attackInterval":1,"windup":0.3,"attackRange":28,"cost":20,"cooldown":2.6,"mark":"MC","assetPlaceholder":"family:one_hand_blunt", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"war_hammer","animationFamily":"one_hand_blunt","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":26,"attackInterval":1.8,"windup":0.9,"attackRange":28,"cost":35,"cooldown":4,"mark":"WH","assetPlaceholder":"family:one_hand_blunt", behavior: POSITIONAL_SPLASH}),
  Object.freeze({"id":"arming_sword","animationFamily":"one_hand_slash","gripClass":"one_hand","canTwoHandGrip":true,"damagePhysicalWeapon":12,"attackInterval":0.65,"windup":0.15,"attackRange":28,"cost":15,"cooldown":2,"mark":"AS","assetPlaceholder":"family:one_hand_slash", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"sabre","animationFamily":"one_hand_slash","gripClass":"one_hand","canTwoHandGrip":false,"damagePhysicalWeapon":11,"attackInterval":0.55,"windup":0.1,"attackRange":28,"cost":15,"cooldown":2,"mark":"SB","assetPlaceholder":"family:one_hand_slash", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"katana_taichi","animationFamily":"one_hand_slash","gripClass":"one_hand","canTwoHandGrip":true,"damagePhysicalWeapon":18,"attackInterval":0.85,"windup":0.25,"attackRange":32,"cost":22,"cooldown":2.8,"mark":"KT","assetPlaceholder":"family:one_hand_slash", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"battle_axe","animationFamily":"one_hand_slash","gripClass":"one_hand","canTwoHandGrip":true,"damagePhysicalWeapon":30,"attackInterval":1.4,"windup":0.7,"attackRange":28,"cost":30,"cooldown":3.6,"mark":"BA","assetPlaceholder":"family:one_hand_slash", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"axe","animationFamily":"one_hand_slash","gripClass":"one_hand","canTwoHandGrip":true,"damagePhysicalWeapon":26,"attackInterval":1.2,"windup":0.6,"attackRange":28,"cost":25,"cooldown":3.2,"mark":"AX","assetPlaceholder":"family:one_hand_slash", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"bardiche","animationFamily":"polearm","gripClass":"polearm_two_hand","canTwoHandGrip":false,"damagePhysicalWeapon":28,"attackInterval":1.5,"windup":0.65,"attackRange":54,"cost":32,"cooldown":3.8,"mark":"BD","assetPlaceholder":"family:polearm", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"longsword","animationFamily":"two_hand_heavy","gripClass":"two_hand","canTwoHandGrip":false,"damagePhysicalWeapon":23,"attackInterval":1,"windup":0.35,"attackRange":38,"cost":25,"cooldown":3,"mark":"LS","assetPlaceholder":"family:two_hand_heavy", behavior: SINGLE_TARGET}),
  Object.freeze({"id":"greatsword","animationFamily":"two_hand_heavy","gripClass":"two_hand","canTwoHandGrip":false,"damagePhysicalWeapon":34,"attackInterval":1.6,"windup":0.75,"attackRange":42,"cost":35,"cooldown":4,"mark":"GS","assetPlaceholder":"family:two_hand_heavy", behavior: SINGLE_TARGET}),
]);
// TEMP_R2B / PROPOSED: data-only additions; prices exclude the 10 Gold infantry core.
export const TEMP_R2B_WEAPONS: readonly WeaponDefinition[] = Object.freeze([
  Object.freeze({ id: 'pike', animationFamily: 'polearm', gripClass: 'polearm_two_hand', canTwoHandGrip: false, damagePhysicalWeapon: 18, windup: .65, attackInterval: 1.5, attackRange: 76, cost: 30, cooldown: 3.8, mark: 'PK', assetPlaceholder: 'family:polearm', behavior: SINGLE_TARGET, roleNote: 'Tầm xa nhất · ra đòn chậm · không tự lùi' }),
  Object.freeze({ id: 'trident', animationFamily: 'polearm', gripClass: 'polearm_two_hand', canTwoHandGrip: false, damagePhysicalWeapon: 15, windup: .35, attackInterval: 1.1, attackRange: 64, cost: 25, cooldown: 3.2, mark: 'DB', assetPlaceholder: 'family:polearm', behavior: SINGLE_TARGET, roleNote: 'Đâm tầm xa · nhanh hơn Pike · không tự lùi' }),
  Object.freeze({ id: 'morning_star', animationFamily: 'one_hand_blunt', gripClass: 'one_hand', canTwoHandGrip: false, damagePhysicalWeapon: 24, windup: .55, attackInterval: 1.4, attackRange: 28, cost: 24, cooldown: 3.2, mark: 'MS', assetPlaceholder: 'family:one_hand_blunt', behavior: SINGLE_TARGET, roleNote: 'Đập nặng một tay · chậm hơn Mace · không choáng' }),
  Object.freeze({ id: 'scimitar', animationFamily: 'one_hand_slash', gripClass: 'one_hand', canTwoHandGrip: false, damagePhysicalWeapon: 9, windup: .08, attackInterval: .48, attackRange: 28, cost: 14, cooldown: 2, mark: 'SC', assetPlaceholder: 'family:one_hand_slash', behavior: SINGLE_TARGET, roleNote: 'Chém nhẹ · nhanh hơn Sabre · ít sát thương mỗi đòn' }),
  Object.freeze({ id: 'falchion', animationFamily: 'one_hand_slash', gripClass: 'one_hand', canTwoHandGrip: true, damagePhysicalWeapon: 20, windup: .4, attackInterval: 1.05, attackRange: 28, cost: 23, cooldown: 2.8, mark: 'FC', assetPlaceholder: 'family:one_hand_slash', behavior: SINGLE_TARGET, roleNote: 'Lưỡi nặng · chậm hơn Scimitar · chọn Khiên hoặc cầm hai tay' }),
  Object.freeze({ id: 'short_sword', animationFamily: 'one_hand_slash', gripClass: 'one_hand', canTwoHandGrip: false, damagePhysicalWeapon: 8, windup: .08, attackInterval: .45, attackRange: 24, cost: 9, cooldown: 1.8, mark: 'DK', assetPlaceholder: 'family:one_hand_slash', behavior: SINGLE_TARGET, roleNote: 'Rẻ, đánh nhanh · tầm ngắn · đòn nhẹ' }),
  Object.freeze({ id: 'two_hand_mace', animationFamily: 'two_hand_heavy', gripClass: 'two_hand', canTwoHandGrip: false, damagePhysicalWeapon: 38, windup: .85, attackInterval: 1.9, attackRange: 30, cost: 33, cooldown: 4.2, mark: 'C2', assetPlaceholder: 'family:two_hand_heavy', behavior: SINGLE_TARGET, roleNote: 'Đập rất nặng · hồi đòn lâu · không AOE hoặc choáng' }),
  Object.freeze({ id: 'nodachi', animationFamily: 'two_hand_heavy', gripClass: 'two_hand', canTwoHandGrip: false, damagePhysicalWeapon: 27, windup: .6, attackInterval: 1.35, attackRange: 52, cost: 32, cooldown: 3.8, mark: 'ND', assetPlaceholder: 'family:two_hand_heavy', behavior: SINGLE_TARGET, roleNote: 'Tầm dài hơn Longsword · ra đòn chậm, giá cao hơn' }),
]);
// Keep the source order for consumers; provenance stays on each catalogue record.
export const TEMP_R3_FULL72_WEAPONS: readonly WeaponDefinition[] = Object.freeze([
  Object.freeze({ id: 'javelin', animationFamily: 'polearm', gripClass: 'polearm_two_hand', canTwoHandGrip: false,
    damagePhysicalWeapon: 21, attackInterval: 1.4, windup: .42, attackRange: 78, cost: 22, cooldown: 3,
    mark: 'LP', assetPlaceholder: 'family:polearm', behavior: SINGLE_TARGET, roleNote: 'Ném lao, sau đó đánh tay không nếu chưa thu hồi' }),
  Object.freeze({ id: 'hook_spear', animationFamily: 'polearm', gripClass: 'polearm_two_hand', canTwoHandGrip: false,
    damagePhysicalWeapon: 15, attackInterval: 1.2, windup: .32, attackRange: 48, cost: 24, cooldown: 2.9,
    mark: 'LM', assetPlaceholder: 'family:polearm', behavior: SINGLE_TARGET, roleNote: 'Đâm móc, có thể tháo Khiên' }),
  Object.freeze({ id: 'spellbook', animationFamily: 'magic', gripClass: 'two_hand', canTwoHandGrip: false,
    damagePhysicalWeapon: 21, attackInterval: 1.7, windup: .58, attackRange: 96, cost: 32, cooldown: 3.7,
    mark: 'SP', assetPlaceholder: 'family:magic', behavior: SINGLE_TARGET, spell: Object.freeze({}), roleNote: 'Phép đơn mục tiêu có thời gian bay' }),
  // TEMP R3.1B: the two-handed area alternative to Spellbook.
  Object.freeze({ id: 'scepter', animationFamily: 'magic', gripClass: 'two_hand', canTwoHandGrip: false,
    damagePhysicalWeapon: 16, attackInterval: 2.05, windup: .78, attackRange: 84, cost: 34, cooldown: 4.1,
    mark: 'QT', assetPlaceholder: 'family:magic', behavior: SINGLE_TARGET,
    spell: Object.freeze({ splash: Object.freeze({ damage: 9, radius: 32 }) }), roleNote: 'Phép lan có thời gian bay' }),
  Object.freeze({ id: 'spirit', animationFamily: 'magic', gripClass: 'two_hand', canTwoHandGrip: false,
    damagePhysicalWeapon: 0, attackInterval: 1.55, windup: .25, attackRange: 88, cost: 24, cooldown: 3,
    mark: 'TL', assetPlaceholder: 'family:magic', behavior: SUPPORT_RETREAT, roleNote: 'Hồi HP đồng minh, tự giữ sau tuyến' }),
]);
const meleeWeapons = [...TEMP_R2A_WEAPONS, ...TEMP_R2B_WEAPONS];
export const ACTIVE_WEAPONS: readonly WeaponDefinition[] = Object.freeze(WEAPON_CATALOG.flatMap(record => {
  const weapon = meleeWeapons.find(item => item.id === record.id);
  return weapon ? [weapon] : [];
}));
export const BUILD_WEAPONS = Object.freeze([...ACTIVE_WEAPONS, ...TEMP_R3_FULL72_WEAPONS]);
const spellAttacks = new Map(BUILD_WEAPONS.flatMap(weapon => weapon.spell ? [[weapon.id, weapon.spell] as const] : []));
export const spellAttackOf = (weaponId: string | undefined) => weaponId === undefined ? undefined : spellAttacks.get(weaponId);
export const ENCHANTABLE_WEAPON_IDS = Object.freeze([...ACTIVE_WEAPONS.map(weapon => weapon.id), ...spellAttacks.keys()]);
export const canEnchantWeapon = (weapon: WeaponDefinition) => ENCHANTABLE_WEAPON_IDS.includes(weapon.id);

export function describeSpell(weapon: WeaponDefinition): string | undefined {
  if (!weapon.spell) return;
  const splash = weapon.spell.splash;
  const attack = splash ? `Lan ${splash.damage} sát thương phép trong ${splash.radius} đơn vị, tối đa ${SPELL_SECONDARY_LIMIT} địch phụ.`
    : 'Phép đơn mục tiêu có thời gian bay.';
  return `${attack} Phép vô hệ nếu không gắn Yểm phép.`;
}
