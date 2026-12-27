# K6.5 · Vòng bổ sung VN → TQ → VN

Ngày 27/12/2026 · Nhánh `feat/k6-5-supplier-followup`

## Cách sử dụng

1. Sales phụ trách mở đúng phương án, chọn trường cần sửa và nhập lý do từ 2 đến 1.000 ký tự. Danh sách và hồ sơ đều hiển thị trường và lý do chờ. Trong thời gian chờ, phương án này bị khóa duyệt. Những phương án khác giữ trạng thái riêng.
2. Nhân viên TQ nhận thông báo gắn với phương án và trả lời trên đúng yêu cầu. Với tài liệu sản phẩm, chọn thêm tệp hoặc chọn tệp cũ để thay, chọn nhóm và tải bản mới. Chờ quét, xác minh lại thông số ở mục D, nhập phản hồi, xem chênh lệch rồi xác nhận.
3. Sales mở hồ sơ để xem yêu cầu, phản hồi và chênh lệch ở bản mới nhất. Tệp mới được đánh dấu trong phần tài liệu. Sales quyết định chia sẻ hoặc giữ nội bộ theo K6.3 trước khi duyệt theo K6.4. Nếu còn thiếu, tiếp tục yêu cầu trên chính phiên bản vừa nhận.
4. Bản khách đã nhận không thay đổi khi VN và TQ trao đổi. Các vòng bổ sung được lưu theo từng phương án.

## API nội bộ

Dùng lại `POST /api/v1/staff/sourcing-thread/{taskId}/handoff`. Trường mới `productFiles` hỗ trợ một tệp mỗi lần xác nhận.

- VN gửi `action=request`, `revisionId`, `field` và `reason`.
- TQ gửi `action=confirm`, `revisionId`, `issueId` của yêu cầu, `field=productFiles`, `reason`, `checked=["specs"]`, `confirmed=true`. Giá trị `value` phải khớp `file.id`. Đối tượng `file` có `id`, `name`, `group` và `replaceId` nếu thay tệp.
- Máy chủ kiểm tra người xử lý, phiên bản, quyền sở hữu, trạng thái quét, định dạng, giới hạn nhóm và loại trừ chứng từ kho. Tệp bị thay phải thuộc phương án. Lịch sử nội bộ trả tên trước và sau cùng `fileId` mới để đối chiếu. Mỗi bản mới dùng quy trình duyệt tệp K6.3. Việc kế thừa quyết định cho tệp không đổi thuộc K7.4.

## Kiểm thử Docker

MySQL 8.4 riêng `k65-db/k65`, áp dụng 81 migration. Không thay đổi schema. Ca tích hợp kiểm tra hai vòng liên tiếp, sai người, lý do trống, tệp ngoài phạm vi, phản hồi sai vòng, phiên bản cũ, trạng thái độc lập của phương án khác và dữ liệu khách.

Jest đạt 29/29 ca trong 11 bộ API và nghiệp vụ. Vitest đạt 35/35 ca trong 9 bộ giao diện. Build shared, typecheck API và web cùng ESLint các tệp TypeScript thay đổi đều đạt.

Chromium ở 360 và 1280 px với API mô phỏng kiểm tra lịch sử tự mở, chặn lý do trống, gửi đúng trường và phiên bản, không tràn ngang. Tải tệp trong test giao diện dùng mô phỏng. Chưa chạy toàn bộ E2E.
