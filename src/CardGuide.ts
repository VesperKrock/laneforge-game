import { activeFactions, EVIL_CARDS, HERO_CARDS } from './game/Full72Cards';
import { BUILD_ACCESSORIES, findSupportCard, socketLimit, socketsOf, SUPPORT_CARDS, validateBuild } from './game/UnitBuild';
import type { SupportCardId, UnitBuild } from './game/UnitBuild';
import { BUILD_WEAPONS, WEAPON_CATALOG } from './game/WeaponCatalog';

export type GuideCard = typeof SUPPORT_CARDS[number];
type Gear = UnitBuild['equipment'];
const empty = { kind: 'empty' } as const;
const shield = { kind: 'shield', shieldId: 'demo_shield' } as const;
const weapons = BUILD_WEAPONS.map(w => ({ id: w.id, name: WEAPON_CATALOG.find(entry => entry.id === w.id)!.sourceName }));
const accessories = [{ id: null, name: 'Không phụ kiện' }, ...BUILD_ACCESSORIES];
const weaponName = (id: Gear['mainHand']) => weapons.find(w => w.id === id)?.name ?? 'Chưa chọn vũ khí';
const cardBuild = (card: GuideCard, equipment: Gear): UnitBuild =>
  ({ coreId: 'infantry_demo', equipment, cardSockets: { [card.equipment.kind]: [card.definition.id] } });

export function addCardToSockets(build: UnitBuild, card: GuideCard) {
  const position = card.equipment.kind, sockets = socketsOf(build);
  const ids = sockets[position] ?? [], id = card.definition.id;
  if (ids.includes(id)) return sockets;
  const capacity = socketLimit(build.equipment.socketRarity?.[position]);
  return { ...sockets, [position]: [...(ids.length >= capacity ? ids.slice(0, -1) : ids), id] };
}

export function shortCardEffect(card: GuideCard): string {
  return card.description.replace(/\bTEMP_R3[A-Z0-9_]* · /g, '')
    .replace('stack thiêu đốt', 'lượt thiêu đốt').replace('Giày hoặc trang sức cho ', 'Cho ');
}

const equipmentCache = new Map<SupportCardId, ReturnType<typeof equipmentExamples>>();
function equipmentExamples(card: GuideCard) {
  const reference = { mainHand: 'mace', armor: 'light_armor', accessory: 'vital_charm', offHand: empty } satisfies Gear;
  const check = (gear: Gear) => validateBuild(cardBuild(card, gear)).valid;
  let accepted: Gear | undefined, rejected: Gear | undefined;
  outer: for (const { id: mainHand } of weapons) for (const { id: accessory } of accessories) {
    for (const offHand of [empty, shield]) for (const armor of [reference.armor, null]) {
      const gear = { mainHand, accessory, offHand, armor };
      if (check(gear)) accepted ??= gear;
      else if (!rejected && validateBuild({ coreId: 'infantry_demo', equipment: gear }).valid) rejected = gear;
      if (accepted && rejected) break outer;
    }
  }
  if (!accepted) throw new Error(`Thiếu ví dụ tương thích cho thẻ #${card.definition.sourceStt}`);
  const base = accepted;
  const legalWeapons = weapons.filter(w => check({ ...base, mainHand: w.id }));
  const legalAccessories = accessories.filter(a => check({ ...base, accessory: a.id }));
  const needsArmor = !check({ ...base, armor: null });
  const needsShield = !check({ ...base, offHand: empty });
  const terms = [card.equipment.kind === 'core' ? 'Ô Nhân vật lõi' : `Ô ${card.definition.sourceType.toLocaleLowerCase('vi')}`];
  if (needsArmor) terms.push('Có giáp hợp lệ');
  if (needsShield) terms.push('Tay phụ phải cầm Khiên');
  if (legalWeapons.length < weapons.length) {
    const excluded = weapons.filter(w => !legalWeapons.includes(w));
    terms.push(excluded.length <= 5 && excluded.length < legalWeapons.length ? `Vũ khí chính hoạt động, trừ ${excluded.map(w => w.name).join(', ')}`
      : `Vũ khí chính: ${legalWeapons.map(w => w.name).join(', ')}`);
  }
  if (legalAccessories.length < accessories.length) {
    terms.push(legalAccessories.length === accessories.length - 1 && !legalAccessories.some(a => a.id === null)
      ? 'Có phụ kiện hợp lệ' : `Phụ kiện: ${legalAccessories.map(a => a.name).join(', ')}`);
  }
  return { text: terms.join(' · '), allowed: cardBuild(card, base), denied: rejected ? cardBuild(card, rejected) : undefined,
    legalWeapons, legalAccessories, needsArmor, needsShield };
}

export function cardEquipmentGuide(card: GuideCard) {
  let rules = equipmentCache.get(card.definition.id);
  if (!rules) {
    rules = equipmentExamples(card);
    equipmentCache.set(card.definition.id, rules);
  }
  return rules;
}

export function cardFit(build: UnitBuild, card: GuideCard) {
  const { supportCardId: _legacy, ...base } = build;
  const candidate = { ...base, cardSockets: addCardToSockets(build, card) };
  const validation = validateBuild(candidate);
  if (validation.valid) return { valid: true as const, candidate, reason: '' };
  const rules = cardEquipmentGuide(card), gear = build.equipment;
  const weaponExamples = rules.legalWeapons.slice(0, 3).map(w => w.name).join(', ');
  const supportedGear = rules.legalAccessories.map(a => a.name).join(', ');
  const reasons = [
    !rules.legalWeapons.some(w => w.id === gear.mainHand)
      ? `${weaponName(gear.mainHand)} không hỗ trợ thẻ này. ${rules.legalWeapons.length > 3 ? 'Ví dụ phù hợp' : 'Cần'}: ${weaponExamples}.` : '',
    rules.needsShield && gear.offHand.kind !== 'shield' ? 'Tay phụ chưa cầm Khiên.' : '',
    rules.needsArmor && gear.armor == null ? 'Chưa trang bị Giáp.' : '',
    !rules.legalAccessories.some(a => a.id === (gear.accessory ?? null))
      ? `${gear.accessory == null ? 'Chưa trang bị Phụ kiện.' : `${accessories.find(a => a.id === gear.accessory)?.name ?? 'Phụ kiện hiện tại'} không hỗ trợ thẻ này.`}
        ${rules.legalAccessories.length === BUILD_ACCESSORIES.length ? 'Cần một phụ kiện hợp lệ.' : `Cần ${supportedGear}.`}`.replace(/\s+/g, ' ') : '',
  ].filter(Boolean);
  return { valid: false as const, candidate, reason: reasons.join(' ') || validation.errors.join(' ') };
}

const triggers: Readonly<Record<number, string>> = {
  1: 'Cận chiến: còn sống, tối đa 40% HP, không bị khống chế, còn lượt Ám Bộ và có hậu tuyến hợp lệ. Nhánh tầm xa chỉ áp dụng cho đòn có đường bay.',
  2: 'Tăng dần khi HP hiện tại giảm.',
  3: 'Tầm đánh giảm khi có thẻ. Mức tăng nhịp đánh và chí mạng tính theo HP tối đa.',
  4: 'Khi còn vũ khí ném và có mục tiêu trong tầm. Sau khi ném chuyển sang tay không.',
  5: 'Theo nhịp 8 giây sau triệu hồi, khi nội tại kẻ ác hoạt động và còn chỗ gọi bộ xương.',
  6: 'Theo nhịp 7 giây sau triệu hồi, khi còn chỗ gọi sói. Thú cưỡi chỉ tăng sức cho sói được gọi.',
  7: 'Hát theo chu kỳ sau triệu hồi. Đồng minh khác phải ở trong vùng hát.',
  8: 'Khi còn Khiên và đồng minh ở gần nhận sát thương trực tiếp. Không gánh cho Hộ vệ khác.',
  9: 'Áp dụng chỉ số khi dùng kiếm.',
  10: 'Có đồng minh khác mang Băng đảng đang sống.',
  11: 'Khi thực hiện đòn hoặc kỹ năng hồi của pháp khí, có xác suất thi triển lại nếu mục tiêu còn hợp lệ.',
  12: 'Khi cùng một quân có cả nguồn Anh hùng và Kẻ ác.',
  13: 'Khi nội tại kẻ ác hoạt động. Phần tăng tạm thời cần kết liễu địch.',
  14: 'Hào quang tác dụng trong vùng. Kết liễu địch tăng hiệu lực tạm thời.',
  15: 'Khi nội tại kẻ ác hoạt động, vùng gây sát thương theo nhịp. Hạ đồng minh bằng vùng tăng sát thương tạm thời.',
  16: 'Khi nội tại kẻ ác hoạt động. Tác dụng tính theo phe và thuộc tính quân trong vùng.',
  17: 'Khi nội tại Anh hùng hoạt động. Buff tính theo đồng minh gần.',
  18: 'Khi nội tại Anh hùng hoạt động. Hồi HP theo nhịp; hồi sinh xét lúc đồng minh ngã trong vùng.',
  19: 'Đòn chính có ít nhất hai Yểm phép khác hệ. Ba hệ mở phần lan nguyên tố.',
  25: 'Đòn chính trúng lính, có xét kháng trạng thái.',
  26: 'Sau khi lao đã rời tay và hết thời gian chờ.',
  27: 'Sau hit đủ điều kiện, theo xác suất và kháng đẩy lùi. Chí mạng bảo đảm lần xét trước kháng.',
  28: 'Sau hit đủ điều kiện, theo xác suất, kháng và khoảng chống Choáng lại.',
  29: 'Sau đòn đâm trúng lính; chí mạng bảo đảm lần xét trước kháng.',
  30: 'Đòn chính Lao móc trúng lính còn Khiên.',
  31: 'Đòn phép trúng lính, theo xác suất có xét kháng trạng thái.',
  34: 'Tinh Linh hồi HP hiệu lực cho đồng minh.',
  35: 'Tinh Linh thực hiện kỹ năng hồi lên đồng minh có hiệu ứng giải được.',
  37: 'Đòn vật lý trực tiếp lên lính.',
  38: 'Bonus cơ bản áp dụng khi đánh. Bonus tiếp theo cần chí mạng vào lính.',
  39: 'Ra đòn bằng kiếm bay; mục tiêu phải còn sống khi kiếm tới.',
  40: 'Khi đòn trúng có lính địch phụ trong vùng lan quanh mục tiêu chính.',
  41: 'Gây sát thương thực lên HP thân của lính địch.',
  42: 'Khi ra đòn; phần chuyển sát thương chuẩn áp dụng cho đòn vật lý lên lính.',
  43: 'Khi nội tại Anh hùng hoạt động. Hồi HP theo nhịp.',
  44: 'Khi nội tại kẻ ác hoạt động.',
  45: 'Theo nhịp 1 giây sau triệu hồi, khi còn sống.',
  46: 'Khi được ghi công hạ địch.',
  53: 'Khi có lần xét Đẩy lùi lên quân này.',
  54: 'Khi có lần xét Choáng lên quân này.',
  57: 'Cộng vào nhịp hồi HP thân mỗi 3 giây khi quân còn sống.',
  58: 'Khi nội tại Anh hùng hoạt động. Hồi HP theo nhịp.',
  59: 'Khi nội tại kẻ ác hoạt động. Mất HP theo nhịp.',
  65: 'Khi có lần xét Đẩy lùi lên quân này.',
  66: 'Khi có lần xét Choáng lên quân này.',
  67: 'Khi có kháng sát thương nguyên tố từ thẻ Kháng phép. Chỉ tăng kháng của những hệ đang có.',
  68: 'Buff bản thân từ giây 2 theo chu kỳ ghi trên thẻ.',
  69: 'Khi có đòn lên lính; tỉ lệ phụ thuộc tải trọng.',
  70: 'Khi triệu hồi quân có Sói cưỡi kèm thẻ.',
  71: 'Đòn chính có ít nhất hai Yểm phép khác hệ.',
  72: 'Khi tử trận và chưa dùng lần xét của mình.',
  73: 'Khi nội tại Anh hùng hoạt động, cấp HP ảo theo nhịp cho đồng minh không ác trong vùng.',
  74: 'Khi nội tại kẻ ác hoạt động, cấp buff theo nhịp cho đồng minh ác trong vùng.',
  75: 'Theo chu kỳ miễn sát thương từ giây 6 sau triệu hồi.',
};
const interactions: Readonly<Record<number, string>> = {
  4: '#26 cho phép ném lại khi dùng Lao ném.',
  6: 'Sói cưỡi tăng HP và đòn chính của thú được gọi. #70 tác động lên HP của người cưỡi và thú cưỡi.',
  12: 'Giữ hai phe nội tại cùng hoạt động. Nguồn Anh hùng có ở #17, #18, #43, #58, #73; nguồn Kẻ ác có ở #5, #13, #15, #16, #44, #59, #74.',
  18: 'Có thể xét hồi sinh đồng minh vừa ngã nếu lượt hồi sinh riêng của #72 không thành công.',
  19: 'Yểm phép #20–#24 cung cấp các hệ khác nhau. #71 cộng thêm sát thương vào đòn chính khi đủ hệ.',
  23: 'Cộng cùng nhịp hồi HP thân với #57.',
  26: '#4 dùng chung cơ chế ném lại khi mang Lao ném.',
  27: '#53 và #65 giảm xác suất Đẩy lùi.',
  28: '#54 và #66 giảm xác suất Choáng.',
  43: 'Nguồn Anh hùng khác tăng hiệu lực. #58 cùng đóng góp vào nhịp hồi HP khi cả hai hoạt động.',
  44: 'Nguồn Kẻ ác khác tăng hiệu lực. #12 giữ hiệu lực khi mang cả hai thuộc tính.',
  53: 'Cộng với #65 khi tính kháng Đẩy lùi, có trần.',
  54: 'Cộng với #66 khi tính kháng Choáng, có trần.',
  57: 'Cộng cùng nhịp hồi HP thân với #23.',
  58: '#43 cùng đóng góp hồi HP. #12 giữ nội tại khi mang cả hai thuộc tính.',
  65: 'Cộng với #53 khi tính kháng Đẩy lùi, có trần.',
  66: 'Cộng với #54 khi tính kháng Choáng, có trần.',
  67: 'Tăng kháng sát thương đã có từ #48–#52 hoặc #60–#64, không tăng kháng trạng thái.',
  71: 'Yểm phép #20–#24 cung cấp các hệ khác nhau. Có thể kết hợp với #19.',
  72: '#18 có thể xét hồi sinh sau khi lượt hồi sinh riêng không thành công, nếu còn đủ điều kiện.',
};

export function cardActivation(card: GuideCard) {
  if (card.kind === 'enchant') return card.definition.element === 'light'
    ? 'Khi đòn đủ điều kiện trúng lính. Phần hồi HP theo nhịp kể từ lúc triệu hồi.'
    : 'Khi đòn đủ điều kiện trúng lính. Hiệu ứng trạng thái còn phụ thuộc xác suất và kháng của mục tiêu.';
  if (card.kind === 'resistance') return 'Khi nhận sát thương nguyên tố hoặc hiệu ứng của đúng hệ.';
  return triggers[card.definition.sourceStt] ?? 'Chỉ số áp dụng khi mang thẻ và được tính trong trận.';
}

export function cardInteraction(card: GuideCard) {
  const id = card.definition.sourceStt;
  if (interactions[id]) return interactions[id];
  if (card.kind === 'enchant') return '#19 và #71 cần nhiều Yểm phép khác hệ để tăng sát thương.';
  if (card.kind === 'resistance') return '#67 tăng kháng sát thương của hệ này nếu cùng được trang bị.';
  if (HERO_CARDS.includes(id) || EVIL_CARDS.includes(id)) return '#12 giữ nội tại khi cùng mang cả Anh hùng và Kẻ ác.';
  return '';
}

export function missingActivation(card: GuideCard, candidate: UnitBuild): string {
  const id = card.definition.sourceStt;
  const faction = HERO_CARDS.includes(id) ? 'hero' : EVIL_CARDS.includes(id) ? 'evil' : undefined;
  if (!faction && id !== 12 && id !== 19 && id !== 67 && id !== 71) return '';
  const cards = Object.values(socketsOf(candidate)).flatMap(ids => ids.flatMap(stt => findSupportCard(stt) ?? []));
  const stts = cards.map(entry => entry.definition.sourceStt);
  if (id === 19 || id === 71) {
    const types = new Set(cards.flatMap(entry => entry.kind === 'enchant' ? [entry.definition.element] : [])).size;
    if (types < 2) return `Mới có ${types} hệ Yểm phép. Cần ít nhất hai hệ để tăng sát thương.`;
    if (id === 19 && types === 2) return 'Đã đủ hệ để tăng sát thương. Cần hệ thứ ba để mở sát thương lan.';
  }
  if (id === 67 && !cards.some(entry => entry.kind === 'resistance')) return 'Chưa có thẻ Kháng phép, nên chưa có kháng nguyên tố để tăng.';
  if (id === 12 && !(stts.some(n => HERO_CARDS.includes(n)) && stts.some(n => EVIL_CARDS.includes(n))))
    return 'Chưa có đồng thời nguồn Anh hùng và nguồn Kẻ ác trên quân này.';
  if (faction && !activeFactions(stts)[faction]) return 'Anh hùng và Kẻ ác đang triệt tiêu nội tại. Cần #12 để giữ cả hai.';
  return '';
}
