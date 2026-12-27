# K8.3 · Thông báo và quyền sau thay đổi

Ngày 27/12/2026 · Nhánh `feat/k8-3-notification-access`

## Luồng nhận thông báo

| Sự kiện | Người nhận và nơi mở |
| --- | --- |
| VN chuyển phiếu | Nhân viên TQ đúng đội hoặc trưởng TQ. Khi nhận việc, người ngoài phạm vi không còn thấy thông báo của nhiệm vụ. |
| TQ hỏi và VN trả lời | Người phụ trách hiện tại mở đúng câu hỏi hoặc phản hồi qua `clarificationId`. |
| Tin nhắn và bổ sung | Mở đúng hội thoại, yêu cầu gốc hoặc phương án qua `messageId`, `taskId` và `optionId`. |
| TQ bàn giao | Sales phụ trách mở thẻ phương án khi phiếu đã có báo giá. |
| VN gửi khách | Chủ phiếu mở bảng đã công bố. Khi cập nhật riêng, `?option=02` đưa tiêu điểm đến cột NCC 02. |

Câu hỏi kỹ thuật và phản hồi được lưu cùng thông báo trong một giao dịch. Kiểm tra lại quyền trước khi phát sự kiện. Phần xem nhanh và email nội bộ dùng thông tin định tuyến và số lượng, không đưa nội dung trao đổi, giá vốn, liên hệ hay ghi chú phân công vào mẫu. Hộp thư dựng lại phần xem nhanh cho thông báo cũ. Câu hỏi được Sales gửi trực tiếp cho khách vẫn giữ nội dung dành cho chính khách đó. Web và email tuân theo cấu hình kênh. Không tự động gửi Zalo hoặc gọi điện.

Khi đổi người phụ trách, API lọc lại danh sách, số chưa đọc và quyền đánh dấu đã đọc. Tài khoản bị khóa không thể dùng token cũ để mở hộp thư, phiếu, hội thoại hoặc tệp qua các API đã kiểm tra. Hai tab đánh dấu cùng lúc chỉ phát một sự kiện đã đọc. Khi kết nối lại, giao diện lấy lại dữ liệu máy chủ. Không thay đổi schema DB.

## Kiểm thử Docker

- MySQL 8.4 riêng `k83-db/k83` đã áp dụng 81 migration. Jest đạt 38/38 ca khác nhau trong 17 bộ, gồm 5 ca thông báo qua Mailpit. Kiểm tra phân công lại, tài khoản bị khóa, hai tab đọc đồng thời, nhận đúng một thông báo cho từng sự kiện được kiểm thử, lọc nội dung cũ và mới.
- Vitest đạt 62/62 ca trong 18 bộ. Có kiểm tra mất kết nối và kết nối lại qua Socket.IO giả lập, điều hướng thông báo, quyền truy cập và tiêu điểm cột NCC.
- Chromium 360 và 1280 px với phản hồi API giả lập. Mở thông báo cập nhật NCC 02, kiểm tra cột được chọn và trang không tràn ngang. Chưa chạy E2E toàn hệ thống.
- ESLint các tệp thay đổi và TypeScript API, web đạt.
