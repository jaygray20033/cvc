# K5.11 · TQ sửa sau bàn giao

## Cách sử dụng

1. Sales phụ trách mở phương án ở màn hình VN, chọn **Yêu cầu TQ sửa**, chọn trường và ghi lý do. Chỉ phương án này bị khóa duyệt. Yêu cầu chung của phiếu vẫn chặn toàn phiếu theo Q8.
2. Thông báo đưa nhân viên TQ tới đúng phương án, kể cả khi cùng nhà máy có nhiều model. Ô cần sửa hiện sẵn giá trị cũ. Nhân viên nhập giá trị mới và phản hồi cho Sales. Khi không có yêu cầu đang chờ, nhân viên có thể chọn **Chủ động cập nhật** và ghi lý do.
3. Xác minh lại mục D theo bảng dưới đây. Sửa giá trị lần nữa sẽ bỏ dấu xác nhận. Chọn **Xem chênh lệch**, quay lại sửa hoặc xác nhận gửi.
4. Sales nhận thông báo dẫn tới phương án và xem lại từng thay đổi. Khách chỉ thấy đề xuất VN đã công bố. Bản TQ mới không tự thay đổi đề xuất này.

| Trường sửa | Xác minh lại |
| --- | --- |
| Bảo hành, thời gian sản xuất, nơi giao hàng, hiệu lực | Điều kiện sơ bộ |
| MOQ, đơn giá CNY | Giá và MOQ |
| Số lượng | Giá và MOQ, năng lực cung ứng |
| Ghi chú chênh lệch thông số | Thông số ở B |

Mỗi lần xác nhận sửa một trường. API kiểm tra lại báo giá, kể cả bậc giá và ngày hiệu lực. Các tệp và thông tin không sửa được giữ nguyên. Duyệt thay đổi tệp trong vòng bổ sung VN thuộc K6.5.

## API nội bộ

- POST `/api/v1/staff/sourcing-thread/:taskId/handoff` dùng quyền Sales theo bên, đội và người đang phụ trách. Người thao tác cần quyền xem liên hệ và giá vốn. Phiếu phải còn mở cho trao đổi và chưa chọn phương án chốt.
- VN gửi `action=request`, `revisionId`, `field`, `reason`. TQ gửi `action=confirm`, cùng ba trường trên, thêm `value` dạng chuỗi, `checked` theo mục D và `confirmed=true`. Khi trả lời, phải gửi đúng `issueId`, trường và phiên bản đang chờ. Khi chủ động cập nhật, bỏ `issueId`.
- Chi tiết TQ và danh sách phương án VN trả `handoffRevision` gồm định danh phương án, phiên bản, yêu cầu đang chờ và lịch sử chênh lệch. Thông báo dùng `optionId` để mở đúng phương án xuyên suốt các phiên bản.
- Giao dịch khóa công việc và phiếu, lưu báo giá mới, bản bàn giao kế tiếp trên cùng phương án, xác nhận mục D, tin nhắn và thông báo. Nếu có yêu cầu, liên kết phản hồi với câu hỏi và bản sửa. Gửi trùng hoặc dùng phiên bản cũ trả HTTP 409. Không tạo thêm phương án trong hạn mức Q7. Không thêm migration hay biến môi trường.

## Biên bản kiểm thử Docker

- MySQL 8.4 riêng `k511` áp dụng đủ 80 migration. Jest đạt 99/99 ca trong 29 bộ. Chạy lại 3/3 ca K5.10 và K5.11 sau khi bổ sung định tuyến thông báo và AT09.
- AT09 trên API và DB thật trong [k510-batches.integration.spec.ts](../apps/api/src/sourcing-ops/k510-batches.integration.spec.ts) xác nhận gửi 3/5 đồng thời hai lần chỉ tạo một đợt, giữ hai thẻ nháp, gửi nốt rồi sửa bảo hành 12 → 30 tháng. Còn đúng năm phương án và giữ được bản 12 tháng.
- [k511-revision.integration.spec.ts](../apps/api/src/sourcing-ops/k511-revision.integration.spec.ts) kiểm tra người khác, sai NCC hoặc trường, thiếu xác nhận, giá không hợp lệ, hai thao tác đồng thời, phản hồi gắn với yêu cầu và thông báo đúng Sales. Sau công bố, TQ đổi giá 4,50 → 5,25 CNY, lịch sử giữ cả hai mức và bản khách không thay đổi.
- Vitest đạt 65/65 ca trong 14 bộ. Bổ sung ca định tuyến và chạy lại [k511-revision.spec.tsx](../apps/web/src/test/k511-revision.spec.tsx) đạt 4/4 ca, gồm ba ca đã chạy. Tổng cộng 66 ca giao diện riêng biệt. Chưa chạy E2E Playwright.
- ESLint, Prettier, TypeScript API và web, build shared và commitlint đều đạt. OpenAPI xuất từ bản biên dịch khớp tệp trong Git.
