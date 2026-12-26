# K5.7 · Sáu xác nhận thủ công trên từng phương án

Đội TQ đánh dấu từng mục ở phần D. Khi lưu nháp, có thể để trống hoặc chỉ đánh dấu một phần. Khi gửi kết quả, mỗi phương án phải đủ sáu mục khác nhau. Sau khi sửa dữ liệu, nhập lại giá trị cũ vẫn phải xác nhận lại. Thẻ của NCC khác giữ nguyên.

| Mục kiểm tra | Thay đổi làm mất dấu |
| --- | --- |
| Đã liên hệ | Người liên hệ, số điện thoại, WeChat hoặc danh thiếp |
| Pháp lý | Tên pháp lý TQ, mã doanh nghiệp, loại hình, địa chỉ, hồ sơ pháp lý hoặc liên kết doanh nghiệp |
| Giá và MOQ | Đơn giá, bậc giá, MOQ, lượng, đơn vị hoặc thuế |
| Thông số | Sản phẩm, model hoặc đối chiếu thông số. Xác nhận lại B trước khi đánh dấu mục này ở D |
| Năng lực cung ứng | Số lượng báo giá |
| Điều kiện sơ bộ | Thời gian sản xuất, giao hàng, thanh toán, mẫu, đóng gói, chứng từ, bảo hành, hiệu lực hoặc tệp báo giá |

Phần D chỉ đóng góp 25 điểm phần trăm khi đủ 6/6. Thay đổi lượng làm mất cả dấu giá và năng lực. Xác nhận pháp lý ở D không tự nâng trạng thái xác minh doanh nghiệp trong kho.

## Dữ liệu và phân quyền

- Trường `manualReview.checked` chứa các mã `contact`, `legal`, `price`, `specs`, `capacity` và `terms`. API gửi kết quả từ chối mã lạ, thiếu hoặc trùng. Khác nhận xét hay thứ tự đánh dấu không tạo thành báo giá khác.
- Bốn ô tùy chọn `strengths`, `limitations`, `cautions` và `comment` giới hạn 2.000 ký tự mỗi ô. Ghi chú chung vẫn dùng `cnResultNotes`. Nhân viên TQ xem lại trên báo giá đã gửi, đội VN xem khi chọn phương án. Không đưa nhận xét nội bộ vào nội dung công bố cho khách. Trong kho cần đủ quyền xem liên hệ và giá.
- Migration `20261227021000_k57_cn_verification` thêm cột JSON cho phép NULL vào `warehouse_quote_histories`. Nháp cũ mở được và cần đánh dấu trước khi gửi. Không tự điền xác nhận cho lịch sử cũ.

## Kiểm thử trong Docker

MySQL 8.4 riêng `k57` đã áp dụng đủ 80 migration. Kiểm thử tích hợp gửi hai phương án cùng nhà máy, chặn thiếu hoặc trùng dấu, kiểm tra không ghi dở dang, đọc lại nhận xét riêng và ghi chú chung, kiểm tra quyền truy cập của khách và đội VN.

- Jest đạt 95/95 ca trong 26 bộ, gồm kiểm tra nghiệp vụ, lưu nháp và tích hợp API.
- Vitest đạt 39/39 ca trong 8 bộ. Trên ba thẻ đã đủ 6/6, sửa giá thẻ thứ hai làm tiến độ thẻ đó giảm từ 100% xuống 75%. Hai thẻ còn lại vẫn đạt 100%. Đánh dấu lại giá đưa thẻ thứ hai về 100%.
- Lượt chạy đầu của bài ba thẻ vượt 480 giây. Lượt cuối đạt trong khoảng 390 giây với cùng giới hạn. Chưa chạy Playwright.
- Đạt build shared, typecheck API và web, ESLint và Prettier trên các tệp TypeScript thay đổi, Prisma validate và commitlint.
