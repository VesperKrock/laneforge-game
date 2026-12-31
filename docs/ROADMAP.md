# Roadmap LaneForge — Modular Unit + Weapon System

## R4F — Kho Vàng · Chờ Owner nghiệm thu

Trong trận, mỗi phe mua tối đa ba cấp Kho bằng 40/60/80 Vàng. Mỗi cấp cộng 50 vào trần riêng trên trần cơ sở chung, giữ 100 Vàng đầu trận và +5/giây. Chơi lại và về chuẩn bị đưa Kho về cấp 0. Training và Đột Kích giữ chính sách mua quân của từng ải. Các thông số `TEMP_R4F` chờ đánh giá chiến thuật.

## R3 ART72 + R4E — Đã phát hành `77b9335eeee8ed36acdcdd441d1c3ebfa96bffc5`

Pages phục vụ 72 minh họa WebP 448×448 cùng Ải 0 Tập trận. Artwork ghi nguồn ChatGPT Images theo xác nhận và phạm vi phân phối Owner đã duyệt. PNG và hồ sơ nguồn lưu local. Full72, Combat VFX R3.2B, Solo Mirror, ba ải thử thách, Replay, BALANCE_HOLD, #57 +8 Vàng và Thermal Shock OFF được giữ trong bản phát hành. [GitHub Pages](https://vesperkrock.github.io/laneforge-game/)

### R4E — Ải 0 Tập trận

Ải 0 Tập trận mở sẵn và có thể bỏ qua. Bot dùng preset và ra quân theo nhịp cố định, cùng luật Vàng, hồi chiêu và mua quân. Tiến trình Tập trận độc lập với chuỗi ba ải thử thách.

## R3 FULL72 Preview và Combat VFX — Đã phát hành `25d0ab3a500ab96117da188f1a3e62f6a7bfc899`

72 thẻ nguồn có gameplay, gồm ô Lõi, trạng thái, phép, hỗ trợ và vòng đời. Có 18 ảnh từ Preview trước cùng icon cho 54 thẻ còn lại. Combat VFX R3.2B đã phát hành và kiểm chứng trên Pages. `BALANCE_HOLD` vẫn còn hiệu lực. [Luật và hướng dẫn](SPELL_CARDS.md)

## R3 Preview 18/72 — Mốc lịch sử

18 thẻ thử nghiệm có đủ artwork. Giao diện **Chơi** có ba tab Chuẩn bị, Xưởng và Chiến đấu. **Phân tích** hiển thị toàn trang cùng thông tin kỹ thuật. Hai giao diện dùng chung đội hình, nháp, tiến trình PvE và trận đang diễn ra.

Solo Mirror dùng cùng năm build đã áp dụng. Ba ải PvE chọn đội Bot riêng từ bốn biến thể theo seed và giữ đội đó khi Chơi lại. Về chuẩn bị rồi Bắt đầu sẽ chọn seed mới. Hệ thẻ và roster thử nghiệm còn `BALANCE_HOLD`. Sốc nhiệt tắt mặc định.

## R4A–R4D — PUBLIC `552abf71d6c426de8707fae2515f1e131fe6f05d`

Ba ải PvE dùng đội hình Bot riêng, mỗi ải năm slot cố định kết hợp preset và custom có trang bị. Solo vẫn dùng đội hình mirror. Xưởng tiếp tục quản lý năm slot Player. Hai phe dùng cùng luật mua quân và chiến đấu. R3 thẻ tiếp tục tạm hoãn.

Đột Kích mở sẵn. Thắng ải đang mở để mở ải kế tiếp, với tiến trình lưu trên trình duyệt. Sáu quân preset dùng lại sprite actor và vũ khí trong combat. Khiên preset là hình trang trí. Bardiche tiếp tục OPEN_ART.

Final QA đạt 211/211 trong từng lượt 1 và 2 workers. R4D kiểm tra lại công bằng với preset, quân nhanh, đội Khiên–hỗ trợ và đội nặng/AOE. Cả ba ải có đường thắng hợp lệ trên hai lịch bước mô phỏng. Kết quả đủ cho nghiệm thu PvE hiện tại và giữ bộ chỉ số đã duyệt. Cân bằng dài hạn, QA điện thoại thật và hình chồng khi quân dồn cụm còn mở.

Ngày 16/12/2026, workflow phát hành thành công trên `main`. GitHub Pages phục vụ đúng SHA-256 của 30/30 artifact. Smoke desktop và mobile 390×844 kiểm tra Solo, chọn và khóa ải, triệu hồi và chơi lại với 0 lỗi console/network. [GitHub Actions](https://github.com/VesperKrock/laneforge-game/actions/runs/49644712840) · [GitHub Pages](https://vesperkrock.github.io/laneforge-game/)

## R4A + R4A.1 + R4A.2 — PUBLIC `a5206de4bd1ac4dede54bbb55f0a7694f61f3de0`

Owner ưu tiên PvE trước R3 thẻ. Đột Kích (KHÓ) ép nhịp, Phòng Tuyến (KHÓ) giữ tuyến rồi phản công, Chỉ Huy (KHÓ+) chọn quân theo đối thủ thực tế. Bot dùng cùng năm slot đã áp dụng và cùng luật Vàng, CD, triệu hồi với Player. Solo là mặc định.

Chỉ Huy dùng một hạn 5 giây tính từ lần đầu bỏ qua lượt mua hợp lệ để dành Vàng. Khi đổi quân dự định mua, hạn cũ vẫn áp dụng. Sprite Bardiche và QA điện thoại thật còn mở.

## R2W5 + R2BAL1 — bản thử được duyệt có điều kiện

Ghi nhận nghiệm thu R2W2 ngày 16/11/2026 trên baseline public `0661f62f8a47f2a6744c1f926bdd80bc66d632b9`: R2W2 đã tích hợp năm ngoại hình độc lập cho năm slot, validator/snapshot giữ tương thích build cũ và rig dùng anchor riêng cho từng actor. Không thay combat. Full regression 176/176 PASS với 1 worker và 176/176 PASS với 2 workers, không skip/retry/flaky; build/typecheck, Gate và audit đều đạt.

Nghiệm thu R2W3 và R2W4 trước khi phát hành. Owner đã duyệt có điều kiện exact Security Gate patch ngày 16/11/2026; hash/diff khớp, chỉ thêm 18 PNG / 175.524 bytes, không đổi scanner. Registry có 22/23 vũ khí active dùng sprite trong Xưởng/combat; Bardiche **OPEN_ART** tiếp tục fallback. Targeted 16/16 và full regression 189/189 với 1 worker, 189/189 với 2 workers đều PASS, không skip/retry/flaky. Năm actor × 36 kiểu cầm × tám trạng thái được kiểm tra; browser desktop/mobile, lifecycle, build/typecheck, Gate source/dist và audit đạt. Index trống; không tuyên bố nghiệm thu staged bytes. R2W4 bổ sung gom và chia hàng nhãn và HP theo phe, Khiên Graphics gắn tay phụ, preset hình học có dấu nhận biết và focus/touch Xưởng. Kết quả nghiệm thu nằm trong hồ sơ Owner Review local. Chồng hình khi dồn quân và QA điện thoại thật còn OPEN.

Public R2W2–R2W4 tại `ad00dcb6a1523a68d025d86630ae63570486015e`. Ngày 15/12/2026, Owner duyệt ba lớp Giáp và ba lớp Phụ kiện R2W5, giữ HP lõi custom 60 và duyệt Khiên thử nghiệm R2BAL1. Khiên bắt đầu với 30 barrier, giảm 15% phần sát thương Khiên đỡ và cộng 8 tốc khi vỡ.

Phát hành phụ thuộc vào full regression và Security Gate. Ảnh review và manifest kiểm thử được lưu local. Cân bằng dài hạn và QA điện thoại thật còn mở.

Định hướng Owner ghi ngày 02/11/2026; cập nhật R2W1 ngày 15/11/2026: người chơi lắp quân trong Xưởng có nhân vật preview, rồi áp dụng và thử đội hình trong trận một lane. R2D giữ ba giáp và ba phụ kiện cộng chỉ số TEMP; R2W1 chỉ thêm trình bày và thao tác Xưởng. Thẻ hỗ trợ vẫn là hướng tương lai. Tên LaneForge trong code giữ nguyên; Legend Army là tên tài liệu thiết kế nguồn. Các bước tương lai dưới đây là **PROPOSED**, chưa phải tính năng đã hoàn thành hoặc cam kết phát hành.

| Mốc | Trạng thái thực tế |
| --- | --- |
| R0B / R1A / R1B / R1C | Đã phát hành và kiểm chứng theo lịch sử bên dưới: `19aa892` / `1086c8a` / `add1f73` / `da7d13c` |
| R1D revision | Đã được Owner duyệt và phát hành tại `b4ec9fc1d05dee40244e38e281c20de04776e7bb`; baseline GitHub khi fresh-check R2A |
| R1E Combat Timing Audit | Kết quả audit lúc triển khai: 61 tests, gồm 14 regression bổ sung; được bảo toàn và đưa vào bản phát hành R2A, không thay gameplay R1D |
| R2A + R2A.1 Modular Weapon Foundation | Đã phát hành tại baseline `19e25d9834c5f4de4c1b3008345b2de903fd7711`; 104/104 tests PASS khi phát hành. Bản R2A có 15 vũ khí active |
| R2B Weapon Identity + Arsenal Expansion | Đã phát hành tại `d6d012f1868cdc8ff4ec50ddec10c7c8cce79090`: Giáo custom hỗ trợ lùi, Búa custom AOE, thêm tám vũ khí; tổng 23 active / 43 catalogue |
| R2C Five-Slot Modular Loadouts | Đã phát hành tại `050c05cd65078a25ef24321d36ce2f247d815f0d`; 144/144 tests PASS; public desktop/mobile đã kiểm chứng |
| R2D Armor & Accessory Foundation | Đã phát hành tại `f9eaef47fdef6de7888b74651fb7023f29e3be5a`: ba giáp, ba phụ kiện TEMP_R2D và năm slot độc lập; baseline R2W1 |
| R2W0 Visual Prototype | Owner đã review và duyệt hướng Xưởng trực quan; prototype và evidence được giữ local |
| R2W1 Visual Workshop | Tích hợp preview, bốn weapon sprite, grip, flip, Khiên và camera combat mobile; Owner cho phép phát hành có điều kiện sau toàn bộ nghiệm thu, manifest và Security Gate |

Mặc định vẫn là sáu preset R1D, chọn năm loại khác nhau làm đội hình nền. Xưởng R2C cho áp dụng độc lập tối đa năm build, kể cả năm build giống nhau; Bot nhận đúng build từng slot và trả cùng Vàng/CD. Player/Bot cùng kinh tế 100 Vàng / +5 mỗi giây / tối đa 125, CD riêng, nhà 240 HP, không xuyên phe, không Hòa. Không nerf/buff preset hoặc số TEMP_R2A/TEMP_R2B. Chơi lại giữ năm build; Về chuẩn bị cho sửa; reload trở về preset. Xem [quyết định R2C](DECISIONS.md#r2c--five-slot-modular-loadouts-local-04112026).

## Các bước Modular đề xuất và cổng xét duyệt

| Mốc | Phạm vi định hướng | Điều kiện xem xét duyệt |
| --- | --- | --- |
| R2A | TypeScript UnitBuild/validator/compiler; một lõi demo; catalogue đủ 43 vũ khí, giữ phân loại nguồn riêng với taxonomy đề xuất; 15 melee dùng nhóm hành vi chung; tay phụ Trống/Khiên barrier mẫu; một slot Xưởng | Bonus thử +30% chỉ trên damage vật lý riêng của vũ khí 1H đủ điều kiện khi tay phụ trống, không nhân lại vũ khí vốn 2H; build sai bị từ chối trước chi tiêu; preset R1D nguyên vẹn; full R1E + regression R2A, build/browser/mobile/security/audit; manifest Owner duyệt riêng |
| R2B — PUBLISHED | Bản sắc Giáo/Búa custom, mở thêm tám melee bằng năm họ hình tạm hiện có | Đã phát hành tại baseline R2B bên trên; chỉ số vẫn là TEMP, không có nghĩa đã khóa cân bằng |
| R2C — PUBLISHED | Xưởng năm custom loadout độc lập cùng preset, UX mobile | Đã phát hành; có thể lắp các bản giống nhau; chưa thêm nút copy hay lưu dữ liệu |
| R2D — PUBLISHED | Giáp/phụ kiện cộng chỉ số; không có DEF/MDEF/STR/KG | Baseline đã phát hành như trên; giữ nguyên số TEMP_R2D trong DECISIONS.md |
| R2W1 — VISUAL INTEGRATION | Short Sword, Axe, Spear, War Hammer dùng sprite thật; 19 active còn lại và preset dùng fallback hình học; giáp/phụ kiện vẫn là placeholder | Full regression 1 và 2 workers; QA desktop/mobile 390×844, hai phe, rig lifecycle; exact asset hashes; Gate source/index/dist và audit trước phát hành |
| R3 Preview 18/72 | 18 thẻ thử nghiệm và nền ô theo trang bị. Sốc nhiệt chỉ bật trong kiểm thử | 54 thẻ còn lại, cân bằng, hạng và ô Lõi tiếp tục để mở. [Luật và trạng thái](SPELL_CARDS.md) |
| R4A–R4A.2 — PUBLIC | Ba thử thách PvE KHÓ/KHÓ+, dùng cùng năm build Player/Bot | Phát hành tại `a5206de4bd1ac4dede54bbb55f0a7694f61f3de0` |
| R4D — ACCEPTED | Nghiệm thu công bằng và đường thắng của ba ải PvE | Kế thừa 211/211 × 2 lượt trên cùng byte của mã chạy và test |
| R4E — PUBLIC | Ải 0 Tập trận tùy chọn | Phát hành cùng ART72 tại `77b9335` |
| R4F — PUBLIC · R4 PREVIEW COMPLETE | Nâng Kho Vàng trong trận cho từng phe | Phát hành Preview tại `c39e6e8`. TEMP 40/60/80 Vàng, +50 trần mỗi cấp. |
| R5 — LOCAL REVIEW | Mobile QA, độ rõ giao tranh, hiệu năng, xem nhanh và tra tương thích đủ 72 thẻ. | Đối chiếu bốn viewport, benchmark trước/sau và hồi quy. REAL_DEVICE_QA — PENDING. |
| R6 — PROPOSED | Nội dung, QA và phát hành thương mại | Phạm vi, tiêu chí phát hành và quy trình cửa hàng được Owner duyệt riêng |
| Nhánh tương lai — OPEN | Xích, cung/nỏ, phép; projectile và tương tác đặc biệt | Duyệt cơ chế riêng trước khi chuyển từ catalogue sang gameplay |

43 records là **dữ liệu phân loại**, 15 active là **phạm vi gameplay R2A**, còn passive nguồn là **tài liệu chưa thực thi**. Các số `TEMP_R2A`, cờ cầm hai tay và barrier mẫu là thử nghiệm để Owner xét, không phải số cân bằng chính thức của tác giả nguồn. Dual wield, toàn bộ 72 thẻ, DEF/MDEF/STR-KG, nón/giáp/phụ kiện nâng cao, phép/cung/nỏ/thú cưỡi, tài khoản/backend/PvP/app điện thoại nằm ngoài R2A.

R2A–R2D đã phát hành; [hồ sơ R2A/R2A.1](R2A_REVIEW.md) lưu bằng chứng lịch sử, bao gồm caveat replay OPEN. R2W1 không mở rộng R2E, vũ khí, thẻ, phép, backend hoặc PvP. Quyền phát hành có điều kiện không cho phép bỏ kiểm thử, thay gameplay hoặc mở rộng Security Gate ngoài patch đã duyệt.

## Hồ sơ roadmap trước R2A — giữ lại để truy xuất

Phần dưới giữ nội dung định hướng cũ và trạng thái lúc soạn R1D. Những câu “R1D local / public R1C” là **lịch sử**, được cập nhật bằng bảng trạng thái hiện tại ở trên. Các đề xuất R2 Spell Card, R3 Kim Cương và R5 PvP cũ **không phải mốc đã làm**; thứ tự phát triển mới là Modular R2A–R6 bên trên.

Các mốc ngoài gói Owner duyệt là **PROPOSED**, không phải cam kết release/lịch giao hàng. R0B `19aa892`, R1A `1086c8a`, R1B `add1f73`, R1C `da7d13c` đã push và kiểm chứng Pages. R1D hiện chỉ được triển khai và kiểm thử local.

| Mốc | Mục tiêu đề xuất | Điều kiện chuyển bước đề xuất |
| --- | --- | --- |
| R0 / R0A | Chuẩn bị repo, baseline thiết kế, phân biệt confirmed/proposed | Git root đúng, tài liệu rõ nguồn và quyết định mở |
| R0B | Smoke test Phaser/TS/Vite, hygiene public repo, chuẩn bị Pages | Build + kiểm chứng tương tác, security gate, Owner duyệt trước commit/push; chỉ coi Pages live sau khi xác minh |
| R1 | Core battle một lane | Owner duyệt phạm vi, luật trận, đơn vị và kinh tế thử nghiệm |
| R1A | Năm slot, bốn profile quân, Vàng chung/CD riêng và giao chiến cơ bản | Build/browser/security đạt; trình manifest và dừng trước stage/commit/push/deploy |
| R1B | Năm slot không trùng loại, Giáo, target/range/spacing và PvE có đội hình | Kiểm chứng mô hình, các chiến lược chơi thử, production preview và security; dừng trước stage/commit/push/deploy |
| R1C | Solo vs Bot cùng kinh tế/triệu hồi, hai bên UI và đội hình overlap | Giữ chỉ số quân R1B và heuristic Bot; nhà chung 240 HP theo Owner; kiểm chứng hồi Vàng/chi tiêu, xử lý đối xứng, bất biến không xuyên phe/không Hòa và trận dài, browser/security; trình manifest và dừng trước stage/commit/push/deploy |
| R1D | Giữ tiến độ đòn Rìu, Giáo kite 48/s, Búa AOE 26/10 không cap phụ, chọn năm loại từ sáu | Revision tiếp tục local hiện tại; giữ kinh tế/240 HP/công bằng, không giới hạn stack; đối đầu/mô phỏng/browser/security/audit; Owner duyệt manifest riêng trước stage/commit/push/deploy |
| R2 | Spell Card Bạc/Vàng | Duyệt gắn thẻ, phụ phí, đánh đổi; kiểm chứng rush Bạc |
| R3 | Tiến hóa Kim Cương | Duyệt skill/giới hạn, kiểm chứng không auto-win |
| R4 | PvE và cân bằng | Wave/màn chơi và tiêu chí cân bằng được duyệt |
| R5 | Nghiên cứu PvP | Chọn online/địa phương và đánh giá đồng bộ/công bằng |

R0B không phải bản hoàn chỉnh R1. Hai lính kịch bản và một đơn vị demo chỉ kiểm tra đường đi từ thao tác tới mô phỏng/dựng hình; không thay thế thiết kế chiến đấu, hệ wave hoặc cân bằng.

R1D kế thừa R1C đã công bố, không làm lại mốc cũ. Không trùng slot/không xuyên địch/không Hòa là luật Owner chốt; số tạm, ngưỡng hỗ trợ, ưu tiên Bot và tempo vẫn cần đánh giá. Chưa tăng HP năm quân cũ hoặc chốt stack ba quân; không mở rộng campaign, Spell Card, PvP, level/lưu dữ liệu. Site public vẫn là R1C cho tới khi R1D được duyệt xuất bản và kiểm chứng riêng.
