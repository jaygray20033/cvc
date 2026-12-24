# K0.1 · Đối chứng xử lý phiếu trước Phase K

**24/12/2026 · Mã ứng dụng `0a67283` · Phiếu QA `CVC-RFQ-13A01F67AE` · Playwright 1/1 đạt**

[Tiến độ](../../../todo-requirements.md#k0) · [Bài kiểm thử](../../k01-sourcing-baseline.spec.ts) · [Kết quả API, trạng thái và thông báo](baseline.json)

Mốc này mô tả hành vi hiện có để so sánh sau khi nâng cấp. Hai lần bị chặn 409 và một lần 422 là kết quả cần ghi nhận ở bản cũ. Khi làm K5–K7 cần có kiểm thử mới cho hành vi gửi nhiều đợt và duyệt lại. Không dùng các mã lỗi của bản cũ làm tiêu chí đạt của bản mới.

## Biên bản một vòng

Chạy Chromium 159.0.8154.6 ở 1440 × 960 trên Docker cục bộ, MySQL `cvc_j22`, Redis, SeaweedFS và Mailpit riêng. Ba phiên đăng nhập độc lập cho khách, Sales VN và nhân viên CN01. Tạo và xử lý phiếu qua API thật, kiểm tra màn hình cả ba phía, bấm tab nhập phương án TQ và trực tiếp chọn, xem trước, gửi bảng phương án ở giao diện Sales. Các ảnh chụp vùng nội dung, bỏ thanh tài khoản và che email thử. Hai ảnh đầu vào chỉ chứa chữ QA.

| Bước                 | Bằng chứng và kết quả                                                                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Khách tạo phiếu      | [Chi tiết khách](01-buyer.png) có 10.000 đèn LED 10 W, 3500 K, [ảnh xanh](fixture-teal.png) và [ảnh cam](fixture-orange.png). Cả hai tệp PNG 96 × 80 đã được tải lên, xác nhận và hiển thị.                                                                |
| VN tiếp nhận         | [Chờ khách](02-vn-waiting.png) và [phiếu đã duyệt tệp](03-vn-review.png). SLA ban đầu 48 giờ. Ghi yêu cầu bổ sung dừng đồng hồ, Sales ghi nhận phản hồi thì đồng hồ chạy lại. Duyệt ảnh thứ nhất, để ảnh còn lại chưa duyệt.                               |
| CN01 nhận phiếu      | [Chi tiết CN01](04-cn-task.png) chỉ hiện một ảnh, một tệp chờ. Tài khoản TQ gọi tải tệp chưa duyệt và gọi API VN đều nhận 403. Không thấy email khách trong phản hồi chi tiết TQ. [Tab nhập báo giá](05-cn-entry.png) nằm sau công cụ địa bàn và tra kênh. |
| Hai đội hỏi đáp      | TQ hỏi về đui đèn. VN trả lời E27 dưới câu hỏi. API đã ghi thời điểm giải quyết khi nội dung yêu cầu kỹ thuật vẫn chưa có E27. K3 phải kiểm tra thêm bản sửa đã chuyển.                                                                                    |
| TQ trả kết quả       | [Sales nhận ba báo giá](06-vn-return.png). Gửi lại với giá 4,70 CNY trên cùng tác vụ đã hoàn tất bị chặn 409. VN vẫn có đúng ba báo giá.                                                                                                                   |
| VN gửi một phần      | [Bản xem trước](07-vn-preview.png) chọn hai phương án MOQ 100 và 500. Đơn giá bán 5 CNY × 3.980 VND/CNY = 19.900 VND. Tổng mỗi phương án 199.000.000 VND. [Khách nhận bảng so sánh](08-buyer-proposals.png) thể hiện chênh lệch 3500 K và 4000 K.          |
| Gửi thêm và cập nhật | VN thử gửi riêng phương án thứ ba ngay sau lần gửi đầu, nhận 409. TQ thử gửi giá 4,90 CNY sau khi VN công bố, nhận 422. Khách vẫn có đúng hai MOQ ban đầu. Kiểm tra phản hồi khách không có khóa giá vốn, tên pháp lý gốc, nguồn tìm hay tên xưởng QA.     |

**Trạng thái phiếu VN** — `IN_REVIEW` → `WAITING_CUSTOMER_INFO` → `IN_REVIEW` → `SENT_TO_CN` → `CN_ACCEPTED` → `CN_QUOTED` → `PROPOSALS_PUBLISHED`.

**Thông báo ứng dụng** — Đối chiếu bằng mã tác vụ hoặc mã phiếu trên API thông báo tại từng mốc. TQ nhận chuyển phiếu và phản hồi của VN. VN nhận câu hỏi và kết quả của TQ. Khách nhận thông báo công bố phương án. Mỗi sự kiện xuất hiện một lần tại lúc kiểm tra. Tệp JSON ghi 35 kết quả HTTP đã lược mã đối tượng, không bao gồm đăng nhập, đường dẫn tải có chữ ký, kiểm tra thông báo lặp hoặc toàn bộ lưu lượng trình duyệt.

## Đối chiếu 7 tình huống Sales V3.1

Tên tình huống theo bộ chọn trong demo VN. Cột hiện trạng dựa trên lượt chạy và mã nguồn. Hai cột sau là công việc cần thực hiện, chưa được tính hoàn thành.

| Tình huống và trang VN           | Giữ                                                        | Sửa                                                                                  | Thêm và mã tiếp nhận                                                                                 |
| -------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 1. Tiếp nhận yêu cầu · 1–4, 9–12 | Phiếu gốc chỉ đọc, bản chuẩn hóa, phân công, tệp qua duyệt | Chuyển 4/4 sang 5/5, chuyển gợi ý kho khỏi trang tiếp nhận                           | Ba tab, sửa từng nhóm, xác nhận đội và số tệp, quyết định giữ nội bộ · K2.1–K2.2, K2.5–K2.6          |
| 2. Chờ khách bổ sung · 5–8       | Nhật ký và dừng/chạy lại SLA                               | Đối chiếu kênh khách đã chọn, phân biệt người phản hồi với người ghi                 | Lý do chờ ghim trên phiếu, lịch sử hai chiều, đưa tệp từ tin vào phiếu một lần · K1.5, K2.3–K2.4     |
| 3. Đội TQ đang tìm nguồn · 13–18 | Hỏi, trả lời theo phiếu, thông báo hai phía                | Tránh đóng yêu cầu chỉ bằng lời đáp như ca E27                                       | Phân loại tin thường và việc theo nhóm, tiến độ 0/2–2/2, so phiên bản đã chuyển · K3.1–K3.4          |
| 4. Đội TQ đã trả báo giá · 19–28 | Báo giá nội bộ, nhập giá bán, tỷ giá và thông số đối chiếu | Căn bản gốc và bản gửi khách, tách quyền tệp và dữ liệu nội bộ                       | Bốn xác nhận, trạng thái và vòng bổ sung riêng từng NCC · K6.1–K6.5                                  |
| 5. Gửi từng phần · 29–30, 42     | Sales đã có thể chọn một phần khi gửi lần đầu              | Mở đường gửi tiếp, giữ vị trí và bản cũ. Đã tái hiện 2/3 rồi bị chặn gửi NCC còn lại | Đợt gửi độc lập, lý do chờ, nghiệm thu 3/5 → 4/5 → 5/5 · K1.1–K1.3, K7.1–K7.2                        |
| 6. Đã gửi phương án · 30, 33–35  | Bảng khách đã nhận, quyền lựa chọn của khách               | Tách bản gửi khỏi bản nháp, không dùng thao tác sửa giá nhanh ở VN 31–32             | Xem lại từng lần, khởi tạo bản có lý do và đếm trường, tệp đã thay đổi · K7.3, K7.6, K8.1            |
| 7. NCC có cập nhật mới · 36–42   | Khách tiếp tục thấy bản đã công bố                         | Cho TQ gửi bản mới theo NCC, giữ tệp cũ đủ quyền và kiểm tra riêng tệp thay          | So sánh hai phía, duyệt rồi gửi riêng, thông báo và lưu lịch sử kể cả chỉ sửa giá · K5.11, K7.4–K7.6 |

## Đối chiếu 3 thẻ mẫu TQ V2.2

Mã model bên dưới dùng để tra cứu demo. Trên DB thử, dùng ba tên xưởng QA riêng và thông số tương ứng. Các giá, MOQ, điều kiện giao và số ngày đã được đối chiếu sau khi VN nhận qua API. Giá vốn chỉ dùng cho nhân sự có quyền.

| Tình huống TQ                  | Giữ và đã đối chiếu                                                                               | Sửa                                                                            | Thêm và mã tiếp nhận                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| 01 · MH-B05 · Khớp yêu cầu     | 4,50 CNY, MOQ 100, EXW, 15 ngày. Gửi kèm ba bậc giá mẫu                                           | Mở thẻ ngay khi vào phiếu, chủ động kiểm tra bậc tương ứng số lượng            | Hồ sơ A, đối chiếu B, giá bậc và giao C, xác nhận D, tiến độ từng phần · K4.1–K4.6, K5.1–K5.8 |
| 02 · XH-5W · Lệch nhiệt độ màu | 4,18 CNY, MOQ 500, EXW, 18 ngày. Sales nhập 4000 K, hiện khác 3500 K                              | Mẫu đang thiếu xác minh. Bản cũ nhận được dù thiếu bộ 6 xác nhận D của bản mới | Yêu cầu giải thích, kiểm lại B/D, chặn riêng thẻ thiếu và gửi trước thẻ đủ · K5.3, K5.7–K5.10 |
| 03 · YG-05 · Bảo hành dài hơn  | 4,72 CNY, MOQ 1.000, FOB, 12 ngày. Gửi điều kiện 24 tháng thay 12 tháng, để ngoài lần công bố đầu | Ghi nhận cả khác biệt có lợi, phân biệt FOB với EXW, giữ được thẻ chưa gửi     | So sánh và quay lại chỉnh, bàn giao tiếp, xác minh lại từng thay đổi · K5.9–K5.11, K7.2       |

TQ tr. 1–10 còn yêu cầu năm công cụ cố định, kho và khôi phục bản nháp. Tr. 11–18 quy định A–D, tr. 19–26 quy định hỏi đáp, so sánh, gửi theo đợt và bổ sung. [Danh sách triển khai](../../../todo-requirements.md#k4) theo dõi từng yêu cầu. Đối chiếu demo dựa vào HTML và tài liệu khách cung cấp, không chạy các nút mô phỏng trong ứng dụng CVC.

## Chạy lại khi cần đối chứng

1. Dùng stack QA cục bộ `cvc-j22` theo các điều kiện trong [fixture](../../../apps/api/test/j71-fixture.ts). Kiểm tra MySQL `cvc_j22`, `MAIL_HOST=mailpit`, `APP_URL=http://127.0.0.1:5212`, `CATALOG_TRANSLATE_PROVIDER=off`, `S3_PRESIGN_ENDPOINT=http://127.0.0.1:9212`. Dùng đúng mã ứng dụng của mốc đối chứng kèm bài kiểm thử K0.1.
2. Trong mạng Docker riêng, chạy Playwright 1.65.2 cùng không gian mạng với web, lắng nghe nội bộ `ws://web:39271`. Cho cả trình duyệt và tiến trình test trong API truy cập được kho QA qua địa chỉ ký ở trên. Lượt này dùng hai tiến trình chuyển tiếp TCP tạm trên loopback 9212 tới `seaweedfs:9000`. Giữ nguyên đường dẫn và chữ ký. Không công khai cổng trình duyệt.
3. Dùng thư mục kết quả riêng cho mỗi lượt. Ví dụ chạy từ thư mục gốc trên PowerShell nuôi Docker, sau khi các dịch vụ đã khỏe.

```powershell
$out = "/tmp/k01-" + [guid]::NewGuid().ToString("N")
docker exec -w /work -e RUN_K01=1 cvc-j22-api-1 pnpm exec playwright test e2e/k01-sourcing-baseline.spec.ts --output=$out --reporter=list
```

4. Đọc `baseline.json`, ảnh và trạng thái bài kiểm thử. Kiểm tra dữ liệu nhạy cảm trước khi lưu bằng chứng mới, không ghi đè bộ đối chứng đã chốt. Fixture khóa tài khoản và thu hồi phiên QA ở cuối lượt. Dừng các tiến trình hỗ trợ tạm do lượt chạy tạo.

**Giới hạn** — Phiếu có hai ảnh PNG và hai dòng thông số, dùng tên và nhãn Trung nhập sẵn. Không đo chất lượng dịch, không kiểm thử gửi thư ra ngoài, PDF, video, thiết bị di động, mạng Trung Quốc, đơn hàng hoặc thanh toán ở bước này. Bộ AT01–AT16 cần chạy theo yêu cầu mới sau khi triển khai. Chưa có kết luận nghiệm thu K1–K9 hoặc production.
