import { canEnchantWeapon } from './WeaponCatalog';
import type { WeaponDefinition } from './WeaponCatalog';

export type R3Position = 'core' | 'weapon' | 'armor' | 'accessory';
export type R3Requirement = 'throwable' | 'javelin' | 'blunt' | 'heavy-or-blunt' | 'piercing' | 'sword' | 'hook' | 'magic' | 'magic-attack'
  | 'enchantable' | 'physical'
  | 'healing' | 'banner' | 'mount' | 'unmounted' | 'charm' | 'agile';
export const HERO_CARDS = [17, 18, 43, 58, 73] as readonly number[];
export const EVIL_CARDS = [5, 13, 15, 16, 44, 59, 74] as readonly number[];
export function activeFactions(cards: readonly number[]) {
  const hero = HERO_CARDS.filter(stt => cards.includes(stt)).length;
  const evil = EVIL_CARDS.filter(stt => cards.includes(stt)).length;
  return hero && evil && !cards.includes(12) ? { hero: 0, evil: 0 } : { hero, evil };
}

function technique<const Id extends number, const Position extends R3Position>(
  sourceStt: Id, name: string, sourceRank: string, position: Position, extraCost: number, extraCooldown: number,
  description: string, requirement?: R3Requirement,
) {
  const sourceType = { core: 'Nhân vật lõi', weapon: 'Vũ khí', armor: 'Giáp', accessory: 'Phụ kiện' }[position];
  return Object.freeze({
    kind: 'technique' as const,
    definition: Object.freeze({ id: `r3_${sourceStt}` as const, sourceStt, name, sourceRank, sourceType, extraCost, extraCooldown }),
    equipment: Object.freeze({ kind: position, requirement }),
    description: `TEMP_R3_FULL72 · ${description}`,
    incompatible: `${name} cần trang bị đúng điều kiện.`,
    draftRemoval: `Đã gỡ ${name} khỏi nháp do đổi trang bị.`,
  });
}

const rare = 'Siêu hiếm', mixed = 'Siêu hiếm/Cực Phẩm', epic = 'Cực Phẩm', legend = 'Truyền Thuyết';
export const TEMP_R3_FULL72 = Object.freeze({
  defenseCap: 65, criticalCap: .65, critBase: 1.5, dodgeCap: .25,
  assaultSpeed: 1.18, armorBreakDuration: 3, poisonDamage: 2, poisonTicks: 2,
  stunSeconds: .5, stunGrace: .5, pushDistance: 18,
  controlArmor: .5, controlAccessory: .35, woundCost: 3, trueShare: .2, sacrificeTrueShare: .15,
  invulnerableDelay: 6, invulnerableTime: 3, invulnerableCycle: 14,
});
export const TEMP_R31_ASSASSIN = Object.freeze({
  hpThreshold: .4, dashRange: 85, landingClearance: 6, dashSeconds: .2,
  hiddenSeconds: 1, strikeSeconds: 3, weaponShare: .2, rawDamageCap: 6,
});

export const FULL72_CARDS = Object.freeze([
  technique(1, 'Thợ săn tiền thưởng (sát thủ)', rare, 'core', 8, .3,
    'Cận chiến · Khi còn tối đa 40% HP và có hậu tuyến trong 85 đơn vị, dùng Ám Bộ một lần mỗi quân để vượt tuyến. Trong 1 giây địch không thể chọn quân này làm mục tiêu mới. Đòn chính đầu tiên trúng trong 3 giây sau lướt cộng 20% sát thương vũ khí gốc, tối đa +6 trước giáp. Đòn tầm xa có đường bay ưu tiên địch hậu tuyến xa nhất trong tầm. Cùng vị trí thì chọn quân còn tỷ lệ HP cao hơn.'),
  technique(2, 'Bersecker (Cuồng chiến sĩ)', rare, 'core', 8, .3, 'HP hiện tại càng thấp, càng tăng tỷ lệ và sát thương chí mạng, tối đa +35 điểm % và +50% sát thương đòn gốc khi chí mạng.'),
  technique(3, 'Cảm tử quân', rare, 'core', 6, .3, 'Giảm 90% tầm đánh, tối thiểu 18. HP tối đa càng thấp càng tăng tốc đánh, tỷ lệ và lực chí mạng.'),
  technique(4, 'Bậc thầy phi đao', rare, 'core', 7, .3, 'Ném dao hoặc lao ở tầm 104. Sau khi ném, chờ 0,35s rồi đánh tay không 5 sát thương, tầm 24. Thu hồi tự động cho phép ném lại.', 'throwable'),
  technique(5, 'Necromancer (Chiêu hồn sư)', epic, 'core', 17, .65, 'Phe kẻ ác. Mỗi 8s có thể gọi một bộ xương hữu hạn. Mỗi pháp sư chỉ duy trì một bộ xương.'),
  technique(6, 'Thuần thú sư', epic, 'core', 16, .6, 'Mỗi 7s có thể gọi một sói hữu hạn. Mỗi chủ chỉ duy trì một sói. Đang cưỡi sói tăng HP và đòn chính của thú được gọi.'),
  technique(7, 'Danh ca', epic, 'core', 11, .4, 'Không đánh. Từ giây 2, mỗi 9s hát trong 4s, tăng 15% sát thương và tốc độ đồng minh trong 95 đơn vị.'),
  technique(8, 'Hộ vệ hoàng gia', epic, 'core', 10, .4, 'Khi còn Khiên, gánh 30% sát thương trực tiếp cho đồng minh trong 60 đơn vị. Các Hộ vệ không gánh cho nhau.'),
  technique(9, 'Kiếm sư', epic, 'core', 10, .4, 'Khi cầm kiếm, đánh nhanh hơn 18%, +20 điểm % chí mạng và +25% sát thương đòn gốc khi chí mạng.', 'sword'),
  technique(10, 'Băng đảng', epic, 'core', 9, .35, 'Mỗi đồng minh Băng đảng khác tăng 6% sát thương và tốc độ, tính tối đa bốn đồng minh.'),
  technique(11, 'Pháp sư hoàng gia', 'Cực Phẩm/ Truyền thuyết', 'core', 10, .4, 'Pháp khí có 25% thi triển thêm một lần sau 0,25s lên cùng mục tiêu, nếu còn hợp lệ.', 'magic'),
  technique(12, 'Kẻ chinh phục/khai sáng', 'Cực Phẩm/ Truyền thuyết', 'core', 9, .35, 'Khi mang cả thuộc tính anh hùng và kẻ ác, giữ hai bộ nội tại cùng hoạt động.'),
  technique(13, 'Sát nhân hàng loạt', 'Cực Phẩm/ Truyền thuyết', 'core', 14, .5, 'Kẻ ác. Tăng 8% sát thương và tốc độ. Kết liễu địch cho thêm 20% sát thương và nhịp đánh trong 4s. Đồng minh không ác trong 76 đơn vị mất 8% sát thương.'),
  technique(14, 'Võ tướng', legend, 'core', 17, .6, 'Tăng 9% sát thương và tốc độ cho mình và đồng minh trong 100 đơn vị. Kết liễu địch tăng mức đó lên 18% trong 4s.'),
  technique(15, 'Ác ma thượng cổ', legend, 'core', 20, .75, 'Kẻ ác, tăng 18% sát thương và tốc độ. Mỗi 2s gây 3 sát thương thân cả hai phe trong 76 đơn vị. Đồng minh không ác trong vùng mất 10% sát thương. Hạ đồng minh bằng vùng gây thêm 20% sát thương trong 6s.'),
  technique(16, 'Qủy vương', legend, 'core', 18, .65, 'Kẻ ác. Trong 100 đơn vị, buff sát thương và tốc độ cho đồng minh ác, tăng theo số đồng minh ác. Quân không ác trong vùng mất 10% sát thương.'),
  technique(17, 'Người hùng', legend, 'core', 17, .6, 'Anh hùng. Buff sát thương và tốc độ cho đồng minh gần, mạnh hơn khi có đông đồng minh. Kẻ ác đối phương mất sát thương.'),
  technique(18, 'Thánh nhân', legend, 'core', 21, .75, 'Anh hùng. Không đánh. Buff và hồi 5 HP đồng minh gần mỗi 3s. Có 5% hồi sinh đồng minh vừa ngã trong vùng một lần thành công mỗi Thánh nhân.'),
  technique(19, 'Vua Pháp Thuật', legend, 'core', 16, .55, 'Từ hai Yểm phép khác hệ, tăng 30% phần sát thương nguyên tố của đòn chính. Ba hệ mở sát thương lan nguyên tố trong 36 đơn vị. Với pháp khí tấn công, sát thương lan tối đa ba địch phụ và chỉ đòn chính có thể gây trạng thái Yểm phép.', 'enchantable'),
  technique(25, 'Tẩm độc', rare, 'weapon', 7, .25, 'Mỗi đòn chính thực sự trúng lính gieo một stack Độc, mất 2 HP thân mỗi giây trong 2 giây. Các stack chạy riêng.'),
  technique(26, 'Thu hồi tự động', rare, 'weapon', 7, .25, 'Lao ném tự quay lại 2,5s sau khi rời tay, khôi phục đòn ném.', 'javelin'),
  technique(27, 'Đẩy lùi', rare, 'weapon', 6, .25, 'Vũ khí đập có 30% đẩy lùi mục tiêu 18 đơn vị làn. Chí mạng bảo đảm kích hoạt trước khi tính kháng.', 'blunt'),
  technique(28, 'Đánh ngất ngư', rare, 'weapon', 8, .3, 'Vũ khí đập hoặc hai tay có 25% gây Choáng 0,5s. Chí mạng bảo đảm kích hoạt trước kháng. Choáng dừng đi và đánh.', 'heavy-or-blunt'),
  technique(29, 'Phá giáp', rare, 'weapon', 7, .3, 'Đòn đâm có 30% giảm 18 DEF trong 3s sau hit. Chí mạng bảo đảm kích hoạt. Hiệu ứng làm mới thời hạn.', 'piercing'),
  technique(30, 'Giật khiên', rare, 'weapon', 8, .3, 'Nâng xác suất Lao móc cắt phần Khiên còn lại từ 15% lên 50% sau đòn chính trúng.', 'hook'),
  technique(31, 'Xuyên kháng phép', rare, 'weapon', 7, .3, 'Đòn phép có 35% hạ 20 MDEF của lính địch trong 3s.', 'magic-attack'),
  technique(32, 'Đúc đặc', rare, 'weapon', 8, .35, 'Tăng 2 sát thương gốc, 18 tải trọng, +15 điểm % chí mạng và +30% sát thương đòn gốc khi chí mạng. Tăng tải có thể làm chậm di chuyển.'),
  technique(33, 'Tinh xảo', rare, 'weapon', 8, .35, 'Giảm 12 tải trọng, đánh nhanh hơn 15%, tăng 1 sát thương gốc và +16 điểm % chí mạng, giảm hệ số chí mạng 0,20.'),
  technique(34, 'Phù hộ', rare, 'weapon', 6, .25, 'Khi Tinh Linh hồi HP hiệu lực cho một đồng minh, tăng 12% sát thương và tốc độ đi trong 3s.', 'healing'),
  technique(35, 'Giải hiệu ứng', rare, 'weapon', 7, .25, 'Kỹ năng hồi của Tinh Linh gỡ Choáng, Trói chân, Tê liệt, Đóng băng, Curse, Độc, Thiêu đốt và phá giáp/kháng khỏi đồng minh.', 'healing'),
  technique(37, 'Sát thương chuẩn', mixed, 'weapon', 9, .3, 'Chuyển 20% đòn vật lý trực tiếp lên lính thành sát thương chuẩn, bỏ qua DEF và Khiên.', 'physical'),
  technique(38, 'Công kích chí mạng', mixed, 'weapon', 6, .25, 'Thêm 12 điểm % chí mạng. Sau một chí mạng vào lính, đòn chính tiếp theo nhận thêm 28 điểm %.'),
  technique(39, 'Phi kiếm', mixed, 'weapon', 9, .35, 'Điều khiển kiếm bay tới lính địch với tầm tối thiểu 96. Kiếm chạm sau thời gian bay, mất đòn nếu mục tiêu đã tử trận.', 'sword'),
  technique(42, 'Huyết tế', epic, 'weapon', 8, .35, 'Tiêu 3 HP thân khi ra đòn, đổi lấy +20 điểm % chí mạng, +30% sát thương đòn gốc khi chí mạng và chuyển 15% đòn lên lính thành sát thương chuẩn.'),
  technique(43, 'Thánh khí', legend, 'weapon', 15, .55, 'Anh hùng. Tăng sát thương, tốc độ, DEF và MDEF. Hồi 3 HP mỗi 3s. Hiệu lực chỉ số tăng nếu còn nguồn anh hùng khác.'),
  technique(44, 'Ma khí', legend, 'weapon', 15, .55, 'Kẻ ác. Tăng sát thương, nhịp đánh, tỷ lệ chí mạng và lực chí mạng. Hiệu lực tăng nếu còn nguồn kẻ ác khác.'),
  technique(45, 'Hiến tế', legend, 'weapon', 13, .5, 'Mất 2 HP thân mỗi giây. Mỗi nhịp tăng 4% sát thương và tốc độ, tối đa tám nhịp tăng sức mạnh.'),
  technique(46, 'Cống nạp', legend, 'weapon', 14, .55, 'Mỗi lần được ghi công hạ địch cho một cộng dồn +6% sát thương và +4% tốc độ, tối đa sáu cộng dồn.'),
  technique(53, 'Kháng Đẩy lùi', rare, 'armor', 5, .2, 'Giảm tương đối 50% xác suất bị đẩy lùi.'),
  technique(54, 'Kháng choáng', rare, 'armor', 5, .2, 'Giảm tương đối 50% xác suất bị Choáng. Tê liệt vẫn theo cơ chế Điện.'),
  technique(56, 'Vỏ dày', mixed, 'armor', 7, .3, 'Nhân đôi tải trọng Giáp, thêm 18 DEF và giảm 18 điểm % xác suất nhận chí mạng.'),
  technique(58, 'Thánh giáp', legend, 'armor', 15, .55, 'Anh hùng. Thêm 9 HP thân, giảm tải Giáp, tăng DEF/MDEF, giảm 15% tương đối xác suất trạng thái và hồi 3 HP mỗi 3s.'),
  technique(59, 'Ma giáp', legend, 'armor', 14, .55, 'Kẻ ác. Thêm 9 HP thân, giảm tải Giáp, tăng DEF/MDEF, kháng trạng thái và chí mạng. Mất 2 HP thân mỗi 3s.'),
  technique(65, 'Kháng Đẩy lùi', rare, 'accessory', 4, .2, 'Giảm tương đối 35% xác suất bị đẩy lùi.'),
  technique(66, 'Kháng choáng', rare, 'accessory', 4, .2, 'Giảm tương đối 35% xác suất bị Choáng. Tê liệt vẫn theo cơ chế Điện.'),
  technique(68, 'Aura farming', mixed, 'accessory', 7, .25, 'Cờ hiệu tăng sát thương và tốc độ của chủ 12% trong 3s, từ giây 2 và lặp mỗi 8s.', 'banner'),
  technique(69, 'Né tránh', mixed, 'accessory', 7, .25, 'Giày hoặc trang sức cho 10% né đòn lên lính. Tải nặng giảm nửa, tải nhẹ tăng lên 14%.', 'agile'),
  technique(70, 'Bạn đồng hành', mixed, 'accessory', 9, .35, 'Thú cưỡi và người cưỡi chia sẻ một thanh máu. Cộng 15 HP thú vào HP thân, mất chung khi HP cạn.', 'mount'),
  technique(71, 'Tinh thông phép thuật', mixed, 'accessory', 9, .3, 'Khi có ít nhất hai Yểm phép khác hệ, mỗi hệ cộng thêm 1 sát thương phép vào đòn chính.', 'charm'),
  technique(72, 'Ý chí sắt đá', legend, 'accessory', 16, .6, 'Khi tử trận, có 20% hồi sinh đầy HP thân. Mỗi quân được xét một lần.', 'unmounted'),
  technique(73, 'Hiệu triệu chiến trận', legend, 'accessory', 14, .55, 'Anh hùng. Cờ hiệu cho đồng minh không ác trong 95 đơn vị 8 HP ảo mỗi 3s. Làm mới HP ảo, không cộng dồn.', 'banner'),
  technique(74, 'Lời mời thuần phục', legend, 'accessory', 14, .55, 'Kẻ ác. Cờ hiệu ban một buff tốc đánh, tỷ lệ hoặc lực chí mạng ngẫu nhiên cho từng đồng minh ác trong 95 đơn vị mỗi 3s.', 'banner'),
  technique(75, 'Bất khả xâm phạm', legend, 'accessory', 15, .6, 'Từ giây thứ 6 sau triệu hồi, mỗi 14s miễn sát thương trong 3s. Chỉ dùng khi không cưỡi thú.', 'unmounted'),
]);

export const isSword = (weapon: WeaponDefinition) =>
  ['estoc', 'arming_sword', 'sabre', 'katana_taichi', 'scimitar', 'falchion', 'short_sword', 'longsword', 'greatsword', 'nodachi'].includes(weapon.id);
const blunt = (weapon: WeaponDefinition) => weapon.animationFamily === 'one_hand_blunt' || weapon.id === 'two_hand_mace';
const piercing = (weapon: WeaponDefinition) =>
  ['spear', 'pike', 'estoc', 'ji', 'trident', 'stiletto', 'javelin', 'hook_spear'].includes(weapon.id);

export function meetsTechniqueRequirement(rule: R3Requirement | undefined, weapon: WeaponDefinition, accessory: unknown) {
  switch (rule) {
    case 'sword': return isSword(weapon);
    case 'blunt': return blunt(weapon);
    case 'heavy-or-blunt': return blunt(weapon) || (weapon.gripClass !== 'one_hand' && weapon.animationFamily !== 'magic');
    case 'piercing': return piercing(weapon);
    case 'throwable': return ['stiletto', 'javelin'].includes(weapon.id);
    case 'javelin': return weapon.id === 'javelin';
    case 'hook': return weapon.id === 'hook_spear';
    case 'magic': return weapon.animationFamily === 'magic';
    case 'magic-attack': return Boolean(weapon.spell);
    case 'physical': return weapon.animationFamily !== 'magic';
    case 'enchantable': return canEnchantWeapon(weapon);
    case 'healing': return weapon.id === 'spirit';
    case 'banner': return accessory === 'battle_banner';
    case 'mount': return accessory === 'wolf_mount';
    case 'unmounted': return accessory !== 'wolf_mount';
    case 'charm': return accessory === 'vital_charm' || accessory === 'swift_charm';
    case 'agile': return accessory === 'swift_charm' || accessory === 'vital_charm';
    default: return true;
  }
}
