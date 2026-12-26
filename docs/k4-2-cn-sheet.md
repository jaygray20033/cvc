# K4.2 · Phiếu đội Trung Quốc nhận từ Việt Nam

## Dữ liệu và quyền

- Khi VN xem trước và gửi, bản bàn giao có thêm `targetUnitPrice` (chuỗi thập phân hoặc null) và `targetCurrency`. API chi tiết TQ ưu tiên giá, tiền tệ và trạng thái chưa rõ số lượng trong bản đã gửi cùng tên, ngành, số lượng, đơn vị, thông số và ghi chú. Giá trống lúc gửi vẫn để trống. Phiếu hỏi lại giá không tự lấy giá mục tiêu cũ.
- Với bản cũ thiếu trường giá, hệ thống vẫn đọc giá trên yêu cầu gốc. Không chỉnh lại lịch sử, không cần migration. Nếu thiếu bản liên kết đã qua lọc thì TQ không nhận liên kết thô của khách.
- Chỉ chuyển liên kết kỹ thuật HTTP(S) đã kiểm tra khi bàn giao. Loại dữ liệu liên hệ nhận diện được, thông tin đăng nhập trong URL, mã hóa lỗi và ký tự điều khiển. Mở tab mới với `noopener noreferrer`. Bộ lọc không đánh giá nội dung trang ngoài.
- API TQ không đọc khóa lưu trữ để làm tên tệp. Nhãn kỹ thuật tạo từ loại và mã đính kèm. Quyền xem theo phân công và quyết định duyệt từng tệp vẫn được kiểm tra khi mở lại. Sales VN vẫn phải kiểm tra dữ liệu cá nhân trong nội dung tệp trước khi chia sẻ.

## Kiểm tra lại

1. Khách gửi phiếu có hình và đường dẫn. VN duyệt từng tệp rồi chuyển TQ. Đối chiếu nội dung TQ với bản đã chuyển. Xác minh tệp nội bộ không có trong danh sách được chia sẻ và gọi trực tiếp đường dẫn tải bị từ chối.
2. Mở **Phiếu khách**, phóng ảnh lên 200%, nhấn Esc một lần để đóng ảnh và giữ phiếu. Thử phát video và mở PDF hoặc tải xuống tùy trình duyệt.
3. Phiếu mới có một phương án 0%, giá NCC hiện “—”. Với mục tiêu 4,50 CNY, nhập 5,25 CNY. Đổi ZH → VI → ZH. Kiểm tra thời điểm nhận, quyền sửa, quyền tải và giá vừa nhập. Gửi báo giá cao hơn mục tiêu được phép khi đủ điều kiện.

## Bằng chứng

- [API K4.2](../apps/api/src/sourcing-ops/k42-sheet.integration.spec.ts) kiểm tra toàn bộ phản hồi với dữ liệu nhận diện thử, đối chiếu cả sau khi yêu cầu gốc thay đổi. [Luồng VN và TQ](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts) kiểm tra duyệt, thu hồi và tải tệp trên MySQL Docker riêng.
- [Kiểm thử tệp](../apps/web/src/test/k14-files.spec.tsx) và [màn hình TQ](../apps/web/src/test/phase-h5-3-cn-sourcing.spec.tsx) kiểm tra quyền đọc, mở tệp và liên kết.
- [Hai luồng Chromium](../e2e/k01-sourcing-baseline.spec.ts) chạy trên bộ dịch vụ QA riêng, gồm ảnh qua kho tệp, đổi ngôn ngữ và thao tác ở 360 px. Kiểm tra bổ sung riêng với FilePreview ở 360 px dùng phản hồi tệp mô phỏng. Chromium phát MP4 tạo tại chỗ và tải PDF trùng từng byte với tệp mẫu. Hai định dạng này chưa chạy xuyên suốt từ khâu khách tải lên.
