# K3.2 · Phân biệt tin nhắn và yêu cầu bổ sung

## Luồng sử dụng

1. Mở nhiệm vụ đã nhận trong **Đội Tìm nguồn TQ**. Trong cuộc trao đổi nội bộ, mặc định là **Tin nhắn thường**. Khi cần sửa phiếu, chọn **Yêu cầu bổ sung** theo nhóm thông tin sản phẩm, thông số kỹ thuật, ảnh/video/tài liệu hoặc ghi chú. Nhập nội dung cụ thể trước khi gửi.
2. Mỗi lần gửi thành công trả ô soạn về tin thường. Cùng một phiếu có thể có nhiều yêu cầu cùng nhóm. Mỗi yêu cầu giữ mã riêng theo phiếu, bắt đầu từ `REQ-01`. Khi tra cứu cần dùng cả mã phiếu và mã yêu cầu.
3. Hai bên thấy số yêu cầu chưa hoàn thành và có thể chọn mã để tới tin gốc. Số này độc lập với số tin chưa đọc. Đọc tin và gửi tin thường không thay đổi tiến độ của yêu cầu.
4. Sales VN mở **Trao đổi nội bộ → Mở nhóm chỉnh sửa**. Phiếu hiện mã và nội dung cần bổ sung ngay tại nhóm đã chọn. Tệp và ghi chú dùng chung khu vực của K2, với điểm đến riêng. Nếu đang sửa dở, lưu hoặc hủy trước khi chuyển nhóm.
5. Yêu cầu trong K3.2 là yêu cầu chung của phiếu. Khi còn việc, đội TQ vẫn lưu được tiến độ nhưng không thể gửi kết quả. Yêu cầu riêng của từng phương án NCC thuộc luồng khác.

**Giới hạn phát hành**. K3.3 bổ sung trả lời theo từng mã và kiểm tra đủ hai bước. K3.4 bổ sung chuyển phiên bản. Không bật riêng K3.2 trên production khi chưa có luồng hoàn thành, vì phiếu có yêu cầu mở sẽ bị chặn gửi kết quả.

## API và dữ liệu

Giữ đường dẫn `/api/v1/staff/sourcing-thread/{taskId}` của [K3.1](k3-1-internal-messages.md).

- POST không truyền `group` để gửi tin thường. Khi tạo yêu cầu, truyền một trong `product`, `specs`, `files`, `notes`. Kiểm tra nội dung trên cả web và API. Chỉ phía TQ đúng quyền có nhiệm vụ đã nhận và chưa hoàn tất được tạo yêu cầu. Máy chủ xác định vai trò và phiếu.
- Ghi tin, yêu cầu và thông báo web trong cùng giao dịch. Khóa theo tác vụ và phiếu khi cấp số. Gửi lại cùng khóa và nội dung không tạo thêm yêu cầu. Đổi nhóm trên cùng khóa trả 409.
- GET trả `canRequest` và `messages[].issue`. Tin thường có `issue = null`. Yêu cầu trả `code`, `group`, `replied` và `corrected`. Đếm mỗi yêu cầu thiếu một hoặc cả hai bước đúng một lần.
- Dùng khóa ghép sẵn có của `SourcingIssue` và liên kết câu hỏi tới `SourcingMessage`. Không cần migration mới. Giữ quyền tệp, lọc liên hệ, dịch thủ công và thông báo theo K3.1.

## Kiểm thử Docker riêng

- [MySQL](../apps/api/src/sourcing-ops/k32-issues.integration.spec.ts) kiểm tra gửi đồng thời, thử lại, đổi nhóm, nội dung không hợp lệ, phân quyền và hai phiếu có cùng mã yêu cầu.
- [Vitest](../apps/web/src/test/k31-thread.spec.tsx) kiểm tra chọn loại tin, giữ nội dung khi gửi lỗi, trở về tin thường, đếm độc lập và mở đúng nhóm.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) chạy hai kịch bản. Phiếu chỉ trao đổi thường đi đến công bố báo giá. Phiếu có bốn yêu cầu được kiểm tra trên màn hình 360 px và thử gửi kết quả trực tiếp qua API.
