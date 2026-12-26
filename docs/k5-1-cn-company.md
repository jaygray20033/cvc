# K5.1 · Hồ sơ doanh nghiệp trong phương án TQ

## Sử dụng

1. Tạo phương án mới hoặc chọn NCC từ kho. Kiểm tra tên pháp lý tiếng Trung, mã doanh nghiệp, loại hình (nhà sản xuất, công ty thương mại, đại lý), tỉnh, thành phố, địa chỉ, sản phẩm chính, người liên hệ và ít nhất một trong hai kênh điện thoại hoặc WeChat. Chọn nguồn tìm lần này cho từng thẻ.
2. Có thể bổ sung tên Anh, năm thành lập, quy mô, khu công nghiệp, chứng chỉ, website và link 1688. Mã được chuẩn hóa NFKC, bỏ khoảng trắng và chuyển thành chữ hoa trước khi kiểm tra 18 ký tự A–Z hoặc 0–9. Đúng định dạng không tự xác minh pháp nhân.
3. Đính kèm tài liệu theo đúng nhóm. Dùng **Bỏ tệp** trước khi lưu nếu chọn nhầm. Bỏ tệp gỡ liên kết trên thẻ, giữ nguyên tài liệu lịch sử.
4. Có thể lưu nháp khi thiếu thông tin. Khi gửi về VN, API kiểm tra lại hồ sơ. Bản nháp cũ vẫn đọc được. Giấy phép và danh thiếp cũ được đưa vào hai nhóm tương ứng khi mở lại.

### NCC cũ

K5.1 kiểm tra mã 18 ký tự cho mọi phương án theo mẫu TQ. Với hồ sơ có sẵn, API kiểm tra mã trong kho. Việc gửi báo giá không cấp thêm quyền thay đổi mã pháp lý. Nếu hồ sơ cũ chưa có mã hợp lệ thì có thể lưu nháp, chưa gửi được phương án. Quyền bổ sung mã còn trống và ngoại lệ cho dữ liệu cũ cần xác nhận riêng. K5.2 sẽ xử lý đối chiếu trùng khi nhập và liên kết hồ sơ.

## Tệp nội bộ

| Nhóm | Định dạng |
| --- | --- |
| Giấy phép kinh doanh | JPEG, PNG, WebP, PDF |
| Danh thiếp hoặc chứng cứ | JPEG, PNG, WebP, PDF |
| Hồ sơ năng lực | PDF |
| Ảnh nhà xưởng | JPEG, PNG, WebP |

Mỗi nhóm tối đa 10 tệp, mỗi tệp tối đa 15 MB hoặc mức thấp hơn do dịch vụ tải lên áp dụng. Chỉ chấp nhận tệp riêng của người gửi đã sẵn sàng và quét sạch. Không dùng chung một tệp cho hồ sơ và báo giá trong một đợt. Hồ sơ gắn với lịch sử giá, tách khỏi ảnh sản phẩm và tài liệu chuyển cho khách.

## API và migration

- Chạy migration bổ sung `20261226160000_k51_cn_company` trước khi chạy phiên bản API mới. Các cột mới cho phép null. Không cập nhật hàng loạt dữ liệu cũ.
- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` và `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` hỗ trợ `companyType`, `legalNameEn`, `companyAddress`, `mainProducts` và `companyFiles` theo từng phương án. Mỗi tệp gồm `id`, `name`, `group` (license, card, profile, factory). Hai trường ID cũ vẫn dùng được nếu chưa gửi danh sách theo nhóm.
- `GET /api/v1/staff/sourcing-warehouse/suppliers/:supplierId` trả hồ sơ và tài liệu theo lần báo giá. Tab tệp dùng đường dẫn media nội bộ có kiểm tra lại NCC, người tải, quyền liên hệ và giá vốn. Tệp không tự công khai. Giấy phép và danh thiếp đầu tiên vẫn tương thích với chức năng xem tài liệu cũ.

## Kiểm thử Docker

- Jest đạt 28/28 ca trong 15 bộ trên MySQL riêng `cvc_k51`, không dùng dữ liệu production. Bộ K5.1 kiểm tra thiếu trường, sai mã, mã chữ thường và ký tự toàn chiều rộng, điện thoại hoặc WeChat, tệp sai nhóm, quá hạn mức, sai chủ sở hữu, gửi trùng tệp hồ sơ với báo giá, lưu kho, mở PDF, chặn khách và thu hồi quyền xem.
- Vitest đạt 28/28 ca trên 5 bộ giao diện, gồm gửi 3 phương án và đối chiếu dữ liệu hồ sơ đã chuẩn hóa.
- Playwright đạt 2/2 luồng Chromium trên stack QA riêng. Bài `e2e/k01-sourcing-baseline.spec.ts` kiểm tra chọn loại hình, nhập mã và địa chỉ, tải ảnh nhà máy, bỏ rồi chọn lại ảnh, lưu ở 360 px, đăng nhập lại và đối chiếu thẻ. Tiếp tục bàn giao về VN và xem phương án phía khách. Chạy với Mailpit và tắt dịch vụ dịch ngoài.
