# K6.2 · Giá bán và điều kiện gửi khách

## Thao tác

Sales phụ trách hoặc trưởng VN có quyền xem giá vốn mở phương án và chọn để nhập giá. Cột trái hiển thị báo giá TQ chỉ đọc, gồm giá vốn CNY và tổng vốn theo nhu cầu. Bên phải là giá bán, tỷ giá dự kiến, đơn giá và tổng VND, MOQ, thời gian sản xuất, Incoterms, giao hàng, thanh toán, bảo hành và ghi chú tư vấn.

Giá bán và tỷ giá không lấy mặc định từ giá vốn. Cần nhập đủ điều kiện, trừ ghi chú tư vấn có thể để trống. Xác nhận duyệt giá và điều kiện của từng phương án trước khi xem lại. Mỗi lần chỉnh sửa trong nhóm này đều bỏ dấu xác nhận. Các ô khác và dữ liệu bàn giao TQ được giữ nguyên. Việc xác nhận này chưa gửi thông báo cho khách.

## Tính giá theo Q2

- Dùng chuỗi thập phân và BigInt để tính, lưu giá bằng Decimal. Giá bán CNY có tối đa 4 số lẻ, tỷ giá VND/CNY tối đa 2 số lẻ. Cả hai phải dương. Đơn giá VND làm tròn nửa lên đến 2 số lẻ rồi mới nhân nhu cầu. Chặn kết quả bằng 0 hoặc vượt DECIMAL(18,2).
- Ví dụ 1,005 CNY với tỷ giá 1 và lượng 3 cho đơn giá 1,01 VND và tổng 3,03 VND. Với 10.000 sản phẩm giá 5 CNY và tỷ giá 3.980, tổng dự kiến là 199.000.000 VND.
- Dùng số lượng trên yêu cầu khách hàng. MOQ không vượt nhu cầu đã biết. Khi chưa xác định số lượng, chỉ hiển thị đơn giá và lưu tổng là null. Không thay thế số lượng bằng MOQ.
- Đây là ước tính trong đề xuất, không tạo giao dịch tiền.

## API và triển khai

POST `/api/v1/staff/vn-intake/:requestId/proposals` yêu cầu `reviewed: true`. Mỗi phần tử trong `options` vẫn có quoteId, priceCny, exchangeRate, notes, specs và mediaFileIds tùy chọn. Bổ sung bắt buộc đối tượng `terms` như ví dụ dưới đây.

```json
{
  "confirmed": true,
  "moq": 100,
  "leadTimeDays": 15,
  "incoterms": "FOB",
  "deliveryConditions": "Giao tại cảng",
  "paymentTerms": "Thanh toán khi nhận hàng",
  "warrantyTerms": "12 tháng"
}
```

Máy chủ kiểm tra quyền, giá trị, MOQ, thông tin riêng và tính lại giá. Lần gửi lưu giá, tỷ giá, nhu cầu, tổng và nội dung duyệt trong phiên bản công bố. API khách chỉ trả điều kiện đã công bố, không trả giá vốn hoặc tỷ giá nội bộ. Đã cập nhật OpenAPI và các kịch bản gọi API.

Chạy migration `20261227064500_k62_proposal_payment_terms` trước khi đưa bản API mới vào sử dụng. Cột paymentTerms cho phép null để giữ dữ liệu cũ. Cần triển khai web đồng bộ với API vì yêu cầu cũ thiếu terms sẽ bị từ chối.

## Kiểm thử Docker ngày 27/12/2026

- MySQL 8.4 riêng `k62` áp dụng 81 migration. Jest đạt 33/33 ca trong 12 bộ, sau đó chạy lại 7/7 ca trong 3 bộ gồm một ca mới cho trưởng VN. Tổng cộng 34 ca riêng biệt. [Kiểm thử K6.2](../apps/api/src/sourcing-ops/k62-pricing.integration.spec.ts) bao gồm quyền, lỗi dữ liệu, bảo mật, tính giá và kiểm tra bản gốc TQ.
- Vitest đạt 20/20 ca trong 6 bộ. [Kiểm thử biểu mẫu](../apps/web/src/test/k62-pricing.spec.tsx) bao gồm báo lỗi đúng ô, giữ dữ liệu, duyệt lại, tách tổng vốn, ẩn tổng khi chưa rõ lượng và hiển thị VND lẻ.
- Playwright chạy Chromium cho thành phần nhập giá ở 360 và 1280 px. Kiểm tra không tràn ngang, tổng vốn 45.000 CNY chỉ ở cột nội bộ, tổng dự kiến 199.000.000 VND và bỏ duyệt khi thay đổi bảo hành. Chưa chạy E2E toàn luồng. AT10 còn các bước duyệt tài liệu và gửi từng đợt ở các nhiệm vụ sau.
- ESLint, Prettier, kiểm tra kiểu API và web, build shared, Prisma validate và commitlint đều đạt.
