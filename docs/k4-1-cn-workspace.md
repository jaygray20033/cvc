# K4.1 · Không gian nhập phương án của đội Trung Quốc

## Thao tác

1. Nhận phiếu theo quyền hiện có. Đọc mã, đội, SLA, tên sản phẩm, số lượng, thông số, tệp và giá mục tiêu ở đầu trang. Mở **Phiếu khách** để xem chi tiết đã lọc theo quyền TQ. Đóng hộp thoại để trở về vị trí đang làm.
2. Nhập phương án ngay ở giữa trang. Có thể mở cụm sản xuất, kênh tìm nguồn, kho dữ liệu, mẫu hỏi xưởng hoặc Hỏi VN theo nhu cầu. Đóng từng công cụ vẫn giữ dữ liệu đang nhập trong trang.
3. Đối chiếu các phương án ở cột phải. Chọn mục còn thiếu để đến nhóm nhập tương ứng. Trên điện thoại 360 px, mở **Công cụ** để chọn một trong năm mục. **Hỏi VN** và tiến độ thẻ đang nhập nằm ngay trên thanh thu gọn.
4. Dùng nút lưu kênh và ghi chú, xem trước hoặc gửi ở cuối trang. Xem trước chỉ hiển thị bản tóm tắt. Khi gửi, các điều kiện về kênh, dữ liệu và yêu cầu bổ sung vẫn áp dụng.

## Phạm vi dữ liệu

- API chi tiết nhiệm vụ TQ bổ sung `requirement.targetUnitPrice` dạng chuỗi thập phân hoặc null và `requirement.targetCurrency`. Dùng giá mục tiêu cũ nếu phiếu chưa có đơn giá mục tiêu mới. Phiếu hỏi lại giá không mang sang giá tham khảo cũ. Không thay đổi cấu trúc DB.
- Giá mục tiêu chỉ để tham khảo. Ô báo giá NCC bắt đầu trống và cho phép nhập cao hơn giá mục tiêu.
- Tiến độ hiện dựa vào bốn nhóm thông tin cơ bản gồm NCC, nguồn, giá và số lượng, mức đáp ứng yêu cầu. K5.8 sẽ kiểm tra đầy đủ các phần A–D. K4.6 sẽ lưu và khôi phục cả thẻ nháp sau đăng nhập lại.

## Kiểm thử Docker

- API trên MySQL riêng `cvc_k41`, gồm kiểm tra quyền truy cập và trường hợp mục tiêu 4,50 CNY, báo giá 5,25 CNY trong [k41-workspace.integration.spec.ts](../apps/api/src/sourcing-ops/k41-workspace.integration.spec.ts).
- Vitest kiểm tra màn hình TQ, tiếp nhận VN, hội thoại và tệp.
- [Playwright](../e2e/k01-sourcing-baseline.spec.ts) trên bộ dịch vụ QA riêng kiểm tra luồng gửi kết quả và luồng bổ sung nhiều yêu cầu, mở phiếu, xem trước, giữ giá nhập, công cụ ở 360 px và lịch sử phiên bản.
