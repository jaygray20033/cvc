# K2.2 · Sales VN sửa phiếu theo nhóm

Tại màn hình tiếp nhận, đối chiếu phiếu khách bên trái với bản nội bộ bên phải. Trên điện thoại, bản gốc nằm ngay trên phần tương ứng. Giá mục tiêu chỉ để tham khảo. Mô tả, kênh nhận phản hồi, tệp và thông tin liên hệ giữ theo bản gốc. Việc cấp quyền xem tệp vẫn theo quy trình duyệt riêng.

Chọn **Sửa nhóm** để mở một nhóm. **Hủy** trả lại dữ liệu trước khi mở, kể cả khi đã chuyển tab. **Lưu nhóm** gửi riêng các trường của nhóm và phiên bản phiếu. Trong lúc sửa, không thể gửi phiếu hoặc lưu toàn bộ. Các dấu tích mới chưa lưu vẫn ở trên màn hình cho đến khi lưu phiếu.

| Nhóm | Nội dung sửa | Xác nhận cần làm lại khi thay đổi |
| --- | --- | --- |
| Sản phẩm | Tên Việt và Trung, ngành cha/con, đội nhận | Tên và phân loại |
| Nhu cầu | Số lượng và đơn vị, lưu ý MOQ khảo sát khi chưa rõ lượng | Quy mô mua |
| Thông số | Thêm, sửa, bỏ dòng song ngữ và đơn vị | Thông số hoặc mẫu |
| Ghi chú | Yêu cầu kỹ thuật gửi sang Trung Quốc | Thông số hoặc mẫu |

## API

- `PATCH /api/v1/staff/vn-intake/:requestId` dùng `expectedVersion`. Đổi đội thủ công khác gợi ý ngành cần `teamChangeConfirmed: true` sau khi Sales xác nhận. Đội ngừng nhận phiếu không được chọn. Giữ phân công hiện hữu nếu không đổi ngành hoặc đội.
- Máy chủ bỏ dấu đã xác nhận của nhóm thay đổi kể cả khi trình duyệt gửi lại dấu cũ. Không tự khôi phục các dòng đã xóa khi mảng thông số nội bộ rỗng. Phiếu chưa khởi tạo thông số nội bộ vẫn lấy dữ liệu gốc.
- `POST .../dispatch-cn` từ chối đổi đội hoặc ghi chú khác bản đã lưu. Phải lưu và kiểm tra lại trước. Giữ quy tắc dịch phần kỹ thuật đã lọc liên hệ, không thêm trường riêng tư vào dữ liệu gửi dịch.

## Kiểm thử

- MySQL Docker riêng `cvc_k22` cho API. [Ca K2.2](../apps/api/src/sourcing-ops/k22-groups.integration.spec.ts) kiểm tra ngành con, tự điền thông số, đổi đội, xác nhận lại từng nhóm, lưu cùng giá trị, xóa dòng cuối và tính bất biến của phiếu gốc.
- [Vitest](../apps/web/src/test/phase-h5-2-vn-intake.spec.tsx) kiểm tra giới hạn nhóm đang sửa, hủy, đổi tab, từ chối và đồng ý đổi đội, lưu và gửi.
- [Chromium](../e2e/k01-sourcing-baseline.spec.ts) dùng DB QA `cvc_j22`, kho tệp cục bộ và Mailpit. Kiểm tra hủy ghi chú ở 1440, 768, 360 px, lưu đơn vị, xác nhận lại nhu cầu, chuyển TQ và gửi phương án cho khách. Kích thước mô phỏng, không gọi dịch vụ dịch thật.
