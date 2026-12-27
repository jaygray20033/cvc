# K6.4 · Bốn xác nhận cho từng nhà cung cấp

Ngày 27/12/2026 · Nhánh `feat/k6-4-supplier-approvals`

## Luồng Sales VN

Mở phương án, kiểm tra hồ sơ công ty, sản phẩm và thông số, giá bán và điều kiện, tài liệu và bảo mật. Sales phụ trách hoặc trưởng VN có quyền xem giá phải xác nhận đủ bốn mục. Tệp chờ xử lý khóa mục bảo mật. Yêu cầu bổ sung riêng khóa phương án liên quan. Yêu cầu chung khóa cả phiếu.

Khi duyệt, hệ thống lưu bản nội bộ và tự chọn phương án vào danh sách dự kiến. Sales có thể bỏ chọn mà vẫn giữ bản duyệt. Lựa chọn tạm thời nằm trong màn hình đang mở. Khi tải lại, các phương án còn hiệu lực được chọn lại. Sửa giá hoặc thông số sẽ bỏ chọn và yêu cầu xác nhận lại mục tương ứng. Khách chỉ nhận thông báo khi Sales gửi.

## API

- `GET /api/v1/staff/vn-intake/{requestId}/proposal-candidates` trả thêm `approval` theo phương án. Trường `blocked` cho biết lý do chặn (`files`, `issue`, `common`), `approved` chứa nội dung còn hiệu lực và `token` dùng để kiểm tra phiên bản.
- `POST /api/v1/staff/vn-intake/{requestId}/proposal-approvals` nhận `token`, một `option` theo schema gửi khách và `checks` với bốn trường `company`, `product`, `pricing`, `security` cùng bằng true. Trả 201 kèm mã và số phiên bản. Ghi phiên bản SALES_DRAFT cùng bốn dòng SourcingRevisionCheck trong một transaction, không tạo phương án công khai hay thông báo.
- `POST /api/v1/staff/vn-intake/{requestId}/proposals` kiểm tra lại đúng bản duyệt, nội dung, yêu cầu bổ sung và quyền từng tệp trước khi phát hành. Thay đổi bản bàn giao hoặc quyết định tệp cần duyệt lại.

## Kiểm thử Docker

- MySQL 8.4 riêng trong container `k64-db`. Dùng lại schema hiện có với 81 migration. Không thay đổi schema dự án.
- Jest đạt 37/37 ca thuộc 13 bộ trên `k64` và 2/2 ca báo cáo I3.2 trên `k64_clean`. Hai ca báo cáo dùng khoảng ngày cố định, cần DB trống để tránh đếm dữ liệu giữ lại từ lượt chạy trước.
- Các ca chính kiểm tra đủ bốn xác nhận, quyền của Sales và trưởng VN, hai yêu cầu duyệt đồng thời, tệp chưa xử lý, yêu cầu chung và riêng, thay đổi giá hoặc quyết định tệp, không thông báo và không lộ phương án trước khi gửi.
- Vitest đạt 27/27 ca thuộc 7 bộ. Chromium kiểm tra riêng phần xác nhận với API mô phỏng ở 360 và 1280 px. Kiểm tra nút duyệt, tự tích, bỏ chọn và không gửi trùng. Không chạy toàn bộ E2E.
- Typecheck API và web, ESLint các tệp TypeScript thay đổi và kiểm tra diff đều đạt.
