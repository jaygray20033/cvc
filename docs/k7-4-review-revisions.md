# K7.4 · Đối chiếu phiên bản và quyền tệp

Ngày 27/12/2026 · Nhánh `feat/k7-4-review-revisions`

## Thao tác của Sales

Mở hồ sơ mang nhãn **Có cập nhật mới**. Cột trái tô vàng các thay đổi TQ kể từ phiên bản dùng để gửi khách, kèm giá trị cũ, mới và lý do. Cột phải hiển thị giá, tỷ giá, điều kiện, ghi chú và thông số khách đã nhận cạnh ô chỉnh sửa. Trên điện thoại hai cột xếp dọc.

**Lưu nháp cập nhật** lưu theo đúng phiếu, NCC và phiên bản TQ. Khi mở lại, các ô lấy dữ liệu nháp và phần đối chiếu giữ nguyên bản khách. Khi TQ gửi phiên bản mới, nháp cũ vẫn nằm trong lịch sử và không tự áp dụng sang phiên bản mới. Lưu nháp không công bố phương án, không thông báo khách và không đổi SLA. Duyệt và gửi riêng thuộc K7.5.

## Quyền tệp

- Hệ thống giữ quyết định cho cùng mã tệp có thời điểm cập nhật không muộn hơn lần kiểm tra. Giữ nguyên người và thời điểm xét duyệt. Tệp được chia sẻ phải tiếp tục đáp ứng các điều kiện truy cập và quét. Khi thu hồi quyền trên bản đã gửi, quyết định chia sẻ kế thừa trở về chờ kiểm tra.
- Mã tệp mới hoặc thay thế cần kiểm tra riêng, kể cả khi trùng tên. Sales có thể giữ nội bộ hoặc xét lại. Tệp đã bỏ khỏi phiên bản mới không được đưa vào danh sách dự kiến gửi. Khách vẫn xem bản đã công bố theo quyền còn hiệu lực.
- Cho lưu nháp khi còn tệp chờ. Trạng thái chờ chặn duyệt. Máy chủ tự xác định danh sách tệp theo quyết định còn hiệu lực, không nhận danh sách do trình duyệt chỉ định.

## API

- `GET /api/v1/staff/vn-intake/{requestId}/proposal-candidates` bổ sung `updateReview` cho phương án có cập nhật sau công bố. Gồm phiên bản TQ làm mốc, dữ liệu đã gửi, các tệp bị bỏ, nháp và số phiên bản nháp nếu có.
- `POST /api/v1/staff/vn-intake/{requestId}/proposal-update-drafts` nhận `token` từ `approval.token`, `option` theo cấu trúc báo giá Sales không có `mediaFileIds`, và `extraSpecs` gồm tên và giá trị thông số bổ sung. Yêu cầu quyền giá vốn và quyền xử lý phiếu. Máy chủ khóa phiếu, xác thực phiên bản, dữ liệu riêng tư, giá và điều kiện, sau đó ghi một `SALES_DRAFT` chưa duyệt. Trả HTTP 201 với `id` và `version`. Nếu phiên bản xung đột, tải lại phiếu trước khi lưu tiếp. Không cần migration mới.

## Kiểm thử Docker

- MySQL 8.4 riêng `k74-db/k74`, 81 migration. Jest 36/36 ca trong 16 bộ. Kiểm tra quyền trên phiếu, hai lần lưu đồng thời, dữ liệu riêng tư, mở lại nháp, đổi phiên bản TQ, thay tệp, thu hồi quyền, đổi nội dung và giữ nguyên bản khách.
- Vitest 42/42 ca trong 12 bộ. ESLint trên mã thay đổi và TypeScript API, web đều đạt.
- Chromium kiểm tra thành phần đối chiếu ở 360 và 1280 px, sửa bảo hành và lưu với phản hồi API giả lập. Không tràn ngang. Chưa chạy E2E toàn hệ thống.
