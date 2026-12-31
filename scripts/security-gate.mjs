import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// This explicit public allowlist is reviewed with the Owner before staging.
const publicFiles = [
  '.gitignore', '.nvmrc', '.github/workflows/deploy-pages.yml', 'README.md',
  'docs/GAME_DESIGN.md', 'docs/UNITS.md', 'docs/SPELL_CARDS.md',
  'docs/DECISIONS.md', 'docs/ROADMAP.md', 'docs/R0B_REVIEW.md',
  'index.html', 'package.json', 'package-lock.json', 'tsconfig.json',
  'vite.config.ts', 'playwright.config.ts', 'src/main.ts', 'src/style.css', 'src/CardGuide.ts', 'src/CardQuickView.ts',
  'src/game/Battle.ts', 'src/game/BattleScene.ts', 'src/game/CombatVFX.ts',
  'src/game/WeaponCatalog.ts', 'src/game/UnitBuild.ts',
  'src/game/WeaponVisual.ts', 'src/game/WorkshopScene.ts',
  'src/game/Appearance.ts', 'src/game/CharacterVisual.ts',
  'src/game/Full72Cards.ts', 'src/game/Full72Combat.ts', 'src/game/Full72Army.ts',
  'tests/modular.spec.ts', 'docs/R2A_REVIEW.md',
  'scripts/security-gate.mjs', 'tests/smoke.spec.ts',
];
// R2W3: exactly 27 Owner-supplied PNGs. Changes to bytes require a separate review.
const publicAssets = [
  { path: 'src/assets/visuals/Actor1_1.png', stem: 'Actor1_1', bytes: 19601, width: 576, height: 384, sha256: '0081f2fb57d53d9719951680876d05116c387d05d3806c83a62acfb07d1db86e' },
  { path: 'src/assets/visuals/ShortSword1.png', stem: 'ShortSword1', bytes: 1749, width: 288, height: 64, sha256: 'fa7079aa8fe50569fb14cf4147515f45b0d78946cc87a2bdd46111a1ec350fbe' },
  { path: 'src/assets/visuals/Axe1.png', stem: 'Axe1', bytes: 2017, width: 288, height: 64, sha256: 'fb0f6093587573f5310c92162a0afdfa30bb4d587bd59b1f822b82a973721150' },
  { path: 'src/assets/visuals/Spear1.png', stem: 'Spear1', bytes: 731, width: 288, height: 64, sha256: '05816bbc1b07fbb6a8e7c38d2550d90e2d661c94ff1a6a87f3d825dd150c5268' },
  { path: 'src/assets/visuals/elemental_hammer_1.png', stem: 'elemental_hammer_1', bytes: 5629, width: 288, height: 64, sha256: '2ee7f9d24de5dff80c3dddc38dddddd63e37a7b1666ca388c0f26cd1e5fe6580' },
  { path: 'src/assets/visuals/Actor2_1.png', stem: 'Actor2_1', bytes: 20493, width: 576, height: 384, sha256: '109e39616ffc110f88c413d08e2a16a6f74822ba2b3007ff77be186c2de04429' },
  { path: 'src/assets/visuals/Actor2_4.png', stem: 'Actor2_4', bytes: 21373, width: 576, height: 384, sha256: '0b3ba639218969bd69168a0833e826d6853b8f64de5d1ff80ce342a256a7fed9' },
  { path: 'src/assets/visuals/Actor2_7.png', stem: 'Actor2_7', bytes: 18621, width: 576, height: 384, sha256: 'e9107ab7ef7e6913272cca956723769912f46390f5082c9736632960746bfcd7' },
  { path: 'src/assets/visuals/Actor3_6.png', stem: 'Actor3_6', bytes: 16699, width: 576, height: 384, sha256: '62ab240be0951aeec6d32cc739a602aea15458e94047c7e2001126733e01d51d' },
  { path: 'src/assets/visuals/Blades1.png', stem: 'Blades1', bytes: 18163, width: 288, height: 64, sha256: '231c2310622ea8beee512ba3cc2e8dbf59c7caf17be81a9f7cad9a747651b349' },
  { path: 'src/assets/visuals/Spear2.png', stem: 'Spear2', bytes: 1371, width: 288, height: 64, sha256: 'c74b0676784307becf0dfff2bb593c24fef272a35fa677ec819b72df93d5c11e' },
  { path: 'src/assets/visuals/Blades7.png', stem: 'Blades7', bytes: 17978, width: 288, height: 64, sha256: 'f3ba4c6a939ba12bb4d178e4c2cb908e2cea048a884a83e6d11dc8426754fc2b' },
  { path: 'src/assets/visuals/elemental_mace_1.png', stem: 'elemental_mace_1', bytes: 4749, width: 288, height: 64, sha256: '71f358a06af7a6a0429e5c1079beed0715e3dcf14f37227b680932b62f598903' },
  { path: 'src/assets/visuals/Scepter10.png', stem: 'Scepter10', bytes: 1806, width: 288, height: 64, sha256: '2efb9795a8e1637db16016a9a9f2eb136d9f8588d1aba6f315c78e50556f0aa6' },
  { path: 'src/assets/visuals/ShortSword4.png', stem: 'ShortSword4', bytes: 1735, width: 288, height: 64, sha256: '231ff04f695dad9a3d857ab8008e287203ea9fda54a02686836e3a11d8279780' },
  { path: 'src/assets/visuals/ExSword2.png', stem: 'ExSword2', bytes: 18914, width: 288, height: 64, sha256: 'fa1831792fd18c356f515ada1b0afc0db5f9d8fad7d315f61ba6963e772bb50b' },
  { path: 'src/assets/visuals/Katana4.png', stem: 'Katana4', bytes: 18916, width: 288, height: 64, sha256: '9b2c809b0636118569924fa303183ff628d10b2758e3421f6063e479479737a0' },
  { path: 'src/assets/visuals/Axe4.png', stem: 'Axe4', bytes: 1755, width: 288, height: 64, sha256: 'df448040229596d152b14352fa9514ea9e1a912e7fd4d067dcb5c8fccaaab9fd' },
  { path: 'src/assets/visuals/Greatsword10.png', stem: 'Greatsword10', bytes: 2057, width: 288, height: 64, sha256: '4017757546cbeba33e6e0ff0ec8843e4c39c76e29fb49437a624dcb3ada85770' },
  { path: 'src/assets/visuals/Greatsword3.png', stem: 'Greatsword3', bytes: 1922, width: 288, height: 64, sha256: '7bdb52480817cdcae6f05c5861088214ea31cd7a7b9e5413ceb46d603f11770c' },
  { path: 'src/assets/visuals/Lance6.png', stem: 'Lance6', bytes: 18291, width: 288, height: 64, sha256: '695c77a3928bb143a89de033d738fbcf8301e4c75adffdcc1040b847bdd9e948' },
  { path: 'src/assets/visuals/Spear9.png', stem: 'Spear9', bytes: 990, width: 288, height: 64, sha256: '71671af53d5582e5ef3ca67832b785b3a20244afb95d31fc26db991f1e8e5ebd' },
  { path: 'src/assets/visuals/elemental_mace_10.png', stem: 'elemental_mace_10', bytes: 4996, width: 288, height: 64, sha256: '21b69757b831cc148c1b65ee31e8e50f468b7c1535da65cac9a6fec438aa34b4' },
  { path: 'src/assets/visuals/elemental_mace_5.png', stem: 'elemental_mace_5', bytes: 4467, width: 288, height: 64, sha256: '24540cf0934cc867d6a7f54b85d67db2d28c8175577ae7f1e650baba03ae88a3' },
  { path: 'src/assets/visuals/ExSword4.png', stem: 'ExSword4', bytes: 19238, width: 288, height: 64, sha256: '1ce04c708db6529d2c3b9bf9173acc7a78170cd47f6977f48e3d22cf193619df' },
  { path: 'src/assets/visuals/ExSword6.png', stem: 'ExSword6', bytes: 18957, width: 288, height: 64, sha256: 'c7bcfea4aa402f4c8cefe1376cc96d267983b04cc16a8fba8bb5c81e426182ef' },
  { path: 'src/assets/visuals/Katana6.png', stem: 'Katana6', bytes: 19219, width: 288, height: 64, sha256: 'e198d5113af861ff105c226ee34a946dd0641148608da959075c8d0b9e5cdbb6' },
  // ART72: one Owner-approved WebP per card from the verified PNG set.
  { path: 'src/assets/cards/card-001-tho-san-tien-thuong.webp', stem: 'card-001-tho-san-tien-thuong', format: 'webp', bytes: 69314, width: 448, height: 448, sha256: '23b19ee03b6f7f55b57a31dfbae30db269c3d787fb44ea5db454ac2bb5c3bc95' },
  { path: 'src/assets/cards/card-002-bersecker.webp', stem: 'card-002-bersecker', format: 'webp', bytes: 97034, width: 448, height: 448, sha256: 'f47fc15755ab99bb874aef853ce05f71b6ebb00e0ca2858fb5e865ea843bc559' },
  { path: 'src/assets/cards/card-003-cam-tu-quan.webp', stem: 'card-003-cam-tu-quan', format: 'webp', bytes: 78290, width: 448, height: 448, sha256: '70987d959df242786d7efbf2d67e042b0244baf5ff5a6f54c9a55c7c42b234d4' },
  { path: 'src/assets/cards/card-004-bac-thay-phi-dao.webp', stem: 'card-004-bac-thay-phi-dao', format: 'webp', bytes: 62686, width: 448, height: 448, sha256: '2d44452d143e51503dd116c563a517d314815511cc63f21522e7282b8712c409' },
  { path: 'src/assets/cards/card-005-necromancer.webp', stem: 'card-005-necromancer', format: 'webp', bytes: 80736, width: 448, height: 448, sha256: 'e75f5647d5ed8052c3d3584477ea28e2123506349001decc653911c11ad51d67' },
  { path: 'src/assets/cards/card-006-thuan-thu-su.webp', stem: 'card-006-thuan-thu-su', format: 'webp', bytes: 98720, width: 448, height: 448, sha256: '9d730c86de9de68f823cb40c8812ad771e3fe3b537124658b340eb0fc117ee98' },
  { path: 'src/assets/cards/card-007-danh-ca.webp', stem: 'card-007-danh-ca', format: 'webp', bytes: 81148, width: 448, height: 448, sha256: '3da8ea28fbd3998773985cf3de2f25169bb2a1c8ff192ee5be56b02a5362b037' },
  { path: 'src/assets/cards/card-008-ho-ve-hoang-gia.webp', stem: 'card-008-ho-ve-hoang-gia', format: 'webp', bytes: 72362, width: 448, height: 448, sha256: 'f989c6149520cd1e7d49cc8f39d8fd0764ecfed16f648d7db72a34e753ad0f19' },
  { path: 'src/assets/cards/card-009-kiem-su.webp', stem: 'card-009-kiem-su', format: 'webp', bytes: 71342, width: 448, height: 448, sha256: '606e4e51d7b029a8542a18eacfb7764837b5f90e48c1ce20534240b9c72ea6f3' },
  { path: 'src/assets/cards/card-010-bang-dang.webp', stem: 'card-010-bang-dang', format: 'webp', bytes: 94552, width: 448, height: 448, sha256: 'da12919e34917d10785547cf72886541e43c8139e4c3aa15ff3df6fcc2a1ba65' },
  { path: 'src/assets/cards/card-011-phap-su-hoang-gia.webp', stem: 'card-011-phap-su-hoang-gia', format: 'webp', bytes: 49456, width: 448, height: 448, sha256: '04d1655a58f2f99d271410ff2ea6303f4280e3288c50f953157bf33c7c6f1a40' },
  { path: 'src/assets/cards/card-012-ke-chinh-phuc-khai-sang.webp', stem: 'card-012-ke-chinh-phuc-khai-sang', format: 'webp', bytes: 90588, width: 448, height: 448, sha256: '59c24dc7c090313a1c3c6e7184319cd3990fbd2d999a3d0a29b17b1a30f5245f' },
  { path: 'src/assets/cards/card-013-sat-nhan-hang-loat.webp', stem: 'card-013-sat-nhan-hang-loat', format: 'webp', bytes: 51686, width: 448, height: 448, sha256: 'cdbe914a455344a16e09f5c477c684b951952e4d30466f987c507920ae422e55' },
  { path: 'src/assets/cards/card-014-vo-tuong.webp', stem: 'card-014-vo-tuong', format: 'webp', bytes: 81930, width: 448, height: 448, sha256: '68bd75e245dff09cd7e37126c7b1aacea90106faa298b427be3a736f4128ee63' },
  { path: 'src/assets/cards/card-015-ac-ma-thuong-co.webp', stem: 'card-015-ac-ma-thuong-co', format: 'webp', bytes: 80022, width: 448, height: 448, sha256: '2bd695b33552fc8d0631c5d8871ead34d19ac5aef3ed0b72d72f892625acc6b6' },
  { path: 'src/assets/cards/card-016-quy-vuong.webp', stem: 'card-016-quy-vuong', format: 'webp', bytes: 77928, width: 448, height: 448, sha256: '5243086e6ad8042ced8685113d260bba44ef423f372663b276def7954670542b' },
  { path: 'src/assets/cards/card-017-nguoi-hung.webp', stem: 'card-017-nguoi-hung', format: 'webp', bytes: 70874, width: 448, height: 448, sha256: '61669a7e644210794ae46d72fbea86c9addd50887fa6495fcca234d0d11be40c' },
  { path: 'src/assets/cards/card-018-thanh-nhan.webp', stem: 'card-018-thanh-nhan', format: 'webp', bytes: 83940, width: 448, height: 448, sha256: '9db4529a17128673bdeea714c621f01f4c341eb58533b4e8f860ce6623dc186f' },
  { path: 'src/assets/cards/card-019-vua-phap-thuat.webp', stem: 'card-019-vua-phap-thuat', format: 'webp', bytes: 85518, width: 448, height: 448, sha256: 'f8156366466e7d6e0d384b2319633a67328e37ccb5ba7e8d2395f5fea161707f' },
  { path: 'src/assets/cards/card-020-yem-phep-lua.webp', stem: 'card-020-yem-phep-lua', format: 'webp', bytes: 63396, width: 448, height: 448, sha256: '8ccc552c8a985ae91abd74e1ae256d3a547dad2cd589954393ba296954a3821a' },
  { path: 'src/assets/cards/card-021-yem-phep-bang.webp', stem: 'card-021-yem-phep-bang', format: 'webp', bytes: 58014, width: 448, height: 448, sha256: 'c8174e9f9986e4c2b4857951ce861d947e5d2adc91f93facd8e9f72dea53f440' },
  { path: 'src/assets/cards/card-022-yem-phep-dien.webp', stem: 'card-022-yem-phep-dien', format: 'webp', bytes: 58562, width: 448, height: 448, sha256: '3969512717221e24ea913c69d2242d2b5f40e59a01e1649640da3253ee16f8be' },
  { path: 'src/assets/cards/card-023-yem-phep-anh-sang.webp', stem: 'card-023-yem-phep-anh-sang', format: 'webp', bytes: 59876, width: 448, height: 448, sha256: 'e5b2782834b59f57956fc436f424f982034668ba72bf382c364dd7ebb6a31d02' },
  { path: 'src/assets/cards/card-024-yem-phep-bong-toi.webp', stem: 'card-024-yem-phep-bong-toi', format: 'webp', bytes: 55964, width: 448, height: 448, sha256: '82a9850feb1440bf97c0773cad72acada1a1e826edb7a3886ce7f541db7ed713' },
  { path: 'src/assets/cards/card-025-tam-doc.webp', stem: 'card-025-tam-doc', format: 'webp', bytes: 54208, width: 448, height: 448, sha256: '2b1ac5b019d5303aaf317f8da1c2591c55f5d9f08c526f561c282ee3f89055d4' },
  { path: 'src/assets/cards/card-026-thu-hoi-tu-dong.webp', stem: 'card-026-thu-hoi-tu-dong', format: 'webp', bytes: 53990, width: 448, height: 448, sha256: '3dc61d19fb75eea1b8b33aba779242be9caa062072eb5e2fcf818f3ed033ce39' },
  { path: 'src/assets/cards/card-027-day-lui.webp', stem: 'card-027-day-lui', format: 'webp', bytes: 71964, width: 448, height: 448, sha256: '6c4b2657d884203a1b4881ac85b31ef2439edafbacf2d579258c462022a9ff1e' },
  { path: 'src/assets/cards/card-028-danh-ngat-ngu.webp', stem: 'card-028-danh-ngat-ngu', format: 'webp', bytes: 68820, width: 448, height: 448, sha256: '2d9062e343ffe0b11c0e1449bd9cba6275150cf612bc9c4e1f678494f7470f2f' },
  { path: 'src/assets/cards/card-029-pha-giap.webp', stem: 'card-029-pha-giap', format: 'webp', bytes: 73606, width: 448, height: 448, sha256: 'd2b35f62b1657e19dcf048ce0801388953413d1341e4897e798e2161650dd187' },
  { path: 'src/assets/cards/card-030-giat-khien.webp', stem: 'card-030-giat-khien', format: 'webp', bytes: 65112, width: 448, height: 448, sha256: '93949e7c8fd092e5f335e21fe12ef4c668ee081c29a18c998c2c6b225cdeb458' },
  { path: 'src/assets/cards/card-031-xuyen-khang-phep.webp', stem: 'card-031-xuyen-khang-phep', format: 'webp', bytes: 72020, width: 448, height: 448, sha256: 'f3ca7e3e191c661510736052d1c94df86599d728ad591313e9930712a9749e5b' },
  { path: 'src/assets/cards/card-032-duc-dac.webp', stem: 'card-032-duc-dac', format: 'webp', bytes: 75488, width: 448, height: 448, sha256: 'be49bd45d0405d7aa7bad2cd3099a84a5107eae32ca3a25f51dd5a30ca076c2a' },
  { path: 'src/assets/cards/card-033-tinh-xao.webp', stem: 'card-033-tinh-xao', format: 'webp', bytes: 54234, width: 448, height: 448, sha256: 'a5469ccafb167bc4050a44296e817efd8609676f8e9d515df55c1994130b0b38' },
  { path: 'src/assets/cards/card-034-phu-ho.webp', stem: 'card-034-phu-ho', format: 'webp', bytes: 81584, width: 448, height: 448, sha256: '7020d454383c4411ef970837767ba730ef744fb3b36d01407e8e0358ebf807f0' },
  { path: 'src/assets/cards/card-035-giai-hieu-ung.webp', stem: 'card-035-giai-hieu-ung', format: 'webp', bytes: 69018, width: 448, height: 448, sha256: '1c0b52ea20f7ebf4179d581eee83b025f3055d0eccdbe4c6d82055af7c59cfb8' },
  { path: 'src/assets/cards/card-037-sat-thuong-chuan.webp', stem: 'card-037-sat-thuong-chuan', format: 'webp', bytes: 64496, width: 448, height: 448, sha256: 'ccb814b0cb3a90fb1f817faad9a3d5bc70e4ebabaf30f07496a0ca3d8459a906' },
  { path: 'src/assets/cards/card-038-cong-kich-chi-mang.webp', stem: 'card-038-cong-kich-chi-mang', format: 'webp', bytes: 54914, width: 448, height: 448, sha256: '3ea8fd3d58e7afc671705ec4b5c97ab16f0da52d0a07ba8214874b7a0b081a00' },
  { path: 'src/assets/cards/card-039-phi-kiem.webp', stem: 'card-039-phi-kiem', format: 'webp', bytes: 50794, width: 448, height: 448, sha256: 'ff8023dfda6fa4afc9bd75da696856c8c49c4d14359c77a16c4e43381f8814fb' },
  { path: 'src/assets/cards/card-040-chan-dong.webp', stem: 'card-040-chan-dong', format: 'webp', bytes: 66854, width: 448, height: 448, sha256: '4f41a4153a05caa84688953ee78d0c9b1c380c1ea5456c04568023b8b0ac7d4a' },
  { path: 'src/assets/cards/card-041-hap-huyet.webp', stem: 'card-041-hap-huyet', format: 'webp', bytes: 57926, width: 448, height: 448, sha256: '95c336f85a4942a1e7109a6bc05f2d3417d62e0c8db970e9aca9493ac2113752' },
  { path: 'src/assets/cards/card-042-huyet-te.webp', stem: 'card-042-huyet-te', format: 'webp', bytes: 50956, width: 448, height: 448, sha256: '955780bead590faff8e81dbae7e361b573b03a7ec47a1543fc98813de5808aff' },
  { path: 'src/assets/cards/card-043-thanh-khi.webp', stem: 'card-043-thanh-khi', format: 'webp', bytes: 69056, width: 448, height: 448, sha256: 'e5086e2a7463b660a4bed9676722e391f8daac56f6cde106e1d322139ee811ff' },
  { path: 'src/assets/cards/card-044-ma-khi.webp', stem: 'card-044-ma-khi', format: 'webp', bytes: 57712, width: 448, height: 448, sha256: '0780443d43bd13a01a9b122d83f35a8b0348d4ef7e33f3c825c6dfd7ef27381a' },
  { path: 'src/assets/cards/card-045-hien-te.webp', stem: 'card-045-hien-te', format: 'webp', bytes: 46796, width: 448, height: 448, sha256: '13e1f483f07ef3ba09df03abc2152276a9c65526e27e57cf5413121876175667' },
  { path: 'src/assets/cards/card-046-cong-nap.webp', stem: 'card-046-cong-nap', format: 'webp', bytes: 70954, width: 448, height: 448, sha256: 'bee2125219a51b6a32d6782f4bc5374373da31561225048102abf9ff97eafc12' },
  { path: 'src/assets/cards/card-048-khang-phep-lua-giap.webp', stem: 'card-048-khang-phep-lua-giap', format: 'webp', bytes: 70124, width: 448, height: 448, sha256: 'b2a077a1c68c5c7ad339ddc2ae4e9dca943d5ab5d3b9cebae04743c35b611e4c' },
  { path: 'src/assets/cards/card-049-khang-phep-bang-giap.webp', stem: 'card-049-khang-phep-bang-giap', format: 'webp', bytes: 75544, width: 448, height: 448, sha256: 'd7246afaaf4583285cd4a869748a36fdbab7d7fa8947e2354d3688ba4090a5be' },
  { path: 'src/assets/cards/card-050-khang-phep-dien-giap.webp', stem: 'card-050-khang-phep-dien-giap', format: 'webp', bytes: 72058, width: 448, height: 448, sha256: '4ba984ca9f2fc55c9e835a4d0629e577678c7f81b91a976dd0195054bc2982b0' },
  { path: 'src/assets/cards/card-051-khang-phep-anh-sang-giap.webp', stem: 'card-051-khang-phep-anh-sang-giap', format: 'webp', bytes: 69010, width: 448, height: 448, sha256: '9170ba0491621b0efc39cfc8eb05125ef335dd9942403139c1a7effd1517fb3f' },
  { path: 'src/assets/cards/card-052-khang-phep-bong-toi-giap.webp', stem: 'card-052-khang-phep-bong-toi-giap', format: 'webp', bytes: 71024, width: 448, height: 448, sha256: 'b1e9433be9c17a67964a0056d13af5b860957318d401f9f57c951a7d4e06ae6c' },
  { path: 'src/assets/cards/card-053-khang-day-lui.webp', stem: 'card-053-khang-day-lui', format: 'webp', bytes: 84000, width: 448, height: 448, sha256: 'a92160a0fa304bf360115486cf1645070cd46f2444c302c427ae74618624e72a' },
  { path: 'src/assets/cards/card-054-khang-choang.webp', stem: 'card-054-khang-choang', format: 'webp', bytes: 63074, width: 448, height: 448, sha256: '3b3c43e16d32f8371a876eb7a71f1fba0af6605d5b087c78cb4e618d03239ecd' },
  { path: 'src/assets/cards/card-056-vo-day.webp', stem: 'card-056-vo-day', format: 'webp', bytes: 79950, width: 448, height: 448, sha256: 'ee15ae5b09ae6a0616a268184f22487d631820ae796f2cd66dce193d083e408a' },
  { path: 'src/assets/cards/card-057-tai-tao.webp', stem: 'card-057-tai-tao', format: 'webp', bytes: 70070, width: 448, height: 448, sha256: '22eb86874167088ae4fddec85cbf28321c31171a12f3a7183a46989dcfe5d130' },
  { path: 'src/assets/cards/card-058-thanh-giap.webp', stem: 'card-058-thanh-giap', format: 'webp', bytes: 71288, width: 448, height: 448, sha256: '48076e5ad5e72d0e7ba25389ef4a2ab43dc002ca94ec9156034b0487f58f7677' },
  { path: 'src/assets/cards/card-059-ma-giap.webp', stem: 'card-059-ma-giap', format: 'webp', bytes: 57798, width: 448, height: 448, sha256: '7224914a86250085a0166a7d68a96689126baa50efceda4d93dd50c81acd5cdc' },
  { path: 'src/assets/cards/card-060-khang-phep-lua-phu-kien.webp', stem: 'card-060-khang-phep-lua-phu-kien', format: 'webp', bytes: 70616, width: 448, height: 448, sha256: '3d532a2aa35ae69013ee8f1c16664df7228d5af40d45202be9e819605824c997' },
  { path: 'src/assets/cards/card-061-khang-phep-bang-phu-kien.webp', stem: 'card-061-khang-phep-bang-phu-kien', format: 'webp', bytes: 81084, width: 448, height: 448, sha256: 'c8dd41360ee123629c1d96f974c62f92d65f6e1aab77ff01dd60c100c4928091' },
  { path: 'src/assets/cards/card-062-khang-phep-dien-phu-kien.webp', stem: 'card-062-khang-phep-dien-phu-kien', format: 'webp', bytes: 66654, width: 448, height: 448, sha256: '42eea3060894dddf51c68421ecdb71fc64e725920a7c07f300ddcdccca2c3702' },
  { path: 'src/assets/cards/card-063-khang-phep-anh-sang-phu-kien.webp', stem: 'card-063-khang-phep-anh-sang-phu-kien', format: 'webp', bytes: 64332, width: 448, height: 448, sha256: 'b03d16f283cce073408ada5fd957e95687839b66d57a3bc94d81eaf16cfc7b4a' },
  { path: 'src/assets/cards/card-064-khang-phep-bong-toi-phu-kien.webp', stem: 'card-064-khang-phep-bong-toi-phu-kien', format: 'webp', bytes: 72606, width: 448, height: 448, sha256: 'b0de4a70318b03af4b7c34f31db7ae1ee29a4cee6c742d3cd272c63ec5e2692b' },
  { path: 'src/assets/cards/card-065-khang-day-lui.webp', stem: 'card-065-khang-day-lui', format: 'webp', bytes: 76038, width: 448, height: 448, sha256: 'f68706faa1367f09ff7baf51fa92e21de2ea8eb3536b614c872ef0b9150b3abd' },
  { path: 'src/assets/cards/card-066-khang-choang.webp', stem: 'card-066-khang-choang', format: 'webp', bytes: 57654, width: 448, height: 448, sha256: '9655b983c77183d1bf17fabdaa0e6ddccf31e41409f85c686181c09ba8f65c83' },
  { path: 'src/assets/cards/card-067-khang-ma-thuat.webp', stem: 'card-067-khang-ma-thuat', format: 'webp', bytes: 76156, width: 448, height: 448, sha256: '1eb23692233202a7efb8cb79978468d0a46f25c1d809c6e34961456f5eb62ee2' },
  { path: 'src/assets/cards/card-068-aura-farming.webp', stem: 'card-068-aura-farming', format: 'webp', bytes: 60942, width: 448, height: 448, sha256: 'c84d30b2f6e944a3b934755ec1880f09d5d4d8949b3f8ff7f83310441598bef4' },
  { path: 'src/assets/cards/card-069-ne-tranh.webp', stem: 'card-069-ne-tranh', format: 'webp', bytes: 55216, width: 448, height: 448, sha256: 'ee27d105d1c1f8cebc6e396d673207732d70c8fb6e7ba8ba12163b348f408717' },
  { path: 'src/assets/cards/card-070-ban-dong-hanh.webp', stem: 'card-070-ban-dong-hanh', format: 'webp', bytes: 66476, width: 448, height: 448, sha256: '6fb8f4decf87dc83fb7a20f8c3c3f88a4aa6eb011d7f68938196dbbba52de7a3' },
  { path: 'src/assets/cards/card-071-tinh-thong-phep-thuat.webp', stem: 'card-071-tinh-thong-phep-thuat', format: 'webp', bytes: 77658, width: 448, height: 448, sha256: '2baae8266db45df2ede59b9fb0b2144924d2392028d43e8b828b6231c764bf7a' },
  { path: 'src/assets/cards/card-072-y-chi-sat-da.webp', stem: 'card-072-y-chi-sat-da', format: 'webp', bytes: 87352, width: 448, height: 448, sha256: '682bee75f888d327d433c3c00de119a5b5de339ce85fbb823792812916802fa0' },
  { path: 'src/assets/cards/card-073-hieu-trieu-chien-tran.webp', stem: 'card-073-hieu-trieu-chien-tran', format: 'webp', bytes: 66506, width: 448, height: 448, sha256: 'de776c1097c493c41d7ec18a9ed6751c30b31551990bfa2d3529afbee60e3b55' },
  { path: 'src/assets/cards/card-074-loi-moi-thuan-phuc.webp', stem: 'card-074-loi-moi-thuan-phuc', format: 'webp', bytes: 70542, width: 448, height: 448, sha256: '89659a443cd554885fd7c50e76ddb424e61bbda73774bb53508c452d792d637d' },
  { path: 'src/assets/cards/card-075-bat-kha-xam-pham.webp', stem: 'card-075-bat-kha-xam-pham', format: 'webp', bytes: 71884, width: 448, height: 448, sha256: '7b055bd5265c084612922447c1bcbc84eac8e32bc2a033785264c619b687965d' },
  { path: 'src/assets/backgrounds/laneforge-fantasy.webp', stem: 'laneforge-fantasy', format: 'webp', bytes: 24718, width: 1672, height: 941, sha256: '36f48b83fc59db9227e246e8a11485080651fec40e36bf9311866002cefbe30c' },
];
// Exact legacy PNGs removed by the ART72 format migration.
const retiredPreviewPngs = new Set([
  'src/assets/cards/card-020-yem-phep-lua.png',
  'src/assets/cards/card-021-yem-phep-bang.png',
  'src/assets/cards/card-022-yem-phep-dien.png',
  'src/assets/cards/card-023-yem-phep-anh-sang.png',
  'src/assets/cards/card-024-yem-phep-bong-toi.png',
  'src/assets/cards/card-040-chan-dong.png',
  'src/assets/cards/card-041-hap-huyet.png',
  'src/assets/cards/card-048-khang-phep-lua-giap.png',
  'src/assets/cards/card-049-khang-phep-bang-giap.png',
  'src/assets/cards/card-050-khang-phep-dien-giap.png',
  'src/assets/cards/card-051-khang-phep-anh-sang-giap.png',
  'src/assets/cards/card-052-khang-phep-bong-toi-giap.png',
  'src/assets/cards/card-057-tai-tao.png',
  'src/assets/cards/card-060-khang-phep-lua-phu-kien.png',
  'src/assets/cards/card-061-khang-phep-bang-phu-kien.png',
  'src/assets/cards/card-062-khang-phep-dien-phu-kien.png',
  'src/assets/cards/card-063-khang-phep-anh-sang-phu-kien.png',
  'src/assets/cards/card-064-khang-phep-bong-toi-phu-kien.png',
]);
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
process.chdir(root);
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const paths = output => output.split('\0').filter(Boolean);
const failures = [];
const fail = (file, rule) => failures.push({ file, rule }); // Never print matched values.
const privatePath = /(^|\/)(prompts|node_modules|dist|coverage|test-results|playwright-report|\.git|\.codex|\.vscode|\.idea|\.ssh|\.aws|\.azure|\.kube|secrets|credentials|private|local-data)(\/|$)|(^|\/)(\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519)$|credentials.*\.json$|\.(pem|p12|pfx|key|p8|crt|cer|jks|keystore|har|dump|sql|log|tmp|bak|code-workspace)$/i;
const allowed = new Set([...publicFiles, ...publicAssets.map(asset => asset.path)]);

const currentRoot = resolve(git('rev-parse', '--show-toplevel').trim());
if (currentRoot !== root) fail('.', 'Git root does not match project root');
const tracked = paths(git('ls-files', '-z'));
const staged = paths(git('diff', '--cached', '--name-only', '-z'));
const untracked = paths(git('ls-files', '--others', '--exclude-standard', '-z'));
const removedFromDisk = new Set(paths(git('diff', '--name-only', '--diff-filter=D', '-z')));
const removedFromIndex = new Set(paths(git('diff', '--cached', '--name-only', '--diff-filter=D', '-z')));
for (const file of new Set([...tracked, ...staged, ...untracked])) {
  if (retiredPreviewPngs.has(file) && !existsSync(file) && !untracked.includes(file)
      && (removedFromIndex.has(file) || (!staged.includes(file) && removedFromDisk.has(file)))) continue;
  if (!allowed.has(file) || privatePath.test(file)) fail(file, 'Outside public allowlist or sensitive/generated path');
}
for (const file of paths(git('ls-files', '--cached', '--ignored', '--exclude-standard', '-z'))) fail(file, 'Ignored file already in index');
for (const file of git('log', '--all', '--format=', '--name-only').split(/\r?\n/).filter(Boolean)) {
  if (privatePath.test(file)) fail(file, 'Sensitive/generated path in reachable history: stop for separately approved remediation');
}

const ignoreChecks = [
  'prompts/v0/19102026/r0a-repo-root-and-design-baseline.md',
  'prompts/v0/19102026/r0b-public-pages-and-safe-bootstrap.md',
  '.env', '.env.local', '.env.production', 'credentials.json', 'id_rsa', 'id_ed25519',
  'local.pem', 'local.key', '.npmrc', '.codex/local.json', '.vscode/settings.json',
  'private/data.json', 'node_modules/example.js', 'dist/index.html', 'test-results/example.png',
  'src/assets/cards/LaneForge_ART72_72_Cards_Handoff_20261223.zip',
];
for (const file of ignoreChecks) {
  try { git('check-ignore', '-q', '--', file); }
  catch { fail(file, 'Required ignore rule ineffective'); }
}

const patterns = [
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/],
  ['AWS access identifier', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{30,}\b/],
  ['Live payment secret', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Hardcoded credential-like assignment', /\b(?:api[_-]?key|secret|password|access[_-]?token)\s*[:=]\s*['"][A-Za-z0-9_+/.=-]{12,}['"]/i],
  ['Personal email address', /\b[A-Z0-9._%+-]+@(?:gmail|outlook|hotmail|yahoo|icloud|student\.[A-Z0-9.-]+)\.[A-Z]{2,}\b/i],
  ['Personal home path', /(?:[A-Z]:\\Users\\|\/Users\/)[A-Za-z0-9_.-]+[\\/]/i],
];
function inspect(file, content) {
  for (const [rule, pattern] of patterns) if (pattern.test(content)) fail(file, rule);
}
for (const file of publicFiles) {
  if (!existsSync(file)) { fail(file, 'Missing allowlisted file'); continue; }
  if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) { fail(file, 'Not a regular source file'); continue; }
  inspect(file, readFileSync(file, 'utf8'));
}
// Approved binary assets are validated as bytes.
function inspectAsset(file, bytes, expected) {
  const webp = expected.format === 'webp';
  const validFormat = webp
    ? bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) === bytes.length - 8
      && bytes.toString('ascii', 8, 16) === 'WEBPVP8X' && bytes.readUInt32LE(16) === 10
      && bytes.readUIntLE(24, 3) + 1 === expected.width && bytes.readUIntLE(27, 3) + 1 === expected.height
    : bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      && bytes.toString('ascii', 12, 16) === 'IHDR'
      && bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height;
  if (!validFormat || bytes.length !== expected.bytes) fail(file, 'Approved image signature, dimensions or byte count mismatch');
  if (createHash('sha256').update(bytes).digest('hex') !== expected.sha256) fail(file, 'Approved image SHA-256 mismatch');
}
for (const asset of publicAssets) {
  if (!existsSync(asset.path)) { fail(asset.path, 'Missing allowlisted asset'); continue; }
  const info = lstatSync(asset.path);
  if (!info.isFile() || info.isSymbolicLink()) { fail(asset.path, 'Not a regular asset file'); continue; }
  inspectAsset(asset.path, readFileSync(asset.path), asset);
}
// Review the staged bytes as well: they can differ from the worktree.
for (const file of staged) {
  if (publicFiles.includes(file)) {
    try { inspect(`index:${file}`, git('show', `:${file}`)); }
    catch { fail(file, 'Staged deletion or unreadable staged content'); }
  } else {
    const asset = publicAssets.find(candidate => candidate.path === file);
    if (asset) {
      try { inspectAsset(`index:${file}`, execFileSync('git', ['--no-optional-locks', 'show', `:${file}`], { maxBuffer: 1024 * 1024 }), asset); }
      catch { fail(file, 'Staged deletion or unreadable staged asset'); }
    }
  }
}

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
for (const [name, pkg] of Object.entries(lock.packages ?? {})) {
  if (!name) continue;
  if (!pkg.resolved || !pkg.integrity) { fail('package-lock.json', 'Dependency without registry resolution/integrity'); continue; }
  const url = new URL(pkg.resolved);
  if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.username || url.password) fail('package-lock.json', 'Non-public registry resolution or embedded URL credentials');
}
const workflow = readFileSync('.github/workflows/deploy-pages.yml', 'utf8');
const expectedActions = new Map([
  ['checkout', '3d3c42e5aac5ba805825da76410c181273ba90b1'],
  ['setup-node', '949feb2413d6458794dcd2491c4babbbce0c15c1'],
  ['configure-pages', '45bfe0192ca1faeb007ade9deae92b16b8254a0d'],
  ['upload-pages-artifact', 'fc324d3547104276b827a68afc52ff2a11cc49c9'],
  ['deploy-pages', '368f82528645a54fb793d4d04e342629a3f51346'],
]);
const uses = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].map(match => match[1]);
if (uses.length !== expectedActions.size) fail('.github/workflows/deploy-pages.yml', 'Unexpected action count');
for (const action of uses) {
  const match = /^actions\/([\w-]+)@([a-f0-9]{40})$/.exec(action);
  if (!match || expectedActions.get(match[1]) !== match[2]) fail('.github/workflows/deploy-pages.yml', 'Unverified or mutable action reference');
}
if (!/path: dist\s/.test(workflow) || !/persist-credentials: false/.test(workflow)) fail('.github/workflows/deploy-pages.yml', 'Upload path or checkout credential policy changed');

const artifacts = [];
const artifactAssetCounts = new Map(publicAssets.map(asset => [asset.path, 0]));
function walk(directory) {
  for (const name of readdirSync(directory)) {
    const absolute = resolve(directory, name);
    const info = lstatSync(absolute);
    const file = relative(root, absolute).split(sep).join('/');
    if (info.isSymbolicLink()) { fail(file, 'Symlink in artifact'); continue; }
    if (info.isDirectory()) walk(absolute);
    else {
      artifacts.push(file);
      const asset = publicAssets.find(candidate => new RegExp('^dist/assets/' + candidate.stem + '-[A-Za-z0-9_-]+\\.' + (candidate.format ?? 'png') + '$').test(file));
      if (asset) {
        inspectAsset(file, readFileSync(absolute), asset);
        artifactAssetCounts.set(asset.path, artifactAssetCounts.get(asset.path) + 1);
        continue;
      }
      if (!/^dist\/(?:index\.html|assets\/[A-Za-z0-9_-]+\.(?:js|css))$/.test(file)) fail(file, 'Unexpected artifact path');
      const content = readFileSync(absolute, 'utf8');
      inspect(file, content);
      if (/r0[ab]-(?:repo-root|public-pages)|prompts\/v0\/|sourceMappingURL=/.test(content)) fail(file, 'Internal prompt or source map reference in artifact');
    }
  }
}
if (!existsSync('dist/index.html')) fail('dist/index.html', 'Build before running security gate');
else {
  walk('dist');
  for (const asset of publicAssets) {
    if (artifactAssetCounts.get(asset.path) !== 1) fail(asset.path, 'Expected exactly one unchanged approved image in build artifacts');
  }
  const html = readFileSync('dist/index.html', 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="(\/laneforge-game\/assets\/[^"?#]+)"/g)].map(match => match[1]);
  if (assets.length < 2) fail('dist/index.html', 'Missing project-subpath JS/CSS references');
  for (const asset of assets) if (!existsSync(resolve('dist', asset.slice('/laneforge-game/'.length)))) fail('dist/index.html', 'Unresolved asset reference');
}

console.log(JSON.stringify({
  status: failures.length ? 'HOLD_PUSH_SECURITY' : 'PASS_HEURISTIC',
  candidateFiles: publicFiles.length + publicAssets.length, binaryAssets: publicAssets.length, trackedFiles: tracked.length, stagedFiles: staged.length,
  trackedPrompts: tracked.filter(file => /(^|\/)prompts\//.test(file)).length,
  ignoreChecks: ignoreChecks.length, artifacts, findings: failures,
  limits: 'Allowlist, filename/content heuristics and history filenames; not an exhaustive secret/PII/history audit. No matched values are logged.',
}, null, 2));
if (failures.length) process.exitCode = 1;
