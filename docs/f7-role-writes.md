# F7 · Kiểm thử ghi dữ liệu theo vai trò

## Phạm vi

Chạy [role-writes.spec.ts](../e2e/role-writes.spec.ts) trên Chromium 1440 × 900 và Chromium mô phỏng cảm ứng 360 × 800. Bài thử dùng phiên đăng nhập dev của từng tài khoản. Những thao tác ghi bên dưới thực hiện bằng giao diện. Mỗi lượt tạo bản ghi mới trong DB thử.

| Tài khoản dev | Hành động kiểm tra thêm ngoài hồ sơ, địa chỉ, ngân hàng và hỗ trợ |
|---|---|
| buyer, pending-kyc | Xuất báo cáo khách tìm nguồn |
| participant, demo-participant-1, demo-participant-2 | Xuất báo cáo Mua hộ |
| retailer | Tạo điểm bán, xuất báo cáo Bán giùm |
| supplier | Tạo sản phẩm, xuất báo cáo NCC |
| sales, vn-lead | Xuất và tải tệp báo cáo Sales |
| cn-sourcing, cn-lead | Gửi và phản hồi phiếu hỗ trợ trên giao diện Trung |
| inspector | Gửi và phản hồi phiếu hỗ trợ trong khu vực nhân viên |
| multi | Chuyển lần lượt sang participant, retailer, supplier, buyer. Tải lại để kiểm tra vai trò, gửi và trả lời hỗ trợ, xuất báo cáo từng vai trò, tạo điểm bán và sản phẩm |

Hồ sơ doanh nghiệp mẫu cần mã số thuế và số đăng ký kinh doanh. Bài thử điền dữ liệu tổng hợp khi thiếu. Kiểm tra cả lỗi bỏ trống số đăng ký trên multi. Tài khoản ngân hàng thử dùng tên trùng hồ sơ, bỏ chọn mặc định. Tạo địa chỉ và kiểm tra lại sau khi tải trang. Không gửi thông tin ngân hàng thật.

## Cách chạy lại

1. Chuẩn bị môi trường Docker riêng theo [K9.2](k9-2-sourcing-e2e.md) với MySQL k92-db/k92, Redis, Mailpit và kho tệp thử. Seed dev mới tạo liên kết NCC độc lập cho multi khi chưa có liên kết. DB thử có từ trước cần chuẩn bị liên kết này. Không dùng seed dev trên production.
2. Chạy API tại api:3000, worker riêng, web preview tại 127.0.0.1:5192 và Playwright server cùng mạng với web. Bật RUN_ROLE_WRITES=1 trong tiến trình chạy test, giữ cấu hình DB thử và MAIL_HOST=k92-mail. Tắt trace để tránh lưu dữ liệu xác thực.
3. Chạy trong container từ gốc repo.

```sh
RUN_ROLE_WRITES=1 pnpm exec playwright test e2e/role-writes.spec.ts --trace off
RUN_ROLE_WRITES=1 pnpm exec playwright test e2e/t6-core-flows.spec.ts e2e/t7-mobile-360px.spec.ts --trace off
```

## Giới hạn

T6 kết hợp API và trình duyệt. T7 chuyên kiểm tra giao diện di động. K9.2 dùng nhân sự thử riêng để kiểm tra phân công, chuyển phiếu và báo giá. Các ca tích hợp MySQL kiểm tra nghiệp vụ phía máy chủ, không tương đương với bấm từng nút trên hai kích thước. Không suy ra mọi tổ hợp trạng thái, quyền và thao tác đã được kiểm thử. Việc liên kết multi trong seed dev không thay đổi dữ liệu hay quyền trên production.

## Kết quả ngày 27/12/2026

- [x] Playwright 44/44 lượt gồm 26 lượt theo tài khoản, 16 lượt T6/T7 và 2 lượt K9.2.
- [x] Web 34/34 ca. Lint và kiểm tra kiểu API, web đạt.
- [x] MySQL 221/221 ca trong 41 bộ tích hợp sau khi chạy lại 4 bộ với Mailpit và Redis thử tách riêng, tăng thời gian chờ. Bao gồm Deal Room, thanh toán thủ công, Mua hộ, POS, đối soát, kiểm hàng, hỗ trợ và điều phối VN–TQ.
