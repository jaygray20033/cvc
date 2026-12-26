# K2.5 · Sales kiểm tra tệp trước khi chia sẻ với đội Trung Quốc

## Thao tác

- Mở ảnh từ hình nhỏ để phóng to, thu nhỏ và đóng tại vị trí đang xem. Với video, phát trong khung xem bản gốc. PDF mở ở thẻ mới. Các định dạng tài liệu khác dùng thao tác tải bản gốc theo danh sách cho phép hiện có.
- Kiểm tra số điện thoại, logo, mã QR, địa chỉ và thông tin liên hệ. Chỉ đánh dấu xác nhận sau khi tự xem nội dung. Hệ thống kiểm tra quyền và việc tải bản gốc, nhân viên chịu trách nhiệm kiểm tra nội dung.
- Chọn **Giữ nội bộ** để quyết định không chia sẻ. **Xét lại** đưa tệp về trạng thái cần duyệt và thu hồi quyền trên web nếu đã chia sẻ. Bản đã tải về trước đó vẫn ở thiết bị người nhận.
- Nếu lỗi, thử tải lại. Khi cần thay, giữ bản lỗi nội bộ và bổ sung tệp qua lời khách trong nhật ký K2.4. Chọn kênh khách đã đăng ký, ghi phản hồi, đưa tệp mới vào phiếu và duyệt riêng. Không ghi đè bản gốc. Tệp mới không kế thừa xác nhận dù trùng tên. Bỏ xác nhận thông số/mẫu và kiểm tra liên hệ khi thêm tệp. Checklist 5 mục và kiểm tra tổng thể lúc gửi thuộc K2.6.

## API cho Sales phụ trách và trưởng VN

Dùng đường dẫn gốc `/api/v1/staff/vn-intake/:requestId/attachments/:id`.

1. Gọi `GET /download?inspect=original` trước lần chuyển đầu, hoặc `GET /download?inspect=<taskId>` cho lần chuyển cụ thể. Dùng phiên đăng nhập hiện tại đọc toàn bộ nội dung từ URL trả về. Chỉ bản gốc mở để duyệt mới tạo bằng chứng trong Redis. Tải ảnh nhỏ hoặc chỉ lấy URL không đủ.
2. Gọi `POST /approve-cn` như trước với `fileObjectId`, `taskId`, `confirmed: true`, `decision: SHARED` và `proof` là UUID cuối URL vừa mở. Hiệu lực tối đa 5 phút tính từ khi cấp URL. Máy chủ đối chiếu người xem, phiên, phiếu, tệp, thời gian cập nhật, phạm vi đợt và thứ tự quyết định. Hết hạn thì mở lại.
3. Dùng `INTERNAL` để giữ nội bộ hoặc `REVOKED` để xét lại. Không cần mở được tệp để ngừng chia sẻ. Chi tiết phiếu VN trả thêm `internalOnly` trên tệp gốc và tệp nhật ký đã bổ sung. Không cần migration. Phát hành API và web cùng đợt vì web cũ chưa gửi bằng chứng.

## Kiểm thử

- [MySQL riêng](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts) kiểm tra thiếu bằng chứng, đọc thiếu byte, sai đợt, quyết định đã thay đổi, quyền trưởng VN và thu hồi.
- [Tệp nhật ký](../apps/api/src/sourcing-ops/k24-contact-files.integration.spec.ts) kiểm tra bổ sung và duyệt sau khi chuyển.
- [Giao diện](../apps/web/src/test/k14-files.spec.tsx) kiểm tra PDF lỗi, thử lại, xác nhận, xét lại và giữ nội bộ.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) kiểm tra mở ảnh, phóng to, xét lại, chia sẻ có chọn lọc và phiếu đội TQ nhận.

Ca giao diện TQ kiểm tra nhập phương án và khả năng truy cập bằng axe có giới hạn riêng 120 giây vì nhiều lượt Docker vượt 30 giây. Giữ nguyên các điều kiện kiểm tra. Ca video mô phỏng sự kiện phát thành công và lỗi giải mã. Chromium chạy luồng thật với ảnh trên DB riêng.
