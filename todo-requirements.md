# CVC · Theo dõi nâng cấp xử lý phiếu Việt Nam và Trung Quốc

**Đợt yêu cầu 24/12/2026 · Sales Việt Nam V3.1 · Tìm nguồn Trung Quốc V2.2**
Mốc đối chiếu mã nguồn `0a67283`. Dùng mã **K** cho đợt mới để tách khỏi [các đợt trước](docs/plans-todo.md). Đây là kế hoạch triển khai đề xuất. Các ô trống biểu thị việc cần làm hoặc cần kiểm chứng lại theo đặc tả mới.

**Mục tiêu nghiệm thu** — Cùng một mã phiếu đi từ khách → Sales VN → đội TQ → Sales VN → khách. Mỗi bên thấy đúng thông tin được phép. Từng nhà cung cấp (NCC) có thể bổ sung, duyệt và gửi nhiều lần. Khách chỉ thấy phiên bản đã gửi gần nhất của từng NCC.

## Bảng tiến độ

| Nhóm      | Hạng mục                                    | Đã đạt / tổng |
| --------- | ------------------------------------------- | ------------: |
| [K0](#k0) | Đối chiếu và chốt phạm vi                   |           3/3 |
| [K1](#k1) | Dữ liệu, quyền và phiên bản                 |           5/5 |
| [K2](#k2) | Sales Việt Nam tiếp nhận và chuyển phiếu    |           3/6 |
| [K3](#k3) | Trao đổi VN ↔ TQ và bổ sung phiếu           |           0/4 |
| [K4](#k4) | Không gian làm việc và công cụ tìm nguồn TQ |           0/6 |
| [K5](#k5) | Từng phương án TQ và bàn giao về Việt Nam   |          0/11 |
| [K6](#k6) | Sales VN kiểm tra và duyệt từng NCC         |           0/5 |
| [K7](#k7) | Gửi khách theo đợt và cập nhật V3.1         |           0/6 |
| [K8](#k8) | Phía khách, thông báo và tương thích        |           0/4 |
| [K9](#k9) | Kiểm thử tích hợp và bàn giao               |           0/4 |
| **Tổng**  | **10 nhóm**                                 |     **11/54** |

**Đã hoàn thành K2.3. Tiếp theo là K2.4.** Đã lưu [bộ đối chứng K0.1](e2e/phase-k/k0-1/README.md). Đã chốt [8 quyết định K0.2](#chot). Mỗi dòng có một ô duy nhất ở phần chi tiết. Khi bắt đầu, thêm mã vào nhật ký cuối file. Khi hoàn thành, tick ô, cập nhật số ở bảng trên và gắn bằng chứng. Không tính một việc đã xong chỉ vì thấy giao diện tương tự trong demo.

- **P0** — Phải có để luồng chính chạy đúng, bảo vệ dữ liệu và tránh gửi nhầm.
- **P1** — Hoàn thiện công cụ, giao diện và vận hành. Vẫn thuộc phạm vi nghiệm thu.
- Thứ tự đề xuất **K0 → K1 → K2 và K3 → K4 → K5 → K6 → K7 → K8 → K9**. Sau khi thống nhất hợp đồng dữ liệu K1, có thể làm giao diện hai phía độc lập. Khép kín luồng bổ sung K3 với K4–K7 trước khi nghiệm thu tổng thể.
- [Nguồn và phạm vi](#nguon) · [Điểm cần chốt](#chot) · [Kịch bản nghiệm thu](#test) · [Nhật ký](#log)

<a id="nguon"></a>

## Tài liệu đối chiếu và nguyên tắc đọc

| Mã       | Tệp khách gửi                                                                                                                                            | Dùng để kiểm tra                                                                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VN       | [Nội dung xử lý phiếu phía Việt Nam](<requirements/Nội dung chỉnh sửa và cập nhật chức năng và giao diện xử lý phiếu phía việt nam.pdf>)                 | 42 trang. Tr. 1–18 tiếp nhận và bổ sung, 19–30 duyệt và gửi, 31–32 luồng cũ, 33–42 phụ lục V3.1.                                                                                          |
| TQ       | [Cập nhật tài khoản tìm nguồn TQ](<requirements/các phần cập nhật và chỉnh sửa bên giao tài khoản kiếm nguồn hàng TQ.pdf>)                               | 26 trang. Tr. 1–18 lập phương án, 19–23 trao đổi và gửi, 24 bảng nghiệm thu, 25–26 bổ sung hai chiều.                                                                                     |
| Mẫu VN   | [Demo Sales V3.1](requirements/CVC-Sale-Viet-Nam-V3.1.zip) · [Hướng dẫn 3 trang](<requirements/hướng dẫn mở demo website xử lý phiếu phía việt nam.pdf>) | Giải nén, mở `CVC-Sale-Viet-Nam-V3.1.html` trên Chrome. Phiếu “Đèn bulb LED 10W”, 7 tình huống. Đổi tình huống nạp lại dữ liệu mẫu, dùng các nút trong phiếu khi kiểm tra chuỗi thao tác. |
| Mẫu TQ   | [Demo TQ V2.2](requirements/CVC-Trung-Quoc-V2.2.zip) · [Hướng dẫn 2 trang](<requirements/cách mở xem trang demo và chức năng.pdf>)                       | Dùng đúng ZIP V2.2 đã giao. Đọc `DOC-TRUOC.txt`, mở `Xem-giao-dien.html` → `CVC-Demo.html`, đối chiếu 3 tình huống.                                                                       |
| Trao đổi | [Ảnh 17h53m09](<requirements/Screenshot 2026-12-24 175309.png>) · [Ảnh 17h53m42](<requirements/Screenshot 2026-12-24 175342.png>)                        | Đối chiếu cặp PDF và demo từng phía. Ghi riêng đề xuất thay đổi để thống nhất với khách.                                                                                                  |

**Quy tắc ưu tiên.** Với cập nhật sau khi gửi, áp dụng VN tr. 33–42 thay phần mâu thuẫn ở tr. 31–32. Kể cả chỉ sửa giá, Sales phải so sánh, duyệt lại, xem trước và xác nhận gửi. Lưu nháp, phản hồi nội bộ hoặc duyệt riêng đều chưa được phép thay đổi bản khách thấy. TQ tr. 25–26 bổ sung cho quy trình ở tr. 1–24.

**Phạm vi.** Demo minh họa thao tác và bố cục máy tính. Giữ nhận diện CVC, phân quyền, đa ngôn ngữ và SLA đang vận hành. Bản thật lưu trên máy chủ. Không đưa dữ liệu mẫu, hình minh họa chưa có quyền, đổi vai, tua giờ, tạo phản hồi giả, nút đặt lại demo hoặc trạng thái nghiệp vụ lưu trong trình duyệt vào production. Kiểm tra 360 px theo chuẩn dự án. Không mở thêm cổng NCC, thay quy trình thanh toán hay tự đổi hợp đồng Deal Room trong đợt này.

## Đã có gì và cần sửa ở đâu

| Khu vực            | Điểm xuất phát trong kho mã                                                                                                                                                                             | Khoảng cách cần xử lý                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quy tắc và dữ liệu | [Kiểu dùng chung](packages/shared/src/sourcing-ops.ts) · [Prisma](apps/api/prisma/schema.prisma)                                                                                                        | Đã có phiếu gốc, phiếu chuẩn, SLA, phân công, tác vụ TQ và phương án. Checklist VN hiện 4 mục. Mốc hoàn thành chung chưa mô tả được nhiều đợt và nhiều phiên bản mỗi NCC. |
| Tiếp nhận          | [Trang Sales](apps/web/src/features/staff/pages/VnIntakeWorkspacePage.tsx) · [Dịch vụ VN](apps/api/src/sourcing-ops/vn-intake.service.ts)                                                               | Tận dụng nhận phiếu, nhật ký, chuẩn hóa, chuyển đội và xuất phương án. Bổ sung người nói, liên kết tệp, 5/5, bản gửi cố định và duyệt riêng.                              |
| Tệp và dịch        | [Duyệt tệp](apps/api/src/sourcing-ops/rfq-file-review.ts) · [Truy cập tệp](apps/api/src/sourcing-ops/rfq-files.controller.ts) · [Dịch phiếu](apps/api/src/sourcing-ops/rfq-translation.service.ts)      | Giữ phê duyệt từng tệp trước khi chia sẻ sang TQ. Quyền TQ xem tệp khách và quyền khách xem tệp NCC là hai quyết định riêng.                                              |
| Tìm nguồn          | [Trang TQ](apps/web/src/features/staff/pages/CnSourcingWorkspacePage.tsx) · [Dịch vụ TQ](apps/api/src/sourcing-ops/cn-sourcing.service.ts) · [Cụm ngành](packages/shared/src/cn-industrial-clusters.ts) | Đã có nhận phiếu, hỏi đáp, tra kho và gửi kết quả. Cần thay cách khóa theo `completedAt` một lần bằng theo dõi từng phương án, từng đợt.                                  |
| Kho và báo giá     | [Dịch vụ kho](apps/api/src/sourcing-ops/sourcing-warehouse.service.ts) · [Dữ liệu đầu vào TQ](apps/api/src/sourcing-ops/cn-sourcing.dto.ts)                                                             | Tận dụng hồ sơ, sản phẩm, báo giá theo thời điểm, hỏi lại giá và quyền xem giá vốn. Tách lịch sử khỏi dữ liệu đang nhập.                                                  |
| Khách hàng         | [Chi tiết phiếu khách](apps/web/src/features/buyer/pages/BuyerRfqDetailPage.tsx) · [Kiểm thử J7.1](e2e/j71-sourcing.spec.ts)                                                                            | Giữ so sánh và mở Deal Room của khách. Bổ sung cập nhật theo từng NCC, kiểm tra phạm vi công khai và hồi quy cả hai kiểu tài khoản NCC.                                   |

<a id="chot"></a>

## Quyết định đã chốt trước khi triển khai

Chủ dự án xác nhận 8/8 ngày 24/12/2026. Xem [bảng quyền, ngoại lệ và kết quả DB riêng](docs/decisions-k0-2.md). Áp dụng Q1–Q8 cho kiểm thử K9.1 và K9.2.

| Mã  | Quyết định                                                                                                                                                                             | Mã phụ thuộc                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Q1  | Chỉ chủ phiếu xem tên, địa chỉ doanh nghiệp, chứng nhận đã duyệt khi đã gửi. Che liên hệ, nguồn và giá vốn cả trong tệp.                                                               | K6.1, K6.3, K6.4, K7.1, K7.4, K7.5, K8.1, K8.3                                                         |
| Q2  | Sales phụ trách hoặc trưởng VN đủ quyền nhập giá và tỷ giá dự kiến, tự duyệt, cố định theo lần gửi. Làm tròn nửa lên 2 số lẻ VND trước khi nhân lượng. Chưa rõ lượng chỉ hiện đơn giá. | K1.1, K1.2, K6.2, K6.4, K7.3, K7.5, K7.6, K8.1                                                         |
| Q3  | Khóa bảng khi chọn, bản thay đổi trước khi chọn phải xác nhận lại. Thay đổi sau đó qua Deal Room.                                                                                      | K1.1, K1.3, K7.2, K7.5, K8.1, K8.2                                                                     |
| Q4  | Cho xác nhận không tệp nếu đủ thông số, dùng MOQ khảo sát khi chưa rõ lượng. Chờ khách dừng SLA, ghi kênh, giờ và nội dung trả lời để tiếp tục. Giữ dấu trễ.                           | K1.5, K2.2, K2.3, K2.4, K2.6, K3.3, K7.2                                                               |
| Q5  | Tin nội bộ chỉ dịch phần chữ đã lọc khi bấm Dịch qua Google, Gemini, OpenRouter miễn phí. Web và email theo cấu hình, Zalo và điện thoại ghi nhận thủ công.                            | K2.3, K2.4, K3.1, K4.5, K8.3                                                                           |
| Q6  | Tối đa 15 MB/tệp hoặc mức thấp hơn hiện có. Hạn mức theo nhóm, Sales phụ trách hoặc trưởng VN duyệt và thu hồi cả bản cũ. Link tối đa 5 phút.                                          | K1.2, K1.4, K2.4, K2.5, K2.6, K3.1, K3.4, K4.2, K5.1, K5.3, K5.6, K6.3, K7.4, K8.1                     |
| Q7  | Cho nhiều model cùng pháp nhân, tối đa 10 phương án/phiếu và 10 bậc giá/phương án. Không giới hạn đợt hợp lệ. Khách chỉ thấy bản đã gửi.                                               | K1.1, K1.2, K4.6, K5.2, K5.4, K5.10, K5.11, K6.5, K7.1, K7.2, K7.3, K8.1                               |
| Q8  | Trưởng VN, Superadmin và Admin vận hành được phân công lại. Chuyển lịch sử và thông báo đúng phạm vi, thu hồi bên cũ. Thiếu chung khóa cả phiếu, thiếu riêng khóa từng NCC.            | K1.1, K1.3, K2.2, K2.6, K3.1, K3.2, K3.3, K3.4, K4.2, K5.8, K5.10, K5.11, K6.4, K6.5, K7.2, K7.5, K8.3 |

<a id="k0"></a>

## K0 · Đối chiếu và chốt phạm vi

- [x] **K0.1 · P0 · Lập bộ đối chứng trước khi sửa** (VN 1–3, 33, TQ 1–4, 24). [Biên bản, ảnh và đối chiếu 7 tình huống VN + 3 thẻ TQ](e2e/phase-k/k0-1/README.md) · [Kết quả API](e2e/phase-k/k0-1/baseline.json) · [Playwright](e2e/k01-sourcing-baseline.spec.ts). Xác nhận trên DB riêng với ba tài khoản. Bản hiện tại đóng yêu cầu sau lời đáp, chặn gửi thêm và chặn cập nhật sau công bố. Theo dõi ở K3, K5 và K7.
- [x] **K0.2 · P0 · Chốt quyền và các trường hợp ngoại lệ** (Q1–Q8). [Bảng quyền và tình huống cho phép, từ chối](docs/decisions-k0-2.md). Đã gắn mã quyết định vào các việc phụ thuộc, kiểm tra 4 ca hiện trạng trên MySQL riêng.
- [x] **K0.3 · P1 · Chốt bố cục và từ điển trạng thái**. [Đối chiếu desktop và từ điển VI/ZH/EN](docs/k0-3-layout.md) · [Phác thảo tương tác](docs/k0-3-layout.html). Đã chốt cách xếp theo nhóm VN, nút Công cụ và lối tắt Hỏi VN, tiến độ TQ và cột tiêu chí cố định trên mobile.

<a id="k1"></a>

## K1 · Dữ liệu, quyền và phiên bản

- [x] **K1.1 · P0 · Tách vòng đời phiếu và phương án** (VN 12–18, 25–42, TQ 23–26). Vẽ bảng chuyển trạng thái dùng chung cho phiếu, yêu cầu bổ sung, từng phương án và đợt gửi. Phân biệt bản gốc khách, bản VN đang sửa, bản VN đã chuyển, bản TQ đã giao, bản Sales đang duyệt và bản khách đã nhận. Mỗi lần gửi lưu bản cố định có số phiên bản, người, thời điểm và bản trước. Bản nháp không đổi bản đã gửi. [Áp dụng Q2, Q3, Q7, Q8](#chot). [Bảng chuyển trạng thái](docs/k1-1-lifecycle.md) · [Kiểm thử](apps/api/src/sourcing-ops/k11-lifecycle.spec.ts).
- [x] **K1.2 · P0 · Bổ sung cấu trúc lưu trữ** (sau K1.1). Lưu lượt trao đổi, người nói, tệp nguồn, phiên bản và quyền theo chiều chia sẻ, yêu cầu gắn nhóm hoặc NCC, checklist theo phiên bản, đợt gửi và các thành viên của đợt. Liên kết được phiếu → tác vụ → NCC → sản phẩm → lần báo giá → phương án cho khách. Migration chỉ thêm mới. Kiểm tra phiếu cũ 4/4, đã chuyển, đã gửi một phần, đã có deal. Không suy diễn xác nhận an toàn tệp hoặc phát lại thông báo cũ. [Áp dụng Q2, Q6, Q7](#chot). [Cấu trúc và biên bản](docs/k1-2-storage.md).
- [x] **K1.3 · P0 · Ràng buộc thao tác trên máy chủ** (VN 3, 12, TQ 20, 23). Khóa nhận phiếu cho một người, xác minh người phụ trách, đội và quyền đối tượng ở cả API, tệp, thông báo và kết nối thời gian thực. Chặn ghi đè khi hai tab sửa cùng phiên bản, trả lỗi có cách tải lại. Gửi hai lần cùng nội dung chỉ tạo một đợt, một lịch sử, một bộ thông báo. Nếu ghi lỗi giữa chừng, không có đợt gửi dở. [Áp dụng Q3, Q8](#chot). [Giao thức và kiểm thử](docs/k1-3-commands.md).
- [x] **K1.4 · P0 · Quyền tệp theo lần gửi** (VN 8–10, 23, 38). Mỗi quyết định gắn đúng tệp và phiên bản, người duyệt, thời gian và phạm vi. Kiểm tra quyền cả xem trước, ảnh nhỏ, mở bản gốc và tải. Không cho đoán mã tệp để truy cập chéo. Thay tệp cùng tên vẫn phải duyệt lại. Kiểm tra đường dẫn hết hạn, thu hồi và tệp cũ theo Q6. [Áp dụng Q6](#chot). [Quyền tệp và kiểm thử](docs/k1-4-files.md).
- [x] **K1.5 · P0 · Đồng hồ 48 giờ và nhật ký** (VN 5–7, 30). Dùng thời gian máy chủ, ghi thời điểm dừng, tiếp tục, tổng chờ qua nhiều vòng và thời điểm gửi khách hợp lệ lần đầu. Kiểm tra khoảng chờ dài, tải lại, hai sự kiện trùng và quá hạn. Gửi TQ, lưu nháp, duyệt và gửi bổ sung không được đặt lại đồng hồ. Ghi hành động và phiên bản, tránh ghi nội dung nhạy cảm vào log kỹ thuật. [Áp dụng Q4](#chot). [Đồng hồ và kiểm thử](docs/k1-5-sla.md).

<a id="k2"></a>

## K2 · Sales Việt Nam tiếp nhận và chuyển phiếu

- [x] **K2.1 · P1 · Sắp lại trang tiếp nhận** (VN 1–3). Đầu trang hiện mã, tên hàng, trạng thái, thời gian còn lại, người phụ trách. Ba tab “Phiếu yêu cầu”, “Trao đổi nội bộ” có bộ đếm và “Phương án NCC”. Trái là phiếu khách chỉ đọc, phải là bản chuẩn hóa. Bỏ khối gợi ý kho khỏi trang này, giữ kho ở màn hình chuyên dùng. Giữ nhật ký và thanh hành động cố định, không che ô nhập. [Bố cục và kiểm thử](docs/k2-1-vn-intake.md).
- [x] **K2.2 · P0 · Tự điền và sửa theo nhóm** (VN 3–4). Đối chiếu tên, ngành cha/con, thông số động, số lượng, đơn vị, nhu cầu, mô tả, tệp, kênh và giá mục tiêu. Chỉ mở sửa nhóm bên phải, có lưu và hủy. Gợi ý đội theo ngành đang hoạt động, hỗ trợ đổi có xác nhận. Giữ dịch phiếu đã cấu hình và bản gốc. Giá mục tiêu là tham khảo. Sửa một nhóm chỉ bỏ xác nhận liên quan. [Áp dụng Q4, Q8](#chot). [Lưu theo nhóm](docs/k2-2-intake-groups.md).
- [x] **K2.3 · P0 · Hỏi khách và chờ bổ sung** (VN 5–6). Bắt buộc câu hỏi cụ thể, chặn toàn khoảng trắng. Hiển thị đủ và chỉ các kênh khách đã chọn, không để Sales tự chọn kênh khác. Phân biệt ghi nhận liên hệ và gửi thành công theo Q5. Ghim lý do chờ, khóa chuyển TQ và dừng SLA. Ghi chú Sales không làm chạy lại giờ. Ghi nhận phản hồi khách mới tiếp tục thời gian còn lại, thiếu tiếp thì mở vòng chờ mới. [Áp dụng Q4, Q5](#chot). [Quy tắc liên hệ và kiểm thử](docs/k2-3-customer-wait.md).
- [ ] **K2.4 · P0 · Nhật ký hai chiều và dùng lại tệp** (VN 7–8). Sắp theo thời gian, hiện người nói, người ghi, kênh, thời điểm, nội dung, ảnh, video và PDF. Phản hồi khách không tự sửa thông số. Cho đưa tệp từ lời khách vào phiếu đúng một lần, giữ liên kết về tin gốc, không cần tải lên lại. Tệp vừa thêm ở trạng thái chờ kiểm tra. [Áp dụng Q4, Q5, Q6](#chot).
- [ ] **K2.5 · P0 · Duyệt từng tệp cho đội TQ** (VN 9–10). Có ảnh nhỏ, phóng to, đóng về đúng vị trí, phát video và mở PDF gốc. Báo lỗi đọc tệp và cho bổ sung bản thay thế. Yêu cầu mở xem, kiểm tra số điện thoại, logo, mã QR, địa chỉ và liên hệ, xác nhận an toàn trước khi cho phép. Có lựa chọn giữ nội bộ, xét lại trước khi gửi. Tệp thay đổi làm mất xác nhận tệp và bảo mật liên quan. [Áp dụng Q6](#chot).
- [ ] **K2.6 · P0 · Kiểm tra 5/5 và xác nhận đích** (VN 11–12). Năm mục gồm (1) sản phẩm, ngành và đội, (2) số lượng, đơn vị và nhu cầu, (3) đủ thông số, (4) mọi tệp đã có quyết định, (5) bảo mật thông tin khách. Bỏ mục kiểm tra bản dịch. Chỉ mở mục 4 sau khi tất cả tệp có quyết định. Máy chủ chặn gửi khi thiếu xác nhận hoặc còn chờ khách. Hộp xác nhận hiện ngành mới nhất ngay sau tên sản phẩm, đội nhận và số tệp chia sẻ. Nếu sai, đóng và chọn “Điều chỉnh”. Ví dụ duyệt 2/3 thì TQ nhận đúng 2, không nhận danh tính, kênh hoặc nhật ký khách. Lưu nháp không gửi. Xem được bản thực tế đã chuyển. [Áp dụng Q4, Q6, Q8](#chot).

<a id="k3"></a>

## K3 · Trao đổi VN ↔ TQ và bổ sung phiếu

- [ ] **K3.1 · P0 · Hội thoại nội bộ theo mã phiếu** (VN 13–18, TQ 19–20, 25). Hiện bên gửi, nhân viên, đội, thời điểm, bản gốc và phần dịch theo Q5. Chỉ đính tệp đúng quyền. Chuông và bộ đếm mở đúng phiếu, đúng tin. Giữ nội dung khi lỗi, thử lại không trùng. Không có thao tác đóng vai bên kia. Tách hoàn toàn khỏi chat với khách và Deal Room. [Áp dụng Q5, Q6, Q8](#chot).
- [ ] **K3.2 · P0 · Phân biệt tin thường và yêu cầu** (VN 13–14, TQ 19). Tin thường không sinh việc. Yêu cầu có mã riêng, nội dung cụ thể và nhóm cần sửa gồm sản phẩm, thông số, tệp hoặc ghi chú. Mở đúng phần chỉnh sửa VN từ yêu cầu. Theo dõi độc lập nhiều yêu cầu cùng phiếu, có số việc còn thiếu. [Áp dụng Q8](#chot).
- [ ] **K3.3 · P0 · Hai điều kiện hoàn thành** (VN 15–17). Mỗi yêu cầu chạy 0/2 → 1/2 → 2/2 theo bất kỳ thứ tự nào. Một bước là trả lời có nội dung ngay dưới yêu cầu gốc. Bước kia là gửi bản mới có thay đổi đúng nhóm. Với yêu cầu tệp phải có tệp mới được duyệt và chuyển. Tin chung, tệp chỉ trong chat, lưu nháp, gửi lại y nguyên hoặc sửa nhầm nhóm đều không được tính. Không đóng nhầm yêu cầu khác. [Áp dụng Q4, Q8](#chot).
- [ ] **K3.4 · P0 · Chuyển bản bổ sung và đối chiếu** (VN 14–18, TQ 25). Thêm dòng tên, giá trị, đơn vị và tệp từ trình sửa. Đánh dấu thay đổi cũ → mới, xem được bản đang áp dụng và lịch sử hai bên. Thử bổ sung đui E27 và kích thước 60 × 110 mm, giữ 3500 K. Chỉ trả lời chat thì phiếu TQ vẫn thiếu E27. Sau khi gửi lại, rà B và D của các phương án bị tác động, giữ bản đã bàn giao trước đó. [Áp dụng Q6, Q8](#chot).

<a id="k4"></a>

## K4 · Không gian làm việc và công cụ tìm nguồn TQ

- [ ] **K4.1 · P1 · Mở phiếu là nhập phương án được ngay** (TQ 1–4). Đầu trang có mã, đội, SLA, chuyển VI/ZH, tóm tắt chỉ đọc gồm sản phẩm, số lượng, thông số, tệp và giá mục tiêu tham khảo. Nút “Phiếu khách” mở bản đầy đủ rồi quay về đúng vị trí. Thanh 5 công cụ cố định, giữa là phương án, bên phải là tiến độ, so sánh và việc thiếu, dưới là lưu, xem trước, gửi. Không buộc qua từng bước mới được nhập.
- [ ] **K4.2 · P0 · Đúng nội dung và đúng người xem** (TQ 3–4, 20, 25). Đối chiếu bản VN đã gửi, ảnh phóng lớn, video phát được, PDF mở hoặc tải, liên kết an toàn mở tab mới. Ẩn tên, công ty, liên hệ và tệp nội bộ của khách khỏi cả phản hồi API. Đổi ngôn ngữ giữ quyền, thời gian và dữ liệu. Mở phiếu trống có 1 thẻ 0%, giá chưa có hiển thị “—”. Mục tiêu 4,50 CNY không tự điền vào giá NCC và cho phép chào cao hơn. [Áp dụng Q6, Q8](#chot).
- [ ] **K4.3 · P1 · Công cụ 1 và 2, tra địa bàn và kênh** (TQ 5). Tìm tỉnh, thành phố, cụm ngành trong bộ 31 địa bàn, lọc vùng và ngành ưu tiên, sao chép từ khóa Trung. Đánh dấu hoặc bỏ dấu kênh đã tra, ví dụ 3/6. Gồm kho TTH đã đăng ký, 1688, Alibaba.com, B2B khác, chợ sỉ/trung tâm thương mại/cụm xưởng, hội chợ/hiệp hội/quan hệ. Thao tác này không tự tạo NCC hay báo giá. Chỉ mở trang ngoài khi bấm.
- [ ] **K4.4 · P1 · Công cụ 3, tra kho NCC** (TQ 8–10). Gộp danh sách đã tham gia và chưa tham gia, tìm theo tên, thành phố, mã, model, lọc trạng thái TTH, giữ kết quả khi quay lại. Bốn tab gồm tổng quan pháp lý và liên hệ, hồ sơ và ảnh gốc, sản phẩm và video, lịch sử và đánh giá. Xem chứng nhận, thông số, giá theo ngày và lượng, mẫu, đơn và đánh giá theo quyền kho.
- [ ] **K4.5 · P1 · Công cụ 4 và 5, mẫu hỏi giá và hỏi VN** (TQ 6, 19–20). Sinh mẫu VI/ZH từ sản phẩm, lượng, thông số, mẫu, đóng gói. Hỏi giá, MOQ, thời gian, thuế, giao, thanh toán, hồ sơ và khác biệt. Loại giá mục tiêu và liên hệ khách. Cho sửa từng ngôn ngữ, sao chép, khôi phục cả hai, giữ nguyên báo giá. Không tự gửi ra ngoài. “Hỏi đội Việt Nam” mở đúng hội thoại K3. [Áp dụng Q5](#chot).
- [ ] **K4.6 · P0 · Quản lý thẻ và bản nháp** (TQ 7–10, 22). Tạo mới hoặc lấy từ kho, dùng lại thẻ trống. Chuyển thẻ giữ dữ liệu và nhảy nhanh đến phần C. Khi đã thêm, đưa về đúng thẻ. Dùng Boda BD-5E có giá cũ 4,60 để kiểm tra chỉ lấy hồ sơ và tên sản phẩm, để trống giá mới. Chỉ bỏ thẻ nháp sau hộp xác nhận tên, model, số tiền. Hủy thì giữ nguyên, bỏ thẻ cuối trả về một thẻ trống. Không xóa dữ liệu kho. Lưu trên máy chủ và đăng nhập lại phải khôi phục đúng người, phiếu, thẻ, tệp và ghi chú. [Áp dụng Q7](#chot).

<a id="k5"></a>

## K5 · Từng phương án TQ và bàn giao về Việt Nam

- [ ] **K5.1 · P0 · A — Hồ sơ doanh nghiệp** (TQ 11–13). Bắt buộc tên pháp lý tiếng Trung, mã 18 ký tự chữ và số được chuẩn hóa in hoa, loại hình, tỉnh, thành phố, địa chỉ, sản phẩm chính, đầu mối, điện thoại hoặc WeChat và kênh tìm lần này. Hỗ trợ tên Anh, năm thành lập, quy mô, khu công nghiệp, chứng chỉ, website và link 1688. Tách 4 nhóm tệp gồm giấy phép, danh thiếp hoặc chứng cứ, PDF năng lực, ảnh nhà xưởng. Cho bỏ tệp chọn nhầm trước khi lưu. [Áp dụng Q6](#chot).
- [ ] **K5.2 · P0 · A — Định danh và nguồn** (TQ 11–13). So trùng tức thì và kiểm lại lúc lưu với cả kho và các thẻ cùng phiếu. Trùng tên thì cảnh báo, trùng mã thì khóa hoàn tất A đến khi liên kết đúng hoặc sửa. Liên kết điền chỗ thiếu và khôi phục đúng tên, mã pháp lý. Đúng định dạng chưa đồng nghĩa đã xác minh. Lưu riêng nguồn đầu tiên, trạng thái TTH, kênh lần này và danh sách kênh đã tra. Ghi URL, khu/sạp hoặc tên hội chợ/gian hàng tương ứng. Giữ “Liên hệ lại trực tiếp” theo J5.2, tránh tính thành nguồn 1 hay lần tìm mới. [Áp dụng Q7](#chot).
- [ ] **K5.3 · P0 · B — Sản phẩm thực tế so với yêu cầu** (TQ 14). Hiện hai cột theo từng thông số động, tên sản phẩm, model, thương hiệu. Cho sao chép yêu cầu sau cảnh báo ghi đè, tính lại khác biệt và bỏ xác nhận cũ. Thử với 9 dòng mẫu và số dòng khác. Dòng trống hoặc chưa biết không được coi là khớp. Khác kể cả tốt hơn phải giải thích, nêu phương án thay thế và xác nhận lại với NCC. Cần ít nhất một ảnh sản phẩm, hỗ trợ catalogue, tài liệu kỹ thuật, video hoặc link. Không sửa phiếu gốc. [Áp dụng Q6](#chot).
- [ ] **K5.4 · P0 · C — Giá, MOQ và bậc số lượng** (TQ 15). Nhập giá CNY thực tế dương, lượng và MOQ dương, lượng ≥ MOQ, đơn vị, thuế, hiệu lực. Bậc nếu có phải tăng, không chồng, chỉ bậc cuối được mở và có bậc phủ lượng báo. Khi giá khác bậc tương ứng, chặn đến khi sửa hoặc áp dụng bậc. Hiện lại tổng ngay bằng Decimal. Thử 10.000 × 4,80 = 48.000 CNY rồi áp dụng 4,50 = 45.000 CNY. Không tự cộng thuế hoặc vận chuyển. [Áp dụng Q7](#chot).
- [ ] **K5.5 · P0 · C — Giao và thanh toán sơ bộ** (TQ 15–16). Hỗ trợ EXW, FOB, CIF, DDP, FCA và DAP, nơi giao hoặc cảng, số ngày sản xuất dương. Thanh toán có đủ 100%, đặt cọc lớn hơn 0 và dưới 100% kèm thời điểm trả phần còn lại, trả chậm với số ngày nguyên dương, cách khác có mô tả, và “Chưa xác nhận” tách khỏi bỏ trống. Nhập cọc 35% phải hiện 65%. Đây là điều kiện chào hàng, không tạo khoản thu, chi hay vận đơn.
- [ ] **K5.6 · P0 · C — Mẫu, đóng gói và chứng từ** (TQ 16). Trả lời riêng từng mục đáp ứng hoặc không. Nếu không đáp ứng thì yêu cầu lý do và giải pháp thay thế. Thử 2 bóng mẫu, yêu cầu 100 cái/thùng nhưng chỉ đáp ứng 50 cái/thùng × 200 thùng. Phí mẫu không âm. Hỗ trợ logo, OEM, bảo hành và tệp báo giá gốc PDF, Excel, ảnh chỉ dùng nội bộ. [Áp dụng Q6](#chot).
- [ ] **K5.7 · P0 · D — Sáu xác nhận thủ công** (TQ 17). Gồm đã liên hệ, pháp lý, giá và MOQ, thông số, năng lực cung ứng, điều kiện sơ bộ. Sửa liên hệ, mã, giá hoặc bậc giá bỏ dấu tương ứng. Đổi lượng kiểm tra lại giá và năng lực. Đổi thông số kiểm tra lại B và D. Sửa ngày sản xuất, giao, thanh toán, mẫu hoặc đóng gói bỏ dấu điều kiện. Giữ mục không liên quan và NCC khác. Tách ưu điểm, hạn chế, lưu ý, nhận xét từng NCC khỏi ghi chú bàn giao chung.
- [ ] **K5.8 · P0 · Tính tiến độ và điều hướng lỗi** (TQ 18). Mỗi phần A, B, C, D chỉ cộng 25% khi toàn phần hợp lệ. D đạt 3/6 vẫn cộng 0%. Tính lại ngay khi sửa ở giao diện và kiểm tra lại phía máy chủ. Bấm mục thiếu mở đúng thẻ, đúng trường. Một NCC 50% không chặn NCC khác đã đạt 100%. [Áp dụng Q8](#chot).
- [ ] **K5.9 · P1 · So sánh và xem trước nội bộ** (TQ 21–22). So sánh song song giá đơn vị, tổng, chênh lệch, thông số khác, MOQ, giao, số ngày, ưu nhược điểm. Bấm trở lại đúng phần sửa. Không tự chọn giá rẻ nhất. Bản xem trước và bản in nội bộ có các phương án, kênh đã tìm, tệp và ghi chú bàn giao. Trở lại sửa không mất dữ liệu và không lộ cho NCC hoặc khách.
- [ ] **K5.10 · P0 · Gửi từng đợt về VN và tích lũy kho** (TQ 23–24). Cho chọn riêng phương án đủ điều kiện, hiển thị bản xác nhận đúng tập chọn. Gửi 3/5 thì hai thẻ thiếu tiếp tục nhập được, có nhãn phân biệt đã gửi. VN chỉ nhận đúng phương án của từng đợt. Lưu đúng một lần hồ sơ, sản phẩm và lịch sử giá theo thời điểm, truy được nguồn và người tìm. Không ghi đè lần trước, không tự đăng ký tài khoản cho NCC ngoài hệ thống. [Áp dụng Q7, Q8](#chot).
- [ ] **K5.11 · P0 · TQ sửa sau bàn giao** (TQ 26, VN 26–28, 34–35). Mở đúng NCC và trường VN yêu cầu, trả lời gắn với yêu cầu, sửa dữ liệu, xác minh lại mục D liên quan, xem chênh lệch rồi xác nhận phiên bản mới. Nếu TQ chủ động cập nhật, ghi lý do và cũng qua kiểm tra. Thử bảo hành 12 → 30 tháng. Giữ giá và bản cũ để so, báo đúng Sales, không tự cập nhật bản khách. [Áp dụng Q7, Q8](#chot).

<a id="k6"></a>

## K6 · Sales VN kiểm tra và duyệt từng NCC

- [ ] **K6.1 · P1 · Nhận danh sách và đối chiếu hai cột** (VN 19–20, 24). Có thông báo, số NCC theo trạng thái và mở riêng từng hồ sơ. Trái là bản TQ bàn giao chỉ đọc, phải là bản dự kiến cho khách. Căn cùng hàng khi nội dung dài, đối chiếu công ty, địa chỉ, quy mô, năm, chứng nhận, sản phẩm tiếng Việt, ngành, lượng, đơn vị và thông số. Tên gốc, đầu mối, kênh tìm, ghi chú riêng nằm cuối cột nội bộ, phía khách không có ô tương ứng. Áp dụng Q1. [Áp dụng Q1](#chot).
- [ ] **K6.2 · P0 · Giá bán và điều kiện gửi khách** (VN 21–22). Giá vốn CNY và tổng vốn chỉ ở cột nội bộ cho người có quyền. Cho sửa theo nhóm giá bán CNY, tỷ giá dự kiến, tính đơn giá VND và tổng tiền theo Q2. Kiểm tra MOQ với nhu cầu, thời gian sản xuất, giao, thanh toán, bảo hành, ghi chú. Chặn trống bắt buộc, giá âm và dữ liệu sai, chỉ đúng ô lỗi, giữ dữ liệu khác. Không sửa bản TQ. Sau khi sửa yêu cầu duyệt lại phần liên quan. [Áp dụng Q2](#chot).
- [ ] **K6.3 · P0 · Duyệt tài liệu gửi khách** (VN 23–24). Mở trước, kiểm tra liên hệ, giá vốn, nguồn, nhận diện và thông tin nội bộ theo Q1. Chọn chia sẻ hoặc giữ nội bộ, có xét lại. Máy chủ chỉ trả danh sách trường và tệp được phép cho khách, kể cả khi tải trực tiếp, xem trước, in và xem lịch sử. Tệp báo giá gốc nội bộ không được tự chọn. [Áp dụng Q1, Q6](#chot).
- [ ] **K6.4 · P0 · Bốn xác nhận mỗi NCC** (VN 25). Kiểm tra riêng (1) công ty, (2) sản phẩm và thông số, (3) giá và điều kiện, (4) tài liệu và bảo mật. Còn tệp chưa xử lý hoặc yêu cầu bổ sung đang mở thì chặn duyệt tương ứng. Duyệt xong tự tích vào danh sách dự kiến, cho bỏ chọn. Chưa phát thông báo tới khách. [Áp dụng Q1, Q2, Q8](#chot).
- [ ] **K6.5 · P0 · Vòng bổ sung VN → TQ → VN** (VN 26–28, TQ 26). Sales chỉ rõ NCC, trường thiếu và lý do bắt buộc. Hiện lý do đang chờ ở danh sách và trong hồ sơ, khóa duyệt NCC đó. TQ nhận đúng việc, gửi lại phản hồi cùng bản sửa K5.11. VN kiểm tra dữ liệu và tệp thay đổi, được yêu cầu thêm vòng nữa. Những NCC còn lại giữ trạng thái độc lập. [Áp dụng Q7, Q8](#chot).

<a id="k7"></a>

## K7 · Gửi khách theo đợt và cập nhật V3.1

- [ ] **K7.1 · P0 · Xem trước theo lựa chọn của Sales** (VN 29–30). Hiện đúng vị trí từng NCC và lý do chờ trong phần theo dõi nội bộ. Tách rõ nội dung khách thực nhận theo Q1 và Q7. Đối chiếu trường, giá, điều kiện và quyền từng tệp. Cho quay lại sửa và duyệt lại. Cả bản xem trước và bản xem lại đều ẩn nút chọn NCC và mở Deal Room dành cho khách. [Áp dụng Q1, Q7](#chot).
- [ ] **K7.2 · P0 · Gửi đợt đầu và gửi tiếp** (VN 29–30, 42). Yêu cầu chọn ít nhất một bản đủ điều kiện, kiểm tra phiên bản tại lúc xác nhận. Gửi lần lượt 3/5 → 4/5 → 5/5, giữ nguyên các phương án cũ, không gửi lặp và không thay thế nhầm. Thông báo đúng khách, mở lại được bảng đã gửi và từng NCC. Kết thúc SLA đúng lần gửi hợp lệ đầu tiên. [Áp dụng Q3, Q4, Q7, Q8](#chot).
- [ ] **K7.3 · P0 · Tạo bản thay đổi kể cả chỉ sửa giá** (VN 33–36). TQ chủ động hoặc theo yêu cầu, cùng mã phiếu và NCC. Nhập lý do, sửa dòng, thêm thông số, thêm, bỏ, thay, khôi phục tệp trước khi gửi. Đếm trường và tệp thay đổi. Cảnh báo khi chưa có khác biệt. VN thấy khung vàng “Có cập nhật mới” bên cạnh trạng thái bản cũ “Đã gửi khách”, phân biệt “Đang bổ sung”. Không có đường tắt sửa trực tiếp giá đã gửi. [Áp dụng Q2, Q7](#chot).
- [ ] **K7.4 · P0 · Đối chiếu phiên bản và quyền tệp** (VN 37–38). Trái đánh dấu vàng giá trị TQ cũ → mới. Phải cho sửa và đối chiếu với giá trị khách đã nhận. Lưu nháp rồi mở lại. Tệp cũ giữ nguyên quyết định nếu cùng nội dung và quyền còn hiệu lực. Tệp mới hoặc thay thế phải kiểm tra riêng, tệp bỏ khỏi bản mới không lẫn vào danh sách gửi. Có thể giữ nội bộ hoặc xét lại. Còn tệp chưa xử lý thì chưa duyệt. [Áp dụng Q1, Q6](#chot).
- [ ] **K7.5 · P0 · Duyệt cập nhật và gửi riêng** (VN 39–41). Cho hỏi lại TQ nếu thiếu, khóa duyệt khi chờ. Duyệt xong chỉ chuyển sang chờ gửi. Xem tóm tắt cũ → mới, tổng tiền, điều kiện và danh sách tệp cuối. Mở lại bản chờ gửi, sửa thì phải duyệt lại. Chỉ khi bấm xác nhận gửi thành công mới thay bản khách của đúng NCC, thông báo NCC nào thay đổi và giữ mốc SLA đã xong. [Áp dụng Q1, Q2, Q3, Q8](#chot).
- [ ] **K7.6 · P0 · Tra cứu lịch sử** (VN 41–42). Lưu từng lần gửi với số phiên bản, ngày giờ, người thực hiện, lý do, tên trường, giá trị trước và sau, tên tệp thêm, bỏ, thay. Mở lại từng bản đã gửi và bảng tổng hợp theo quyền. Thử cập nhật MOQ sau lần sửa giá, phải có hai lần riêng và không đổi dữ liệu NCC khác. [Áp dụng Q2](#chot).

<a id="k8"></a>

## K8 · Phía khách, thông báo và tương thích

- [ ] **K8.1 · P0 · Khách xem đúng bảng đã công bố** (VN 29–30, 39–42). Khách vào từ thông báo hoặc danh sách RFQ, thấy cùng kết quả mới nhất đã xác nhận theo từng NCC, so sánh được và chỉ mở được tài liệu được duyệt. Thử lúc TQ gửi bản mới, Sales lưu nháp, yêu cầu bổ sung, duyệt, gửi lỗi và gửi thành công. Chỉ bước cuối được đổi dữ liệu khách. [Áp dụng Q1, Q2, Q3, Q6, Q7](#chot).
- [ ] **K8.2 · P0 · Chọn phương án và mở Deal Room** (hồi quy J7.1, Q3). Ràng buộc lựa chọn với đúng phiên bản đã xem, xử lý trường hợp bản mới đến đồng thời. Kiểm tra NCC có tài khoản và khách mời, không mở trùng đơn, không đổi giá đã chốt qua chat hoặc khi có phiên bản mới. Bảo toàn quyền hỗ trợ Sales hiện có. [Áp dụng Q3](#chot).
- [ ] **K8.3 · P0 · Thông báo và quyền sau thay đổi** (VN 12–18, 28–30, 41, TQ 19–20, 23–26). Kiểm tra từng sự kiện chuyển phiếu, hỏi đáp, bổ sung, bàn giao TQ, VN gửi khách, cập nhật riêng. Mỗi người nhận đúng sự kiện một lần, đường dẫn vào đúng phiếu, yêu cầu hoặc NCC. Kiểm tra đã đọc, tải lại, mất mạng, đổi người phụ trách và tài khoản bị khóa. Phần xem nhanh không lộ nội dung hạn chế. [Áp dụng Q1, Q5, Q8](#chot).
- [ ] **K8.4 · P1 · Giao diện và ngôn ngữ** (hai demo và chuẩn dự án). Đối chiếu ảnh desktop, kiểm tra 360 px và máy tính bảng. Hai cột xếp lại mà vẫn đối chiếu được, bảng nhiều NCC có cuộn, nút cố định không che nội dung, có trạng thái tải, trống, lỗi, thử lại và thiếu quyền. Chuyển VI/ZH và kiểm tra bản EN đang có, giữ số, đơn vị, thuật ngữ, nội dung nháp và thời gian.

<a id="k9"></a>

## K9 · Kiểm thử tích hợp và bàn giao

- [ ] **K9.1 · P0 · Kiểm thử quy tắc và API trên DB riêng**. Chạy unit test trạng thái, kiểm tra dữ liệu, Decimal, tiến độ, SLA, khác biệt và quyền tệp. Chạy integration với MySQL, Redis và kho tệp Docker tách biệt. Kiểm tra dữ liệu cũ, chuyển đổi lặp, gửi đồng thời, mất kết nối sau khi lưu, lỗi giữa giao dịch. Kiểm tra cả kết quả API, quyền và số bản ghi sinh ra.
- [ ] **K9.2 · P0 · Kiểm thử xuyên suốt bằng Playwright**. Cập nhật [J7.1](e2e/j71-sourcing.spec.ts) và [luồng Phase H](e2e/phase-h-full-sourcing-and-ui.spec.ts) từ checklist cũ, thêm kịch bản bên dưới. Dùng phiên khách, VN, TQ riêng biệt, thử đổi người và đội. Chạy đủ các dòng TQ tr. 24–26 và cả 7 tình huống VN, lưu ảnh/video đã che dữ liệu riêng và kết quả theo từng mã kiểm thử.
- [ ] **K9.3 · P1 · Nghiệm thu giao diện**. Chụp cặp ảnh trước và sau cho VN, TQ, khách trên desktop và mobile. Bao gồm lỗi, tệp, trạng thái chờ và cập nhật. Đối chiếu từng màn với mẫu, ghi sai khác và quyết định chấp nhận. Kiểm tra không có công cụ mô phỏng, dữ liệu mẫu hay phụ thuộc tải tài nguyên ngoài để mở trang TQ.
- [ ] **K9.4 · P0 · Chuẩn bị phát hành riêng CVC**. Tổng hợp kết quả lint, typecheck, test, build Docker, tài liệu API, migration, quyền và hướng dẫn vận hành hai đội. Diễn tập nâng cấp và quay lui trên bản sao riêng. Trước phát hành thực tế cần có bản sao lưu kiểm chứng được, kế hoạch giữ dữ liệu cũ và kiểm tra sau triển khai. Không dùng dữ liệu thật để chạy các kịch bản bên dưới.

<a id="test"></a>

## Kịch bản nghiệm thu bắt buộc

Các mã AT dùng để ghi bằng chứng cho K9, không cộng thêm vào số nhiệm vụ. Các số tiền dưới đây dùng cho kiểm thử, không phải bảng giá áp dụng thực tế.

| Mã   | Phạm vi                     | Thao tác và kết quả cần thấy                                                                                                                                                                                                                                            | Kết quả   |
| ---- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| AT01 | K1–K2 · VN 1–4              | Hai Sales cùng nhận “Đèn bulb LED 10W”, chỉ một người thành công. Thử ngành cha và ngành con, có đủ thông số, ảnh, đúng đội. Đổi nhóm không làm mất dữ liệu gốc.                                                                                                        | Chưa chạy |
| AT02 | K2 · VN 5–8                 | Hỏi khách hai lượt, lần đầu khách trả lời thiếu. Đồng hồ chỉ dừng khi chờ và chạy lại với thời gian còn lại. Ghi chú không tính là khách trả lời. Đưa cùng tệp từ nhật ký hai lần chỉ có một bản trên phiếu.                                                            | Chưa chạy |
| AT03 | K1–K2 · VN 9–12             | Có ảnh, video, PDF. Thử 4/5 bị chặn. Đủ 5/5, chỉ duyệt chia sẻ 2/3. TQ xem đúng hai tệp, không mở được tệp nội bộ kể cả bằng URL trực tiếp.                                                                                                                             | Chưa chạy |
| AT04 | K3 · VN 13–18, TQ 19–20, 25 | Mở hai yêu cầu. Thử trả lời trước và gửi bản sửa trước, cả hai đều đi qua 1/2. Tin thường, nháp và tệp trong chat không đóng việc. Đúng nhóm E27 và tệp đã chuyển mới hoàn thành yêu cầu tương ứng.                                                                     | Chưa chạy |
| AT05 | K4 · TQ 3–7                 | Mở phiếu dài, tệp và 5 công cụ rồi quay lại. Giá mục tiêu 4,50 không tự thành giá báo. Tích 3/6 kênh không tạo NCC. Sao chép và khôi phục mẫu VI/ZH không lộ liên hệ. Hủy bỏ thẻ giữ nguyên dữ liệu.                                                                    | Chưa chạy |
| AT06 | K4–K5 · TQ 8–13             | Dùng NCC chưa tham gia có model BD-5E. Thử mã trùng trong kho và trong phiếu, kể cả khác kiểu chữ. Gắn đúng pháp nhân, giá cũ 4,60 vẫn trong lịch sử. Bỏ thẻ nháp không mất hồ sơ.                                                                                      | Chưa chạy |
| AT07 | K5 · TQ 14–18               | Đổi 3500 K → 4000 K, bắt nêu khác biệt. Thử bậc trùng, không phủ lượng, dưới MOQ, đổi 48.000 → 45.000 CNY, cọc 35/65, thiếu thời điểm trả và phương án đóng gói. Sửa giá sau 6/6 chỉ mất xác nhận liên quan, D mất 25 điểm phần trăm.                                   | Chưa chạy |
| AT08 | K5 · TQ 21–22               | So 10.000 cái, giá 4,50 / 4,18 / 4,72 CNY, tổng 45.000 / 41.800 / 47.200 CNY. EXW / EXW / FOB, 15 / 18 / 12 ngày. NCC 02 rẻ hơn 3.200 CNY nhưng khác nhiệt độ màu, NCC 03 bảo hành 24 thay vì 12 tháng. Không tự chọn. Đăng nhập lại còn đủ thẻ và ghi chú.             | Chưa chạy |
| AT09 | K5–K6 · TQ 23–26            | TQ chọn 3/5, nhấn xác nhận hai lần. Chỉ một đợt tới VN, không nhân đôi lịch sử. Hai thẻ còn lại chỉnh tiếp được. VN yêu cầu sửa bảo hành một NCC, TQ sửa 12 → 30 tháng, còn bản cũ để so.                                                                               | Chưa chạy |
| AT10 | K6–K7 · VN 19–30            | Sales kiểm tra 4 mục từng NCC. 10.000 × 5 CNY × 3.980 = 199.000.000 VND. Kiểm tra lỗi thiếu giá, quyền xem giá vốn và tệp. Gửi 3/5 → 4/5 → 5/5, SLA chỉ hoàn thành một lần. Sales không thấy nút chọn hoặc mở Deal Room cả khi xem lại.                                 | Chưa chạy |
| AT11 | K7 · VN 31–34, 39–42        | Chỉ sửa giá 5 → 6,30 CNY, tỷ giá 3.980. Đơn giá 25.074 VND, tổng 250.740.000 VND. Khách vẫn thấy bản 199.000.000 VND tới khi Sales duyệt, xem trước và xác nhận gửi riêng.                                                                                              | Chưa chạy |
| AT12 | K7 · VN 34–41               | Từ bản 5 CNY, TQ chủ động đổi 900 → 1.050 lm, 12 → 24 tháng, thêm 12 cái/hộp. Thử Sales nhập 36 tháng để đối chiếu, phải xác minh trước khi gửi. Giá 6 CNY cho tổng 238.800.000 VND. Bản gửi có 3 tệp cũ được phép và 2 tệp mới gồm ảnh, video. PDF bổ sung chỉ nội bộ. | Chưa chạy |
| AT13 | K7–K8 · VN 35–42            | Thay tệp cùng tên, bỏ rồi khôi phục, thử gửi khi không thay đổi và khi đang chờ TQ. Sửa tiếp MOQ, lịch sử có lần riêng, đúng tên tệp và giá trị cũ/mới. Các NCC khác không đổi.                                                                                         | Chưa chạy |
| AT14 | K1, K8                      | Thử khách khác, Sales khác, sai đội TQ, thu hồi quyền giữa phiên. Kiểm tra giao diện, API, thông báo và tệp. Không lộ giá vốn, nguồn, liên hệ, bản nháp hoặc nội dung trao đổi nội bộ.                                                                                  | Chưa chạy |
| AT15 | K1, K7–K9                   | Hai tab, phiên bản cũ, gửi lại sau mất mạng và lỗi ghi giữa chừng. Kiểm tra không gửi trùng, không mất bản đang công khai. Khách chọn đúng phiên bản và vào Deal Room với NCC đăng ký và khách mời.                                                                     | Chưa chạy |
| AT16 | K8–K9                       | Chạy lại phiếu cũ và phiếu mới trên desktop, 360 px, các ngôn ngữ. Đối chiếu ảnh, trạng thái chờ, tệp, báo lỗi và điều hướng thông báo. Ghi môi trường thực tế, không kết luận về mạng đại lục nếu chưa kiểm tra tại đó.                                                | Chưa chạy |

<a id="log"></a>

## Nhật ký và điều kiện đánh dấu hoàn thành

Một mã K cho một thay đổi độc lập. Ghi dòng mới khi bắt đầu hoặc khi trạng thái thay đổi. Dùng **Đang làm / Chờ chốt / Đang kiểm thử / Cần sửa / Đạt**. Nếu chờ, ghi mã Q và phần còn tiếp tục được. Với mỗi AT, thay “Chưa chạy” bằng kết quả và liên kết bằng chứng đã loại dữ liệu nhạy cảm.

| Ngày       | Mã K hoặc AT | Phụ trách | Trạng thái | Kết quả, môi trường, bằng chứng                                                                                                 | Commit hoặc việc tiếp theo                      |
| ---------- | ------------ | --------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 24/12/2026 | K0.1         | Codex     | Đạt        | Docker `cvc_j22` · [1/1 Playwright, 8 ảnh màn hình, 2 tệp QA, 5 thông báo](e2e/phase-k/k0-1/README.md) · mốc ứng dụng `0a67283` | `feat/k0-1-sourcing-baseline` · tiếp theo K0.2  |
| 24/12/2026 | K0.2         | Codex     | Đạt        | [8/8 quyết định, 4/4 ca tích hợp MySQL cvc_j22](docs/decisions-k0-2.md)                                                         | feat/k0-2-sourcing-permissions · tiếp theo K0.3 |
| 24/12/2026 | K0.3         | Codex     | Đạt        | [9/9 lượt kiểm tra bố cục, 27 nhãn hiện có, 4/4 ca MySQL riêng](docs/k0-3-layout.md)                                            | feat/k0-3-sourcing-layout · tiếp theo K1.1      |
| 24/12/2026 | K1.1         | Codex     | Đạt        | [13/13 ca, gồm ghi đọc JSON qua bảng tạm MySQL cvc_j22](docs/k1-1-lifecycle.md)                                                 | feat/k1-1-sourcing-lifecycle · tiếp theo K1.2   |
| 24/12/2026 | K1.2         | Codex     | Đạt        | [17/17 ca, kiểm tra nâng cấp 26 phiếu cũ](docs/k1-2-storage.md)                                                                 | feat/k1-2-sourcing-storage · tiếp theo K1.3     |
| 25/12/2026 | K1.3         | Codex     | Đạt        | [53/53 ca API và nghiệp vụ, 13/13 ca giao diện](docs/k1-3-commands.md)                                                          | feat/k1-3-sourcing-commands · tiếp theo K1.4    |
| 25/12/2026 | K1.4         | Codex     | Đạt        | [35/35 ca API và nghiệp vụ, 14/14 ca giao diện](docs/k1-4-files.md)                                                             | feat/k1-4-file-access · tiếp theo K1.5          |
| 25/12/2026 | K1.5         | Codex     | Đạt        | [49/49 ca API và nghiệp vụ, 14/14 ca giao diện](docs/k1-5-sla.md)                                                               | feat/k1-5-sourcing-sla · tiếp theo K2.1         |
| 25/12/2026 | K2.1         | Codex     | Đạt        | [24/24 ca API và nghiệp vụ, 7/7 ca giao diện, Chromium 1440/768/360 px](docs/k2-1-vn-intake.md)                                 | feat/k2-1-vn-intake · tiếp theo K2.2            |
| 25/12/2026 | K2.2         | Codex     | Đạt        | [34/34 ca API và nghiệp vụ, 7/7 ca giao diện, Chromium 1440/768/360 px](docs/k2-2-intake-groups.md)                             | feat/k2-2-intake-groups · tiếp theo K2.3        |
| 25/12/2026 | K2.3         | Codex     | Đạt        | [35/35 ca API và nghiệp vụ, 7/7 ca giao diện, Chromium 1440/768/360 px](docs/k2-3-customer-wait.md)                             | feat/k2-3-customer-wait · tiếp theo K2.4        |

**Điều kiện tick** — Đạt tiêu chí của mã, có bằng chứng và đã xử lý điểm cần chốt liên quan. Với mã triển khai, chạy lint, typecheck và test liên quan trong Docker, cập nhật tài liệu nếu đổi API hoặc dữ liệu, ghi commit riêng kèm mã. Với mã phân tích hoặc nghiệm thu, gắn biên bản hoặc kết quả đối chiếu. Ghi riêng mốc lên production sau khi triển khai và kiểm tra thực tế.
