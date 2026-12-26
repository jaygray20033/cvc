# K4.6 · Thẻ phương án và bản nháp của đội Trung Quốc

## Thao tác

- Tạo mới hoặc chọn từ kho. Nếu còn thẻ trống, hệ thống dùng lại thẻ đó. Nếu đã chọn cùng NCC và sản phẩm, hệ thống chuyển tới thẻ tương ứng. Có thể tạo thẻ khác cho model khác của cùng pháp nhân.
- Chọn sản phẩm trong kho chỉ lấy hồ sơ NCC và tên sản phẩm. Ví dụ với Boda BD-5E, giá 4,60 CNY chỉ dùng tham khảo. Người làm phiếu nhập model và báo giá mới.
- Chọn thẻ để chuyển tới phương án, dùng nút đến phần C để nhập đơn giá. Chuyển thẻ giữ các giá trị đang nhập. Hộp xác nhận bỏ thẻ hiện tên, sản phẩm, model và đơn giá. Hủy giữ nguyên. Bỏ thẻ cuối trên phiếu thông thường tạo một thẻ trống. Phiếu hỏi lại giá vẫn giới hạn trong danh sách NCC được giao và giữ tối thiểu một NCC.
- **Bấm lưu nháp trước khi rời trang**, kể cả sau khi bỏ thẻ. Khi mở lại, hệ thống khôi phục lần lưu thành công gần nhất, gồm thẻ đang chọn, ghi chú, kênh, tệp và dữ liệu chưa nhập đủ. Lưu nháp không gửi báo giá về VN và không sửa hay xóa hồ sơ kho.

## API và dữ liệu

Migration bổ sung `20261226140000_k46_cn_drafts` tạo bảng riêng với khóa ghép theo nhiệm vụ và người dùng. Áp dụng migration trước khi chạy API mới. Không cần chuyển dữ liệu cũ.

- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` nhận thêm `draft` gồm `active` và `cards`. Gửi cùng phiên bản phiếu, kênh và ghi chú. Giới hạn 1–10 thẻ, tối đa 10 bậc giá mỗi thẻ. Mã thẻ phải duy nhất và thẻ đang chọn phải tồn tại. Lưu trong cùng giao dịch với cập nhật tiến độ. Phiên bản cũ trả 409. Lời gọi cũ không gửi draft vẫn cập nhật tiến độ.
- Chỉ tham chiếu tệp riêng của người lưu, đã quét sạch, đúng loại và kích thước. Không sao chép nội dung tệp. Hồ sơ có sẵn chỉ lưu mã liên kết và đọc lại theo quyền hiện tại.
- `GET /api/v1/staff/cn-sourcing/:taskId` trả `task.draft` của chính người đang có quyền sửa, không trả nháp khi nhiệm vụ hoàn tất. Kênh tìm nguồn vẫn cập nhật tiến độ chung. Thẻ và ghi chú nháp tách theo người. Khi mất quyền đọc trường nhạy cảm, `task.draftLocked` báo khóa để tránh lưu đè dữ liệu đã bị ẩn.

## Kiểm thử

- MySQL riêng `cvc_k46` trong Docker, 12 bộ Jest đạt 21/21 ca. Bao gồm hai phiên lưu đồng thời (một 200, một 409), sai chủ tệp, khác người hoặc phiếu, nhiều model cùng NCC, từ chối thẻ thứ 11, thu hồi quyền kho, bỏ thẻ không ảnh hưởng hồ sơ.
- Vitest đạt 28/28 ca trong 5 bộ k44-warehouse, phase-h5-3-cn-sourcing, phase-h5-2-vn-intake, k14-files và k31-thread. Kiểm tra giá Boda không bị sao chép, chuyển thẻ, dùng lại thẻ trống và hộp xác nhận.
- Playwright đạt 2/2 luồng Chromium khi chạy `e2e/k01-sourcing-baseline.spec.ts` với `RUN_K01=1` trên stack QA riêng cvc-qa25. Đặt chuyển tiếp loopback trong mạng trình duyệt từ 5212 đến web:5173 và từ 9212 đến seaweedfs:9000. Dùng đúng APP_URL http://127.0.0.1:5212 để trình duyệt tải ảnh theo CORS của kho QA. Dịch vụ ngoài tắt, thư dùng Mailpit.
- Kiểm tra lưu ở 360 px, đăng nhập lại bằng phiên độc lập, đối chiếu model BD-5E, tên sản phẩm, ảnh K46-led.png, giá mới 5,25 CNY, ghi chú, nhảy tới ô giá và bỏ thẻ cuối.
