# Quyết định nghiệp vụ CVC

## K5.3 · 26/12/2026

- Phiếu chỉ có bản vẽ, không có dòng thông số, được gửi khi nhập rõ thông số thực tế, có ảnh sản phẩm và xác nhận của NCC. Gắn nhãn **Cần đối chiếu**, không coi là khớp.
- Mọi lần gửi mới đều áp dụng kiểm tra sản phẩm thực tế, ảnh và xác nhận, kể cả khi mở lại phiếu hoặc bản nháp cũ. Giữ nguyên báo giá đã gửi.

### F7 · 28/12/2026 · Quyền xem ảnh mẫu Deal Room

Ảnh mẫu mới của NCC dùng kho riêng. Chỉ khách của đơn, NCC đã gửi và Admin theo quyền hiện có được cấp liên kết 5 phút sau khi tệp đạt kiểm tra an toàn. Ảnh cũ cần rà soát riêng, không tự động cấp quyền hoặc chuyển kho.

### F8 · 28/12/2026 · Chứng từ hoàn tiền khiếu nại

Chủ dự án chốt hoàn qua chuyển khoản ngân hàng. Mỗi lần thực hiện mới bắt buộc mã giao dịch và ảnh chứng từ chi riêng, từ chối mã hoặc ảnh đã dùng. Giữ nguyên lịch sử cũ và không mở hoàn qua ví. Nhân sự tài chính đối chiếu và chuyển tiền bên ngoài hệ thống trước khi xác nhận.

### F9 · 28/12/2026 · Hồ sơ công ty trong phương án tìm nguồn TQ

Chủ dự án duyệt ngoại lệ Q6 riêng cho nhóm giấy phép, danh thiếp, hồ sơ và ảnh nhà xưởng. PDF tối đa 25 MiB, ảnh JPEG/PNG/WebP tối đa 15 MiB mỗi tệp, tối đa 10 tệp mỗi nhóm, giữ loại tệp phù hợp từng nhóm. POST /api/v1/files/presign dùng purpose cn_company, cần quyền kho liên hệ và giá vốn. Tệp mới lưu riêng, kiểm tra loại thực, chủ sở hữu và kết quả quét. Tệp cũ giữ nguyên. Quy định tệp báo giá, chứng từ và nội dung được chia sẻ cho khách giữ nguyên.

Trả lời yêu cầu bổ sung và gửi bản sửa là hai bước riêng. Khi đã lưu nhóm, Sales bấm lối tắt theo mã REQ trên phiếu để mở đúng tin rồi gửi bản đã lưu. Khi phương án đủ thông tin nhưng còn yêu cầu, TQ bấm mã REQ để xem bước chờ VN. Rà soát B và D khi có bản sửa mới.
