# K2.3 · Kênh liên hệ và điều kiện dừng SLA

Chủ dự án chốt ngày 25/12/2026, bổ sung Q4 và Q5.

- Mỗi lần hỏi, Sales chọn một trong các kênh khách đã chọn trên phiếu. Email dùng địa chỉ trên phiếu. Thông báo web gửi cho tài khoản khách. Điện thoại và Zalo do Sales liên hệ ngoài hệ thống.
- Chỉ mở vòng chờ khi thông báo web đã được ghi, email đã vào hàng đợi hoặc Sales xác nhận đã liên hệ ngoài. Phiếu thiếu kênh hoặc kênh tự động bị tắt không được mở vòng chờ qua kênh đó.
- Ghi chú nội bộ không khởi động lại SLA. Ghi nhận phản hồi của khách mới tiếp tục tính thời gian còn lại. Nếu vẫn thiếu thông tin thì tạo vòng chờ tiếp theo.

## Hành vi trên màn hình Sales Việt Nam

Lý do chờ và kênh hiển thị phía trên ba tab, lấy từ lần mở vòng chờ gần nhất. Nút chuyển Trung Quốc bị khóa trong thời gian chờ. Ghi chú riêng không gửi đến khách và không thay thế lý do chờ.

Khi khách trả lời, ghi kênh, nội dung và giờ phản hồi. Nếu để trống giờ, hệ thống dùng thời điểm ghi nhận theo quy tắc K1.5. Sau khi tiếp tục, SLA giữ số giờ còn lại và dấu trễ cũ.

## API và thông báo

`POST /api/v1/staff/vn-intake/:requestId/contact-logs` yêu cầu phiên bản phiếu, kênh hợp lệ và nội dung có chữ hoặc số. Không cho ghi kênh nằm ngoài danh sách của khách.

| Thao tác | Điều kiện và kết quả |
| --- | --- |
| Ghi chú | Không đặt cờ thay đổi trạng thái. Không gửi thông báo. |
| Hỏi khách | Đặt `markWaitingCustomerInfo`. Với PHONE hoặc ZALO cần thêm `manualContactConfirmed: true`. |
| WEB_CHAT | Tạo thông báo `sourcing.customer_question` trong cùng giao dịch và phát realtime sau khi ghi thành công. Giới hạn 500 ký tự theo cột nội dung thông báo. |
| EMAIL | Kiểm tra tùy chọn email, cấu hình chung và địa chỉ trên phiếu. Chấp nhận thư đã vào hàng đợi, kể cả thư bị hoãn theo hạn mức. Worker kiểm tra nhật ký thư đã commit trước khi gửi. |
| Khách trả lời | Đặt `resumeInReview`, có thể gửi `replyAt` nằm trong vòng chờ. |

Trạng thái đã xếp hàng không xác nhận thư đến hộp thư khách. Nếu thư lỗi sau khi xếp hàng, kiểm tra nhật ký email của hệ thống. Không tự đổi sang kênh khác.

## Kiểm thử

- [API với MySQL riêng](../apps/api/src/sourcing-ops/k23-customer-wait.integration.spec.ts) kiểm tra phiếu thiếu kênh, kênh không được chọn, nội dung trống, tùy chọn tắt, gửi đồng thời, khóa chuyển TQ, ghi chú, vòng chờ mới và lỗi hàng đợi. Mô phỏng kết quả của dịch vụ email.
- [Giao diện](../apps/web/src/test/phase-h5-2-vn-intake.spec.tsx) kiểm tra đúng danh sách kênh, xác nhận liên hệ ngoài và ghi nhận giờ phản hồi.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) chạy trên Docker QA với phiếu chọn riêng email, kiểm tra lý do chờ và tiếp tục hành trình đến khi khách nhận phương án.
