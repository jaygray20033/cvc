# K5.8 · Tiến độ và điều hướng lỗi từng phương án

Mỗi thẻ có bốn phần. Một phần chỉ được cộng 25 điểm khi không còn trường thiếu hoặc sai. Ví dụ, thẻ có A và B hợp lệ, C thiếu thời điểm trả phần còn lại và D mới đánh dấu 3/6 đạt 50%. Bổ sung thời điểm thanh toán đưa thẻ lên 75%. Chỉ khi đủ sáu xác nhận mới đạt 100%.

| Phần | Kiểm tra khi nhập và khi đọc lại nháp |
| --- | --- |
| A | Hồ sơ, định danh, liên hệ, năm thành lập và kênh tìm hợp lệ. Trùng tên chỉ cảnh báo. Trùng mã chưa liên kết chặn A. |
| B | Tên và ảnh sản phẩm, liên kết, từng thông số hoặc mô tả bản vẽ, giải thích và phương án thay thế khi khác, xác nhận lại với NCC. |
| C | Giá, số lượng, MOQ, từng bậc, thuế, hiệu lực, giao hàng, điều kiện thanh toán, mẫu, đóng gói và chứng từ. |
| D | Đủ sáu dấu xác nhận riêng. Khi có bản sửa yêu cầu, B và D cần được rà lại theo phiên bản hiện tại. |

Tại bảng tiến độ hoặc bản xem trước, bấm mục thiếu để về đúng trường trên đúng thẻ. Dòng thông số dùng tên trên phiếu. Bậc giá hiển thị số dòng và ô cần sửa. Với ô xác nhận chưa được phép đánh dấu, màn hình đưa đến nhãn của ô đó.

## API nội bộ

Web và API cùng dùng `cnProgress` trong `packages/shared`. Khi lưu nháp qua `PATCH :taskId/progress` hoặc mở lại qua `GET :taskId`, phản hồi có `task.draft.progress` nếu người dùng được xem nháp. Mỗi phần tử gồm `uid`, `percent`, `missing` theo A–D và `ready`. Máy chủ tính lại từ dữ liệu thẻ, thông số hiện hành, kênh và kết quả đối chiếu kho. Không lưu phần trăm vào DB. API từ chối trường điểm tự khai trong thẻ.

Theo Q8, khi còn yêu cầu bổ sung chung chưa trả lời hoặc chưa cập nhật thì các thẻ vẫn hiển thị điểm nhập liệu nhưng chưa đủ điều kiện bàn giao. Lỗi riêng trên thẻ 50% không làm mất điều kiện của thẻ 100%. Chọn tập gửi, duy trì các thẻ chưa gửi sau khi bàn giao và gửi nhiều đợt thuộc K5.10. Luồng gửi hiện tại vẫn kiểm tra toàn bộ phương án trong lượt gửi.

## Kiểm thử

- MySQL 8.4 riêng `k58` chạy trong Docker, áp dụng 80 migration hiện có. K5.8 không thay đổi schema.
- Jest đạt 96/96 ca trong 27 bộ. Test tích hợp từ chối điểm do client tự khai, lưu và đọc lại hai thẻ 100% và 50%, sửa lên 100% và kiểm tra khóa bàn giao khi có yêu cầu bổ sung chung.
- Vitest đạt 48/48 ca trong 9 bộ. Kiểm tra D từ 0 đến 5 dấu, lỗi bậc giá, thông số, thanh toán, mẫu và đóng gói. Thử bấm lỗi thời điểm trả phần còn lại và dấu giá của thẻ thứ hai trong luồng ba NCC.
- Lần đầu bài ba NCC vượt 480 giây. Sau khi giới hạn việc tra nhãn trong từng thẻ, bài này đạt trong khoảng 81 giây với cùng giới hạn. Chưa chạy Playwright.
- Đạt build shared, typecheck API và web, ESLint và Prettier trên các tệp TypeScript thay đổi, commitlint.
