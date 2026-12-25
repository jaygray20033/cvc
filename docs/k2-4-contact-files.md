# K2.4 · Nhật ký hai chiều và phạm vi tệp bổ sung

Chủ dự án xác nhận ngày 26/12/2026, bổ sung Q4–Q6.

- Sales có thể ghi hộ lời khách cả khi không chờ. Nếu đang chờ, ghi nhận phản hồi khách sẽ tiếp tục SLA. Ghi chú của nhân viên không thay đổi đồng hồ hoặc thông số.
- Tệp do Sales tải vào nhật ký chỉ dùng nội bộ VN. Chỉ tệp từ lời khách mới được đưa vào phiếu nội bộ. Mỗi tệp được đưa vào một lần và trỏ về tin ban đầu. Khách không thấy nội dung nhật ký hay tệp bổ sung trên bản gốc.
- Đội Trung Quốc chỉ mở được tệp sau khi người có quyền tại VN duyệt riêng tệp đó theo K1.4.

## Sử dụng

Trong mục liên hệ, nhập nội dung và chọn kênh theo K2.3. Có thể chọn tối đa 10 tệp JPG, PNG, WebP, MP4 hoặc PDF mỗi lần ghi, tối đa 15 MB mỗi tệp và tuân theo giới hạn thấp hơn của dịch vụ tải lên. Tệp vẫn là nội bộ kể cả khi gửi câu hỏi qua email hoặc web.

Mở **Nhật ký** để đọc theo thời điểm trao đổi từ cũ đến mới. Nhãn người nói phân biệt khách và Sales. Người ghi và giờ ghi hiển thị riêng. Dùng **Đưa vào phiếu nội bộ** trên một lời khách. Nhóm tệp bổ sung cho phép quay lại tin gốc và kiểm tra trước khi chia sẻ. Việc thêm tệp bỏ xác nhận thông số hoặc mẫu, giữ nguyên các xác nhận khác.

## API

Các đường dẫn sau thuộc `/api/v1/staff/vn-intake/:requestId`.

- `POST contact-logs` nhận thêm `customerReply` và `fileIds`. Trường `resumeInReview` hiện có cũng ghi nhận lời khách. Các dòng phản hồi có `replyAt`, các dòng cũ dùng hành động RESUME. Tệp phải riêng tư, đã quét sạch và thuộc người đang ghi. Một mã tệp chỉ gắn vào một dòng nhật ký.
- `GET contact-logs/:logId/files/:id/download` kiểm tra người phụ trách hoặc trưởng VN, đúng phiếu, dòng nhật ký và tệp. Phiên xem tệp tiếp tục kiểm tra quyền khi lấy nội dung.
- `POST contact-logs/:logId/files/:id/add` nhận `expectedVersion`. Giao dịch khóa phiếu và ghi người thêm, giờ thêm. Gọi lại cùng liên kết không thêm bản sao. Không chép tệp vào danh sách gốc.
- `GET` chi tiết phiếu trả `intakeSheet.contactLogs[].speaker` và `files[]`. Tệp đã thêm dùng đường dẫn xem và duyệt từng tệp của K1.4. Không chuyển nội dung hội thoại, người ghi hay liên hệ sang TQ.

## Triển khai

Chạy migration `20261226010000_k24_contact_files` trước khi thay API. Bảng mới liên kết nhật ký và tệp bằng khóa ngoại. Không thay đổi bản ghi cũ. Tạo lại Prisma Client khi build.

## Kiểm thử

- [API và MySQL cvc_k24](../apps/api/src/sourcing-ops/k24-contact-files.integration.spec.ts) kiểm tra tệp sai chủ, sai loại, trùng, sai tin, sai nhân viên, tệp Sales, hai thao tác cùng lúc, phiếu gốc và quyền trước/sau khi duyệt.
- [Vitest](../apps/web/src/test/phase-h5-2-vn-intake.spec.tsx) kiểm tra thứ tự hội thoại, thêm tệp, trạng thái chờ duyệt và quay về tin liên quan.
- [Chromium trên cvc_j22](../e2e/k01-sourcing-baseline.spec.ts) kiểm tra Sales mở ảnh từ lời khách, đưa vào phiếu, quay lại tin gốc và xác minh đội TQ chỉ nhận ảnh đã duyệt. Kiểm tra bố cục phiếu ở 1440, 768 và 360 px.
