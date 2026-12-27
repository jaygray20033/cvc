# K9.3 · Nghiệm thu giao diện Tìm nguồn hàng

## Đối chiếu bổ sung với Sales V3.1 và TQ V2.2

- Sales VN dùng tab có gạch chân, tiêu đề xanh lam cho bản gốc và xanh ngọc cho bản chuẩn hóa. Nút sửa nằm cùng hàng với tiêu đề khi đủ chỗ. Năm mục kiểm tra có vùng bấm riêng, giữ kích thước ô chọn khi nhãn xuống dòng.
- TQ dùng hàng ngang năm công cụ trên desktop, thu gọn trên màn hình hẹp, giữ nút hỏi VN. Phiếu tóm tắt hiển thị tối đa chín thông số. Thẻ phương án hiện đơn giá đã nhập và cột phải hiện tổng tiền của phương án đang chọn theo kết quả tính sẵn.
- Giao diện vẫn giữ điều hướng tài khoản theo quyền, nhóm nhập liệu và các bước duyệt từng tệp. Thẻ báo giá VN mở hồ sơ chi tiết. Không chép bộ chuyển kịch bản, ảnh mẫu hoặc số liệu minh họa. Hai ZIP không có mẫu khách hàng độc lập.

Các ảnh và kết quả bên dưới ghi lại lần nghiệm thu ban đầu, trước lần chỉnh bố cục bổ sung.

**27/12/2026 · Chấp nhận kỹ thuật 14 đối chiếu ở hai kích thước.** Đã kiểm tra các phiên khách, Sales VN và nhân viên TQ trên Chromium trong Docker. Không thay đổi giao diện sản phẩm hay quy tắc nghiệp vụ trong K9.3.

## Cách đọc ảnh

Mở từng mục bên dưới để xem hai bản cạnh nhau. Hàng trên là 1440 × 960, hàng dưới là 360 × 800. Nhấn ảnh để xem kích thước gốc. Tổng cộng 48 ảnh riêng biệt, gồm 20 ảnh trước và 28 ảnh sau. Mã phiếu và thông tin nhận dạng được che màu xám. Tất cả dữ liệu do bộ kiểm thử tạo.

- **Trước** dùng [K0.1](../e2e/phase-k/k0-1/README.md) tại `32cddb7`, mã giao diện và API trùng mốc `0a67283`. Chạy lại cả hai kích thước trên schema `k93before` với 68 migration và Redis riêng. Trong bản chạy tạm, đổi địa chỉ dịch vụ, thêm chụp theo vùng và chuyển nhóm của tài khoản thử sau khi công bố để kiểm tra 403.
- **Sau** dùng `dd69747` trên schema `k92` với 81 migration và dữ liệu mới cho từng lượt. Hai schema nằm trên MySQL 8.4 thử nghiệm dùng tmpfs, dùng chung kho SeaweedFS và Mailpit cục bộ của đợt kiểm thử. Không dùng tài khoản, tệp hoặc dịch vụ gửi thư thật.
- **Mẫu** dùng [Sales V3.1 và TQ V2.2](../todo-requirements.md#nguon). Đã mở bảy tình huống VN và màn hình TQ từ hai ZIP ngoại tuyến. Đánh giá theo nội dung, thứ tự thao tác và quyền. Mẫu tập trung desktop, giao diện điện thoại theo chuẩn 360 px của dự án. Phía khách đối chiếu với K0.1 và các mã AT.
- **Giới hạn** ở các mục 11–14, bản cũ chưa có thao tác tương đương nên dùng lại ảnh ở bước gần nhất, ghi rõ số ảnh. Các lần chạy khác phiếu, số NCC và tệp. Ở mục 07, hai ảnh minh họa hai loại xem trước khác nhau. Chấp nhận kỹ thuật không thay thế xác nhận của khách hàng.

## Kết quả kiểm tra

| Kiểm tra | Kết quả |
| --- | --- |
| Playwright và DB thật trong Docker | 1/1 luồng K0.1 và 1/1 luồng [K9.2 mở rộng](../e2e/k92-sourcing.spec.ts) đạt. Kiểm tra theo quyền, chờ, chia sẻ tệp, cập nhật, từ chối 403 và mở thông báo. |
| Bố cục | 28 lần kiểm tra chiều rộng trang hiện tại đạt. Ở 360 px, bảng so sánh TQ cuộn trong khung và tới được cột cuối. |
| Phụ thuộc ngoài | Hai phiên TQ chặn HTTP ngoài web và kho tệp nội bộ, theo dõi máy chủ WebSocket. Không ghi nhận đích ngoài khi mở phiếu, công cụ và đăng nhập lại. Chưa đo từ mạng Trung Quốc đại lục. |
| Tách dữ liệu mẫu | [Kiểm tra tự động](../e2e/phase-k/acceptance.ts) quét index.html, 117 JS và 2 CSS của Vite, tìm mã phiếu, model, tên hàng mẫu và lệnh mô phỏng. Không thấy các dấu hiệu đã liệt kê hoặc nút đổi vai, tua giờ, đặt lại demo trên các màn đã chụp. Dữ liệu QA được cấp qua DB thử. |
| Test thành phần | 11/11 đạt trên năm bộ K7.4–K7.6, K8.1 và K8.4. Vitest có cảnh báo chuyển phiên bản React Router. ESLint và TypeScript strict đạt trên hai tệp kiểm thử thay đổi. |

## Chạy lại bản hiện tại

Dùng [môi trường K9.2](k9-2-sourcing-e2e.md) trong Docker. Trỏ K93_WEB_DIST tới đúng thư mục đang phục vụ ở cổng 5192. Chỉ đưa ảnh `ui-*.png` đã kiểm tra vào bộ đối chiếu. Không lưu trace hoặc video tự động.

```sh
RUN_K92=1 RUN_K93=1 K93_WEB_DIST=/tmp/buildweb92 \
  pnpm exec playwright test e2e/k92-sourcing.spec.ts --output=/tmp/results-k93
pnpm --filter web exec vitest run src/test/k74-review.spec.tsx src/test/k75-update.spec.tsx \
  src/test/k76-history.spec.tsx src/test/k81-buyer-board.spec.tsx src/test/k84-ui-locales.spec.tsx
```

## Ảnh và quyết định theo màn hình

<details>
<summary>01 · Khách mở yêu cầu · AT01, AT16</summary>

**Chấp nhận.** Giữ tên hàng, số lượng và tiến độ. Khi chưa có báo giá, bản mới dành một vùng riêng để báo chưa có phương án. Số ảnh gốc của hai bộ dữ liệu khác nhau.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-01-buyer-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-01-buyer-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-01-buyer-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-01-buyer-360.png) |

</details>

<details>
<summary>02 · VN chờ khách · VN 5–8</summary>

**Chấp nhận.** Mẫu ghim lý do chờ trên phiếu. Bản mới thêm dải cảnh báo và gom ba tab dưới tiêu đề. Ở 360 px, thông tin ưu tiên vẫn nằm trên bản gốc chỉ đọc.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-02-vn-waiting-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-02-vn-waiting-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-02-vn-waiting-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-02-vn-waiting-360.png) |

</details>

<details>
<summary>03 · VN duyệt tệp · VN 9–12</summary>

**Chấp nhận.** Thay ô duyệt chung bằng trạng thái theo tệp. Ảnh và video có quyền xem TQ, PDF giữ nội bộ. Bản gốc và tệp bổ sung từ nhật ký nằm ở hai vị trí khác nhau.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-03-vn-review-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-03-vn-review-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-03-vn-review-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-03-vn-review-360.png) |

</details>

<details>
<summary>04 · TQ mở phiếu · TQ 3–7</summary>

**Chấp nhận.** Tóm tắt chỉ đọc, số lượng, giá mục tiêu và thông số nằm trước vùng nhập. Năm công cụ chuyển từ hàng ngang của mẫu sang cột trái ở desktop, thu vào nút công cụ trên điện thoại.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-04-cn-task-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-04-cn-task-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-04-cn-task-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-04-cn-task-360.png) |

</details>

<details>
<summary>05 · TQ nhập phương án · TQ 8–18</summary>

**Chấp nhận.** Bỏ bước chuyển sang tab thứ ba mới thấy thẻ NCC. Dùng các nhóm A–D và cột tiến độ, ở màn hẹp xếp theo chiều dọc. Biểu mẫu trống dù phiếu có giá mục tiêu.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-05-cn-entry-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-05-cn-entry-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-05-cn-entry-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-05-cn-entry-360.png) |

</details>

<details>
<summary>06 · VN nhận báo giá · VN 19–28</summary>

**Chấp nhận.** Giữ danh sách từng NCC như tình huống 4. Thẻ tóm tắt có trạng thái và nút mở hồ sơ thay cho nhập giá ngay ở dòng chọn. Năm thẻ của lần mới có thể có trạng thái khác nhau.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-06-vn-return-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-06-vn-return-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-06-vn-return-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-06-vn-return-360.png) |

</details>

<details>
<summary>07 · VN xem trước · VN 33–42</summary>

**Chấp nhận.** Bản cũ xem trước lần gửi đầu. Bản mới ở đây đối chiếu phương án khách đã nhận và bản sắp gửi, kể cả chỉ đổi giá. Chấp nhận thêm bước xác nhận theo phụ lục V3.1.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-07-vn-preview-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-07-vn-preview-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-07-vn-preview-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-07-vn-preview-360.png) |

</details>

<details>
<summary>08 · Khách so phương án · AT10, AT16</summary>

**Chấp nhận.** Cùng tổng 199.000.000 VND. Bản cũ gửi hai NCC, bản mới gửi đủ năm sau ba đợt. Trên điện thoại, đọc từng phương án thay cho bảng nhiều cột.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-08-buyer-proposals-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-08-buyer-proposals-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-08-buyer-proposals-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-08-buyer-proposals-360.png) |

</details>

<details>
<summary>09 · TQ mất quyền · AT14</summary>

**Chấp nhận.** Chuyển nhân viên CN01 sang CN02 rồi tải lại. Cả hai bản đều từ chối, không còn chi tiết cũ. Dùng lỗi quyền thật để đối chiếu thay vì đổi vai trong mẫu.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-09-cn-denied-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-09-cn-denied-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-09-cn-denied-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-09-cn-denied-360.png) |

</details>

<details>
<summary>10 · TQ mở tệp · TQ 3–4, 25</summary>

**Chấp nhận.** Từ ảnh nằm ngay trên phiếu sang hộp chi tiết chỉ đọc, cuộn bên trong để xem tệp đã duyệt. Ảnh chụp sau khi VN bổ sung tài liệu E27.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-10-cn-files-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-10-cn-files-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-10-cn-files-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-10-cn-files-360.png) |

</details>

<details>
<summary>11 · Khách nhận cập nhật · VN 33–42, AT11</summary>

**Chấp nhận.** Bản cũ từ chối cập nhật sau công bố nên vẫn hiện 199.000.000 VND. Sau khi Sales xác nhận, bản mới hiện 250.740.000 VND cho NCC 01. Ảnh trước lấy từ mục 08.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-08-buyer-proposals-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-11-buyer-update-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-08-buyer-proposals-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-11-buyer-update-360.png) |

</details>

<details>
<summary>12 · TQ so giá · TQ 21–22</summary>

**Chấp nhận.** Bản cũ nhập thẻ. Bản mới có thêm bảng đối chiếu 45.000, 41.800 và 47.200 CNY. Không tự chọn giá rẻ nhất. Ảnh trước lấy từ mục 05.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-05-cn-entry-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-12-cn-compare-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-05-cn-entry-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-12-cn-compare-360.png) |

</details>

<details>
<summary>13 · VN gửi từng phần · VN 29–30, 42</summary>

**Chấp nhận.** Từ chọn một lần sang xem lại sau đợt 3/5. Hai phương án còn lại được gửi tiếp. SLA giữ thời điểm hoàn thành đầu tiên. Ảnh trước lấy từ mục 06.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-06-vn-return-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-13-vn-partial-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-06-vn-return-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-13-vn-partial-360.png) |

</details>

<details>
<summary>14 · TQ nhận phản hồi · TQ 19–20, 25 · VN 13–18</summary>

**Chấp nhận.** Thay vùng hỏi đáp cạnh phiếu bằng luồng trao đổi mở đúng tin qua thông báo. Kiểm tra riêng phản hồi và bản sửa E27. Ảnh trước lấy từ mục 04.

| Trước Phase K | Sau Phase K |
| --- | --- |
| ![Trước 1440 px](../e2e/phase-k/k9-3/before/ui-04-cn-task-1440.png) | ![Sau 1440 px](../e2e/phase-k/k9-3/after/ui-14-cn-thread-1440.png) |
| ![Trước 360 px](../e2e/phase-k/k9-3/before/ui-04-cn-task-360.png) | ![Sau 360 px](../e2e/phase-k/k9-3/after/ui-14-cn-thread-360.png) |

</details>
