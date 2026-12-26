# K5.3 · Đối chiếu sản phẩm thực tế của từng NCC

## Thao tác của đội Trung Quốc

Trong mỗi thẻ, phần B đặt yêu cầu đã bàn giao bên cạnh thông số thực tế. Tên sản phẩm và ảnh là bắt buộc. Có thể điền thương hiệu và model. Trường hợp nhiều phương án cùng doanh nghiệp vẫn theo K5.2.

1. Nhập từng giá trị theo đúng đơn vị. Nút **Sao chép yêu cầu** có bước xác nhận trước khi ghi đè. Hủy thao tác giữ nguyên nội dung. Sao chép chỉ tác động lên thẻ đang mở.
2. Hệ thống đối chiếu theo thứ tự của bản đã bàn giao, chấp nhận giá trị Việt hoặc Trung đã lưu, bỏ khoảng trắng hai đầu. Không quy đổi đơn vị. Ô trống, “chưa rõ”, “待确认” và các giá trị chưa xác định chưa đủ để gửi.
3. Với khác biệt kể cả tốt hơn, ghi rõ lý do và phương án thay thế. Thay đổi thông số hoặc sản phẩm làm mất xác nhận cũ. Sau khi đối chiếu với NCC, đánh dấu xác nhận lại.
4. Tải tối thiểu một ảnh sản phẩm. Có thể kèm catalogue, tài liệu kỹ thuật, video và URL HTTP(S). Mỗi nhóm nhận tối đa 10 tệp. Ảnh JPEG, PNG, WebP tối đa 5 MB. Nhóm tài liệu nhận thêm PDF tối đa 10 MB. Video MP4 và WebM tối đa 15 MB. Tệp phải thuộc người gửi, riêng tư, đúng nhóm và đã quét sạch. Không dùng lại tệp hồ sơ hoặc chứng từ báo giá làm ảnh sản phẩm trong cùng lần gửi.

## Hợp đồng dữ liệu

- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` giữ bản nháp chưa hoàn tất. Mỗi thẻ có thể có `product` chứa `brand`, `values`, `alternative`, `confirmed`, `link` và `files`. Mỗi tệp có `group` (photo, catalog, video), `id`, `name`.
- `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` nhận thêm `product.title`. Model, phân loại chênh lệch và mô tả dùng `model`, `specMatchStatus`, `specDiffNotes` trên phương án. API đối chiếu từng dòng với bản đã gửi TQ trong giao dịch. Sai trạng thái, thiếu bằng chứng hoặc chưa xác nhận sẽ không bàn giao bất kỳ thẻ nào trong lượt gửi.
- Migration `20261226200000_k53_cn_product` thêm cột JSON nullable `warehouse_quote_histories.offeredProduct`. Lưu dữ liệu thực tế và các dòng yêu cầu đối chiếu tại thời điểm gửi. Không cập nhật phiếu khách, không suy diễn thông số của báo giá cũ. Phần này là dữ liệu nội bộ. Không tự công khai ảnh hay đường dẫn cho khách.

## Phạm vi và kiểm thử ngày 26/12/2026

Theo [quyết định K5.3](decisions.md), mọi lượt gửi mới kể cả nháp cũ phải có tên sản phẩm, ảnh, thông số thực tế và xác nhận NCC. Với phiếu chỉ có bản vẽ, nhập thông số thực tế vào `product.details`, để `values` rỗng và gửi `specMatchStatus = NEEDS_REVIEW`. Không yêu cầu ghi phương án thay thế nếu không có dòng để đối chiếu. Đội VN thấy nhãn **Cần đối chiếu** và nội dung thực tế trên màn hình chọn phương án. API từ chối gắn nhãn này cho phiếu đã có bảng thông số. Migration bổ sung `20261226201000_k53_drawing_review` mở rộng enum trên lịch sử báo giá và bảng phương án, giữ nguyên các giá trị cũ.

- Docker với MySQL riêng, Mailpit, hàng đợi Redis tách khỏi Chromium và dịch vụ dịch ngoài đã tắt. Cả hai migration đã chạy trên DB kiểm thử và DB trình duyệt QA.
- Jest đạt 40/40 ca trong 19 bộ, kiểm tra cả luồng khách tải bản vẽ, VN duyệt từng tệp, TQ xác nhận dữ liệu thực tế, VN nhận nhãn cần đối chiếu. Kiểm tra trường hợp “Chưa cung cấp” và “未提供”, bổ sung E27, tăng bảo hành từ 12 lên 24 tháng, số dòng 1/3/9/17/50, thiếu xác nhận, tệp khác chủ hoặc sai nhóm, PDF, MP4, vượt hạn mức và hoàn tác khi lỗi.
- Vitest đạt 29/29 ca trong 6 bộ, kiểm tra nhãn cần đối chiếu và điều kiện xác nhận phiếu không có dòng thông số. Gồm sao chép, thay đổi IP66 sang IP68, yêu cầu giải thích và xác nhận lại.
- Playwright đạt 2/2 ca K0.1 và K3.2, gồm tải ảnh, đổi 3500 K thành 4000 K, lưu nháp ở 360 px, mở lại và bàn giao. J7.1 đạt 1/1 với NCC đã đăng ký và khách mời, có gọi Sales hỗ trợ. Chưa chạy lại toàn bộ kịch bản Phase H.
