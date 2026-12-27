# K6.3 · Duyệt tài liệu gửi khách

Ngày 27/12/2026 · Nhánh `feat/k6-3-buyer-file-review`

## Phạm vi

Sales VN phụ trách hoặc trưởng VN có quyền xem giá mở bản gốc, kiểm tra liên hệ, giá vốn, nguồn, dấu hiệu nhận diện và dữ liệu nội bộ. Tệp sản phẩm và bản đã che do Sales tải lên đều chờ duyệt. Báo giá gốc và chứng từ kho bị chặn. Tệp không an toàn có thể giữ nội bộ ngay. Khi xét lại, cần mở lại bản gốc trước khi chia sẻ.

Mỗi nhóm tối đa 10 tệp. Ảnh tối đa 5 MB, PDF 10 MB, video 15 MB. Mỗi phương án gửi tối đa 12 tệp. Duyệt tệp chưa cấp quyền cho khách. Khi phát hành, hệ thống kiểm tra lại quyết định trên đúng bản bàn giao. Chỉ chủ phiếu mới nhận danh sách đã lọc và tải được tệp của phương án đã phát hành hoặc được chọn. Màn so sánh và bản in dùng cùng dữ liệu này.

## API

Hai đường dẫn dưới `/api/v1/staff/vn-intake/{requestId}/quotes/{quoteId}/materials/{fileId}` dùng phân quyền theo phiếu.

- `GET /download?inspect=original` cấp liên kết riêng theo phiên tối đa 300 giây. Mã cuối đường dẫn chỉ dùng làm bằng chứng sau khi truyền đủ byte bản gốc.
- `POST /review` nhận `sequence` và `decision` (PENDING, INTERNAL, SHARED). SHARED cần `proof` và năm giá trị true trong `checks` gồm contact, cost, source, identity, internal. Thay phiên, đổi phương án, sửa tệp hoặc xét lại làm mất hiệu lực bằng chứng cũ.

Lịch sử nhân viên và thu hồi dùng `file-reviews` và `revisions/{revisionId}/files/{fileId}/revoke` theo phiếu. Thu hồi trên bản phát hành chặn cả liên kết đã cấp khi truy cập lại. Không thể thu hồi bản người nhận đã lưu về máy. Kiểm tra nội dung do nhân viên thực hiện thủ công.

## Kiểm thử Docker

- MySQL 8.4 riêng `k63-db/k63`, áp dụng thành công 81 migration. Không đổi schema.
- Jest đạt 36/36 ca trong 13 bộ liên quan. Chạy lại K6.3 và J5.5 đạt 3/3 ca sau khi hoàn thiện lịch sử. Bao gồm tải thiếu byte, sai người, sai phương án, quyết định cũ, giữ nội bộ, duyệt lại, thay đổi trạng thái quét và thu hồi. Kho tệp được mô phỏng.
- Vitest đạt 23/23 ca trong 6 bộ K1.4, H5.2, K5.11, K6.1, K6.2 và K6.3.
- Chromium với API ảnh mô phỏng ở 360 và 1280 px. Kiểm tra mở bản gốc, khóa và mở nút chia sẻ theo năm xác nhận, không tràn ngang.
- ESLint các tệp TypeScript thay đổi và typecheck API, web. Không chạy toàn bộ E2E.
