# K1.4 · Quyền tệp theo lần gửi

## Quy tắc Q6

- Sales VN phụ trách hoặc trưởng VN kiểm tra từng tệp. Lưu mã phiếu, phiên bản, tệp, bên nhận, quyết định, người thực hiện và thời gian. Quyết định sau được ghi thêm, giữ lịch sử trước đó.
- Khách xem tệp gốc của mình. Khi VN duyệt trước khi chuyển TQ, chỉ lần chuyển đầu tiên nhận quyết định với đúng tệp và mã đính kèm. Tệp thay thế dù cùng tên, nhiệm vụ khác và tệp cũ chưa có quyết định theo phiên bản đều cần duyệt riêng. Với nhiệm vụ TQ cũ, lần duyệt rõ ràng đầu tiên tạo bản ghi phiên bản, không phát lại thông báo gửi phiếu.
- Chứng từ TQ gửi về VN chỉ dùng nội bộ. Khách chỉ xem tệp thuộc phương án của mình đã công bố hoặc đã chọn và còn quyền. Tệp phương án cũ thiếu bản ghi chia sẻ theo phiên bản bị ẩn. Không tự cấp lại quyền theo nhật ký cũ.
- Mỗi lần cấp đường dẫn và đọc nội dung đều kiểm tra lại quyền, loại tệp, dung lượng tối đa 15 MiB hoặc giới hạn thấp hơn của nhóm, trạng thái READY và CLEAN. Đường dẫn dùng tối đa 300 giây, gắn với tài khoản, vai trò và phiên đăng nhập. Thu hồi chặn các lần mở sau, kể cả qua đường dẫn cũ khi đã duyệt lại. Không thể xóa bản người nhận đã tải hoặc dữ liệu đã truyền tới trình duyệt.

## API dưới /api/v1

- POST `staff/vn-intake/:requestId/attachments/:id/approve-cn` nhận `confirmed: true`, `fileObjectId`, `taskId` (null trước khi chuyển), `decision` (SHARED, INTERNAL hoặc REVOKED). Bắt buộc chọn đúng nhiệm vụ khi phiếu có nhiều lần chuyển.
- GET `staff/vn-intake/:requestId/file-reviews` trả lịch sử. POST `staff/vn-intake/:requestId/revisions/:revisionId/files/:fileId/revoke` nhận `confirmed: true` và `target` (CN, VN hoặc BUYER). Giao diện VN thao tác trực tiếp trên lần gửi gần nhất. Dùng API theo phiên bản cho các lần trước.
- GET `staff/vn-intake/:requestId/attachments/:id/download`, `staff/cn-sourcing/:taskId/attachments/:id/download`, `staff/vn-intake/:requestId/quotes/:quoteId/files/:fileId`, `sourcing-requests/:id/attachments/:attachmentId/files/:fileId` và `sourcing-requests/:id/proposals/:proposalId/files/:fileId` nhận `variant=original|thumbnail`. Ảnh nhỏ chưa tạo trả 404.
- Phản hồi gồm url, expiresIn, mime, variant. GET `staff/rfq-content/:ticket` bằng cùng phiên đăng nhập trả nội dung với chính sách private, no-store. Client dùng apiDownloadBlob và giải phóng URL tạm khi đóng xem trước.

## Kiểm chứng

Docker với MySQL riêng cvc_k14, Redis và mô phỏng đọc S3. Không thay đổi schema hay dữ liệu production.

- API và nghiệp vụ gồm vn-cn-workflow, j55-review, i2-accumulation, k13-commands, h5-1, h5-2, h5-3 và h6-publish. Kiểm tra quyền chéo, ảnh nhỏ, tệp gốc, hết hạn Redis, thay tệp, thu hồi, cấp lại, hai lần chuyển, tệp cũ và chứng từ nội bộ.
- Vitest gồm k14-files, phase-h5-2-vn-intake và phase-h5-3-cn-sourcing. Kiểm tra xem trước có xác thực, mở lại khi quyền bị thu hồi và giải phóng URL. Chưa chạy E2E trình duyệt với kho tệp thật.
