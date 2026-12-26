# K5.6 · Mẫu, đóng gói và chứng từ

## Nhập từng phương án

Trên mỗi thẻ NCC, đội TQ trả lời riêng ba mục cung cấp mẫu, đóng gói và chứng từ. Mỗi mục có ô mô tả. Khi chọn **Không đáp ứng**, nhập cả lý do và phương án thay thế cho chính mục đó. Có thể lưu nháp khi chưa điền đủ nhưng chưa gửi về VN được.

Ví dụ, NCC cung cấp được 2 bóng mẫu và có CO, CQ. Khách cần 100 cái/thùng nhưng kích thước thùng chỉ cho phép 50 cái. Người nhập chọn **Không đáp ứng** ở đóng gói, nêu giới hạn kích thước và đề xuất **50 cái/thùng × 200 thùng**. Giữ nguyên yêu cầu ban đầu.

Phí mẫu chỉ nhập khi cung cấp được mẫu. Có thể để trống hoặc nhập 0 nếu miễn phí. Phí được lưu bằng chuỗi thập phân CNY, tối đa 14 chữ số nguyên và 4 chữ số lẻ, không cộng vào đơn giá hay tổng tiền hàng. In logo và OEM là lựa chọn riêng, có thể để trống. Bảo hành dùng trường sẵn có. Đổi lựa chọn sẽ bỏ nội dung không còn phù hợp.

## Tệp báo giá gốc

- Mỗi phương án nhận tối đa 15 tệp. Ảnh JPEG, PNG, WebP tối đa 5 MB, PDF tối đa 10 MB, Excel XLS hoặc XLSX tối đa 15 MB. Hạn mức cấu hình ảnh và PDF thấp hơn vẫn được áp dụng. Có thể bỏ tệp trước khi gửi.
- Luồng tải mới dùng `POST /api/v1/files/presign` với `purpose=cn_quote`, tải lên kho riêng rồi xác nhận. Excel chỉ được chấp nhận cho mục đích này. Máy chủ kiểm tra kích thước thực và dấu hiệu định dạng của tệp. Không mở bảng tính hay chạy macro. Khi lưu và gửi, tệp phải thuộc người nhập, ở trạng thái READY và quét CLEAN. Ảnh và PDF cũ thuộc nhóm general vẫn được kiểm tra để hỗ trợ nháp trước nâng cấp.
- Báo giá gốc không được đưa vào bộ ảnh sản phẩm trong kho. Sales VN có quyền tải từ danh sách phương án qua `GET /api/v1/staff/vn-intake/:requestId/quotes/:quoteId/files/:fileId`. Quyền truy cập gắn với người dùng, phiên, vai trò và bản bàn giao, có hiệu lực tối đa 300 giây và được kiểm tra lại khi mở. Khách không được tải tệp này.
- Thay đổi chỉ áp dụng cho lượt ghi mới. Không sửa bộ ảnh hoặc lịch sử cũ.

## Dữ liệu nội bộ

Migration `20261227013000_k56_cn_fulfillment` thêm cột JSON nullable `fulfillment` vào `warehouse_quote_histories`. Thẻ nháp trong `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` có thể thiếu trường này. Khi gửi `POST /api/v1/staff/cn-sourcing/:taskId/submit-results`, mỗi phương án cần ba câu trả lời. Ví dụ phần dữ liệu bổ sung của một phương án được lưu như sau.

```json
{
  "fulfillment": {
    "sample": { "available": true, "details": "2 bóng mẫu" },
    "sampleFeeCny": "0.00",
    "packaging": {
      "available": false,
      "details": "100 cái/thùng",
      "reason": "Giới hạn kích thước thùng",
      "alternative": "50 cái/thùng × 200 thùng"
    },
    "documents": { "available": true, "details": "CO, CQ" },
    "logo": true,
    "oem": false
  },
  "warrantyTerms": "24 tháng",
  "quoteAttachmentFileIds": []
}
```

TQ xem lại trong báo giá đã gửi, Sales VN xem ở danh sách chọn phương án. Các mục mới thuộc dữ liệu nội bộ và không tự điền vào bản công khai cho khách.

## Kiểm thử ngày 27/12/2026

- MySQL 8.4 riêng k56 đã chạy 79 migration. Đã kiểm tra cột fulfillment cho phép null. Prisma validate, build shared, typecheck API và web, ESLint các tệp TypeScript thay đổi đều đạt.
- Jest đạt 86/86 ca trong 24 bộ. Chạy thêm hai bộ K5.6 với kiểm tra mở liên kết, đạt 7/7 ca. Dùng API và MySQL thật trong Docker, giả lập lưu trữ S3 và điều khiển trạng thái quét trong test. Đã thử tải XLSX, từ chối tệp sai chủ hoặc đang quét, không đưa báo giá vào ảnh kho, kiểm tra thời hạn 300 giây, Sales VN tải được và khách không dùng lại được liên kết đó. XLS được kiểm tra ở mức nhận diện định dạng bằng dữ liệu kiểm thử.
- Vitest đạt 17/17 ca trong 7 bộ, gồm luồng ba NCC và ví dụ 2 bóng mẫu, 100 cái/thùng đổi thành 50 cái/thùng × 200 thùng, phí âm và phí 0. Đã cập nhật dữ liệu đầu vào Playwright, chưa chạy E2E trình duyệt.
