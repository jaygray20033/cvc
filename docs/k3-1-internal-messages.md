# K3.1 · Hội thoại nội bộ VN ↔ TQ

## Cách dùng

- Sales VN mở **Tiếp nhận tìm nguồn → phiếu → Trao đổi nội bộ**. Nhân viên TQ mở nhiệm vụ đã nhận. Lịch sử hỏi đáp trước K3.1 vẫn đọc được.
- Số trên tab VN và trong khung trao đổi là số tin phía đối diện chưa xem. Bấm bộ đếm trong khung để tới tin chưa đọc đầu tiên. Mở thông báo qua chuông để tới đúng tin trên đúng phiếu. Tin được đánh dấu đã xem theo bên khi xuất hiện trong vùng nhìn thấy.
- Chọn tối đa 10 tệp đã duyệt chia sẻ trong lần chuyển phiếu này. Muốn bổ sung tệp của khách, Sales dùng quy trình [nhật ký](k2-4-contact-files.md) và [duyệt tệp](k2-5-file-review.md). Quyền được kiểm tra khi gửi, đọc và tải. Tệp thu hồi không còn được cấp đường dẫn. Không đưa tệp nội bộ, hồ sơ hay kênh liên hệ vào nội dung thông báo.
- Bấm **Dịch** cho từng tin. Hệ thống giữ nguyên bản gốc, chỉ chuyển chữ đã kiểm tra cho bộ dịch cấu hình sẵn. Tin chứa liên hệ bị chặn. Dịch lỗi có thể thử lại. Bản dịch hiển thị tạm tại màn hình đang mở.
- Nếu mất phản hồi, bấm **Thử lại** tại chỗ. Đổi nội dung hoặc danh sách tệp sẽ bắt đầu một lượt mới. Không lưu bản nháp vào bộ nhớ trình duyệt.

## Giao diện lập trình

Đường dẫn gốc là `/api/v1/staff/sourcing-thread/{taskId}`. Máy chủ xác định phiếu từ nhiệm vụ, xác định bên từ vai trò và đối chiếu nhân viên, đội phụ trách. Tin nội bộ tách khỏi nhật ký khách và Deal Room.

| Thao tác | Quy tắc |
|---|---|
| GET | Trả phía hiện tại, quyền gửi, danh sách tệp hợp lệ và lịch sử theo thời gian. |
| POST | Nhận `clientKey` UUID, `body` 1–2000 ký tự và `attachments` là danh sách mã tệp trên phiếu. Khóa theo nhiệm vụ, ghi tin và thông báo web cùng giao dịch. Trùng khóa nhưng khác nội dung trả 409. |
| POST `/{id}/seen` | Chỉ ghi lần xem đầu của phía nhận trên cùng nhiệm vụ. |
| POST `/{id}/translate` | Kiểm tra quyền và thông tin liên hệ trước khi dịch một tin. Không gửi tệp hoặc hội thoại trước đó. |

Thông báo `sourcing.thread_vn` và `sourcing.thread_cn` theo cấu hình web và email. Khi nhận sự kiện, web tải lại hội thoại, đồng thời kiểm tra định kỳ 10 giây. Khi triển khai cần chạy migration `20261226030000_k31_thread` trước API và web. Không gán dữ liệu cũ cho bên gửi mới hay phát lại thông báo cũ.

## Kiểm tra trên Docker riêng

- [API với MySQL](../apps/api/src/sourcing-ops/k31-thread.integration.spec.ts) kiểm tra gửi đồng thời, giả mạo vai trò, cách ly khách, mất quyền và dịch hai chiều. [Kiểm tra tệp](../apps/api/src/sourcing-ops/k24-contact-files.integration.spec.ts) dùng tệp nhật ký được duyệt và tệp nội bộ.
- [Giao diện](../apps/web/src/test/k31-thread.spec.tsx) kiểm tra định tuyến và thử lại sau mất phản hồi. [Chromium](../e2e/k01-sourcing-baseline.spec.ts) đi từ tạo phiếu đến chuyển, trao đổi và công bố phương án.
- Dịch dùng bộ mô phỏng, email dùng môi trường thử. Không gọi nhà cung cấp thật. Yêu cầu bổ sung có mã và theo dõi công việc thuộc K3.2 trở đi.
