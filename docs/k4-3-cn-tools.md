# K4.3 · Tra địa bàn và đánh dấu kênh tìm nguồn

## Dùng trên phiếu TQ

1. Mở công cụ địa bàn. Tìm tên tỉnh, thành phố, cụm ngành, chợ hoặc sản phẩm bằng tiếng Việt có dấu, không dấu hoặc tiếng Trung. Ví dụ, gõ `co tran` hoặc `古镇` để tìm cụm đèn tại Quảng Đông. Bộ lọc vùng chia 31 địa bàn thành hai nhóm 15 và 16.
2. Bật **Ưu tiên ngành của phiếu** để chỉ xem các địa bàn có mã đội phù hợp. Bộ lọc dựa vào danh bạ ngành hiện có. Với đội mới chưa được ánh xạ, bỏ bộ lọc để tra cả 31 địa bàn. Bấm từ khóa tiếng Trung để sao chép. Nếu trình duyệt từ chối, chọn chữ để sao chép thủ công.
3. Mở công cụ kênh. Tích hoặc bỏ từng kênh để cập nhật số đã tra. Bấm **Lưu kênh và ghi chú** để ghi vào phiếu qua API tiến độ hiện có. Mở lại để kiểm tra. Thao tác này chưa gửi kết quả về VN và không tự tạo hồ sơ NCC, sản phẩm hay báo giá.
4. Chọn nguồn riêng cho từng phương án. Bỏ kênh đang dùng sẽ gỡ lựa chọn nguồn tương ứng trên phương án đang nhập. Liên hệ lại trực tiếp với NCC ngoài hệ thống đã lưu là lựa chọn riêng của phương án.

| Kênh | Thao tác tra cứu |
| --- | --- |
| Kho NCC đã đăng ký TTH | Mở kho trong cùng phiếu |
| 1688 | Mở 1688 khi bấm |
| Alibaba.com | Mở Alibaba khi bấm |
| Nền tảng B2B khác | Mở Made-in-China khi bấm |
| Chợ sỉ, trung tâm thương mại, cụm xưởng | Mở công cụ địa bàn |
| Hội chợ, hiệp hội và quan hệ | Đánh dấu khi đã tra ngoài hệ thống |

Các liên kết ngoài dùng địa chỉ cố định theo mẫu TQ V2.2, không gửi tham số phiếu. Đánh dấu kênh không mở trang ngoài. Không thay đổi API, schema hay phân quyền.

## Kiểm thử

- [MySQL Docker riêng](../apps/api/src/sourcing-ops/k43-tools.integration.spec.ts) kiểm tra quyền và lưu lần lượt 6, 3 và 0 kênh. Đối chiếu số NCC và lịch sử báo giá trước và sau từng lần lưu.
- [Tra cứu](../apps/web/src/test/k43-tools.spec.ts) và [giao diện](../apps/web/src/test/phase-h5-3-cn-sourcing.spec.tsx) kiểm tra tên không dấu, cụm ngoài ngành, lọc vùng, sao chép thành công và bị từ chối, liên kết ngoài và gửi ba phương án.
- [Playwright](../e2e/k01-sourcing-baseline.spec.ts) dùng dịch vụ QA riêng. Ở 360 px, kiểm tra bộ lọc, đếm số kênh, lưu và đọc lại phiếu. Không truy cập dịch vụ bên ngoài.
