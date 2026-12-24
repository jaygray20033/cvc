# K1.3 · Kiểm soát nhận, sửa và gửi phiếu

## Giao thức cập nhật

Cần phát hành web cùng API sau khi đã áp dụng [migration K1.2](k1-2-storage.md). Không có migration mới. Các tab mở từ bản web cũ cần tải lại.

| Dữ liệu lấy từ GET chi tiết | Thao tác cần `expectedVersion` trong JSON |
| --- | --- |
| `intakeSheet.version` | `PATCH /api/v1/staff/vn-intake/:requestId`, `POST /api/v1/staff/vn-intake/:requestId/dispatch-cn` |
| `task.version` | `PATCH /api/v1/staff/cn-sourcing/:taskId/progress`, `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` |

Giữ chuỗi ISO của bản đã nạp vào biểu mẫu. Không lấy phiên bản mới từ lần làm mới ngầm để gửi kèm dữ liệu cũ. Sau khi lưu thành công, dùng phiên bản máy chủ trả về. Thiếu phiên bản hoặc sai định dạng trả 400. Khi bản đang sửa đã thay đổi, API trả 409 với `SOURCING_VERSION_CONFLICT` và hướng dẫn tải lại. Đọc lại chi tiết, đối chiếu và xác nhận trước khi gửi lại. Các lỗi nghiệp vụ như phiếu đã nhận hoặc đã gửi giữ mã riêng.

## Quyền và tính nhất quán

- Kiểm tra người phụ trách, nhóm nghiệp vụ, đội và trạng thái hồ sơ. Trưởng VN, Admin vận hành và Superadmin được phân công lại. Khi đổi người, bên cũ mất quyền theo phiếu. Kiểm tra lại người nhận trước khi đẩy sự kiện và khi đọc thông báo. Không thể thu hồi thư đã được chuyển tới hộp thư.
- Nhận phiếu TQ và chuyển trạng thái nằm trong một giao dịch. Hỏi lại giá trên phiếu đã báo giá giữ nguyên trạng thái. Khi có tác vụ hỏi lại giá giống hệt đang chờ trên cùng phiếu và đội, yêu cầu trùng trả 409.
- Ghi tác vụ hoặc báo giá, lịch sử phiên bản, đợt gửi, thành viên và thông báo trong ứng dụng theo tùy chọn người nhận trong cùng giao dịch. Nếu một bước ghi lỗi, MySQL hoàn tác. Chỉ phát Socket.IO và gửi email theo cấu hình sau commit. Không có cơ chế phát lại tự động nếu tiến trình dừng giữa commit và phát sự kiện.
- Khi gửi khách, lưu giá và tỷ giá theo bản công bố. Khi chọn, kiểm tra phương án thuộc phiên bản bảng hiện hành và khóa lựa chọn trong giao dịch mở Deal Room. Vướng mắc chung chặn toàn phiếu, vướng mắc riêng chặn phương án liên quan. Phiếu cũ chưa có bảng phiên bản đi theo điều kiện chọn hiện hữu.
- K1.3 kiểm tra quyền vào đường dẫn tệp theo phiếu và tác vụ. Quyền theo từng phiên bản tệp, hạn liên kết và thu hồi chi tiết thuộc K1.4.

## Kiểm thử

[Ca cạnh tranh và hoàn tác](../apps/api/src/sourcing-ops/k13-commands.integration.spec.ts) · [Chọn phương án](../apps/api/src/sourcing-ops/j55-review.integration.spec.ts) · [Hỏi lại giá](../apps/api/src/sourcing-ops/sourcing-warehouse-requote.integration.spec.ts)

- MySQL 8.4 tạm trong Docker, DB `cvc_k13`, chạy đủ migration, dùng Mailpit, tắt dịch thật. Không dùng dữ liệu production. Bản đã gửi bất biến nên bộ thử khóa người dùng mẫu và giữ các dòng liên kết trong vòng đời DB tạm.
- Chạy Jest tuần tự với `RUN_DB_TESTS=1`, `J11_MYSQL=1`. Kiểm tra hai tab, hai người nhận, gửi trùng, lỗi ghi thông báo, chuyển người phụ trách, đổi đội, truy cập tệp sai quyền và người nhận sự kiện. Kiểm tra sự kiện tại hàm phát của máy chủ.
- Chạy Vitest tuần tự hai bộ giao diện H5.2 và H5.3. Đã cập nhật mã gọi API trong các kịch bản Playwright J7.1, J7.11 và K0.1. Chưa chạy trình duyệt trong đợt này.

## Kết quả ngày 25/12/2026

Đạt 53/53 ca thuộc 15 bộ Jest và 13/13 ca thuộc hai bộ Vitest. TypeScript API, web và ESLint trên các tệp thay đổi đều đạt. Kiểm tra lại 183 đợt tích lũy sau nhiều lượt thử trên DB riêng, tất cả đều có thành viên và đúng loại phiên bản theo bên nhận. Có 4 bảng đã khóa lựa chọn.
