# K4.4 · Tra kho nhà cung cấp từ phiếu Trung Quốc

Mở **Công cụ → Kho NCC** ngay trên phiếu. Danh sách dùng chung kho hiện có, gồm cả hồ sơ chưa liên kết và đã liên kết tài khoản TTH. Tìm theo tên Việt hoặc Trung, thành phố, mã doanh nghiệp, mã sản phẩm hoặc model trong thông số. Chọn tên để xem hồ sơ. **Quay lại kết quả** giữ từ khóa, bộ lọc và trang trong phiên làm việc trên phiếu. Tải lại trang sẽ đặt lại tìm kiếm.

| Mục | Nội dung |
| --- | --- |
| Tổng quan | Tình trạng xác minh, mã pháp lý, địa bàn, năm thành lập, quy mô và liên hệ theo quyền |
| Hồ sơ & hình ảnh | Giấy phép, danh thiếp, chứng nhận, logo, ảnh bìa và ảnh xưởng đã duyệt |
| Sản phẩm & video | Mã và thông số sản phẩm, ảnh, video và tệp gắn với từng báo giá. Chỉ mở liên kết video ngoài khi người dùng bấm |
| Lịch sử & đánh giá | Giá CNY theo ngày, lượng và MOQ, ghi chú đánh giá nội bộ nếu có, trạng thái đơn và mẫu. Không tạo điểm đánh giá giả |

## API và quyền

Các đường dẫn dưới đây dùng tiền tố `/api/v1/staff/sourcing-warehouse/suppliers`. Chỉ nhân sự có quyền kho được tra cứu.

- `GET ?q=…&account=linked|external&page=1&limit=8` mở rộng tìm kiếm. Bỏ account để xem cả hai nhóm.
- `GET /:supplierId?page=1&limit=10` bổ sung assessment, library, thông số và tệp theo từng báo giá. Dữ liệu gian hàng lấy từ bản đã duyệt và công khai, sản phẩm lấy từ các tin đã duyệt đang hiển thị và đã xuất bản.
- `GET /:supplierId/cooperation` bổ sung mã mẫu, thời điểm yêu cầu và trạng thái theo đơn, không kèm danh tính khách.
- `GET /:supplierId/media/:fileId` kiểm tra quan hệ tệp với NCC, trạng thái sẵn sàng và kết quả quét sạch trước khi cấp URL đọc bản gốc có hạn 300 giây. Tệp báo giá riêng phải thuộc người ghi báo giá. Thu hồi quyền chặn cấp URL mới. URL đã cấp có thể dùng tới khi hết hạn.
- Giấy phép và danh thiếp dùng quyền liên hệ hiện có. Giá yêu cầu quyền giá vốn. Thư viện, tệp báo giá và ghi chú tự do yêu cầu cả hai quyền vì nội dung có thể chứa cả liên hệ và giá.

K4.4 chỉ tra cứu. Việc chuyển dữ liệu sang thẻ phương án mới và lưu thẻ nháp thuộc K4.6. Không thay đổi schema hoặc cấu hình triển khai.

## Kiểm thử ngày 26/12/2026

- Jest đạt 41/41 ca trong 15 bộ trên MySQL Docker riêng `cvc_k44`. Ca `k44-warehouse.integration.spec.ts` kiểm tra tìm theo thành phố và SKU, giữ lịch sử khi liên kết, từ chối khách mua, chặn cấp lại URL khi ngừng công khai, che giá và liên hệ sau khi thu hồi quyền.
- Vitest đạt 27/27 ca trong 5 bộ. Hai trường hợp K4.4 kiểm tra phân quyền, bốn tab, thông số, mẫu, bộ lọc và quay lại trang 2.
- Chromium đạt 2/2 luồng trong `e2e/k01-sourcing-baseline.spec.ts` trên stack QA riêng. Tìm NCC vừa báo giá, chuyển bốn tab, kiểm tra tràn ngang và quay lại từ khóa trên màn hình 1440 và 360 px. Lần đầu quá thời gian chờ lưu phiếu VN và tải nút đổi ngôn ngữ ở hai bộ khác nhau. Chạy lại tuần tự đạt, giữ nguyên điều kiện kiểm thử.
- Không dùng dữ liệu production hoặc mở video ngoài. Bài kiểm tra API xác nhận cấp quyền đọc tệp bằng bản ghi thử, chưa kiểm tra phát video thật từ bên thứ ba.
