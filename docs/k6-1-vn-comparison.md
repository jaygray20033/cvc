# K6.1 · Nhận danh sách và đối chiếu hai cột

## Sales Việt Nam

Thông báo TQ bàn giao dẫn đến tab Phương án NCC, kể cả khi đã gửi cho khách một đợt trước đó. Danh sách hiển thị số phương án và số nhà cung cấp. Một nhà cung cấp có nhiều model được tính một lần trong mỗi trạng thái có mặt, nên tổng các nhóm có thể lớn hơn số NCC. Có bốn trạng thái hiện hành gồm chờ kiểm tra, đang bổ sung, đã cập nhật và đã gửi khách. Yêu cầu bổ sung đang mở được ưu tiên hiển thị. Bước duyệt đủ bốn xác nhận thuộc K6.4.

Chọn **Mở hồ sơ** để xem riêng một phương án. Bản bàn giao TQ chỉ đọc nằm bên trái, bên phải là dữ liệu dự kiến cho khách. Hai bên dùng chung hàng cho từng trường công ty, địa chỉ, quy mô, năm thành lập, chứng nhận, sản phẩm tiếng Việt, ngành, lượng, đơn vị và thông số. Trên màn hình nhỏ, mỗi giá trị nguồn nằm trên giá trị dự kiến. Tên gốc, đầu mối, kênh tìm và ghi chú riêng nằm trong phần nội bộ cuối cột trái.

## API và quyền

- GET `/api/v1/staff/vn-intake/:requestId/proposal-candidates` bổ sung `supplierKey`, `sentToBuyer` của đúng báo giá và `comparison`. Mỗi bản đối chiếu tách dữ liệu bàn giao, `internal` và danh sách trường cho phép trong `preview`. API kiểm tra phân công, quyền giá vốn và quyền xem liên hệ.
- Từ K6.1, bản bàn giao lưu thông tin công ty, tên sản phẩm tiếng Việt và ngành tại thời điểm gửi trong phiên bản hiện có. Với bản cũ, ưu tiên các trường đã lưu, dùng dữ liệu kho hoặc phiếu cho trường còn thiếu. Không thể khôi phục chính xác dữ liệu lịch sử chưa từng được lưu.
- Theo Q1, đây là bản dự kiến nội bộ. Mở hồ sơ không công bố dữ liệu. Giữ nguyên API khách và luồng duyệt, không tự chuyển tên, địa chỉ, đầu mối, nguồn, giá vốn hoặc tệp nội bộ sang bản khách. Không có migration mới.

## Kiểm thử ngày 27/12/2026

- Docker, MySQL 8.4 riêng `k61`, đã áp dụng đủ 80 migration. Jest chạy 31 bộ, đạt 107 ca, hai ca MySQL tự chọn ban đầu chưa bật. Chạy lại bốn bộ liên quan với J11_MYSQL trên đúng DB riêng, đạt 14/14 gồm hai ca đó và một ca mới cho phiên bản cũ. Tổng cộng 110 ca riêng biệt.
- [Kiểm thử API](../apps/api/src/sourcing-ops/k61-comparison.integration.spec.ts) xác minh thông báo, quyền Sales và khách, ẩn liên hệ, giữ dữ liệu đã bàn giao khi hồ sơ kho thay đổi, tách dữ liệu dự kiến khỏi API khách và xử lý bản cũ.
- Vitest đạt 26/26 ca trong bảy bộ, chạy lại 9/9 ca liên quan sau chỉnh sửa. [Bộ đếm theo trạng thái](../apps/web/src/test/k61-comparison.spec.tsx) và [màn hình Sales VN](../apps/web/src/test/phase-h5-2-vn-intake.spec.tsx) kiểm tra mở từng hồ sơ, dữ liệu hai bên và bản xem trước khi gửi.
- Playwright chạy Chromium cho thành phần đối chiếu với 10 hàng và địa chỉ dài hơn 380 ký tự. Ở 1280 px các cặp có cùng tọa độ dọc và chiều cao. Ở 360 px giá trị dự kiến nằm dưới giá trị gốc. Cả hai không tràn ngang và không có ghi chú riêng trong cột dự kiến. Chưa chạy E2E toàn luồng.
- ESLint, Prettier, typecheck API và web, commitlint đều đạt.
