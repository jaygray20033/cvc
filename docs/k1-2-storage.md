# K1.2 · Lưu lịch sử tìm nguồn

[Schema Prisma](../apps/api/prisma/schema.prisma) · [Migration](../apps/api/prisma/migrations/20261224140000_k12_sourcing_storage/migration.sql) · [Kiểm thử](../apps/api/src/sourcing-ops/k12-storage.integration.spec.ts)

## Đọc dữ liệu

- `SourcingLifecycle` lưu phiên bản bảng và lựa chọn của khách. Phiếu cũ có thể chưa có dòng này. Giữ dữ liệu gốc, không coi checklist 4/4 là quyền chia sẻ tệp.
- `SourcingFlowOption` tách model theo tác vụ của phiếu. Theo bản bàn giao CN trong `SourcingRevision` đến lịch sử báo giá kho, NCC và sản phẩm. Theo nguồn của bản công bố đến phương án cho khách. Khóa ghép kèm mã phiếu ngăn tham chiếu chéo phiếu.
- `SourcingRevision` lưu nội dung từng phiên bản. Tạo dòng mới khi sửa, kể cả bản nháp. MySQL chặn cập nhật và xóa. Bản công bố ghi người duyệt, thời điểm, giá CNY, tỷ giá và đơn giá VND làm tròn nửa lên hai chữ số trước khi nhân lượng. `SourcingRevisionCheck` gắn từng mục kiểm tra với đúng phiên bản.
- `SourcingMessage` tách bên nói và người ghi nhận. `SourcingIssue` gắn câu hỏi với nhóm thông tin chung hoặc một phương án. Phản hồi và bản sửa là hai bằng chứng riêng.
- `SourcingMessageFile` và `SourcingRevisionFile` lưu nguồn tệp. `SourcingFileReview` lưu từng quyết định theo phiên bản và bên nhận. Khi chưa có xác nhận hợp lệ, mặc định không chia sẻ.
- `SourcingBatch` và `SourcingBatchMember` lưu đợt gửi và thứ tự phiên bản trong đợt. Đọc bản đã gửi theo thành viên đợt, tránh lấy nhầm nháp mới nhất.

K1.2 chỉ thêm cấu trúc lưu trữ. K1.3 triển khai kiểm tra quyền, quan hệ nghiệp vụ, giới hạn phương án và giao dịch ghi đồng thời. K1.4 thực thi quyền truy cập tệp. Chưa chuyển API hiện hành sang bảng mới.

## Kiểm chứng trên Docker MySQL 8.4

- DB riêng `cvc_j22` có 26 phiếu trước nâng cấp, gồm 1 phiếu sẵn sàng 4/4, 1 đã chuyển, 3 đã công bố một phần và 21 đã mở Deal Room. So sánh số dòng và SHA-256 nội dung theo ID của 11 bảng cũ trước và ngay sau migration, kết quả giữ nguyên, bao gồm thông báo và nhật ký. Chạy lại không có migration chờ. Cả 11 bảng mới trống sau kiểm thử.
- Đạt 17/17 ca trong 5 bộ Jest gồm K1.2, K1.1, bàn giao VN–TQ, I5.1 và J5.5. Chạy trong container API dev của DB riêng, Mailpit, tắt dịch thật, đặt `RUN_K12_DB=1 RUN_K11_DB=1 RUN_DB_TESTS=1` rồi chạy Jest tuần tự. Bốn ca mới dùng transaction và rollback.
- DB mới tạm thời tắt binary log đã áp dụng đủ 69 migration và đạt lại 4/4 ca K1.2. Khi bật binary log, lần dựng đầu dừng ở migration cũ 20261116040347 với lỗi MySQL 1419. Trước triển khai cần kiểm tra tài khoản migrate có quyền tạo trigger theo cấu hình máy chủ. Giữ nguyên migration cũ và cấu hình máy chủ dùng chung.
- Prisma validate, đối chiếu schema, ESLint tệp kiểm thử và TypeScript API đều đạt.
