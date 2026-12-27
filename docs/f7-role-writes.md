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

## F7 · Ghi dữ liệu qua giao diện ngày 28/12/2026

Các bài bên dưới chạy trên máy tính 1440 × 900 và Chromium mô phỏng điện thoại cảm ứng 360 × 800. Mỗi lượt sử dụng phiên dev riêng, dữ liệu tổng hợp, không chuyển tiền thật. Các ca này bổ sung cho role-writes, không thay thế kiểm thử API.

| Nhóm | Thao tác bằng Playwright |
|---|---|
| 13 tài khoản và 4 vai trò của multi | Đổi kênh email, tải lại xác minh và khôi phục. Multi chuyển vai trò trên giao diện. |
| buyer, pending-kyc, multi/buyer | Nộp hồ sơ hỗ trợ vốn, gửi RFQ. Pending-kyc gửi 3 ảnh giả lập. |
| sales, vn-lead | Nhận RFQ, thêm nhật ký liên hệ, tạo liên hệ CRM và ghi hoạt động. |
| cn-sourcing, cn-lead | Thêm nhật ký liên hệ trong hồ sơ NCC. |
| VN → TQ | Tạo RFQ ngành đèn có thông số, nhận phiếu, xác nhận 5 mục, gửi CN01, nhận nhiệm vụ và lưu nháp sản phẩm. Desktop dùng Sales và nhân viên TQ, mobile dùng hai trưởng nhóm. |
| supplier, multi/supplier | Sửa tên hồ sơ, kiểm tra và khôi phục. |
| buyer và supplier | Nhắn tin trong phòng có sẵn. Tạo RFQ và báo giá mới, chọn báo giá, đề nghị và chấp nhận giá, lưu và khóa điều khoản từ hai phía. |
| participant, demo-participant-1, demo-participant-2, multi/participant | Tính số lượng nguyên, giữ chỗ, mở hồ sơ ký, gửi PDF, khởi tạo thanh toán và nộp ảnh minh chứng. |
| retailer, multi/retailer | Đăng ký nhận bán, mở hồ sơ ký và tải PDF. |
| retailer | Bán theo SKU, nhập tay, xem trước và ghi CSV. Đảo một giao dịch, tạo hóa đơn khác rồi chọn đúng hóa đơn, SKU và đính kèm ảnh để gửi yêu cầu trả hàng. |
| inspector | Mở phiên kiểm đếm ST01, tải ảnh và ghi số lượng. |
| Ba tài khoản Mua hộ, retailer, multi/participant | Tạo, kiểm tra và hủy yêu cầu rút tiền thử của chính tài khoản. |

### Chuẩn bị và chạy lại

Dùng bộ Docker K9.2 nêu trên, seed dev với ST01 có tồn CVC-004, đơn CVC-ORD-2026-001 đang giao, mẫu hợp đồng đã duyệt và tài khoản nhận tiền thử. Kho tệp riêng cho phép PUT từ origin preview. Chuẩn bị số dư thử qua WalletService.credit như fixture của withdrawals.integration.spec.ts với mã test_deposit riêng, tài khoản ngân hàng hợp lệ và không có yêu cầu rút đang mở. Không chỉnh số dư trực tiếp. Đảm bảo tài khoản multi có hồ sơ NCC riêng.

Trong container chạy lần lượt hai project desktop-chromium và mobile-360px bằng lệnh dưới đây, thay tên project ở lượt sau. Giữ một worker khi dùng chung tài khoản. Các bài thử ghi thêm dữ liệu vào DB dev.

```sh
RUN_ROLE_WRITES=1 pnpm exec playwright test e2e/business-writes.spec.ts e2e/trade-writes.spec.ts e2e/handoff-writes.spec.ts e2e/returns-writes.spec.ts --project=desktop-chromium --workers=1 --trace off
```

### Giới hạn

Đăng nhập dùng helper tạo phiên dev. API phục vụ tra cứu dữ liệu và thao tác của Admin ngoài 13 tài khoản gồm tạo lô, duyệt đăng ký nhận bán, mời NCC và xác nhận các bên ký hợp đồng Mua hộ. Màn hình duyệt chi, thanh toán cuối, nhận hàng, khiếu nại, hoàn sau 45 ngày, chốt đối soát, phân bổ và điều chuyển kho chưa được xác minh trọn vòng bằng các bài UI này. Bộ thử không chứng minh mọi quyền hay mọi trạng thái đã được bao phủ.

### Ảnh mẫu trong Deal Room

Khách yêu cầu mẫu sau khi khóa điều khoản. NCC gửi PNG bằng mục đích riêng `sample_photo` qua `POST /files/presign`, xác nhận tải lên rồi gắn `fileObjectId` của mình vào mẫu. API trả `photoFileObjectId`. Khách bấm xem qua `GET /files/:id/download`, kiểm tra nội dung PNG và hạn liên kết 300 giây. NCC nhập vận đơn, khách nhận và duyệt mẫu. Kiểm tra bổ sung qua API cho chủ ảnh, Sales và khách khác. Tệp thuộc tài khoản khác trả 404 khi không có quyền. Sau khi khởi động lại API thử, kiểm tra CORS của kho riêng cho origin preview 5192 trước khi chạy.
