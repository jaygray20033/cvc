# K7.3 · Tạo bản thay đổi sau bàn giao

Ngày 27/12/2026 · Nhánh `feat/k7-3-offer-revisions`

## Thao tác

TQ mở đúng hồ sơ của NCC, chủ động cập nhật hoặc trả lời yêu cầu VN. Khi trả lời, dòng đầu tiên phải giải quyết đúng trường được hỏi. Nhập lý do, sửa giá hoặc thông tin khác. Dùng **Giữ thay đổi và sửa tiếp** để gộp các dòng trong cùng một bản. Có thể sửa thông số theo số dòng, thêm thông số theo tên, thêm, bỏ hoặc thay tệp. **Khôi phục** hủy thay đổi trước khi xác nhận. Các thay đổi chưa gửi chỉ nằm trong phiên chỉnh sửa hiện tại.

Bảng xem trước đếm trường và tệp riêng. Một lần thay tệp tính là một tệp thay đổi. Mỗi lần sửa phải xác minh lại các mục D liên quan. Nếu đơn giá mới bằng giá cũ theo giá trị thập phân, hệ thống không tính đó là thay đổi. Với báo giá theo bậc, đơn giá CNY mới áp dụng cho bậc chứa số lượng báo trên bản mới, giữ nguyên các bậc khác.

Ở VN, **Đã gửi khách** phản ánh bản đã công bố. Khung vàng **Có cập nhật mới** xuất hiện khi bản TQ hiện tại khác bản dùng để gửi khách. Nếu đang chờ trả lời, trạng thái là **Đang bổ sung**. Báo giá mới vẫn cùng phiếu và NCC. Việc sửa giá nguồn không ghi đè giá bán, tỷ giá, tệp hay dữ liệu khách đã nhận. Bước đối chiếu và duyệt gửi cập nhật thuộc K7.4 và K7.5.

## API

- `POST /api/v1/staff/sourcing-thread/{taskId}/handoff` giữ định dạng một dòng của K5.11. Khi `action=confirm`, có thể kèm `additional` gồm tối đa 89 dòng bổ sung. Mỗi dòng có `field` và `value`. `checked` phải khớp tập mục D của toàn bộ các dòng. Máy chủ kiểm tra phiên bản, quyền, yêu cầu đang mở và tính hợp lệ của toàn bộ bản trước khi ghi trong một giao dịch.
- Với `productSpec`, dùng `specIndex` từ 0 để sửa dòng có sẵn hoặc `specName` để thêm hay cập nhật thông số bổ sung. Với `productFiles`, dùng `file` để thêm, `file.replaceId` để thay hoặc `removeId` để bỏ. Giá trị `value` là mã tệp mới khi thêm hoặc thay, mã tệp cũ khi bỏ. Khôi phục loại thao tác khỏi bản chưa gửi.
- `handoffRevision.extraSpecs` chứa thông số bổ sung. `history[].changes` lưu từng khác biệt. Bản cũ một dòng vẫn đọc được. `GET /api/v1/staff/vn-intake/{requestId}/proposal-candidates` bổ sung `updatedAfterPublication` cho từng vị trí. Không cần migration mới.

## Kiểm thử trong Docker

- MySQL 8.4 riêng `k73-db/k73`, 81 migration. Jest đạt 35/35 ca trong 15 bộ. Đã thử sửa riêng giá theo bậc, từ chối giá tương đương, sai quyền, gửi trùng, thiếu xác minh, sửa cùng một dòng hai lần, trả lời gồm 5 thay đổi, mở lại phía TQ, giữ nguyên NCC khác và bản khách.
- Vitest đạt 40/40 ca trong 11 bộ. Kiểm tra trạng thái phía VN, sửa giá, thay, bỏ và khôi phục tệp, thêm thông số và quay lại sửa. ESLint trên mã thay đổi, build shared và kiểm tra TypeScript API, web đều đạt.
- Chromium 360 và 1280 px kiểm tra thành phần sửa bản TQ. Sửa giá, bỏ một tệp, thêm thông số, xem trước 2 trường và 1 tệp, quay lại vẫn giữ dữ liệu. Trang không tràn ngang. Chưa chạy E2E toàn hệ thống.
