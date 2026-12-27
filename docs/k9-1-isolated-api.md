# K9.1 · Kiểm thử quy tắc và API trên DB riêng

Ngày 27/12/2026 · Nhánh `feat/k9-1-isolated-api`

## Môi trường

Chạy trong Docker trên dữ liệu tổng hợp. Mạng nội bộ `k91` có MySQL 8.4 (`k91-db/k91`), Redis 7 (`k91-redis`), SeaweedFS 4.53 (`k91-s3`, hai bucket `cvc-private` và `cvc-public`) và Mailpit (`k91-mail`). Không mở cổng các dịch vụ này ra host. Áp dụng đủ 81 migration bằng Prisma trên DB mới. Lần chạy lại báo không còn migration chờ áp dụng. Trong lúc dựng DB thử, đặt `innodb_flush_log_at_trx_commit=2` và `sync_binlog=0` để giảm chi phí ghi đĩa. Ca ngắt kết nối kiểm tra mất phản hồi HTTP sau khi giao dịch đã lưu, không kiểm tra mất điện hoặc hỏng đĩa.

## Bằng chứng theo tình huống

| Phạm vi | Kiểm chứng |
| --- | --- |
| Dữ liệu cũ, chuyển đổi nhiều lần | [K9.1](../apps/api/src/sourcing-ops/k91-recovery.integration.spec.ts) tạo yêu cầu chỉ có tiêu đề, chưa có phiếu tiếp nhận. Tài khoản TQ bị từ chối 403 và chưa tạo phiếu. Hai lượt đọc VN đồng thời trả cùng ID và phiên bản. Có đúng một phiếu, giữ nguyên dữ liệu yêu cầu gốc, 200 kg và tên sản phẩm. [Luồng VN–TQ](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts) còn kiểm tra quyền tệp của nhiệm vụ cũ. |
| Mất phản hồi | K9.1 đóng socket khi API chuyển TQ chuẩn bị trả 200. Client nhận `ECONNRESET`, gửi lại cùng phiên bản nhận 409. Trước và sau lần thử lại đều có đúng một nhiệm vụ, một đợt, một thành viên đợt và một phiên bản `VN_DISPATCH`. Đọc lại vẫn thấy thời điểm chuyển. |
| Lỗi giữa giao dịch | [K1.3](../apps/api/src/sourcing-ops/k13-commands.integration.spec.ts) gây lỗi ghi thông báo lúc chuyển TQ, kiểm tra không sinh nhiệm vụ, đợt hoặc phiên bản. [K7.2](../apps/api/src/sourcing-ops/k72-send.integration.spec.ts) gây lỗi ngay sau ghi đợt thứ hai. API trả 500, bảng khách và thời điểm công bố đầu không đổi. DB còn 3 phương án, 3 phiên bản công bố, 1 đợt khách và 1 thông báo. Thử lại cùng lệnh trả 201. |
| Đồng thời và quyền | K1.3, K3.1, K5.10, K7.2 và K7.5 kiểm tra nhận việc, gửi tin, gửi từng phần, thay đổi và chọn phương án. Hai lần công bố cùng phiên bản chỉ có một 201, lần kia 409. Kiểm tra số đơn và Deal Room khi chọn thành công. |
| Tệp | K9.1 ghi 125 byte thử vào bucket riêng rồi đọc qua API. Redis có vé với TTL dương tối đa 300 giây. Sales khác không xin được vé. Cả Sales khác và khách dùng vé của người duyệt đều nhận 403. Người phụ trách nhận 200, `private, no-store`, đúng từng byte và một bản ghi tệp. K2.4, K3.4 và K6.3 kiểm tra phạm vi, duyệt lại và thu hồi. |
| Quy tắc | K1.1–K1.2 kiểm tra chuyển trạng thái và lịch sử. K1.5, K2.3 kiểm tra chờ khách và trễ SLA. K5.3–K5.8 kiểm tra khác biệt, bậc giá, dữ liệu giao hàng, xác minh và tiến độ. K6.2 kiểm tra làm tròn đơn giá trước khi nhân lượng, gồm 1,005 × 3 thành 3,03 và 10.000 × 5 × 3.980 thành 199.000.000 VND. |

## Chạy lại

Dùng container API dev có mã nguồn, Prisma Client và bản build shared cùng phiên bản. Khởi tạo dịch vụ riêng như trên, cấu hình các biến bắt buộc theo mẫu dự án với thông tin đăng nhập thử. Đặt `DATABASE_URL` trỏ đúng `k91-db:3306/k91`, `REDIS_URL=redis://k91-redis:6379`, `S3_ENDPOINT=http://k91-s3:8333`, `S3_BUCKET_PRIVATE=cvc-private`, `S3_BUCKET_PUBLIC=cvc-public` và `MAIL_HOST=k91-mail`. Chạy từ gốc repo trong Docker.

```sh
export NODE_ENV=development RUN_DB_TESTS=1 J11_MYSQL=1 RUN_K11_DB=1 RUN_K12_DB=1 RUN_K91_DB=1
pnpm --filter api exec prisma migrate deploy
pnpm --filter api exec jest --runInBand --forceExit --testTimeout=90000 'sourcing-ops/(k[1-7]|k91-|h5-2-|h5-3-|j55-review|vn-cn-workflow|h6-publish|rfq-fallback|rfq-translation)|files/(magic-bytes|virus-scan.service)\.spec|common/storage/(signed-media|s3.service)\.spec'
pnpm --filter web exec vitest run 'src/test/k' --maxWorkers=2 --minWorkers=1
pnpm --filter api exec tsc -p tsconfig.json --noEmit
```

## Kết quả

- Jest đạt 174/174 ca khác nhau trong 55 bộ. Ba lượt chạy lần lượt đạt 144/144, 30/30 và 2/2. Hai ca K7.2 có mặt ở cả hai lượt đầu và chỉ tính một lần. Jest dùng `--forceExit`, kết quả này không kiểm chứng việc tự đóng mọi kết nối sau test.
- Vitest đạt 90/90 ca trong 26 bộ web Phase K.
- ESLint trên các tệp TypeScript thay đổi, typecheck API và `git diff --check` đều đạt. Không đổi schema, API hay mã xử lý nghiệp vụ.

K9.1 giới hạn ở quy tắc, API và hồi quy web. Kiểm thử Playwright nhiều phiên, ảnh nghiệm thu và diễn tập nâng cấp thuộc K9.2–K9.4.
