# K9.2 · Kiểm thử xuyên suốt Tìm nguồn hàng

Ngày 27/12/2026 · 8/8 ca Playwright đạt trong Docker. Các mã AT bên dưới là các bước nghiệm thu trong những luồng này, không được tính thêm vào số ca.

| Bộ kiểm thử | Kết quả | Phạm vi |
| --- | --- | --- |
| [K9.2](../e2e/k92-sourcing.spec.ts) | 1/1 | Các phiên độc lập của khách, hai Sales, trưởng nhóm, TQ và quản trị. Đổi người, đội, duyệt và cập nhật từng phương án. |
| [J7.1](../e2e/j71-sourcing.spec.ts) | 1/1 | Chọn phương án theo mã và phiên bản, Deal Room với cả NCC đăng ký và khách mời, ngắt mạng và kết nối lại. |
| [Phase H](../e2e/phase-h-full-sourcing-and-ui.spec.ts) | 6/6 | Một vòng tìm nguồn qua duyệt, xem trước, gửi, hợp đồng và minh chứng thanh toán thử. Năm ca giao diện công khai. |

## Môi trường và cách chạy lại

**Thứ tự khởi động cho DB riêng.** Khởi động API và worker trước khi cấu hình CORS cho bài thử. Mỗi lần khởi động, `S3Service.onModuleInit` đặt lại danh sách origin về `APP_URL`. Trên SeaweedFS thử `k92-s3`, sau khi API sẵn sàng, kiểm tra bucket riêng có cả `http://127.0.0.1:5173` và `http://127.0.0.1:5192` cho PUT. Kiểm tra lại sau mỗi lần khởi động API hoặc worker. Không thêm origin thử vào production.

Dữ liệu tổng hợp trên MySQL 8.4 `k92-db/k92` dùng tmpfs, 81 migration và seed dev. Dùng Redis 7, SeaweedFS 4.53 và Mailpit riêng trên mạng Docker nội bộ. Không gửi thư ra ngoài, ký hoặc chuyển tiền thật. Chromium 159.0.8154.6 chạy trong Docker. Chưa kiểm tra từ mạng Trung Quốc đại lục.

Dùng [fixture](../apps/api/test/j71-fixture.ts) với NODE_ENV=development, DATABASE_URL trỏ đến DB trên, MAIL_HOST=k92-mail, REDIS_URL=redis://k92-redis:6379, S3_ENDPOINT=http://k92-s3:8333. Chạy API ở api:3000, web dev trên 5173, bản Vite đã build trên 5192. Cho phép hai origin trong CORS của kho tệp. Chạy Playwright server cùng phiên bản trên 127.0.0.1:39271 trong cùng không gian mạng với web và trình chạy test.

```sh
export RUN_K92=1 APP_URL=http://127.0.0.1:5173
export E2E_API_URL=http://api:3000 E2E_APP_URL=http://127.0.0.1:5192
pnpm exec playwright test e2e/k92-sourcing.spec.ts --output=/tmp/k92-results
K92_MOBILE=1 RUN_K93=1 K93_WEB_DIST="$PWD/apps/web/dist" pnpm exec playwright test e2e/k92-sourcing.spec.ts --output=/tmp/k92-touch
RUN_J71=1 pnpm exec playwright test e2e/j71-sourcing.spec.ts --output=/tmp/j71-results
PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:39271 E2E_PHASE_H_FIXTURES=1 pnpm exec playwright test e2e/phase-h-full-sourcing-and-ui.spec.ts --output=/tmp/h-results
K92_MOBILE=1 PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:39271 E2E_PHASE_H_FIXTURES=1 pnpm exec playwright test e2e/phase-h-full-sourcing-and-ui.spec.ts --project=mobile-360px -g "H7 buyer" --output=/tmp/h-touch
```

Hai lượt bổ sung `K92_MOBILE=1` dùng Chromium ở 360 × 800 với màn hình cảm ứng ngay từ đầu. K9.2 tự tạo các phiên nên tên dự án trong báo cáo vẫn là `desktop-chromium`. Các bước chụp đối chiếu K9.3 và AT16 vẫn đổi kích thước giữa desktop và mobile. Trỏ `K93_WEB_DIST` đến đúng bản build đang phục vụ trên cổng 5192. H7 dùng dự án `mobile-360px`, mở menu để đăng nhập, dùng nút Gửi sang TQ và mở Công cụ trước khi chọn nguồn. Kiểm tra CORS trên bucket riêng sau khi khởi động lại kho thử. Nếu thiếu origin 5192, trình duyệt có thể lấy URL tải lên nhưng không gửi được ảnh, khiến ô xác nhận NCC bị khóa.

Playwright thao tác trên giao diện và dùng API của từng phiên để chuẩn bị dữ liệu, gửi lệnh đồng thời, kiểm tra phân quyền và đối chiếu dữ liệu đã lưu. Một số thao tác như gửi từng đợt chạy qua API. Các ảnh chỉ minh họa một bước mỗi mã. Chỉ lưu vùng cần đối chiếu, che thông tin nhận dạng, tắt trace, ảnh toàn trang và video tự động. ESLint và TypeScript strict đạt trên năm tệp TypeScript liên quan.

## Đối chiếu tài liệu

| TQ tr. 24–26 | Bằng chứng |
| --- | --- |
| 03–04 đọc phiếu và tệp, quay về nháp | AT03–05 |
| 05–07 kênh, thêm và bỏ thẻ | AT05–06 |
| 08–13 hồ sơ, mã trùng, báo giá trước | AT06 |
| 14–16 khác biệt, giá bậc, cọc 35/65 | AT07–08 |
| 17–18 xác nhận và tiến độ | AT07 |
| 19–20 thông báo và phản hồi | AT04, AT14, [trao đổi](../e2e/phase-k/k9-2/TQ19-thread.png) |
| 21–22 nháp, so sánh và xem trước | AT08 |
| 23 gửi thiếu, đủ và gửi lặp | AT07, AT09 |
| 24–25 đối chiếu bản sửa E27, giữ 3500 K, rà lại thông số và tệp | AT04, AT07, AT09 |
| 26 sửa bảo hành và đối chiếu phiên bản | AT09, AT11–13 |

Bảy tình huống VN theo [bộ đối chứng](../e2e/phase-k/k0-1/README.md) gồm tiếp nhận (AT01, AT03), chờ khách (AT02), TQ đang tìm (AT04–05), TQ trả báo giá (AT06–09), gửi từng phần (AT10), đã gửi phương án (AT11, AT15) và NCC cập nhật (AT12–14, AT16).

### AT01

Đạt. Hai Sales nhận cùng phiếu đèn LED. Kiểm tra ngành cha, ngành con và dữ liệu gốc sau khi đổi người phụ trách. [Ảnh AT01](../e2e/phase-k/k9-2/AT01-original.png).

### AT02

Đạt. Hai lượt chờ khách. Ghi chú riêng giữ trạng thái chờ, phản hồi cho chạy lại SLA. Đưa cùng tệp vào phiếu hai lần chỉ có một bản. [Ảnh AT02](../e2e/phase-k/k9-2/AT02-wait.png).

### AT03

Đạt. Chặn checklist thiếu một mục. Sau 5/5, TQ chỉ nhận hai trong ba tệp và bị từ chối khi tải tệp nội bộ. [Ảnh AT03](../e2e/phase-k/k9-2/AT03-shared.png).

### AT04

Đạt. Hai câu hỏi về thông số và tệp đi theo hai thứ tự trả lời và sửa phiếu. Tin nhắn thường không đóng yêu cầu. Xác nhận E27 và tệp có duyệt. [Ảnh AT04](../e2e/phase-k/k9-2/AT04-E27.png).

### AT05

Đạt. Mở công cụ, sao chép và khôi phục mẫu VI/ZH. Giữ nội dung khi quay về. Kênh tìm và giá mục tiêu tách khỏi thẻ báo giá. Thử hủy và xác nhận bỏ thẻ. [Ảnh AT05](../e2e/phase-k/k9-2/AT05-inquiry.png).

### AT06

Đạt. Gắn lại doanh nghiệp ngoài hệ thống, đối chiếu BD-5E, chặn mã trùng và giữ giá lịch sử 4,60 CNY bên cạnh 4,18 CNY. [Ảnh AT06](../e2e/phase-k/k9-2/AT06-cards.png).

### AT07

Đạt. Chặn sai khác thiếu giải thích, bậc giá lỗi, thiếu điều kiện cọc hoặc đóng gói. Sửa đơn giá làm mất xác nhận giá. Áp dụng bậc cho 10.000 cái đưa tổng từ 48.000 về 45.000 CNY. [Ảnh AT07](../e2e/phase-k/k9-2/AT07-price.png).

### AT08

Đạt. Đăng nhập lại thấy năm thẻ và ghi chú. So sánh 45.000, 41.800 và 47.200 CNY. Không chọn sẵn. Xem thêm [bản xem trước](../e2e/phase-k/k9-2/TQ22-preview.png). [Ảnh AT08](../e2e/phase-k/k9-2/AT08-compare.png).

### AT09

Đạt. Hai lệnh gửi cùng phiên bản chỉ tạo một đợt ba báo giá. Còn hai nháp. Đổi bảo hành 12 → 30 tháng, giữ lịch sử. Xem [kiểm tra API/DB](k5-11-cn-revisions.md). [Ảnh AT09](../e2e/phase-k/k9-2/AT09-return.png).

### AT10

Đạt. Duyệt bốn mục và tệp, chặn thiếu giá. Gửi 3 → 4 → 5 phương án, giữ mốc hoàn thành đầu tiên. Giá 5 CNY với tỷ giá 3.980 cho tổng 199.000.000 VND. [Ảnh AT10](../e2e/phase-k/k9-2/AT10-published.png).

### AT11

Đạt. Khách thấy giá cũ cho đến khi gửi riêng bản 6,30 CNY. Sau đó đơn giá là 25.074 VND, tổng 250.740.000 VND. Gửi lại bị chặn. [Ảnh AT11](../e2e/phase-k/k9-2/AT11-price.png).

### AT12

Đạt. Đổi quang thông, bảo hành và đóng gói. Kiểm tra chênh lệch trước khi gửi 6 CNY. Tổng 238.800.000 VND với ba tệp cũ và hai tệp mới. Giữ PDF nội bộ. [Ảnh AT12](../e2e/phase-k/k9-2/AT12-update.png).

### AT13

Đạt. Thay ảnh cùng tên, đánh dấu nội bộ rồi duyệt lại. Lịch sử ghi bảy bảng, tên tệp và MOQ 500 → 600. Không gửi được khi chờ TQ, giữ nguyên bản khách. [Ảnh AT13](../e2e/phase-k/k9-2/AT13-moq.png).

### AT14

Đạt. Khách khác, Sales cũ và sai đội bị từ chối. Chuyển nhân viên từ CN01 sang CN02 giữa phiên, kiểm tra lại giao diện và quyền tải tệp. [Ảnh AT14](../e2e/phase-k/k9-2/AT14-denied.png).

### AT15

Đạt. Thông báo mở đúng phương án 02. Thử gửi đồng thời, lệnh cũ và chọn đúng phiên bản. J7.1 kiểm tra mất mạng và kết nối lại trong Deal Room với NCC đăng ký và khách mời. Lỗi giữa giao dịch và mất phản hồi sau ghi được kiểm tra ở [K9.1](k9-1-isolated-api.md). [Ảnh AT15](../e2e/phase-k/k9-2/AT15-notice.png).

### AT16

Đạt. Đối chiếu vùng sản phẩm trên phiếu cũ và mới ở 1440 và 360 px, VI/ZH/EN. Kiểm tra chiều rộng trang và bảng khách trên điện thoại. [Ảnh AT16](../e2e/phase-k/k9-2/AT16-mobile.png).

| Phiếu | VI | ZH | EN |
| --- | --- | --- | --- |
| Cũ 1440 px | [VI](../e2e/phase-k/k9-2/AT16-legacy-1440-vi.png) | [ZH](../e2e/phase-k/k9-2/AT16-legacy-1440-zh.png) | [EN](../e2e/phase-k/k9-2/AT16-legacy-1440-en.png) |
| Cũ 360 px | [VI](../e2e/phase-k/k9-2/AT16-legacy-360-vi.png) | [ZH](../e2e/phase-k/k9-2/AT16-legacy-360-zh.png) | [EN](../e2e/phase-k/k9-2/AT16-legacy-360-en.png) |
| Mới 1440 px | [VI](../e2e/phase-k/k9-2/AT16-new-1440-vi.png) | [ZH](../e2e/phase-k/k9-2/AT16-new-1440-zh.png) | [EN](../e2e/phase-k/k9-2/AT16-new-1440-en.png) |
| Mới 360 px | [VI](../e2e/phase-k/k9-2/AT16-new-360-vi.png) | [ZH](../e2e/phase-k/k9-2/AT16-new-360-zh.png) | [EN](../e2e/phase-k/k9-2/AT16-new-360-en.png) |
