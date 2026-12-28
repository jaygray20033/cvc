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

### F10 · 28/12/2026 · Dung lượng tệp CVC

Chủ dự án chốt lại Q6 và F9 cho toàn CVC, gồm KYC, thanh toán, ảnh công khai và hồ sơ nội bộ. Tối đa 25 MB mỗi ảnh và 150 MB mỗi tệp khác (1 MB = 1.048.576 byte). Giữ định dạng, số lượng từng nhóm, quyền đọc và duyệt tệp. Dịch vụ ký VContract vẫn có giới hạn riêng 10 MB khi gửi đi ký.

Web nhận diện JPEG, PNG và WebP trước khi ký URL. Máy chủ đối chiếu định dạng thật khi xác nhận qua FilesService. Worker đọc hết tệp lớn theo luồng. Proxy chỉ tăng giới hạn tại đường dẫn lưu trữ ký sẵn. Khi triển khai kiểm tra các cấu hình dung lượng đã ghi trong SystemSetting và giới hạn INSTREAM nếu có ClamAV.

## F12 · Duyệt ảnh nhà xưởng và PDF năng lực cho khách · 28/12/2026

Chủ dự án cho phép Sales VN phụ trách hoặc trưởng VN có quyền xem liên hệ và giá vốn đưa từng ảnh nhà xưởng hoặc PDF năng lực vào danh sách duyệt của phương án. Giấy phép, danh thiếp và báo giá gốc vẫn chỉ dùng nội bộ.

POST /api/v1/staff/vn-intake/{requestId}/quotes/{quoteId}/materials/{fileId}/prepare-company tạo bản riêng trong kho riêng từ tệp READY, CLEAN của báo giá hiện tại. Trả về id của bản chờ duyệt, gọi lại cho cùng tệp và phiên bản trả cùng id. Bản gốc vẫn trong kho nội bộ. Mỗi bản lưu thêm dung lượng tương ứng.

Sales mở bản chờ duyệt, xác nhận đủ 5 mục K6.3 trước khi chia sẻ. Nếu còn liên hệ, giá vốn, nguồn, nhận diện chưa duyệt hay ghi chú nội bộ, giữ nội bộ và tải bản đã che lên. Chỉ khách của phiếu được mở và tải bản đã gửi. Thu hồi quyền trên web không xóa được bản khách đã lưu trên thiết bị.
