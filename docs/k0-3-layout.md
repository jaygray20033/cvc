# K0.3 · Bố cục xử lý phiếu và từ điển trạng thái

**24/12/2026 · Sales VN V3.1 và tìm nguồn TQ V2.2**

[Mở phác thảo HTML cục bộ](k0-3-layout.html) · [Quyền K0.2](decisions-k0-2.md) · [Kế hoạch](../todo-requirements.md#k0)

Chủ dự án xác nhận phương án điện thoại ngày 24/12/2026. Desktop giữ bố cục hai cột VN và thanh 5 công cụ TQ theo mẫu. Các nút Sales VN, Đội TQ, Khách trong phác thảo chỉ dùng để xem ba màn hình độc lập ngoài ứng dụng. Không đưa bộ chuyển màn hình hoặc dữ liệu minh họa này vào bản phát hành. Bản HTML minh họa cách xếp thông tin bằng tiếng Việt. Bảng bên dưới quy định nhãn cho ba ngôn ngữ.

## Đối chiếu desktop và cách xếp lại ở 360 px

| Màn hình và mốc trước khi sửa                                                                                                    | Desktop cần đạt                                                                                                                                                                                                                                                                                                                            | Điện thoại đã chốt                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [VN tiếp nhận](../e2e/phase-k/k0-1/03-vn-review.png) · VN 1–12 · K2                                                              | Hiện tại khối kho đẩy phần nhập xuống dưới. Bỏ khối này trên trang tiếp nhận. Đầu phiếu có mã, sản phẩm, người phụ trách, trạng thái và SLA. Ba tab Phiếu yêu cầu, Trao đổi nội bộ kèm bộ đếm, Phương án NCC. Bên trái là bản gốc, bên phải là bản chuẩn hóa cùng hàng, sửa theo nhóm. Cuối trang có kiểm tra 5/5, lưu và xác nhận chuyển. | Mỗi nhóm hiển thị gốc ngay trên phần sửa của chính nhóm đó. Lần lượt tới sản phẩm, nhu cầu, thông số và tệp. Liên hệ và nhật ký chỉ phía VN. Hiện số mục đạt và hành động dưới màn hình.   |
| [VN chờ khách](../e2e/phase-k/k0-1/02-vn-waiting.png) · VN 5–8, 13–18 · K2–K3                                                    | Ghim lý do chờ và SLA tạm dừng. Phân biệt nhật ký khách với trao đổi hai đội. Tin thường không tạo việc. Yêu cầu có nhóm đích, hai điều kiện và nút mở phần thiếu.                                                                                                                                                                         | Lời nhắn và tệp dưới đúng tin gốc. Quay về đúng tin sau khi sửa. Giữ nháp khi chuyển tab.                                                                                                  |
| [TQ nhận phiếu](../e2e/phase-k/k0-1/04-cn-task.png) và [nhập giá](../e2e/phase-k/k0-1/05-cn-entry.png) · TQ 1–23 · K4–K5         | Từ ba tab phải mở bước 3 chuyển sang nhập phương án ngay. Đầu trang tóm tắt chỉ đọc, mở Phiếu khách đã lọc. Thanh cố định gồm Tỉnh và cụm ngành, Kênh tìm nguồn, Kho NCC, Mẫu hỏi giá, Hỏi VN. Thẻ NCC và phần A–D ở giữa, tiến độ, lỗi và so sánh bên phải. Dưới cùng lưu, xem trước và gửi.                                              | Nút Công cụ mở đủ 5 mục. Hỏi VN có thêm lối tắt bên ngoài. Luôn thấy tiến độ thẻ hiện tại và có thể chạm để tới lỗi. Nội dung cột phải xếp dưới thẻ, giữ dữ liệu khi đổi thẻ hoặc xem tệp. |
| [VN nhận kết quả](../e2e/phase-k/k0-1/06-vn-return.png) và [xem trước](../e2e/phase-k/k0-1/07-vn-preview.png) · VN 19–42 · K6–K7 | Thay chọn nhanh bằng duyệt từng NCC. Cột trái là bản TQ, cột phải là dữ liệu gửi khách. Phần riêng để cuối cột trái. Đánh dấu thay đổi bằng chữ cũ → mới và màu vàng, giữ nhãn bản đã gửi. Hiện 4 xác nhận và quyền tệp. Sales không có nút chọn thay khách.                                                                               | Từng nhóm xếp bản nguồn trên phần chỉnh sửa. Trong chế độ cập nhật hiện cả giá trị đã gửi cạnh ô mới. Mở và đóng tệp trở lại đúng vị trí.                                                  |
| [Bảng khách](../e2e/phase-k/k0-1/08-buyer-proposals.png) · VN 29–30, 39–42 · K8                                                  | Mỗi cột là một phương án đã công bố. Tên, địa chỉ và chứng nhận theo Q1. Hiển thị đơn giá, tổng khi biết lượng, thông số, điều kiện, tệp và nút chọn đúng phiên bản.                                                                                                                                                                       | Chỉ vùng bảng cuộn ngang, cố định cột tiêu chí bên trái, tên NCC gắn đúng cột. Không để lộ số thẻ chờ kể cả trong bộ đếm và nhãn hỗ trợ đọc màn hình.                                      |

Phác thảo dùng cách xếp gọn khi rộng tối đa 900 px, kể cả máy tính bảng 768 px. Đây là ngưỡng minh họa để thử bố cục. Khi tích hợp cần kiểm tra thêm bàn phím ảo, thanh cuối không che trường đang sửa, chữ dài xuống dòng, đóng hộp thoại trả tiêu điểm và chuyển ngôn ngữ giữ nguyên dữ liệu. Nếu thay đổi khác mẫu ngoài phương án trên, ghi lại và xin xác nhận trước khi triển khai.

## Từ điển

### Trạng thái toàn phiếu hiện có

Mã lấy từ [máy trạng thái](../packages/shared/src/rfq-state-machine.ts). Giữ các chuỗi `vnIntake.status…` theo [VI](../apps/web/src/lib/i18n/locales/vi.ts), [ZH](../apps/web/src/lib/i18n/locales/zh.ts), [EN](../apps/web/src/lib/i18n/locales/en.ts). “Đang chờ khách” trong yêu cầu tương ứng “Chờ khách bổ sung”. Không tạo thêm trạng thái đồng nghĩa.

| Mã                    | VI                         | ZH             | EN                      |
| --------------------- | -------------------------- | -------------- | ----------------------- |
| NEW                   | Yêu cầu mới                | 新提交需求     | New Request             |
| IN_REVIEW             | Đang xử lý                 | 接单审核中     | In Review               |
| WAITING_CUSTOMER_INFO | Chờ khách bổ sung          | 待客户补充     | Waiting Customer Info   |
| READY_FOR_CN          | Chờ chuyển tìm nguồn       | 待转交寻源     | Ready for CN            |
| SENT_TO_CN            | Đã chuyển tìm nguồn TQ     | 已转交中国组   | Dispatched to CN        |
| CN_ACCEPTED           | Đội TQ đã nhận việc        | 中国组已接单   | CN Team Accepted        |
| CN_QUOTED             | Đội TQ đã trả báo giá      | 中国组已报价   | CN Team Quoted          |
| PROPOSALS_PUBLISHED   | Đã gửi phương án cho khách | 已向客户发方案 | Proposals Sent to Buyer |
| DEAL_ROOM_OPENED      | Đã mở Deal Room            | 已开启洽谈室   | Deal Room Opened        |

### Nhãn theo tác vụ, từng NCC và phiên bản

Các nhãn dưới đây là quy ước hiển thị cho Phase K. K1.1 sẽ tách trạng thái dữ liệu theo đối tượng. Không gộp tất cả vào một cột trạng thái phiếu.

| VI               | ZH giản thể    | EN                     | Khi nào hiện và ai xử lý                                                                           |
| ---------------- | -------------- | ---------------------- | -------------------------------------------------------------------------------------------------- |
| Đang chờ khách   | 等待客户回复   | Waiting for buyer      | VN đã hỏi và đang chờ. Tạm dừng SLA, khóa chuyển TQ. Dùng nhãn đầy đủ ở bảng trên cho toàn phiếu.  |
| Chờ VN bổ sung   | 待越方补充     | Waiting for VN input   | TQ cần VN bổ sung đúng nhóm. Hiện 0/2, 1/2 hoặc 2/2 cho từng yêu cầu. Không tự dừng SLA chờ khách. |
| Đang nhập        | 录入中         | In progress            | TQ chưa đủ A–D. Bấm tiến độ tới phần thiếu.                                                        |
| Sẵn sàng gửi VN  | 可提交越方     | Ready to send to VN    | TQ đủ 4 phần, mỗi phần 25%, D phải đạt 6/6.                                                        |
| Đã gửi VN        | 已提交越方     | Sent to VN             | TQ đã xác nhận bàn giao phiên bản này cho Sales. Khách chưa nhận từ thao tác này.                  |
| Chờ TQ bổ sung   | 待中方补充     | Waiting for CN input   | VN nêu trường thiếu. Khóa duyệt đúng phạm vi Q8. Lý do chỉ hiện nội bộ.                            |
| Có bản mới       | 有新版本       | New version received   | Sales đã nhận bản TQ mới cần đối chiếu, khác với đang chờ TQ trả lời.                              |
| Đã duyệt chờ gửi | 已审核待发送   | Approved, pending send | Sales duyệt 4/4, không còn tệp hoặc việc chặn. Cho mở lại, sửa phải duyệt lại.                     |
| Đã gửi khách     | 已发送给客户   | Sent to buyer          | Khách nhận phiên bản đã gửi thành công. Đợt đầu kết thúc SLA, đợt sau giữ mốc cũ.                  |
| Đã chọn          | 已选定         | Selected               | Khách chọn đúng phiên bản, khóa bảng theo Q3.                                                      |
| Bản trước        | 历史版本       | Previous version       | Chỉ tra cứu theo quyền, không cho chọn lại.                                                        |
| Chờ duyệt tệp    | 待审核文件     | File pending review    | Chưa có quyết định cho đúng phiên bản tệp.                                                         |
| Giữ nội bộ       | 仅内部可见     | Internal only          | Không cho bên nhận đọc.                                                                            |
| Đã thu hồi       | 已撤销访问权限 | Access revoked         | Ngừng cấp liên kết, kể cả khi mở bản cũ.                                                           |

### Thuật ngữ thao tác

| VI                     | ZH giản thể    | EN                              |
| ---------------------- | -------------- | ------------------------------- |
| Phiếu yêu cầu          | 需求单         | Sourcing request                |
| Trao đổi nội bộ        | 内部沟通       | Internal discussion             |
| Phương án NCC          | 供应商方案     | Supplier options                |
| Phiếu khách            | 客户需求       | Buyer request                   |
| Công cụ                | 工具           | Tools                           |
| Tỉnh và cụm ngành      | 省份与产业带   | Provinces and industry clusters |
| Kênh tìm nguồn         | 寻源渠道       | Sourcing channels               |
| Kho NCC                | 供应商库       | Supplier directory              |
| Mẫu hỏi giá            | 询价模板       | RFQ template                    |
| Hỏi VN                 | 向越南团队提问 | Ask the VN team                 |
| Yêu cầu bổ sung        | 请求补充       | Request more information        |
| Dịch                   | 翻译           | Translate                       |
| Lưu nháp               | 保存草稿       | Save draft                      |
| Xem trước              | 预览           | Preview                         |
| Gửi cập nhật cho khách | 向客户发送更新 | Send update to buyer            |

### Kiểm tra các nhãn dễ nhầm

- **NCC 01** có v1 đã gửi khách và v2 vừa về VN. Giữ nhãn “Đã gửi khách” trên v1, hiện “Có bản mới” trên v2. Sau khi duyệt v2, chỉ nhãn thứ hai đổi sang “Đã duyệt chờ gửi”. Khách vẫn xem v1 tới khi gửi thành công.
- **NCC 02** thiếu bảo hành. Hiện “Chờ TQ bổ sung” cho riêng NCC 02. Không đổi phiếu sang chờ khách. Nếu thiếu thông số chung, chặn toàn phiếu theo Q8.
- **Bảng gửi 3/5** hiển thị cho Sales cả hai thẻ đang chờ. Khách chỉ thấy ba cột đã nhận. Không dịch tự động nội dung chat khi đổi ngôn ngữ. Giữ số, đơn vị và giá trị gốc.
- **Trạng thái màn hình** gồm đang tải, chưa có dữ liệu, lỗi có thử lại và thiếu quyền. Không dùng dấu gạch ngang của giá chưa nhập để biểu thị lỗi tải hoặc mất quyền.

## Kiểm chứng K0.3

- Chromium trong Docker tắt mạng. Đã kiểm tra ba màn hình HTML ở 360, 768 và 1440 px, tổng 9/9. Mỗi màn hình không tràn ngang toàn trang. Kiểm tra thứ tự các cặp VN, mở 5 công cụ, Hỏi VN, tới mục D và cuộn bảng ở 360 px giữ nguyên vị trí cột tiêu chí.
- Đối chiếu nhãn chín trạng thái với ba bộ ngôn ngữ và mã dùng chung. Bản phác thảo không gọi API. Kiểm thử tích hợp hiện trạng đạt 4/4 ca khi chạy riêng trên MySQL Docker `cvc_j22` với [VN–TQ](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts), [điều phối](../apps/api/src/sourcing-ops/i51-handoff.integration.spec.ts) và [phương án](../apps/api/src/sourcing-ops/j55-review.integration.spec.ts).
- Kiểm tra trên ứng dụng sau khi tích hợp, thiết bị thật và nghiệm thu chi tiết ở K8.4, K9.2–K9.3. Chưa thay đổi giao diện đang phục vụ khách.
