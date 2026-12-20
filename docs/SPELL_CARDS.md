# Spell Cards — R3 FULL72 Preview

R3 FULL72 Preview được Owner duyệt để playtest với đủ 72 STT nguồn. `BALANCE_HOLD` tiếp tục áp dụng cho cân bằng và phụ phí thử nghiệm. Giữ 18 ảnh từ bản Preview trước và dùng icon dự phòng cho 54 thẻ còn lại.

## TEMP · #67 Kháng ma thuật

- **#67 Kháng ma thuật** thuộc ô Phụ kiện, gắn được lên Vital Charm và Swift Charm. `TEMP_R3_BATCH_01` thêm +4 Vàng và +0,2s CD triệu hồi. Kháng sát thương cùng hệ đang có được nhân 1,25 rồi chặn ở 80%. Ví dụ Kháng Lửa 25% thành 31,25%. Build có riêng #67 vẫn có 0% kháng. Dùng được với Thiêu đốt theo đường giảm sát thương Lửa hiện tại. Kênh giảm xác suất dính hiệu ứng giữ nguyên.
- Owner giữ cách hiểu #67 này cho FULL72 và giữ #57 ở +8 Vàng trong bản thử.

## DECISION · FULL72 Preview

- Ô Nhân vật lõi độc lập với ngoại hình. Mỗi món dùng hạng vật phẩm từ nháp hoặc metadata build, mặc định một ô cho dữ liệu cũ. Xưởng giữ bốn vị trí thẻ và cùng đường Apply cho Player và Bot.
- Choáng có đồng hồ riêng, độc lập với Tê liệt của #22. Choáng dừng đi/đánh, có khoảng chống tái áp. Đẩy lùi giữ giới hạn làn và không xuyên quân. Độc chạy từng stack riêng. DEF giảm vật lý, MDEF giảm phép của Sách phép; kháng từng hệ tiếp tục xử lý Yểm phép. Choáng, Độc, DEF/MDEF, crit và tải trọng là thông số thử nghiệm `TEMP_R3_FULL72`.
- Bốn vũ khí nguồn mở thêm theo yêu cầu thẻ gồm Lao phóng, Lao móc, Sách phép và Tinh Linh. 23 vũ khí Preview và bề mặt ưu tiên mục tiêu của chúng vẫn dùng khi không có kỹ thuật FULL72. Hai phụ kiện TEMP mới là Cờ hiệu và Sói cưỡi.
- Buff aura lấy mức mạnh nhất theo kênh. Hai phe thiện/ác chỉ đồng thời hoạt động khi có #12. Giới hạn thực thể phụ, stack khi kết liễu, hồi sinh và miễn thương được áp dụng chung cho hai phe. Full72 dùng trần Vàng chung bằng mức lớn hơn giữa 125 và giá build đắt nhất của hai đội, giữ 100 ban đầu và +5/giây.

## APPROVED · Ô trang bị và combat

- Số ô theo hạng **vật phẩm**. Thường và Hiếm có một ô, Siêu hiếm có hai, Truyền Thuyết có ba. Mỗi ô chứa một thẻ hợp lệ cho món. Một món không nhận hai bản sao cùng ID. Hai món có thể trùng ID nếu quy tắc gắn của thẻ cho phép cả hai.
- Trói chân dừng di chuyển. Tê liệt và Đóng băng dừng di chuyển và đồng hồ đánh, giữ tiến độ đang có. Ưu tiên Trói chân < Tê liệt < Đóng băng. Các đồng hồ hết hạn độc lập. Cùng loại còn hiệu lực giữ thời hạn ban đầu.
- #23 và #57 cộng vào HP Regen, hồi HP thân mỗi ba giây trên lính còn sống. #24 giảm toàn bộ hồi HP. Mỗi lần Thiêu đốt thành công tạo một stack DoT độc lập. Nguồn kháng cùng hệ kết hợp với trần 80%.

## TEMP · R3 Preview

- #20–#24 gắn được lên cả 23 vũ khí Preview. Sát thương nguyên tố đi cùng đòn trực tiếp lên lính địch, gồm từng mục tiêu trúng đòn lan vốn có của Búa Chiến. Mỗi hit dùng cùng quy tắc Khiên, kháng, sát thương hiệu lực và xét trạng thái của Preview. Sát thương định kỳ, căn cứ và đòn lan do #40 sinh ra nằm ngoài lần kích hoạt này.
- #40 giữ phạm vi Club, Mace và Morning Star. #41 giữ phạm vi Mace và tính hồi máu từ phần sát thương hợp lệ lên HP thân của mục tiêu chính.
- Giữ phụ phí và thông số R3A–R3G đã dùng. `TEMP_R3_ALIGN` thử Nguyền rủa giảm 10% lượng hồi sau xác định lượng Hấp huyết thực và trước trần HP. Curse có một hệ số, tái áp làm mới thời hạn. Kháng cộng số học trước khi chặn ở 80%, tính damage và tỉ lệ proc theo hai kênh riêng.
- `TEMP_THERMAL_SHOCK_V1` chỉ chạy khi fixture tạo `new Battle({ thermalShock: true })`. Một đòn Lửa trực tiếp có phần tiếp xúc hiệu lực có thể giải một Freeze và cộng tối đa 2 damage Lửa thô qua kháng và Khiên. Có thể phản ứng với Freeze mới cùng tick. Hai thẻ nguồn vẫn giữ tên, hạng và mô tả gốc Excel.

## OPEN · Hạng, nội dung và cân bằng

- Catalog phát hành thiếu hạng vật phẩm. FULL72 cho chọn hạng ở Xưởng, giữ fallback một ô khi metadata vắng. Cách phân phối hạng qua tiến trình sau này còn mở.
- Ánh xạ hạng Excel với hạng vật phẩm hoặc Bạc/Vàng/Kim Cương còn mở. Giữ nguyên tên hạng nguồn, gồm Cực Phẩm. Chưa chốt công thức cộng kháng, giới hạn xuyên kháng, kháng thời lượng, độ mạnh Curse, phụ phí hay Sốc nhiệt. Hấp huyết #41 giữ +10 Vàng và `BALANCE_HOLD`.

## Hồ sơ Bạc, Vàng và Kim Cương từ R0B

## CONFIRMED BY OWNER

| Bậc | Hướng hiệu ứng | Đánh đổi kinh tế |
| --- | --- | --- |
| Bạc | Buff nhỏ | R0A mô tả phụ phí nhỏ, R0B mô tả vừa phải; mức cụ thể cần Owner chốt |
| Vàng | Thay đổi nhịp chiến đấu; hiệu ứng mạnh có đánh đổi chỉ số, gồm hướng vũ khí nhẹ/nặng | Phụ phí Vàng/CD; mức cụ thể chưa chốt |
| Kim Cương | Tiến hóa riêng theo vũ khí, kèm kỹ năng đặc biệt | Phụ phí Vàng/CD rất lớn; mức cụ thể chưa chốt |

Mục tiêu cân bằng do Owner nêu: Kim Cương có thể đảo chiều trận nhưng không tự bảo đảm chiến thắng; rush nhiều slot Bạc phải là một chiến lược hợp lệ. Chưa có số liệu hoặc kiểm thử nào chứng minh mục tiêu này đạt được.

## OPEN / PROPOSED

- R0B đề xuất một Spell Card cho cả build. R3 dùng số ô theo món như quyết định APPROVED ở trên. Cách phối hợp với các bậc Bạc/Vàng/Kim Cương vẫn **OPEN**.
- Giới hạn một đơn vị Kim Cương còn sống trên mỗi slot: **PROPOSAL**, chưa duyệt.
- Tên thẻ, phần trăm modifier, công thức skill, ví dụ tiến hóa, nhịp nặng/nhẹ cụ thể và quy tắc tương tác: **PROPOSAL**. Không có toàn văn trao đổi trước để coi các ví dụ ấy là yêu cầu đã khóa.
- Chưa chốt khi nào chọn/đổi thẻ, thẻ áp dụng cho các lần triệu hồi nào, hoàn trả chi phí hoặc tương tác với CD.

R0B không triển khai thẻ, modifier, skill hay tiến hóa. [Roadmap](ROADMAP.md) ghi phạm vi R3 Preview và các quyết định còn mở.
