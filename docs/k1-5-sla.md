# K1.5 · Đồng hồ 48 giờ và nhật ký

## Cách tính

- Mốc đầu là giờ máy chủ tạo phiếu khách. Hạn ban đầu bằng mốc đầu cộng 48 giờ. Khi chờ khách, lấy giờ tạm dừng để tính số giờ còn lại. Mỗi lần ghi nhận phản hồi, cộng đúng thời gian chờ của vòng đó vào hạn và tổng chờ.
- Sales có thể ghi giờ thực nhận phản hồi trong vòng chờ, mặc định là giờ ghi nhận. Mốc này để đối chiếu. Theo Q4, đồng hồ chạy lại khi máy chủ ghi nhận phản hồi. Ghi chú thông thường trong lúc chờ giữ nguyên mốc dừng.
- Phiếu quá hạn tiếp tục xử lý, giữ dấu trễ. Khi giao dịch công bố phương án cho khách thành công, giữ mốc công bố đầu tiên trong `proposalsPublishedAt`. Trả kết quả nội bộ TQ, lưu nháp, duyệt tệp, mở lại và gửi bổ sung đều giữ đồng hồ cũ. Bỏ qua phiếu đã công bố khi nhắc trễ.
- VN và TQ nhận `sla.remainingMs`, `sla.isBreached`, `sla.completedAt` từ máy chủ. Giao diện đếm tiếp theo thời gian trôi trên trình duyệt. Đã hoàn thành hoặc đang chờ thì không đếm. Trên phiếu cũ đã kết thúc nhưng thiếu mốc công bố, VN giữ cách hiển thị kết thúc theo hạn cũ. Không sửa lịch sử.

## Thay đổi API và lưu trữ

- POST `/api/v1/staff/vn-intake/:requestId/contact-logs` cần `expectedVersion` lấy từ `intakeSheet.version`, `channel` và `summary`. Đặt `markWaitingCustomerInfo` để hỏi khách hoặc `resumeInReview` để ghi phản hồi kèm `replyAt` ISO UTC tùy chọn. Không đặt hai cờ cùng lúc. Không đặt cờ nào để ghi chú. Xung đột phiên bản trả 409, cần tải lại phiếu. PATCH lưu nháp không được thay trạng thái chờ.
- Ghi liên hệ và cập nhật phiếu trong cùng giao dịch. Nhật ký liên hệ giữ người ghi, kênh, nội dung, giờ máy chủ, giờ khách trả lời, hành động PAUSE / CONTACT / RESUME và phiên bản sau thao tác. Nhật ký kỹ thuật che nội dung trao đổi và ghi chú kỹ thuật. Các đợt công bố giữ người gửi và phiên bản theo K1.3.
- Migration mới `20261225140000_k15_sourcing_sla` mở rộng `slaPausedTotalMs` từ INT lên BIGINT để lưu được hơn 24,85 ngày, bổ sung ba trường tùy chọn cho nhật ký cũ. JSON vẫn dùng mili giây dạng số. Khi triển khai cần chạy migration trước API, cập nhật web cùng API vì tham số phiên bản bắt buộc. MySQL có thể cần dựng lại bảng khi mở rộng cột, cần chọn thời điểm ít tải.

## Kiểm thử

MySQL Docker riêng `cvc_k15` với toàn bộ migration từ trống. Bộ k15-sla kiểm tra hai vòng tổng 724 giờ, ghi chú, tải lại, trễ hạn, ghi đồng thời, gửi lại, giờ phản hồi sai, không cho đổi trạng thái chờ bằng lưu nháp, chuyển TQ và công bố bổ sung trên phiếu đã trễ. J5.5 kiểm tra lần gửi lỗi không kết thúc SLA và gửi lại không thay mốc. Vitest kiểm tra nhật ký VN, giờ phản hồi, phiên bản và giao diện TQ. Đã cập nhật kịch bản Playwright K0.1 cho API mới, chưa chạy trình duyệt hay triển khai production.
