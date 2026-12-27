# K9.4 · Bàn giao phát hành riêng CVC

**27/12/2026 · Hoàn tất diễn tập trên dữ liệu tổng hợp. Chưa triển khai production.** Mã nghiệp vụ từ `b0a13c7`, kèm cấu hình đóng gói và kiểu API của K9.4. Chỉ mở ghi thật sau khi kiểm tra bản sao lưu của môi trường đích, phương án khôi phục và các bước sau triển khai bên dưới.

## Kết quả và phạm vi

| Kiểm tra | Bằng chứng |
| --- | --- |
| Mã nguồn | Trong Docker, `pnpm lint` và `pnpm typecheck` đạt cho workspace. Sau đồng bộ kiểu API đã chạy lại lint và typecheck web. Compose production hợp lệ với .env.example và `config --quiet --no-env-resolution`. Chưa kiểm tra secret của máy đích. |
| API | Xuất lại [OpenAPI](../apps/api/openapi.json) trùng từng byte với bản trong Git. Tạo lại [kiểu web](../apps/web/src/api/generated/schema.ts) để bổ sung đường dẫn media của kho NCC và mô tả mới. Swagger UI chỉ bật ngoài production. |
| Test K9.4 | MySQL riêng `k94_ci`, 81 migration. Jest đạt 115/115 trong 41 bộ thuộc sourcing-ops, gồm 112 ca khớp biểu thức k(13-|2|3|4|5|6|7) và 3 ca k15-. Vitest Phase K đạt 90/90 trong 26 bộ. Jest dùng `--forceExit`, chưa xác nhận tự đóng toàn bộ kết nối. |
| Các lượt trước | [K9.1](k9-1-isolated-api.md) có 174 ca API và nghiệp vụ, gồm lỗi giữa giao dịch và gửi đồng thời. [K9.2](k9-2-sourcing-e2e.md) có 8 ca Playwright, AT01–AT16. [K9.3](k9-3-ui-acceptance.md) có 48 ảnh và 14 đối chiếu. Không cộng các ca chạy trùng. |
| Image | Hai Dockerfile target prod, tag cục bộ `k94-rc3`. API và worker dùng chung image `cfe07fbea656` chạy bằng nestjs. Web `61f51b10e4aa` chạy bằng nginx, ghi được config.js. Cả ba healthy. Đã kiểm tra font PDF, CLI Prisma, worker, không có src/test của API, .env, Jest hay TypeScript trực tiếp trong gói runtime. Vite cảnh báo chunk chính vượt 500 kB. |
| Hạ tầng thử | MySQL 8.4 trong Docker, Redis 7, SeaweedFS 4.53, Mailpit, mạng nội bộ. Đã thử cấu hình proxy Nginx với API, web và hai probe. Kho tệp thử dùng trực tiếp S3 nội bộ, không xác nhận TLS, đường ký qua tên miền thật, tích hợp bên thứ ba hoặc lưu lượng tại Trung Quốc. |

### Diễn tập nâng cấp và khôi phục

1. Dừng ghi vào nguồn QA `k93before` của [K9.3](k9-3-ui-acceptance.md). Nguồn có 68 migration, 31 trigger, 4 phiếu, 4 nhiệm vụ TQ, 9 báo giá kho, 6 phương án công bố, 9 tệp. Có một phiếu đã nhận ở TQ và ba phiếu đã công bố.
2. [Script diễn tập](../infra/scripts/k94-rehearsal.sh) dùng [mysql-snapshot.sh](../infra/scripts/mysql-snapshot.sh), kiểm tra SHA-256, gzip, phục hồi vào schema mới, kiểm tra lịch sử migration và số trigger. Lấy mọi cột ban đầu của 167 bảng ngoài bảng migration, biểu diễn giá trị ở dạng hex, sắp xếp các dòng, so SHA-256. Không bỏ qua bản ghi lặp. Chạy trước các thao tác đăng nhập vì phiên và nhật ký sẽ thay đổi.
3. Chạy Prisma từ image API mới trên `k94_r1_up`. [13 migration](../apps/api/prisma/migrations) nâng từ 68 lên 81, tổng 181 bảng kể cả lịch sử Prisma, 33 trigger. Chạy lại không còn migration chờ. Dữ liệu cũ khớp. Chạy thử sau đăng nhập phát hiện đúng dữ liệu đã đổi. Script cũng từ chối thiếu cờ QA và dùng lại mã lượt cũ.
4. Sao chép 9 đối tượng chính và 9 ảnh thu nhỏ theo khóa lưu trong DB sang SeaweedFS thử riêng. Đọc lại khớp từng byte và kiểm tra kích thước tệp chính. Với ảnh, SHA-256 lúc tiếp nhận có thể khác nội dung đã xử lý, cần so trực tiếp đối tượng nguồn với bản khôi phục.
5. Khôi phục cùng snapshot sang `k94_r1_back`, chạy API và web bản trước Phase K đã build trong Docker. Hai bản chạy trên cổng và schema khác nhau. Kiểm tra đăng nhập bằng tài khoản thử trên từng bản sao rồi khóa lại. Cả hai đọc đúng hai phương án cũ giá bán 19.900 VND, không có trường giá vốn, nguồn và pháp nhân. Chưa đăng nhập nhận 401, khách vào API VN nhận 403. Đã thử lại qua proxy trên bản mới.
6. Lặp lại trên `k94_r2_up` và `k94_r2_back`. SHA-256 dữ liệu gốc, sau phục hồi, sau nâng cấp và sau quay lui cùng bằng `a29c60fe9ad0c339fbb791e1e3e861cb33a0d8726e848258bccbb307dbb89873`. Đây là kết quả trên dữ liệu thử. MySQL thử dùng tmpfs, bản sao tạm không đáp ứng yêu cầu lưu trữ production.

### Lặp lại trong Docker QA

Cần schema K0.1 có dữ liệu thử trên MySQL `k92-db` của K9.3. Cấp một mã mới thay r3 cho từng lần. Hai script nằm cùng thư mục. Cấu hình DATABASE_URL của phiên QA bằng kho secret thử, kiểm tra đúng schema đích trước lệnh migrate. Chỉ chạy smoke test có ghi sau bước verify.

```sh
docker cp infra/scripts/mysql-snapshot.sh k92-db:/tmp/mysql-snapshot.sh
docker cp infra/scripts/k94-rehearsal.sh k92-db:/tmp/k94-rehearsal.sh
docker exec -e K94_QA_ONLY=k93before k92-db bash /tmp/k94-rehearsal.sh prepare r3
# DATABASE_URL trong phiên QA phải trỏ k92-db:3306/k94_r3_up
docker run --rm --network k92 -e DATABASE_URL cvc-api:k94-rc3 node_modules/.bin/prisma migrate deploy
docker exec -e K94_QA_ONLY=k93before k92-db bash /tmp/k94-rehearsal.sh verify r3
docker exec -e K94_QA_ONLY=k93before k92-db bash /tmp/k94-rehearsal.sh rollback r3
```

Script chỉ xử lý MySQL. Kiểm tra tệp, khởi động ứng dụng và kiểm tra đăng nhập là các bước riêng. Với MySQL mới trống, lưu ý [điều kiện binary log của migration cũ](k1-2-storage.md). Đợt thử này dùng MySQL QA tắt binary log. Không thay cấu hình phục hồi theo thời điểm của production để chạy thử.

## Hướng dẫn vận hành và quyền

Mọi đường dẫn bên dưới có tiền tố `/api/v1`. Luôn kiểm tra vai trò, người phụ trách, mã đội và quyền trên đối tượng. Quản trị kiểm tra nhân sự tại `/admin/sourcing-teams`, quyền kho tại `/admin/sourcing-teams/warehouse-access`. Xem [quyết định và ngoại lệ](decisions-k0-2.md).

| Người xử lý | Việc cần làm | Đường dẫn tương đối |
| --- | --- | --- |
| Sales VN | Nhận một lần, đối chiếu bản gốc chỉ đọc, chuẩn hóa ngành con, số lượng, thông số và đội. Trưởng nhóm phân công lại khi cần. | `/staff/vn-intake/{requestId}`, `claim`, `assign` |
| Sales VN chờ khách | Ghi rõ câu hỏi, kênh, giờ phản hồi. Tạm dừng SLA đúng lúc chờ khách, tiếp tục khi có phản hồi. Ghi chú nội bộ không đóng lượt chờ. | `contact-logs`, [SLA 48 giờ](k1-5-sla.md) |
| Sales VN chuyển TQ | Mở từng tệp, quyết định chia sẻ hay nội bộ. Kiểm tra sản phẩm, nhu cầu, thông số, tệp, bảo mật đủ 5/5. Đọc lại đội và số tệp trước khi xác nhận. | `attachments/{id}/approve-cn`, [dispatch-cn](k2-6-dispatch-checklist.md) |
| Nhân viên TQ đúng đội | Nhận việc, đọc yêu cầu và tệp được phép. Tra kho theo pháp nhân, mã và model trước khi lập thẻ. Giá mục tiêu chỉ để tham khảo. Lưu nháp A–D theo NCC. | `/staff/cn-sourcing/{taskId}`, `accept`, `progress`, [kho NCC](k4-4-cn-warehouse.md) |
| VN và TQ | Hỏi đúng nhóm hoặc phương án. VN trả lời và chuyển bản sửa đúng nhóm hoặc tệp. TQ đối chiếu đủ 2/2, rà lại các xác nhận bị mất. | `/staff/sourcing-thread/{taskId}`, `{id}/correction`, `handoff`, [lịch sử](k3-4-revision-history.md) |
| TQ gửi | Nêu sai khác, kiểm MOQ, bậc giá, cọc, thời hạn, vận chuyển, mẫu và chứng từ. Hoàn tất [6 xác nhận](k5-7-cn-verification.md), so sánh, chọn thẻ đã đủ rồi gửi. Giữ nháp còn lại. | [submit-results](k5-10-cn-batches.md) |
| VN duyệt và gửi khách | Duyệt từng tệp, loại giá vốn, nguồn và liên hệ. Kiểm công ty, sản phẩm, giá, bảo mật. Xem trước từng đợt và xác nhận. Đợt đầu chốt SLA. | `proposal-candidates`, `proposal-approvals`, `proposal-preview`, [proposals](k7-2-send-batches.md) |
| VN xử lý cập nhật | So bản cũ và mới, yêu cầu TQ xác minh khi lệch. Kể cả chỉ sửa giá, duyệt lại, xem trước rồi xác nhận gửi riêng. Mở lịch sử để đối chiếu sau gửi. | `proposal-update-drafts`, `proposal-update-approvals`, [proposal-updates](k7-5-publish-updates.md), `proposal-history` |
| Khách sở hữu phiếu | Xem bản đã công bố, chọn đúng phương án và phiên bản để mở Deal Room. Sales không chọn thay. | `/sourcing-requests/{id}/proposals`, [select và boardVersion](k8-2-lock-selection.md) |

Khi gặp 409 hoặc mất phản hồi, tải lại phiếu, đối chiếu lịch sử và thông báo trước khi thử lại. Với 403/404, kiểm tra lại người nhận và đội, không chuyển URL tệp cho người khác. Khi 422, sửa trường được báo và xác nhận lại các mục liên quan. Khi lỗi 5xx lặp lại, ghi giờ, mã phiếu, requestId và bước lỗi cho vận hành, tránh gửi thông tin xác thực hoặc nội dung tệp.

## Quy trình phát hành thật

1. **Chốt phiên bản và cửa sổ bảo trì.** Ghi người quyết định mở lại, tag và digest cũ/mới, phiên bản Compose, cấu hình proxy, khóa giải mã và nơi lưu bí mật. Build bằng [build-images.sh](../infra/scripts/build-images.sh) từ commit đã duyệt. Dùng đúng hai image đã kiểm tra cho staging và production. Nếu chuyển ngoại tuyến, dùng [export-images.sh](../infra/scripts/export-images.sh) và [import-images.sh](../infra/scripts/import-images.sh), kiểm tra checksum và chuẩn bị riêng image ClamAV khi bật profile av.
2. **Đóng ghi.** Đặt bảo trì ở đầu vào, chờ hết giao dịch, dừng tiến trình nhận việc, API và worker sau khi xử lý hàng đợi đang chạy. Ghi mốc UTC, tình trạng hàng đợi và các đợt công bố. Giữ nguyên DB, kho và image cũ trong suốt thời gian xác nhận.
3. **Sao lưu và thử khôi phục trước khi cho phép nâng cấp.** Dùng [db-backup.sh](../infra/scripts/db-backup.sh) khi MySQL còn chạy. Chụp snapshot đồng bộ cả hai bucket, metadata, phiên bản đối tượng, cấu hình và Redis. [backup-storage.sh](../infra/scripts/backup-storage.sh) cần API đang chạy và chỉ bao phủ bucket riêng, vì vậy nếu dùng phải thực hiện khi đã chặn ghi nhưng trước khi dừng API. Mã hóa và chuyển bản sao ra nơi lưu độc lập, giữ khóa tách biệt. Kiểm tra checksum và gzip, phục hồi vào đích trống, đối chiếu migration, trigger, dữ liệu, tệp, quyền và khả năng đọc bằng bản cũ. Ghi bằng chứng và thời gian phục hồi. Nếu thiếu bất kỳ phần nào, dừng phát hành.
4. **Nâng cấp trên bản sao đã kiểm chứng.** Xác nhận cấu hình riêng CVC, TLS, hostname, SMTP, bucket, chống virus và quyền DB tạo trigger. Đặt IMAGE_TAG cho [Compose production](../infra/docker-compose.prod.yml). Chạy service migrate một lần, kiểm tra trạng thái Prisma, bảng và trigger rồi mới khởi động API, worker, web, proxy. Không seed dev, sửa migration cũ, reset DB hoặc xóa dữ liệu. Giữ nguyên ID phiếu, lịch sử, tệp và bảng đã gửi. Phiếu cũ thiếu lifecycle được xử lý theo [K1.2](k1-2-storage.md), không tự duyệt thêm tệp hay gửi lại thông báo.
5. **Kiểm tra trước khi mở ghi.** Kiểm tra phiên bản config.js, health của ba container, /health và /ready, log và hàng đợi. Hai probe chỉ trả trạng thái, cần kiểm tra thêm truy vấn DB, Redis, tải tệp đã ký, quyền người khác và nội dung bảng khách. Kiểm tra đường dẫn thông báo, SLA, ảnh/video/PDF và bản công bố cũ. Luồng ghi thử chạy bằng dữ liệu tổng hợp ở staging. Theo dõi lỗi, độ trễ và số đợt gửi sau khi mở. Chỉ kết thúc bảo trì khi người phụ trách xác nhận.
6. **Quay lui.** Nếu migration lỗi, lệch dữ liệu, sai quyền, mất tệp hoặc lỗi dịch vụ, giữ chặn ghi và cô lập bản mới. Khi chưa phát sinh ghi thật, chuyển đồng bộ cấu hình về bộ DB, bucket, Redis và image cũ đã kiểm chứng. Khởi động lại, kiểm tra nghiệp vụ và hàng đợi trước khi cho truy cập. Nếu đã có ghi mới, lưu cả hai trạng thái, đối soát giao dịch, phiên bản và thông báo phát sinh với người phụ trách trước khi chuyển. Không ghi đè dữ liệu mới hay chạy lại job đã xử lý. Chỉ dọn bản cũ theo chính sách lưu giữ và phê duyệt riêng.
