# K3.3 · Hoàn thành từng yêu cầu bổ sung

Trong tab **Trao đổi nội bộ**, mở đúng mã REQ. Sales VN thực hiện hai việc theo thứ tự bất kỳ.

1. Nhập nội dung vào ô **Trả lời yêu cầu** ngay dưới câu hỏi. Tin gửi ở ô chung không tính.
2. Chọn **Mở nhóm chỉnh sửa**, lưu thay đổi, quay lại yêu cầu rồi chọn **Gửi bản đã lưu**. Với tệp, đưa tệp mới từ nhật ký vào phiếu, kiểm tra và duyệt riêng rồi chọn đúng tệp để gửi. Chỉ đính kèm vào tin nhắn không tính.

Khi đủ 2/2, câu hỏi và câu trả lời vẫn nằm trong lịch sử. Chỉ mã đó rời danh sách cần xử lý. TQ chưa gửi được kết quả khi còn yêu cầu chung chưa đủ hai bước.

## API nội bộ

Dùng đường dẫn gốc `/api/v1/staff/sourcing-thread/:taskId` và quyền của K3.1.

- GET trả thêm `baseRevision` của lần chuyển gần nhất và `messages[].replyToId`. Đọc `issue.replied` và `issue.corrected` độc lập.
- POST tin nhắn giữ nguyên `clientKey`, thêm `replyToId` bằng ID tin hỏi của TQ khi VN trả lời. Không dùng mã hiển thị REQ hoặc tin thường làm đích.
- POST `/:id/correction` nhận ID tin hỏi, `expectedVersion` của phiếu VN, `baseRevision` và riêng nhóm tệp có `attachmentId`. Gửi lại cùng yêu cầu đã ghi nhận không tạo phiên bản thứ hai. Nếu gặp 409, tải lại, kiểm tra trạng thái chờ khách và đối chiếu nhóm đã lưu với bản đã gửi. Phiếu cũ thiếu phiên bản bàn giao hợp lệ cần được rà soát trước khi gửi bản sửa.

Mỗi lần gửi lưu một phiên bản bàn giao và một đợt chuyển trong cùng giao dịch với cập nhật yêu cầu. Chỉ thay nhóm được chọn. Thay đổi thứ tự dòng, khóa dòng hoặc khoảng trắng không tạo khác biệt thông số. Quyền đọc tệp vẫn theo quyết định duyệt và thu hồi hiện hành. Giữ nguyên quy tắc tiếp tục SLA khi nhận phản hồi khách.

## Kiểm chứng trên Docker riêng

- [MySQL và API](../apps/api/src/sourcing-ops/k33-completion.integration.spec.ts) kiểm tra hai thứ tự, hai yêu cầu cùng nhóm, thử lại đồng thời, phiên bản cũ, quyền trả lời, tệp mới, tệp trong chat và báo giá trỏ về đúng bản sau khi đủ 2/2.
- [Giao diện](../apps/web/src/test/k31-thread.spec.tsx) kiểm tra tiến độ, câu trả lời thiếu nội dung và ID câu hỏi đích.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) chạy luồng gốc và luồng bốn yêu cầu ở 360 px. VN trả lời REQ-01, sửa và gửi ghi chú REQ-04 rồi trả lời. Hai bên thấy REQ-04 đạt 2/2, REQ-01 vẫn 1/2 và còn ba việc.
