# K0.2 · Quyền xử lý phiếu và các trường hợp ngoại lệ

**Chủ dự án xác nhận ngày 24/12/2026 · 8/8 quyết định · [Tiến độ](../todo-requirements.md#k0)**

Phạm vi là quy trình tìm nguồn từ lúc tạo phiếu đến khi khách chọn phương án. Bảng dưới là yêu cầu cho Phase K. Hành vi ở mốc `32cddb7` được ghi riêng cuối tài liệu. Không dùng tài liệu này để cấp quyền hàng loạt cho tài khoản đang hoạt động.

## Quyền theo vai trò

Mỗi lần đọc, sửa, tải tệp, mở thông báo hoặc nhận sự kiện trực tiếp phải xét tài khoản còn hoạt động, vai trò, phạm vi phiếu, người đang phụ trách, trạng thái và quyền dữ liệu tương ứng. Không có quyền rõ ràng thì từ chối. Áp dụng cả khi dùng liên kết cũ, API trực tiếp hoặc mở hai tab.

| Người thao tác                       | Ví dụ được phép                                                                                                   | Ví dụ phải từ chối                                                                                     | Quyết định         |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------ |
| Khách sở hữu phiếu                   | Đọc phiếu gốc, tệp của mình, hai phương án đã gửi trong số ba phương án và chọn bản còn hiệu lực                  | Xem cột thứ ba đang chờ, giá vốn, liên hệ NCC, ghi chú nội bộ hoặc chọn bản cũ                         | Q1, Q2, Q3, Q6, Q7 |
| Khách khác                           | Xem bảng của chính mình                                                                                           | Dùng mã phiếu, mã báo giá hay URL tệp của người khác                                                   | Q1, Q3, Q6         |
| Sales VN phụ trách                   | Ghi nhận phản hồi, chuẩn hóa, duyệt tệp, chuyển TQ. Khi đủ quyền giá vốn, nhập giá, tự duyệt và gửi phương án     | Phân công lại, gửi thiếu kiểm tra, sửa phiếu gốc, chọn thay khách hoặc lấy giá khi đã bị thu hồi quyền | Q1–Q8              |
| Sales VN khác hoặc người vừa bị thay | Nhận phiếu đang trống thuộc phạm vi được giao                                                                     | Sửa phiếu đã có người nhận, xem bản nội bộ hoặc cấp link mới theo phân công cũ                         | Q6, Q8             |
| Trưởng VN                            | Điều phối, xem lịch sử đúng phạm vi, duyệt lại tệp, nhập và duyệt giá khi đủ quyền kho                            | Đổi bản đã gửi tại chỗ, mở Deal Room thay khách, bỏ qua kiểm tra quyền giá vốn                         | Q1–Q4, Q6, Q8      |
| Nhân viên TQ đúng đội                | Xem bản chuyển đã lọc để nhận việc. Khi được giao, xem tệp đã duyệt, hỏi VN, lập và gửi phương án                 | Đọc nhật ký khách, tải tệp chưa duyệt, sửa bản VN, gửi thẳng khách hay sửa việc người khác đang giữ    | Q4–Q8              |
| Nhân viên TQ sai đội hoặc đội cũ     | Làm việc trên phiếu thuộc đội hiện có quyền                                                                       | Theo thông báo cũ để mở phiếu, đọc trao đổi, tải ảnh hay tiếp tục gửi kết quả                          | Q5, Q6, Q8         |
| Trưởng TQ                            | Giám sát tác vụ theo phạm vi quản lý TQ và quyền kho hiện có                                                      | Dùng quyền trưởng TQ để xem liên hệ khách, chuyển phân công VN hoặc duyệt giá gửi khách                | Q2, Q5, Q6, Q8     |
| Superadmin, Admin vận hành           | Điều phối lại người hoặc đội, kiểm tra lịch sử điều phối theo quyền                                               | Dùng riêng quyền điều phối để tự duyệt giá, duyệt tệp như Sales, hoặc chọn NCC thay khách              | Q2, Q3, Q6, Q8     |
| Quản trị khác, kể cả tài chính       | Xử lý nghiệp vụ đã được cấp, ví dụ duyệt tỷ giá thanh toán theo D6                                                | Dùng vai trò admin chung để chuyển đội hoặc xuất dữ liệu kho ngoài quyền cấp                           | Q2, Q8             |
| NCC có tài khoản hoặc khách mời      | Trao đổi trong Deal Room đúng giao dịch sau khi được mời hợp lệ. Giữ luồng báo giá trực tiếp hiện có theo lời mời | Đọc bảng so sánh của khách, tham gia trao đổi VN–TQ, tự sửa phương án nội bộ hoặc xem báo giá NCC khác | Q1, Q3, Q5, Q7     |

Quyền xem liên hệ kho, giá vốn và xuất Excel vẫn tách riêng theo I3.2. Việc tham gia hỗ trợ Deal Room tuân theo J3.1. Phân công xử lý phiếu không cấp quyền đọc chat ngoài lượt hỗ trợ.

## Quyết định và ví dụ nghiệm thu

### Q1 · Thông tin nhà cung cấp trước Deal Room

Chỉ khách sở hữu phiếu được xem **tên và địa chỉ doanh nghiệp, chứng nhận đã duyệt** trong phương án đã xác nhận gửi. Không tự mở danh bạ công khai hoặc bổ sung dữ liệu vào bản cũ. Tiếp tục che thông tin liên lạc, nguồn tìm và giá vốn trong dữ liệu, tệp, ảnh nhỏ, bản in và thông báo. Ví dụ giấy chứng nhận có số điện thoại hoặc QR liên hệ phải dùng bản đã che và duyệt lại hoặc giữ nội bộ. Chỉ trả các trường được phép từ máy chủ.

### Q2 · Giá và tỷ giá dự kiến

Sales phụ trách hoặc trưởng VN đủ quyền giá vốn nhập tay giá bán CNY và tỷ giá dự kiến VND/CNY, tự duyệt theo checklist từng NCC. Chốt bản sao các giá trị, người duyệt và thời điểm ở từng lần gửi. Sửa giá dù chỉ một trường cũng phải xem lại, duyệt và xác nhận gửi phiên bản mới. Tỷ giá này chỉ phục vụ báo giá dự kiến. D6 và quy trình hai người duyệt tỷ giá thanh toán giữ nguyên.

Dùng Decimal, làm tròn nửa lên đơn giá VND tới 2 chữ số sau dấu phẩy rồi nhân lượng. Ví dụ 1,0001 CNY × 3.950 = 3.950,395 VND → 3.950,40 VND, nhân 3 được 11.851,20 VND. Nếu khách chưa chốt lượng chỉ hiện đơn giá, không lấy MOQ khảo sát để tính tổng.

### Q3 · Khách chọn đúng phiên bản

Khóa cả bảng ngay khi khách chọn thành công. Kiểm tra phiên bản bảng và lựa chọn trong cùng giao dịch. Nếu bản mới được gửi trước thì từ chối lựa chọn cũ, tải lại và yêu cầu khách xác nhận lại. Nếu chọn trước thì chặn lần công bố đến sau. Thử lại cùng lựa chọn không sinh đơn hay phòng thứ hai. Thay đổi thương mại sau đó đi qua Deal Room, không tự sửa giá hợp đồng hoặc tiền cọc. Quyền thu hồi tệp theo Q6 vẫn áp dụng.

### Q4 · Ngoại lệ checklist và thời hạn

- Khi đủ thông số mà không có tệp, Sales được xác nhận rõ “Không có tệp”. Không tự tích thay Sales. Nếu có tệp, phải xử lý từng tệp.
- Chưa rõ số lượng thì dùng MOQ khảo sát và đánh dấu riêng, giữ nguyên nhu cầu gốc của khách.
- Chờ khách thì dừng đồng hồ 48 giờ. Phản hồi ngoài hệ thống cần Sales ghi kênh, giờ và nội dung của khách. Ghi chú của nhân viên không làm chạy lại SLA. Thiếu tiếp thì mở vòng chờ mới, không khởi tạo lại 48 giờ.
- Quá SLA vẫn xử lý và giữ dấu trễ. Lần gửi khách hợp lệ đầu tiên kết thúc SLA. Các đợt sau không khởi động lại. Quá SLA không tự mở lại phiếu đã hủy hoặc hết hiệu lực.

### Q5 · Liên lạc và dịch tin nội bộ

Giữ thông báo web và email theo cấu hình. Điện thoại, Zalo do Sales liên hệ ngoài và ghi lại, không báo đã gửi tự động. Chỉ khi người dùng bấm **Dịch** mới được gửi phần chữ của một tin đã lọc liên hệ qua Google, Gemini, OpenRouter miễn phí. Không gửi tệp, hồ sơ hoặc lịch sử hội thoại. Khi lọc không an toàn hoặc dịch lỗi, giữ bản gốc và báo tình trạng. Kiểm thử bằng dịch vụ giả lập. Quy tắc dịch tự động phiếu kỹ thuật J7.11 và dịch Deal Room J7.15 vẫn độc lập.

### Q6 · Hạn mức và thu hồi tài liệu

Tối đa 15 MB mỗi tệp. Giữ giới hạn hiện có nếu thấp hơn. Chỉ nhận loại tệp được phép theo đúng nhóm, kiểm tra nội dung và trạng thái quét sạch trước khi mở. Các mức dưới đây là trần, không cấp quyền đọc theo đuôi tệp.

| Nhóm                                  | Số tệp tối đa |
| ------------------------------------- | ------------: |
| Tài liệu kỹ thuật của khách           |            10 |
| Ảnh và video mẫu của khách            |            20 |
| Chứng từ báo giá nội bộ mỗi phương án |            15 |
| Tài liệu chia sẻ khách mỗi NCC        |            12 |
| Mỗi nhóm mới chưa có hạn mức riêng    |            10 |

Sales phụ trách hoặc trưởng VN duyệt, xét lại và thu hồi từng tệp theo chiều chia sẻ. Quyết định cho TQ xem ảnh khách không cấp quyền gửi tài liệu NCC cho khách. Thay tệp dù cùng tên phải duyệt lại. Thu hồi trên web áp dụng cả bản cũ, dừng cấp link ngay và kiểm tra lại quyền khi mở. Link tối đa 5 phút. Link ký trực tiếp đã cấp có thể còn hiệu lực tới khi hết hạn, cần kiểm tra lại qua máy chủ để chặn truy cập tức thời. Không thể thu hồi bản đã tải về máy người nhận. Giữ lịch sử theo chính sách hiện hành.

### Q7 · Nhiều model và nhiều đợt

Cùng một pháp nhân được có nhiều model, dùng lại đúng hồ sơ kho. Tối đa 10 phương án mỗi phiếu và 10 bậc giá mỗi phương án. Phiên bản sửa của cùng phương án không chiếm thêm một vị trí. Không giới hạn số đợt hợp lệ, mỗi đợt phải có bản đủ điều kiện và không ghi trùng. Khi gửi 3/5, khách chỉ thấy ba phương án. Hai thẻ chờ, vị trí, tổng số dự kiến và lý do chờ chỉ nằm ở phía nội bộ.

### Q8 · Đổi người hoặc đội và phạm vi chặn

Trưởng VN, Superadmin và Admin vận hành được điều phối lại, kể cả đổi đội sau khi chuyển TQ. Ghi lịch sử trước và sau, người thực hiện và thời điểm. Bên mới nhận việc, thông báo và lịch sử theo phạm vi tương ứng. Thu hồi quyền theo phân công cũ trên API, tệp, thông báo và kết nối đang mở. Ví dụ chuyển CN01 → CN02 thì nhân viên chỉ thuộc CN01 không còn xem được bằng link cũ. CN02 chỉ nhận bản đã lọc.

Thiếu thông số dùng chung chặn gửi toàn phiếu cho đến khi xử lý đủ. Thiếu riêng của NCC 02 chỉ khóa NCC 02, cho phép NCC 01 gửi trước. Không tự rút bản khách đã nhận khi phát sinh yêu cầu bổ sung. Duy trì quy tắc trả lời đúng tin và gửi đúng nhóm thay đổi tại K3.

## Bằng chứng hiện trạng và phần còn phải làm

Ngày 24/12/2026 chạy Jest với NestJS, MySQL Docker `cvc_j22`, Redis và Mailpit riêng, `RUN_DB_TESTS=1`, dịch vụ dịch bên ngoài tắt. **3/3 bộ, 4/4 ca đạt** trên mã ứng dụng trước Phase K. Không thử trên production.

| Bài kiểm thử                                                                              | Hành vi đã kiểm chứng                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [VN ↔ TQ](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts) · 2 ca         | Hai người nhận đồng thời chỉ một thành công, kiểm tra checklist cũ, ẩn liên hệ khách, chặn TQ truy cập API VN, chặn tệp chưa duyệt và người không phụ trách. |
| [Điều phối và kho](../apps/api/src/sourcing-ops/i51-handoff.integration.spec.ts) · 1 ca   | Superadmin tạo đội, gán nhân viên, chuyển đúng đội, sai đội bị từ chối 403, giữ hạn và chặn gửi lại ở bản cũ.                                                |
| [Công bố và lựa chọn](../apps/api/src/sourcing-ops/j55-review.integration.spec.ts) · 1 ca | Chặn Sales khác, quyền giá vốn bị thu hồi, khách khác và tệp sai phương án. Chọn đồng thời chỉ sinh một đơn và một phòng.                                    |

**Khoảng cách cần theo dõi** — [Phân quyền nhân sự](../apps/api/src/sourcing-ops/sourcing-data-separation.service.ts) hiện gán quyền trưởng hai phía cho vai trò admin chung ở tầng xác định ngữ cảnh. [Quyền kho](../apps/api/src/sourcing-ops/warehouse-access.ts) có kiểm tra riêng. K1.3 phải kiểm tra đúng vai trò quản trị tại từng thao tác. [Gửi phương án](../apps/api/src/sourcing-ops/vn-intake.service.ts) đang dùng bản tóm tắt ẩn danh. K6–K8 phải áp dụng Q1 cho phiên bản công bố mới.

K0.2 chốt yêu cầu, chưa thực thi các thay đổi. Khi làm K1–K9 cần kiểm tra thêm các ngưỡng tệp, truy cập sau thu hồi, thay đổi phân công giữa phiên, làm tròn Decimal, dịch theo yêu cầu, gửi nhiều đợt và tranh chấp giữa chọn và gửi. Không lấy kết quả 4 ca trên làm nghiệm thu cho các chức năng đó.
