# K3.4 · Bàn giao bổ sung và đối chiếu

## Sales Việt Nam

- Chọn mã trong **Trao đổi nội bộ** rồi mở nhóm tương ứng. Với thông số, thêm từng dòng tên, giá trị và đơn vị nếu có. Lưu nhóm chỉ cập nhật nháp.
- Với tệp khách gửi, dùng **Bổ sung tệp khách gửi** trong trình sửa nhóm tệp. Ghi kênh đã chọn và nội dung phản hồi, chọn tối đa 10 tệp theo giới hạn nhật ký. Ghi phản hồi và đưa vào phiếu cùng lúc. Tệp vẫn thuộc nhật ký nội bộ. Không thay đổi bản gốc của khách.
- Mở kiểm tra và duyệt riêng từng tệp theo K2.5. Quyền xem sau duyệt giữ nguyên. Chọn tệp mới khi gửi bản sửa cho yêu cầu tệp. Yêu cầu chỉ hoàn tất khi có cả phản hồi và bản đã chuyển đúng nhóm.
- Mở **Lịch sử bàn giao** trong trao đổi để xem bản đang áp dụng, mã yêu cầu, thời gian và các bản trước. Dòng đổi hiển thị giá trị cũ gạch ngang rồi đến giá trị mới. Dấu gạch ngang đơn biểu thị phía chưa có dữ liệu.

## Đội tìm nguồn Trung Quốc

- Đối chiếu trên cùng lịch sử. Mỗi lần VN gửi bản sửa chung, rà B (đối chiếu sản phẩm) rồi D (xác nhận lại thông số với NCC) cho từng phương án đang soạn. Các phương án giữ giá và thông tin đã nhập. Chỉnh phương án sẽ bỏ dấu rà của chính phương án đó.
- K3 xử lý yêu cầu chung của tác vụ. Bản bàn giao cũ giữ nguyên. Luồng cập nhật riêng từng phương án và sáu xác nhận chi tiết thuộc K5.

## API

- GET `/api/v1/staff/sourcing-thread/:taskId/history` kiểm tra quyền như luồng trao đổi, chỉ lấy phiên bản VN đã bàn giao cho tác vụ, mới nhất trước. Chỉ trả nhóm kỹ thuật, thời gian, mã và tham chiếu tệp còn quyền. Tệp bị thu hồi trả null, tải qua đường dẫn có kiểm quyền của từng bên. Không trả trường lưu trữ, nhật ký khách hay liên hệ. Phiếu cũ thiếu bản bàn giao không được dựng lại từ nháp.
- POST `/api/v1/staff/vn-intake/:requestId/contact-logs` hỗ trợ `addToSheet: true` cho phản hồi khách có tệp sau khi chuyển. Kiểm tra phiên bản, quyền, trạng thái, tệp và đặt lại các mục kiểm tra liên quan trong cùng giao dịch.
- GET chi tiết tác vụ TQ trả `task.reviewRevisionId` khi có bản bổ sung chung. Khi đó POST `submit-results` yêu cầu từng phương án có `revisionReview` gồm `revisionId` hiện hành, `product` và `verification` cùng bằng true. Từ chối bản thiếu hoặc cũ. Lưu bằng chứng theo từng phương án bàn giao gắn bản VN làm nguồn.

## Bằng chứng kiểm thử Docker riêng ngày 26/12/2026

- [MySQL](../apps/api/src/sourcing-ops/k34-history.integration.spec.ts) kiểm tra cách ly nhân sự, chat và nháp, lưu tệp chờ duyệt, thu hồi, giữ các phiên bản, thiếu dấu kiểm ở một trong hai phương án và kiểm tra sai phiên bản. 12/12 ca trong 7 bộ API.
- [Giao diện](../apps/web/src/test/k31-thread.spec.tsx) kiểm tra cũ → mới, thêm dòng và giữ nguyên trường không đổi. 23/23 ca trong 4 bộ.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) đạt 2/2 luồng. Ở 360 px kiểm tra nút chọn tệp trong trình sửa, gửi ghi chú, rà B và D, bổ sung đui E27 và kích thước 60 × 110 mm, giữ 3500 K. Cả hai bên có ba phiên bản, bản đầu chưa có E27. Bỏ xác nhận B và D khi có bản mới. Việc ghi và thu hồi tệp bổ sung kiểm tra ở tầng API với kho tệp mô phỏng.
