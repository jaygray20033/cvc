# F8 · Kiểm thử thao tác tài chính

Chạy trong Docker với API nội bộ http://api:3000, web http://127.0.0.1:5192, DB k92-db/k92, Mailpit k92-mail và kho tệp thử. Cần tài khoản mẫu, cửa hàng ST01, hàng POS, số dư thử và worker quét tệp. Không dùng dữ liệu hay dịch vụ thanh toán thật.

```sh
RUN_ROLE_WRITES=1 K92_MOBILE=1 E2E_PHASE_H_FIXTURES=1 pnpm exec playwright test e2e/finance-writes.spec.ts --workers=1 --trace off
```

Chạy cả tệp theo thứ tự để có chứng từ đã dùng cho ca kiểm tra trùng. Mỗi lượt tạo thêm bản ghi QA. Không chạy trên production. Playwright dùng phiên đăng nhập qua API và thao tác trên giao diện Chromium desktop 1440 px và mobile 360 px.

- Rút tiền, duyệt, tải ảnh, đánh dấu chuyển và xác nhận đã nhận.
- Lệnh chi NCC 50 triệu tạo qua API trên đơn thử. Hai người duyệt qua web, ghi chứng từ và NCC xác nhận. Khóa tài khoản duyệt thứ hai sau ca thử.
- Hàng nhận 44 ngày chưa được hoàn. Hàng nhận 46 ngày trả 2 sản phẩm, giá trị 200.000 đồng, cộng 6.000 đồng, trừ phí gửi trả 6.000 đồng. Kiểm hàng, duyệt, chi, kiểm tra tồn và sổ.
- Khiếu nại trên đơn nhận hàng dựng sẵn. Thử giao bù, hoàn trực tiếp, gửi trả rồi hoàn. Xác nhận bên mua và đóng từng phiếu.
- Bán POS, tạo kỳ đối soát, cửa hàng xác nhận, duyệt và thu tiền. Kiểm tra dư nợ và cân bằng sổ.

## API hoàn khiếu nại

POST /api/v1/admin/claims/:id/execute-refund cần Idempotency-Key, paymentRef (3–64 ký tự), fileObjectId của ảnh payout_proof riêng tư do người thực hiện tải, READY và CLEAN. Chấp nhận JPEG, PNG, WebP. method mặc định và chỉ nhận BANK_TRANSFER. Ghi lệnh chi, chứng từ, hoàn tiền và sổ trong cùng giao dịch. Kiểm tra qua API rằng thiếu ảnh, hoàn qua ví, trùng ảnh hoặc mã đều bị từ chối trước khi hoàn hợp lệ.
