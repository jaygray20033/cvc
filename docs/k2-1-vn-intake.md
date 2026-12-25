# K2.1 · Trang tiếp nhận phiếu của Sales Việt Nam

Đối chiếu mẫu Sales VN V3.1, mục VN 1–3 và [bố cục đã chốt](k0-3-layout.md).

## Thao tác

- Mở phiếu từ hàng đợi tiếp nhận. Phần đầu cho biết mã, tên hàng, trạng thái, người phụ trách và SLA. Phiếu mới vẫn cần nhận xử lý trước khi sửa.
- Tab **Phiếu yêu cầu** ghép từng nhóm sản phẩm, nhu cầu, thông số và tệp với phần xử lý tương ứng. Từ 1024 px hiển thị hai cột. Ở khung hẹp, thông tin gốc đứng ngay trên phần xử lý của từng nhóm. Dữ liệu khách gửi vẫn chỉ đọc. Các quyết định chia sẻ tệp thuộc về lần gửi.
- Tab **Trao đổi nội bộ** hiển thị lịch sử hỏi đáp VN và TQ theo thời gian. Số trên tab là tổng tin hiện có của phiếu, gồm câu hỏi và câu trả lời. K3.1 sẽ triển khai hội thoại đầy đủ và điều hướng tới từng tin.
- Tab **Phương án NCC** mở sẵn khi Sales nhận kết quả TQ và có quyền xử lý. Giữ bản nhập khi chuyển tab trong cùng một phiếu. Khi đổi phiếu, khởi tạo lại trạng thái.
- Nút **Nhật ký** trên thanh cố định mở lịch sử liên hệ khách từ cả ba tab. Ghi liên hệ tại tab Phiếu yêu cầu. Giữ điều kiện gửi hiện tại với bốn mục xác nhận cho tới K2.6. Lưu và hủy theo từng nhóm thuộc K2.2.

## API

Bỏ truy vấn gợi ý kho và trường `warehouseSuggestions` trong phản hồi chi tiết tiếp nhận VN, kể cả phản hồi của thao tác trả về chi tiết. Màn hình Kho dữ liệu và API phương án NCC giữ nguyên phân quyền. Triển khai web cùng API vì web cũ đọc trường đã bỏ. Không có migration mới.

## Đối chứng

- API dùng MySQL tạm `cvc_k21`. Chạy các bộ h5-2, h5-4, k13-commands, k15-sla, vn-cn-workflow và j55-review, gồm kiểm tra không trả gợi ý giá vốn.
- Vitest `phase-h5-2-vn-intake` kiểm tra chuyển tab giữ nội dung, bộ đếm, trạng thái trống và đường vào phương án từ thông báo.
- [Playwright](../e2e/k01-sourcing-baseline.spec.ts) trên Docker QA `cvc_j22` dùng Chromium, Mailpit và kho tệp cục bộ, không gọi dịch vụ dịch thật. Kiểm tra phiếu hai ảnh, tạm dừng và tiếp tục, đối chiếu nhóm, nhật ký, vị trí ô ghi chú so với thanh thao tác, hỏi đáp hai đội, ba báo giá và gửi hai phương án cho khách. Đo ở 1440×960, 768×960 và 360×800. Đây là kích thước trình duyệt mô phỏng, chưa thử bàn phím ảo trên máy thật.
