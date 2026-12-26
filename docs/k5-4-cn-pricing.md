# K5.4 · Giá, MOQ và bậc số lượng

## Nhập báo giá trên thẻ nhà cung cấp

Nhập đơn giá CNY thực tế, số lượng báo, MOQ và đơn vị. Chọn đã gồm thuế hoặc chưa gồm thuế và ngày hết hiệu lực. Ngày cuối vẫn có hiệu lực theo giờ Trung Quốc (Asia/Shanghai). Có thể lưu nháp khi chưa nhập đủ. Các thẻ cũ cần bổ sung dữ liệu còn thiếu trước khi gửi.

Tổng tiền hàng bằng đơn giá đang nhập nhân với số lượng. Web nhận cả dấu phẩy và dấu chấm thập phân, tính bằng Decimal và hiển thị theo ngôn ngữ đang dùng. Tổng không tự cộng thuế hay vận chuyển. Thao tác này không ghi sổ hoặc tạo thanh toán.

Có thể bỏ trống bảng bậc giá. Nếu sử dụng, nhập tối đa 10 bậc theo thứ tự tăng dần của số lượng. Hai đầu mỗi khoảng đều tính vào bậc. Chỉ bậc cuối có thể bỏ trống mức tối đa. Các khoảng không được chồng lên nhau và phải có một bậc chứa số lượng đang báo. Nếu sai giá, sửa thủ công hoặc chọn **Áp dụng giá bậc** trên đúng thẻ. Thay đổi lượng không tự thay giá.

## API nội bộ

- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` nhận `taxIncluded: null` cho thẻ chưa chọn thuế.
- `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` yêu cầu mỗi phương án có `quantity` và `moq` nguyên từ 1 đến 100.000.000, lượng báo ít nhất bằng MOQ, `unit` từ 1 đến 32 ký tự, `taxIncluded` kiểu boolean, `validUntil` dạng YYYY-MM-DD còn hạn. `unitPriceCny` là chuỗi thập phân dương, tối đa 14 chữ số phần nguyên và 4 chữ số phần lẻ, dùng dấu chấm.
- `tieredPrices` gồm `minQty`, `maxQty` và `unitPriceCny`. Mốc lượng cùng giới hạn với lượng báo. Bậc mở được bỏ `maxQty` hoặc gửi null. Hệ thống so giá chính xác đến 4 chữ số thập phân, coi 4.5 và 4.5000 bằng nhau.
- Nếu một phương án vi phạm, API trả 400 trước khi ghi dữ liệu của lượt gửi. Dùng lại các cột lịch sử hiện tại, không cần migration.

## Đối chứng AT07

Với 10.000 sản phẩm, nhập 4,80 CNY cho tổng 48.000 CNY. Khi bậc tương ứng là 4,50 CNY, giao diện giữ giá ban đầu và cảnh báo. Sau khi áp dụng bậc, tổng thành 45.000 CNY. Kiểm tra cả trường hợp lượng dưới MOQ, bậc chồng, bậc mở ở giữa, khoảng trống tại lượng báo, ngày hết hạn và giới hạn 10 bậc.

## Kết quả kiểm thử ngày 27/12/2026

- Docker dùng MySQL 8.4 riêng (k54, đủ 77 migration), Redis và Mailpit riêng. Không chạy trên DB vận hành.
- Jest đạt 50/50 ca trong 19 bộ với RUN_DB_TESTS=1. Bộ tích hợp K5.4 kiểm tra 9 lần gửi sai đều trả 400, lịch sử vẫn rỗng. Lượt hợp lệ lưu đúng giá, lượng, MOQ, thuế và bảng bậc. Các bộ liên quan kiểm tra cả nháp, liên kết kho, sản phẩm và bàn giao.
- Vitest đạt 15/15 ca trong 5 bộ. Luồng ba NCC kiểm tra 48.000 → 45.000 CNY, giữ nguyên giá của thẻ khác và gửi đúng dữ liệu. Kiểm tra thêm độ chính xác ở giới hạn DECIMAL(18,4).
- Đã build image web dev, build shared, typecheck API và web, chạy ESLint và Prettier trên các tệp TypeScript thay đổi. Đã cập nhật dữ liệu đầu vào cho Playwright, chưa chạy lại E2E trình duyệt.
