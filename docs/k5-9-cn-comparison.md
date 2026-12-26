# K5.9 · So sánh và xem trước nội bộ

## Đối chiếu phương án

Trong phiếu đã nhận, chọn **So sánh phương án** ở bảng tiến độ. Mỗi cột là một phương án theo thứ tự nhập. Mỗi dòng thông số có giá trị yêu cầu để đối chiếu và đánh dấu các ô khác yêu cầu. Bấm ô để trở về đúng trường của NCC, kể cả dòng thông số động, số lượng dùng để tính tổng tiền và nhận xét riêng. Việc xem, đổi mốc hoặc đóng bảng giữ nguyên dữ liệu chưa lưu.

Mốc ban đầu là phương án đầu tiên. Đổi mốc chỉ tính lại chênh lệch, không đổi thứ tự, không chọn người bán và không gửi báo giá. Chênh lệch bằng giá trị cột đang xem trừ giá trị tại mốc. Đơn giá cần cùng đơn vị. Tổng tiền cần cùng đơn vị và cùng số lượng. Khi thiếu căn cứ so sánh, bảng hiện dấu gạch ngang. Giá và chênh lệch dùng Decimal và hàm hiển thị tiền chung.

| Ví dụ | Đơn giá | Lượng | Tổng tiền hàng | Chênh tổng so với A |
| --- | ---: | ---: | ---: | ---: |
| A | 4,80 CNY | 10.000 cái | 48.000 CNY | 0 CNY |
| B | 4,50 CNY | 10.000 cái | 45.000 CNY | −3.000 CNY |
| C | 4,50 CNY | 5.000 cái | 22.500 CNY | — |

Đọc thêm MOQ, thuế, nơi giao, điều kiện giao, ngày sản xuất, hiệu lực, thanh toán, khả năng đáp ứng, ưu điểm và hạn chế trước khi quyết định. Tổng tiền hàng không tự cộng thuế hay phí vận chuyển.

## Xem trước và in

Chọn **Xem trước bàn giao** để xem các thẻ hiện có, kể cả thẻ chưa hoàn tất. Kênh đã tìm và ghi chú bàn giao chung nằm đầu bản xem trước. Từng thẻ có nguồn riêng, thông số, giá, điều kiện, nhận xét, số xác nhận và tên tệp hồ sơ, sản phẩm, báo giá gốc. Bấm mục thiếu để sửa. Nút **In bản nội bộ** mở hộp thoại in của trình duyệt. Bản in tách các phương án sang trang mới và ẩn các phần khác của màn hình.

Chỉ hiển thị trong không gian nhân viên TQ có quyền sửa, khi nháp không bị khóa. Bản in có dữ liệu nội bộ, gồm giá và đầu mối liên hệ. Không chia sẻ bản in với khách hoặc NCC. Không tải lại tệp, không đưa mã lưu trữ hoặc URL tải tệp vào bản in. Không thay đổi API, schema, dữ liệu công bố hay tạo lượt gửi. Chọn và gửi từng đợt thuộc K5.10.

## Kiểm thử trong Docker

- DB MySQL 8.4 riêng `k59` áp dụng đủ 80 migration hiện có.
- Playwright Chromium chạy riêng với thành phần so sánh và xem trước trong hộp thoại thật. Kiểm tra bảng cuộn ngang ở 360 px, không tràn hộp thoại. Chuyển sang chế độ in, kiểm tra hai NCC, kênh, tên tệp, ghi chú, ẩn nội dung ngoài báo cáo và tạo PDF A4 thành công. Đây là kiểm tra thành phần, chưa chạy E2E xuyên suốt các vai trò.
- Jest đạt 96/96 ca trong 27 bộ API và nghiệp vụ, gồm lưu nháp, quyền truy cập, xác nhận và bàn giao.
- Vitest đạt 51/51 ca trong 10 bộ. Kiểm tra số tiền lớn với 4 chữ số thập phân, đổi mốc, khác đơn vị hoặc số lượng, thông số 3500 K và 4000 K, trở về ô giá không mất dữ liệu, nút nội bộ trước khi nhận phiếu, ẩn mã tệp và lệnh in.
- Đạt build shared, typecheck API và web, ESLint, Prettier trên các tệp mã thay đổi và commitlint.
