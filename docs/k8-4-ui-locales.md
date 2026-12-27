# K8.4 · Giao diện và ngôn ngữ

Ngày 27/12/2026 · Nhánh `feat/k8-4-ui-locales`

## Đối chiếu hai demo ở 1440 × 960

- **Tiếp nhận Việt Nam**. Như demo, phiếu khách chỉ đọc nằm bên trái và bản chuẩn hóa bên phải. Viền xanh dương và xanh ngọc phân biệt hai phần. Ở 768 và 360 px, từng cặp sản phẩm, nhu cầu, thông số và tệp xếp trên dưới theo cùng thứ tự. Thanh thao tác bám đáy trong phạm vi phiếu, có chỗ riêng khi cuộn đến cuối và cuộn dọc được nếu nút xuống hàng.
- **Tìm nguồn Trung Quốc**. Giữ phần tóm tắt yêu cầu phía trên báo giá như demo. Ứng dụng dùng thanh công cụ bên trái và phần tổng hợp bên phải trên màn hình rộng. Demo dùng thanh ngang và chiều rộng tối thiểu 1024 px. Trên màn hình hẹp, giới hạn chiều cao thanh công cụ và chiều rộng ô chọn mức khớp thông số để nhãn tiếng Việt và tiếng Anh không đẩy trang ra ngoài.

Ảnh chụp từng vùng của ứng dụng với dữ liệu kiểm thử gồm [phiếu Việt Nam 1440 px](k8-4/vn1440.png), [phiếu Việt Nam 768 px](k8-4/vn768.png), [tóm tắt Trung Quốc 1440 px](k8-4/cn1440.png), [nhà cung cấp thứ 10 ở 360 px](k8-4/realb.png) và [nút chọn ở cuối bảng](k8-4/button84.png).

## Kiểm chứng

Playwright với Chromium trong Docker, 360 × 800, 768 × 960 và 1440 × 960. Mỗi màn hình chạy lần lượt VI, ZH và EN ở cả ba kích thước, tổng cộng 27 tổ hợp. Dùng phản hồi API mô phỏng từ bộ test để giữ cùng dữ liệu khi đổi ngôn ngữ. Các ca API chạy riêng trên MySQL thật. Phạm vi này chưa bao gồm kiểm tra mạng tại Trung Quốc đại lục hay toàn bộ nghiệm thu AT16.

| Màn hình | Cách kiểm tra và kết quả |
| --- | --- |
| Tiếp nhận | Sửa tên sản phẩm thành “Đèn LED IP66 · 100W”, đổi ngôn ngữ và kích thước. Giữ nguyên nháp. Kiểm tra tọa độ từng cặp và cuộn hết phiếu. Nội dung cuối nằm trên thanh thao tác, thanh này nằm trên điều hướng di động. |
| Tìm nguồn | Nhập tên “光耀照明 IP66” khi sửa báo giá. Nháp còn nguyên sau khi đổi ngôn ngữ. Chiều rộng trang không vượt khung nhìn ở cả ba ngôn ngữ. |
| Khách | Cuộn ngang đến NCC 10, kiểm tra mép cột tiêu chí, cột cuối và đưa tiêu điểm tới nút chọn. Nút hiện trọn trong khung. Giá 15 CNY, 52.500 ₫ mỗi đơn vị, tổng 10.500.000 ₫ cho 200 đơn vị, thông số 250W. |
| Trạng thái và định dạng | `k84-ui-locales.spec.tsx` kiểm tra tải, lỗi, thử lại, trống, từ chối 403, giữ FOB và kg, giá CNY bốn chữ số thập phân, số lượng, MOQ và thời điểm 2026-12-27T07:00:00Z khi đổi ngôn ngữ. |

## Kết quả tự động

- Docker MySQL 8.4 riêng `k84-db/k84`, áp dụng 81 migration. Jest đạt 36/36 ca trong 17 bộ API và nghiệp vụ.
- Vitest đạt 68/68 ca trong 21 bộ giao diện và nghiệp vụ web. ESLint trên các tệp TypeScript thay đổi và typecheck API, web đều đạt.
