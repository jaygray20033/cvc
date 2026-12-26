# K4.5 · Mẫu hỏi giá và hội thoại với đội Việt Nam

## Dùng trên phiếu tìm nguồn TQ

1. Mở công cụ hỏi giá. Kiểm tra tên sản phẩm, số lượng, đơn vị và thông số từ bản VN đã chuyển. Khi chưa rõ số lượng, mẫu yêu cầu báo giá theo bậc MOQ. Khi hỏi lại giá, mẫu dùng lượng của lần hỏi lại.
2. Kiểm tra yêu cầu mẫu, đóng gói, in logo và các phí riêng. Dữ liệu cụ thể lấy từ thông số và ghi chú đã chuyển. Nếu có hai bản ghi chú, mỗi ô lấy đúng ngôn ngữ tương ứng. Khi thiếu bản dịch, giữ nội dung gốc để nhân viên rà lại.
3. Chỉnh từng bản tiếng Trung và tiếng Việt riêng. Mẫu hỏi ảnh, model, tài liệu kỹ thuật, đơn giá CNY, MOQ, thuế, thời gian sản xuất, điều kiện và địa điểm giao hàng, thanh toán, bảo hành, hiệu lực, khác biệt và hồ sơ doanh nghiệp.
4. Dùng nút sao chép của bản cần dùng. Không tự gửi sang WeChat, 1688 hay dịch vụ dịch. Đóng rồi mở công cụ trên cùng phiếu vẫn giữ bản sửa trong bộ nhớ. Tải lại trang, đổi phiếu hoặc thay đổi nội dung nguồn sẽ hiển thị mẫu từ phiếu hiện tại.
5. **Khôi phục cả hai mẫu** chỉ đặt lại hai ô soạn. Các trường đang nhập trong phương án báo giá giữ nguyên.
6. **Hỏi đội Việt Nam** mở hội thoại K3 của nhiệm vụ hiện tại. Trên điện thoại có nút tắt bên ngoài menu công cụ. Việc gửi và dịch tin nhắn vẫn theo K3 và Q5, tách riêng với mẫu hỏi nhà máy.

## Dữ liệu và giới hạn

API chi tiết giữ nguyên cấu trúc `toolkit.inquiryTemplate.zh` và `toolkit.inquiryTemplate.vi`. Không đưa trường giá mục tiêu, liên hệ, tệp, URL tham khảo hay lịch sử chat vào hàm sinh mẫu. Giá mục tiêu vẫn dùng cho nghiệp vụ nội bộ của đội TQ trên phiếu.

Bộ lọc bỏ trường hoặc phần ghi chú có dấu hiệu chứa liên hệ, đường dẫn hoặc giá riêng. Nút sao chép cũng kiểm tra nội dung đã sửa. Đây là kiểm tra theo mẫu ký tự, có thể nhầm mã số dài hoặc bỏ sót cách viết lạ. Nhân viên vẫn cần đọc lại trước khi chia sẻ. Không thay đổi schema, cấu hình hoặc quyền truy cập.

## Kiểm thử ngày 26/12/2026

- Jest đạt 20/20 ca trong 11 bộ trên MySQL Docker riêng `cvc_k45`. Gồm phiếu có ghi chú song ngữ về mẫu và bao bì, giá nội bộ còn trên phiếu nhưng vắng trong mẫu, phân quyền, lọc thông tin riêng, lượng chưa rõ và hội thoại K3.
- Vitest đạt 27/27 ca trong 5 bộ. Kiểm tra sửa từng bản, sao chép đúng bản, chặn giá mục tiêu, đóng mở lại, khôi phục cả hai bản và giữ nguyên giá đang nhập. Lượt chạy cùng TypeScript có một ca điều hướng hết thời gian chờ. Chạy lại riêng đạt, giữ nguyên điều kiện kiểm thử.
- Đã build thư viện dùng chung, kiểm tra TypeScript của API và web, chạy ESLint trên các tệp sửa.
- Chromium đạt 2/2 luồng trên stack QA riêng. Kiểm tra sửa và khôi phục mẫu ở 360 px, không tràn ngang, giá phương án vẫn là 5.25 và tin nhắn VN ↔ TQ đến đúng nhiệm vụ. Không gọi dịch vụ dịch thật hoặc gửi nội dung cho nhà máy.
