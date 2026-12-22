# CVC · Kế hoạch triển khai và theo dõi tiến độ Phase H & I

## J7.15 · Dịch tin nhắn Deal Room Việt ↔ Trung · 22/12/2026

- [x] Tách nút dịch máy và nhập bản dịch tay. Giữ nguyên văn, hiển thị bản dịch bên cạnh hoặc bên dưới trên điện thoại. Chỉ chuyển chữ của một tin sau khi bấm và kiểm tra liên hệ. Giữ số lượng, mã hàng và hạn mức. Kiểm tra lại quyền Sales và phiên khách mời khi dịch vụ phản hồi.
- [x] Chromium trên bản production chạy với DB riêng. Đi từ phiếu đến Deal Room với NCC đăng nhập và NCC qua link 1 lần. Cả hai chiều giữ đúng 200 chiếc đèn và 3 ngày. Kiểm tra bản lưu, chặn dịch tin có email, quyền Sales, hai lượt hỗ trợ và đóng phòng. Google trả 429, Gemini trả 200. OpenRouter được kiểm tra qua mô phỏng.
- [x] 53 bài API và 24 bài web trên Docker. Lint, kiểm tra kiểu và build đạt. Không đổi schema.

## J7.14 · Dịch sản phẩm và gian hàng Trung – Việt · 22/12/2026

- [x] Sửa tìm kiếm bản dịch có chữ Đ/đ trên MySQL. Đối chiếu phiên bản còn công khai sau khi lọc. Tự tải lại có giới hạn khi còn trường đang dịch, giữ lựa chọn xem bản gốc.
- [x] Hiển thị tên tỉnh, nhãn mã mẫu và đơn vị tiếng Việt. Chuẩn hóa một số thuật ngữ sản xuất và xử lý chuỗi JSON do dịch vụ trả về trước khi kiểm tra an toàn. Giữ nguyên tên gian hàng, mã mẫu, số liệu, bản gốc và nội dung ảnh.
- [x] Docker, MySQL riêng và Chromium trên bản build production. Trước duyệt, khách chưa xem được sản phẩm hoặc gian hàng mới và chưa có tác vụ dịch. Sau duyệt, kiểm tra 7 trường sản phẩm và 13 trường gian hàng, gồm cả mục tự thêm và chú thích ảnh. Thử Google, sau đó gặp 429 thực và chuyển sang Gemini. Dịch lại 8 trường bị bọc trong dấu ngoặc kép bằng quyền Admin vận hành, xác nhận đủ 20/20. Kiểm tra tìm có dấu, không dấu, tên Trung, xem bản gốc và ảnh ở 360 px và 1.410 px.
- [x] Kiểm thử danh mục, tìm kiếm, dịch vụ dự phòng và giao diện. Không đổi schema, không nạp dữ liệu thử hoặc ghi đè bản dịch cũ trên production.

## J7.13 · Chuyển dịch vụ dự phòng khi dịch phiếu · 22/12/2026

- [x] Giữ thứ tự Google → Gemini → OpenRouter trong chế độ `free`. Đặt giới hạn 4,5 / 8 / 15 giây cho từng lượt dịch phiếu, kể cả lúc đọc nội dung sau khi đã nhận HTTP 200. Hết thời gian thì hủy yêu cầu và chuyển tiếp. Giữ hạn mức tổng, điều kiện miễn phí và quyền riêng tư.
- [x] Tách lại các dòng bị dịch vụ gộp theo mã trường. Từ chối kết quả sai vị trí, mất mã, thêm số hoặc có thông tin liên hệ. Khi hết dịch vụ, giữ ghi chú tiếng Việt an toàn để Sales thử lại, tiếp tục cảnh báo bản dịch thiếu.
- [x] Docker và MySQL riêng, 47/47 bài kiểm tra trong 10 bộ. Kiểm tra cả lỗi sau khi nhận tiêu đề HTTP, giới hạn 429, kết quả sai và thử lại. Lint, typecheck và build API đạt.
- [x] Với bản production chạy riêng, giả lập Google 503 và xác minh Gemini thật trả 200, đội TQ xem được tên, 5 dòng thông số, ghi chú và đúng ảnh được duyệt. Khi cả Google và Gemini trả 503, OpenRouter miễn phí dịch được tên ngắn trong khoảng 2,2 giây. Một số lượt khác trả 429 hoặc quá hạn. Cần kiểm tra bản dịch trước khi chuyển phiếu. Không gửi dữ liệu khách thật, không gây lỗi trên máy chủ đang phục vụ khách.

## J7.11 · Phiếu tìm nguồn song ngữ và duyệt ảnh · 22/12/2026

- [x] Giữ các dòng đã nhập khi đổi ngành, chuyển từ ngành cha sang ngành con hoặc thêm thông số riêng. Chặn dòng điền dở, tránh lặp đơn vị. Khách xem lại phiếu gốc và tệp. Sales nhận sẵn thông số khi chuẩn hóa. Phiếu gốc trống cần xác minh lại với khách.
- [x] Dịch gợi ý tên sản phẩm, thông số và ghi chú kỹ thuật Việt → Trung sau khi lọc liên hệ. Không gửi ảnh hoặc hồ sơ khách cho dịch vụ dịch. Giữ phần đã sửa tay, cảnh báo khi thiếu bản dịch và cho thử lại. Hỗ trợ phiếu cũ qua POST `/api/v1/staff/vn-intake/:requestId/translate` và `/api/v1/staff/cn-sourcing/:taskId/translate`.
- [x] Sales VN kiểm tra từng tệp trước khi mở cho TQ, kể cả phiếu cũ. POST `/api/v1/staff/vn-intake/:requestId/attachments/:id/approve-cn` yêu cầu `confirmed=true` và `fileObjectId` đúng với tệp đã xem. Lưu dấu duyệt theo tệp trong nhật ký. GET `attachments/:id/download` dưới từng đường dẫn phiếu VN hoặc tác vụ TQ kiểm tra phân công, chủ tệp, kết quả quét và quyền xem trước khi cấp liên kết tạm.
- [x] Hiện logo, ảnh bìa và bộ ảnh nhà xưởng khi Admin đối chiếu gian hàng hiện tại với bản đề xuất.
- [x] Docker với DB riêng, dịch vụ dịch giả lập. Đạt 58 bài API, 25 bài web và 2 kịch bản Chromium J7.11, J7.1 gồm hai loại NCC và hai lượt hỗ trợ. Kiểm tra lint, kiểu và build thành công. Không đổi schema.

## J7.10 · Đăng nhập đồng thời qua Wi-Fi dùng chung · 21/12/2026

- [x] Tái hiện trên MySQL, Redis và Mailpit riêng. Trong 27 tài khoản nhân viên CN01–CN09 đăng nhập cùng IP, 12 lượt bị HTTP 429 trước bước xác thực hai lớp.
- [x] Áp dụng 15 lượt đăng nhập mật khẩu/phút/email và 100 lượt/phút/IP. Khóa riêng tài khoản sai 5 lần. Khóa IP khi có 5 email khác nhau nhập sai trong 15 phút gần nhất. Giữ hạn mức OTP email theo quyết định J7.10.
- [x] Sau sửa, 27/27 tài khoản qua mật khẩu, mã TOTP và GET /api/v1/me với đúng danh tính. Đã thử trường hợp gõ sai lặp lại, email viết hoa, đăng nhập đúng xen kẽ, hết hạn và vượt giới hạn theo phút. 69/69 ca xác thực đạt trên Docker QA. ESLint, Prettier, TypeScript và build API đạt.
- [x] Chromium J7.9 trên bản build với DB riêng xác nhận các phiên dùng cùng IP tự phục hồi và nhân viên TQ vẫn đăng nhập được. Chưa đo qua mạng thực tế tại Trung Quốc. Không tạo tải thử trên production.

## J7.9 · Dùng chung IP và khôi phục phiên khi gặp HTTP 429 · 21/12/2026

- [x] API xác minh chữ ký trước khi tính giới hạn theo tài khoản trên các tuyến cần đăng nhập. Các phiên cùng tài khoản dùng chung hạn mức của từng tuyến. Riêng POST /api/v1/auth/refresh tính theo mã phiên đã xác minh, giữ nguyên hạn mức qua các lần xoay token. Các tuyến công khai khác và thông tin xác thực không hợp lệ vẫn theo IP. Giữ giới hạn đăng nhập, OTP, quên mật khẩu và kiểm tra quyền hiện hành.
- [x] Khi tải danh tính gặp 429, giữ phiên và đường dẫn, hiển thị thời gian chờ theo Retry-After (mặc định 60 giây) rồi kiểm tra lại. Hủy chờ khi đăng xuất hoặc đổi phiên. Không tự phát lại giao dịch. Phiên bị thu hồi vẫn phải đăng nhập lại.
- [x] MySQL và Redis riêng. Hai ca API và hai ca giao diện tái hiện lỗi trước khi sửa. Sau sửa đạt 39/39 ca tích hợp xác thực và 26/26 ca giao diện liên quan. Kiểm thử Chromium J7.9 dùng ba phiên từ cùng IP. Khách và Sales bị giới hạn ở hai tuyến riêng, tự phục hồi sau 60 giây, nhân viên TQ truy cập được trong lúc chờ.
- [x] 25/25 kịch bản Chromium trên bản build production với DB riêng, gồm J7.9, J7.1 và 23 kịch bản desktop/mobile. ESLint, Prettier, TypeScript và build API/web đạt.
- Chạy lại trong Docker QA với DB và Redis riêng đã seed. Chỉ bật RUN_J79=1 cho e2e/j79-shared-ip.spec.ts với E2E_APP_URL=http://127.0.0.1:5173 và E2E_DEMO_PASSWORD của DB thử. Đặt NODE_ENV=production khi build web và VITE_PUBLIC_SITE_URL=https://muahobangium.com khi xuất HTML tĩnh. Không chạy bài tạo tải trên production.

## J7.8 · Kiểm tra màn hình và sửa giao diện mobile · 21/12/2026

- [x] Sửa nền thông báo cookie, thanh tìm kiếm và tab cố định ở cả hai giao diện sáng/tối. Nút cài đặt dùng được khi xoay ngang. Hiệu chỉnh khoảng cách thanh điều hướng, PIN và nút tạo link mời NCC trên điện thoại.
- [x] Đối chiếu 39 màn hình theo vai trò tại 360, 390 và 1440 px trên Chromium. Không tràn ngang toàn trang. Kiểm tra thêm mở phiếu từ Pipeline, hồ sơ NCC động, hộp thư, kho, lịch sử giá, báo cáo, chọn 9 đội TQ trên tài khoản thử và đổi ngôn ngữ. Không cấp thêm quyền trên production.
- [x] MySQL Docker riêng. Chromium đạt 23/23 và J7.1 đạt 1/1, gồm hai loại NCC và gọi Sales hai lần. Vitest đạt 126/126 sau khi chạy riêng hai bộ quá thời gian khi máy tải cao. Kiểm tra ESLint, Prettier, TypeScript và build. Đặt VITE_PUBLIC_SITE_URL=https://muahobangium.com khi tạo HTML tĩnh.
- [ ] Khi nhiều trình duyệt thử chung IP vượt giới hạn, API trả 429 và một số phiên chuyển về đăng nhập. Kiểm tra lại theo lượt đạt. Giữ nguyên giới hạn và cơ chế xác thực. Chưa kiểm tra trên máy thật, Safari hay mạng đại lục.

## J7.7 · Rà soát các luồng và giao diện Deal Room · 21/12/2026

- [x] Hiện cảnh báo nội bộ G7 trên tin nhắn được API đánh dấu cho người điều phối có quyền xem. Khách và NCC vẫn gửi được tin và không thấy cảnh báo. Kiểm tra cả trước khi Sales tham gia, trong phiên và sau khi rời phòng.
- [x] Cập nhật kiểm thử theo quy trình duyệt phương án, tách PIN khỏi lời mời, mở thẳng chat sau kích hoạt, gọi Sales, dịch thủ công, tải tệp và hợp đồng qua phiên khách mời, duyệt đặt cọc. Mỗi trình duyệt lấy phiên riêng, không lưu mật khẩu và phiên Playwright xuống đĩa.
- [x] Docker với MySQL riêng, Redis, kho tệp nội bộ, Mailpit và dịch giả lập. Jest đạt 158/158 bộ theo danh sách tệp, gồm 114 bộ trước khi tiến trình chạm giới hạn bộ nhớ và 44 bộ chạy tiếp. Đã chạy cả hai ca MySQL J1.1/J1.2. Vitest đạt 126/126 ca sau chạy lại bộ H5.3 bị quá thời gian (7/7). Chromium đạt 20/20 trên bản build và 1/1 bài J7.1 có cả hai loại NCC. Đã kiểm tra ESLint, TypeScript, Prettier và build web.
- [x] J1.1 kiểm tra chỉ đọc trên production, 6 cặp phiếu và hồ sơ tiếp nhận khớp người phụ trách, 0 sai lệch tại thời điểm kiểm tra.
- [ ] Cần môi trường phù hợp để xác minh mạng Trung Quốc đại lục, nhà cung cấp dịch thật, chuyển khoản thực, tải cao và khôi phục trên máy chủ sạch. Chưa nghiệm thu khớp từng chi tiết với bộ thiết kế gốc.

## J7.6 · Mua hộ, Bán giùm và đối soát · 21/12/2026

- [x] Tính hoa hồng theo D4 trên từng đơn vị theo giá bán thực tế và lô xuất. Trừ vốn và chi phí, trừ phí CVC đã làm tròn rồi mới tính phần cửa hàng, làm tròn half-up theo VND. Lỗ hoặc hòa vốn thì hoa hồng bằng 0. Ví dụ bán 120.000đ, chi phí 100.000đ, phí CVC 10%, tỷ lệ cửa hàng 10% thì cửa hàng hưởng 1.800đ.
- [x] `POST /retail/returns` yêu cầu `saleId`. Chọn hóa đơn và mặt hàng tại đúng điểm bán, đơn giá chỉ đọc. Khóa theo cửa hàng, kiểm tra số lượng đã trả và đang chờ, chống duyệt trùng và đảo giao dịch đã có phiếu trả còn hiệu lực. Phiếu cũ thiếu hóa đơn cần rà soát thủ công.
- [x] Dùng các lần xuất của hóa đơn để xác định lô, theo thứ tự thời điểm xuất rồi ID khi cùng mã hàng. Tính lại theo kỳ bán gốc, kiểm tra lại khi xác nhận nháp. Giữ nguyên kỳ đã duyệt hoặc đã nộp, lập bút toán điều chỉnh giảm đủ khoản phải thu và giữ nguyên hoa hồng. Không đổi schema.
- [x] Docker MySQL riêng, backend 313/313 (37 bộ), giao diện 19/19 (5 bộ), Chromium 3/3 trên bản build. Bao gồm kiểm tra trả hàng 45 ngày, tồn kho, duyệt đồng thời, báo cáo và sổ cái. Không giao dịch thật.

## J7.5 · Bảo vệ chứng từ thanh toán trên MySQL

- [x] Migration `20261221090000_j75_payment_proof_guards` bổ sung 12 trigger. Bản ghi chứng từ, tệp đính kèm và mã giao dịch chỉ được thêm mới. Chặn xóa hoặc đổi khóa của bản ghi cha nếu làm mất liên kết, chặn đổi vị trí hoặc mã băm tệp đã dùng. Vẫn cho phép nộp bổ sung, duyệt, từ chối và đối soát.
- [x] Kiểm tra P5.11 trên MySQL 8.0.46 và 8.4 sau nhiều lần dọn dữ liệu thử. Đối chiếu dữ liệu trước và sau khi từ chối thay đổi, kể cả khi phiên kiểm thử bật biến bảo trì sổ cái.
- Chạy Jest tuần tự trên DB Docker riêng. Dữ liệu thử được dọn theo ID thanh toán. Chỉ trong lúc dọn, mã kiểm thử tạm gỡ trigger `j75_payments_delete`, khôi phục từ migration và kiểm tra lại định nghĩa. Các trigger trực tiếp trên chứng từ luôn hoạt động. Mã dọn dữ liệu không nằm trong bản build API.
- Khi triển khai, sao lưu CVC và kiểm tra checksum trước khi chạy Prisma migrate deploy. Xác nhận đủ 12 trigger mới, thứ tự thực thi và trạng thái migration. Không thử sửa hoặc xóa chứng từ thật.

## Bảng theo dõi chung · 15/12/2026

| Phạm vi                             | Tiến độ                                                  | Việc tiếp theo                                                    |
| ----------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| Phase H · Nền tảng hiện có          | H1–H6 đã triển khai trong mã nguồn, H7.2 đang nghiệm thu | [Đối chiếu các mục còn mở của H](#phase-h-dod) trước khi bàn giao |
| Phase I · Nâng cấp theo yêu cầu TTH | 9/10 công việc, 5/6 kịch bản I5.1 đạt trên dev           | I5.1 · Gán nhân sự, duyệt dịch và kiểm tra từ mạng đại lục        |

**Cách cập nhật** — Mỗi ID là một công việc và một commit riêng. Khi bắt đầu, ghi người phụ trách, ngày và trạng thái vào nhật ký. Khi hoàn tất, đính kèm kết quả kiểm thử, mã commit, đánh dấu ô của ID và cập nhật tổng số trên bảng. Theo dõi nghiệm thu staging và triển khai thực tế riêng.

| Ngày       | ID   | Trạng thái             | Người thực hiện | Bằng chứng hoặc điều còn vướng                                                                                                                                                |
| ---------- | ---- | ---------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14/12/2026 | I    | Đã khảo sát            | Codex           | Đã đối chiếu mã nguồn. Cần chốt dịch vụ dịch, chính sách duyệt và quyền xuất dữ liệu trước khi bật các tính năng tương ứng.                                                   |
| 15/12/2026 | I5.1 | Chờ nghiệm thu thực tế | Codex           | Docker dev từ `dc82cf4`, sao lưu `29b9193`, điều phối `655e689`, bảo mật `c15d7c5`, kiểm thử giao diện và dịch `52ee3d0`. Xem I5.1h về bản production và phần chờ nghiệm thu. |

## Phase I – Trung tâm dữ liệu TTH và dịch nội dung nhà cung cấp

**Mục tiêu** — Đội Trung Quốc gửi kết quả một lần, đội Việt Nam nhận được phương án và kho nội bộ lưu lại hồ sơ để dùng tiếp. Nhà cung cấp (NCC) nhập nội dung công khai bằng tiếng Trung một lần, người xem tiếng Việt tự thấy bản dịch khi bản đó sẵn sàng và được phép công bố.

### Những gì có thể kế thừa

| Đã xác minh trong mã nguồn                                                                                                                                              | Phần còn thiếu                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Admin có thể tạo ngành hàng ở `AdminCatalogPage.tsx`. API quản lý danh mục đã có.                                                                                       | I1.1 đã chuyển danh sách đội sang MySQL. I1.2 đã thêm chọn đội khi tạo và sửa ngành.                              |
| `CnSourcingWorkspacePage.tsx` cho tích nhiều kênh đã tìm và chọn nguồn từng phương án.                                                                                  | I2.1 đã bỏ mặc định 1688. Nguồn và ghi chú hiển thị cho nhân viên trong màn hình duyệt và lịch sử báo giá.        |
| `cn-sourcing.service.ts` lưu NCC, thông số và báo giá khi trả kết quả. Kho hỗ trợ hỏi lại giá.                                                                          | Cần quản lý theo NCC, tách nguồn ban đầu với nguồn từng lần và xác nhận liên kết tài khoản.                       |
| `company-profile-ui.ts` dịch nhãn chuẩn. Nội dung tự nhập vẫn giữ nguyên. Deal Room có dịch thủ công, dịch tự động mặc định tắt và đang dùng `StubTranslationProvider`. | Chưa có máy dịch thật cho nội dung sản phẩm, gian hàng. Cấu hình chat riêng, không tính bản mô phỏng là bản dịch. |

### I1 – Ngành hàng và đội phụ trách

| Ngày       | Bước I1                                         | Người thực hiện | Kết quả                                                                                                                                                                                    |
| ---------- | ----------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 14/12/2026 | I1.1a · Bảng đội `4f9f5a6`                      | Codex           | Đã áp dụng migration bổ sung trên MySQL dev. 11/11 test I1 và H5.1 đạt, giữ chín mã ban đầu.                                                                                               |
| 14/12/2026 | I1.1b · Điều phối `96480c0`                     | Codex           | 27/27 test API, 4/4 test web. Kiểm tra đội mới, quyền, tạm dừng và đọc lịch sử.                                                                                                            |
| 14/12/2026 | I1.1c · API Super Admin `57c0c13`               | Codex           | 27/27 test API và typecheck đạt, gồm chặn sửa phân công cũ và quyền ngoài nhóm.                                                                                                            |
| 14/12/2026 | I1.1d · `dedb57e` Admin → Danh mục → Ngành hàng | Codex           | Test giao diện tạo CN10, tạm dừng và phân công đạt. Đã kiểm tra API với MySQL dev. Chưa triển khai production.                                                                             |
| 14/12/2026 | I1.2a · API ngành hàng `37fdf20`                | Codex           | 23/23 test trên Docker. Hai phiếu cùng ngành giữ CN01 và CN02 theo thời điểm tạo. Các bộ test danh mục, NCC chỉ dọn dữ liệu riêng của lượt chạy.                                           |
| 14/12/2026 | I1.2b · Giao diện ngành hàng                    | Codex           | 15/15 test web đạt. Tạo và sửa ngành song ngữ, cảnh báo chưa gán đội, ẩn ngành, tránh vòng lặp, hiển thị đường dẫn trên RFQ và xóa lựa chọn đội cũ khi đổi ngành. Chưa nghiệm thu staging. |

**I1.2** — Admin xem cả ngành đã ẩn và danh sách đội qua GET `/api/v1/admin/categories/manage`. POST `/api/v1/admin/categories` hỗ trợ `parentId`, `nameZh` và `cnTeamCode` tùy chọn. PUT `/api/v1/admin/categories/:id` nhận thêm `updatedAt` để phát hiện xung đột và `hidden` để ẩn/hiện qua trường xóa mềm hiện có. Ngành cha cần chuyển hoặc ẩn hết ngành con trước khi ẩn. Mỗi ngành có đội riêng, chưa gán thì điều phối viên cần chọn đội.

API quản trị yêu cầu `admin_super`. Dùng GET và POST `/api/v1/admin/sourcing-teams` để liệt kê và tạo đội. PATCH `/api/v1/admin/sourcing-teams/:code` cập nhật tên ba ngôn ngữ và trạng thái nhận phiếu. PUT `/api/v1/admin/sourcing-teams/members/:id` nhận `codes` và `updatedAt` của nhân viên CN_SOURCING đang hoạt động, trả 409 nếu phân công đã thay đổi.

#### I1.3 · Lập hồ sơ tìm nguồn Trung Quốc từ tài khoản có sẵn

- [x] I1.3a · Chặn gửi thư, cấp OTP và đặt lại mật khẩu bằng email trên production cho đúng hai địa chỉ nghiệm thu `cn-sourcing@cvc.dev` và `cn-lead@cvc.dev`. Không thay đổi quy tắc 2FA cho nhân sự thật. Khóa hai tài khoản thử sau nghiệm thu và cấp tài khoản riêng cho người vận hành.

- [x] 15/12/2026 · Codex · Bổ sung bước lập hồ sơ và phân đội trong cùng một lần lưu. Đã sửa lỗi bỏ tích vẫn giữ mã đội. Docker đạt 10/10 ca API với MySQL và 81/81 ca web trong container riêng, gồm 5 ca giao diện đội và quyền kho. Kiểm tra cả hai admin tạo đồng thời, chặn cấp nhầm vai trò, chọn đủ chín đội, thu hồi quyền, chặn phiếu khác đội và dữ liệu Việt Nam. TypeScript API và web, ESLint và hai bản build production đạt.
- **Admin toàn quyền** mở [Danh mục → Ngành hàng](https://muahobangium.com/admin/catalog?tab=categories), tìm mục **Đội tìm nguồn Trung Quốc**, bấm **Tạo hồ sơ tìm nguồn Trung Quốc** và kiểm tra email. Chỉ nhận tài khoản đang hoạt động có vai trò khách mua, nhân viên hoặc cả hai. Không dùng tài khoản khách mời, người có vai trò khác hoặc đã có hồ sơ. Kiểm tra tên và email trước khi cấp quyền.
- Chọn ít nhất một đội đang nhận phiếu. **Chọn tất cả** lấy các đội đang hoạt động tại thời điểm chọn, bao gồm đội tạo thêm sau CN09 nếu có. Việc tạo một đội mới sau khi lưu không tự cấp quyền vào đội đó. Dùng **Phân công nhân viên** để chỉnh sửa hoặc bỏ chọn đội. Xem lại quyền liên hệ, giá vốn và Excel ở bảng quyền kho riêng. Bỏ hết đội sẽ chặn hàng đợi theo đội, vẫn giữ vai trò nhân viên và quyền kho.
- Nếu chưa có `sales`, admin phải tích xác nhận cấp thêm vai trò. Hệ thống giữ vai trò khách mua và kết thúc các phiên trước khi cấp quyền. Nhân viên chưa thiết lập xác thực hai lớp cần đăng nhập bằng OTP email để thiết lập. Sau khi đăng nhập, chọn **Kinh doanh CVC** để vào [trang tìm nguồn Trung Quốc](https://muahobangium.com/app/staff/cn-sourcing).
- API `POST /api/v1/admin/sourcing-teams/candidates` nhận `email` và trả `id`, `name`, `email`, `needsSales`. API `POST /api/v1/admin/sourcing-teams/members` nhận `userId`, `email`, `codes`, `grantSales`. Máy chủ kiểm tra lại tài khoản, vai trò và đội trong giao dịch, ghi hồ sơ `CN_SOURCING` và nhóm `cn_sourcing`, sau đó ghi nhật ký `sourcing.staff.create`. Lỗi 403 khi thiếu quyền, 404 khi không có tài khoản hợp lệ, 409 khi trùng hồ sơ hoặc xác nhận quyền không khớp, 422 khi vai trò không phù hợp hoặc đội đã ngừng nhận phiếu. Không cần migration hoặc chạy seed.

- [x] **I1.1 · Quản lý đội động** — Thêm danh sách đội trong DB qua migration mới, giữ nguyên mã và liên kết CN01–CN09. Super Admin thêm, sửa, ngừng nhận phiếu, gán nhân viên và phân quyền. Thay danh sách cố định trong kiểm tra đầu vào, bộ lọc và giao diện VN/TQ. Nghiệm thu bằng cách tạo CN10, kiểm tra nhân viên ngoài đội không thấy phiếu và phiếu cũ vẫn tra cứu được khi đội ngừng hoạt động.
- [x] **I1.2 · Quản lý ngành hàng** — Hoàn thiện thêm, sửa, ẩn, ngành cha/con, tên Việt–Trung và chọn đội phụ trách trên giao diện Admin. Chặn vòng lặp ngành và cảnh báo khi chưa gán đội. Thử tạo ngành mới, gửi RFQ đến đúng đội, đổi đội cho phiếu mới và kiểm tra lịch sử phiếu cũ. Giữ SLA 48 giờ, khóa nhận phiếu, checklist và ẩn thông tin khách.

### I2 – Nguồn tìm kiếm và tự động tích lũy

- 14/12/2026 · I2.2a (`7c8130e`) · Codex · 15/15 test API trên Docker. Gửi đồng thời cùng một nhiệm vụ trả 200 và 409, kho chỉ có một báo giá. Nếu phương án sau lỗi, cả giao dịch được hoàn tác và có thể gửi lại.
- 14/12/2026 · I2.2b · Codex · 16/16 test API và 5/5 test web trong Docker. Kho giữ nguồn ban đầu và lịch sử giá CNY kèm ngày hết hiệu lực tùy chọn (`validUntil`, YYYY-MM-DD). Chỉ bổ sung nguồn cũ khi có kênh bên ngoài đã ghi nhận. Hồ sơ chỉ trùng tên hoặc gian hàng được lưu riêng để đối chiếu. Dùng `GET /api/v1/staff/sourcing-warehouse?review=true` để lọc sản phẩm liên quan.

- 14/12/2026 · I2.1a · Codex · `1e94106` API và migration trên MySQL dev, 24/24 test đạt. Một phiếu thử có sáu NCC thuộc đủ sáu nguồn. Đã kiểm tra thiếu nguồn, sai kênh, thiếu liên kết nội bộ, tệp không hợp lệ và phân quyền.
- 14/12/2026 · I2.1b · Codex · 5/5 test giao diện, TypeScript và build web đạt. Playwright H7 trên Chromium chạy thành công với API mới và bản build trong Docker dev. Đội VN nhận đúng hai nguồn 1688 và Alibaba cùng ghi chú riêng, trang so sánh của khách không hiện ghi chú. Khi triển khai cần kiểm tra API đang chạy đã nạp cột mới, vì phiên cũ vẫn ghi nguồn vào ghi chú. Chưa triển khai production.
- POST `/api/v1/staff/cn-sourcing/:taskId/submit-results` yêu cầu `options[].sourceChannel` thuộc `sourcingChannelsUsed`. Nguồn nội bộ cần `existingWarehouseSupplierId`. Ghi chú riêng `sourceNote` tối đa 300 ký tự. GET `/api/v1/staff/vn-intake/:requestId/proposal-candidates` trả nguồn, ghi chú, nhân viên, thời điểm và mã tệp cho điều phối VN. Mã nguồn cũ chưa xác minh để trống. Khi triển khai, áp dụng migration trước và cập nhật web cùng API để tránh form cũ gửi mặc định 1688.

| Mã hiện có         | Lựa chọn của nhân viên TQ                       | Chi tiết có thể bổ sung                            |
| ------------------ | ----------------------------------------------- | -------------------------------------------------- |
| INTERNAL_DB        | Kho TTH                                         | Liên kết hồ sơ đã có, hiển thị trạng thái tham gia |
| 1688               | 1688.com                                        | Link gian hàng hoặc sản phẩm                       |
| ALIBABA            | Alibaba.com                                     | Link gian hàng hoặc sản phẩm                       |
| OTHER_B2B          | Nền tảng B2B khác                               | Tên nền tảng và đường dẫn                          |
| INDUSTRIAL_CLUSTER | Chợ sỉ, trung tâm thương mại, cụm nhà máy       | Địa điểm khảo sát, danh thiếp                      |
| FAIR_WECHAT        | Hội chợ, hiệp hội ngành hàng, mạng lưới quan hệ | Sự kiện, hiệp hội hoặc đầu mối giới thiệu          |

- [x] **I2.1 · Ghi nhận nguồn** — Bỏ mặc định 1688 ở cả web và API. Cho tích nhiều kênh đã tra cứu, bắt buộc một nguồn thực tế cho mỗi phương án gửi về, đối chiếu với các kênh đã tích. Tự ghi người tìm, thời điểm, phiếu và tài liệu kèm theo. Hiện nguồn từng NCC trên màn hình VN. Lưu mã nguồn riêng với ghi chú, giữ dữ liệu cũ không xác định ở trạng thái chưa xác minh. Kiểm thử đủ sáu nguồn, trường hợp bỏ trống và một phiếu nhiều NCC khác nguồn.
- [x] **I2.2 · Lưu hồ sơ khi gửi thành công** — Kế thừa giao dịch lưu kho hiện có. Lưu NCC, nhà máy, sản phẩm, thông số, tệp, giá gốc, tiền tệ, MOQ, hiệu lực, thời gian giao và lịch sử theo phiếu ngay khi TQ gửi VN, kể cả khách không mua. Giữ nguồn phát hiện đầu tiên khi hỏi lại từ kho. Ưu tiên mã doanh nghiệp và liên kết đã xác nhận, đưa trường hợp trùng tên nhưng khác pháp nhân vào hàng chờ đối chiếu. Thử gửi lại đồng thời không nhân đôi, lỗi giữa chừng không lưu dở, lần báo giá mới giữ được giá cũ.

### I3 – Trung tâm dữ liệu nội bộ

- [x] **I3.1 · Hồ sơ NCC và nhà máy** — Tạo danh sách, trang chi tiết và bộ lọc theo ngành, sản phẩm, thông số, địa phương, nguồn, người phụ trách, giá, MOQ và ngày báo giá. Hiện liên hệ, WeChat, năng lực, giấy phép, chứng nhận, danh thiếp, lịch sử liên hệ, hợp tác, báo giá và nút hỏi lại giá. Phân biệt trạng thái tài khoản với trạng thái xác minh và hợp tác. Thử mời NCC ngoài hệ thống, dùng link khách mời rồi liên kết tài khoản đã xác thực mà không mất lịch sử hoặc tự công khai hồ sơ.
  - [x] **I3.1a · Danh bạ nội bộ** — Trong Kho dữ liệu, chọn Danh bạ nhà cung cấp và nhà máy. `GET /api/v1/staff/sourcing-warehouse/suppliers` dành cho nhân sự kho VN/TQ và admin, phân trang bằng `page`, `limit`. Lọc hồ sơ theo `q`, `location`, `source` (nguồn đầu tiên), `account` (linked/external), `review`. Các điều kiện `category`, `categoryId`, `product`, `spec`, `author` (tên người gửi báo giá), `minPrice`, `maxPrice` (CNY), `maxMoq`, `from`, `to` (ngày UTC, gồm cả hai đầu) phải cùng khớp một báo giá. Mỗi NCC hiện một lần, kèm số báo giá phù hợp và liên kết đến lịch sử sản phẩm gần nhất trong kết quả.
  - [x] **I3.1b · Xem hồ sơ và hỏi lại giá theo lần báo giá** — `GET /api/v1/staff/sourcing-warehouse/suppliers/:supplierId` hiển thị liên hệ, thông tin nhà máy hiện có, trạng thái liên kết, xác minh và lịch sử báo giá phân trang (`page`, `limit`). Ghi nhật ký xem. `GET /api/v1/staff/sourcing-warehouse/suppliers/:supplierId/documents/:kind` chỉ cấp URL tạm cho giấy phép (`license`) hoặc danh thiếp (`card`) của hồ sơ sau kiểm tra quyền và quét tệp. Nút hỏi lại giá chọn sẵn một NCC và số lượng của báo giá đã chọn, chờ nhân viên xác nhận.
  - [x] **I3.1c · Thu thập thông tin nhà máy khi đội TQ gửi kết quả** — Mỗi phương án trong `submit-results` có thể gửi `establishedYear` (năm 4 chữ số đến năm hiện tại), `factoryScale` (tối đa 191 ký tự), `certificationsSummary` (tối đa 500 ký tự). Bỏ trống sẽ giữ thông tin đã lưu. Kiểm thử Docker ngày 14/12/2026 đạt 12/12 API và 3/3 web cho danh bạ, tích lũy, gửi kết quả và hỏi lại giá.
  - [x] **I3.1d · Nhật ký liên hệ** — `GET/POST /api/v1/staff/sourcing-warehouse/suppliers/:supplierId/contacts` cho nhân sự kho VN/TQ và admin. Ghi kênh liên hệ, nội dung, người thao tác và thời điểm máy chủ. Xem theo trang, mới nhất trước. Cần migration `20261214233000_i3_supplier_contacts`.
  - [x] **I3.1e · Lịch sử hợp tác** — `GET /api/v1/staff/sourcing-warehouse/suppliers/:supplierId/cooperation` tổng hợp các đơn có phương án được chọn từ kho, tách đang giao dịch, hoàn tất và hủy. Hiện sản phẩm, trạng thái, thời điểm mở đơn và khách mời tham gia, không trả danh tính khách mua.
  - [x] **I3.1f · Xác nhận liên kết tài khoản** — Trong hồ sơ, `admin_super` đối chiếu công ty và xác nhận `POST /api/v1/staff/sourcing-warehouse/suppliers/:supplierId/link-account` với `companyId`, `creditCode`. Cần đúng một công ty Trung Quốc chưa liên kết, còn hoạt động, có mã đăng ký hoặc mã thuế trùng và tài khoản NCC hoạt động đã xác thực email. Hồ sơ bị gắn cờ hoặc chờ đối chiếu không thể liên kết. Không cấp quyền vào phòng cũ và không tự tạo gian hàng. Bản ghi công ty dùng để mở đơn khách mời chưa được tính là có tài khoản. Test Docker kiểm tra liên kết đồng thời, lịch sử đơn, báo giá, liên hệ, nguồn ban đầu và quyền khách mời.
  - [x] **J7.4 · Tự liên kết NCC đã đăng ký** — Admin có thể nhập `businessRegNo` khi tạo công ty. Khi cấp hoặc mở lại tài khoản và khi Admin cập nhật công ty, kiểm tra điều kiện I3.1f. Mã pháp lý khớp duy nhất thì nối vào hồ sơ kho cũ, giữ nguyên nguồn, báo giá, liên hệ và đơn. Nếu chưa có hồ sơ phù hợp và không có dấu hiệu trùng, tạo hồ sơ `INTERNAL_DB` với xác minh pháp lý `PENDING`. Không gộp theo tên, không ghi đè liên kết và không cấp quyền đọc phòng cũ. Trường hợp nghi ngờ cần Admin đối chiếu.
- [x] **I3.2 · Báo cáo và quyền dữ liệu** — Thống kê NCC mới theo thời gian, ngành, nguồn, nhân viên, tỷ lệ chốt và biến động giá. Tách số NCC duy nhất khỏi lượt báo giá. Chốt cách tính tỷ lệ chốt với TTH. Phân quyền riêng xem liên hệ, giá vốn và xuất Excel. Ghi nhật ký xem, sửa, gộp, xuất và kiểm tra phục hồi bản sao lưu trên môi trường thử. Kiểm thử người không có quyền qua cả API, tệp và giao diện.
  - [x] **I3.2a · Phục hồi thử MySQL** — 14/12/2026, chạy `./infra/scripts/check-warehouse-restore.ps1` từ PowerShell 7 với Docker dev. Khôi phục bản sao MySQL 8.4 trong container không kết nối mạng, kiểm tra checksum 6 bảng và danh sách trigger. Nếu gặp lỗi 1064 tại `inventory_movements_no_update`, dùng bước chuẩn hóa dấu chấm phẩy của trigger SIGNAL trong script trên bản sao, giữ nguyên bản gốc. Chưa thử phục hồi tệp S3. TTH đã chốt cách tính theo phiếu và nguồn báo giá, giữ quyền xem hiện tại, chỉ xuất tổng hợp khi được cấp quyền.
  - [x] **I3.2b · Quyền kho** — `admin_super` quản lý từng nhân viên qua `GET /api/v1/admin/sourcing-teams/warehouse-access` và `PUT /api/v1/admin/sourcing-teams/warehouse-access/:id`. Mặc định nhân sự kho VN/TQ xem được liên hệ và giá vốn, không xuất Excel. Chặn lọc giá khi thiếu quyền, chặn tài liệu và nhật ký khi mất quyền liên hệ. Hỏi lại giá cần cả hai quyền. Ghi nhật ký thay đổi quyền và cập nhật hồ sơ theo mã doanh nghiệp. Migration `20261214235500_i32_warehouse_access`.
  - [x] **I3.2c · Báo cáo kho** — `GET /api/v1/staff/sourcing-warehouse/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&group=source` theo ngày báo giá UTC, tối đa 366 ngày và 50.000 báo giá. Nhóm theo `source`, `month`, `category`, `staff`. Đếm riêng lượt báo giá, NCC duy nhất và NCC tạo trong kỳ có báo giá (quy về nhóm báo giá đầu tiên). Tỷ lệ chốt bằng số phiếu có phương án được chọn chia số phiếu có báo giá. Mỗi nhóm đếm phiếu một lần, chỉ nhóm chứa báo giá được chọn nhận lượt chốt. Giá đầu và cuối kỳ so theo cùng NCC, sản phẩm, lượng, đơn vị, điều kiện giao hàng và thuế.
  - [x] **I3.2d · Excel và nghiệm thu dev** — `GET /api/v1/staff/sourcing-warehouse/reports/export` nhận cùng bộ lọc với báo cáo. Chỉ `admin_super` và nhân viên có quyền xuất. Tệp chỉ gồm tổng hợp theo nhóm, dùng mã nhân viên, loại liên hệ, thêm giá thấp nhất và cao nhất CNY khi có quyền giá vốn. Ghi nhật ký xem và xuất. 17/17 test API và 6/6 web đạt. Phục hồi MySQL sau migration khớp 7 bảng bao gồm `warehouse_access` và danh sách trigger.

### I4 – Tự động dịch sản phẩm và gian hàng Trung → Việt

**Ví dụ nghiệm thu** — NCC đăng “不锈钢保温杯 500ml” và phần giới thiệu xưởng bằng tiếng Trung. Khi bản dịch được công bố, khách dùng giao diện Việt thấy “Bình giữ nhiệt inox 500ml” trên thẻ sản phẩm, kết quả tìm kiếm và trang chi tiết. Người xem có thể mở bản gốc. NCC sửa dung tích thành 750ml thì bản dịch 500ml không được gắn với phiên bản mới.

- [x] **I4.1 · Dữ liệu và quy tắc dịch** — Lập danh sách trường công khai được dịch từ sản phẩm NCC đến sản phẩm hiển thị, gồm tên, mô tả, biến thể, thông số dạng chữ, giới thiệu gian hàng, năng lực, tiêu đề mục và trường tự thêm của hồ sơ. Lưu bản gốc, ngôn ngữ, phiên bản, bản dịch, trạng thái, người sửa và duyệt. Giữ nguyên thương hiệu, tên pháp nhân, SKU, model, số, đơn vị, tiền tệ và mã chứng nhận. Chuẩn bị bộ mẫu song ngữ. Chữ trong ảnh, PDF và video nằm ngoài phạm vi dịch văn bản đợt này.
  - [x] **I4.1a · Quy tắc tách văn bản và bộ mẫu Trung–Việt** — `Product` dùng tên, mô tả, thông số, nhãn và giá trị tùy chọn, đóng gói, giao hàng và chứng nhận. `SupplierStore` dùng khẩu hiệu, giới thiệu, ngành nghề, quy mô, MOQ, thời gian sản xuất, chứng nhận, chú thích ảnh và văn bản hồ sơ động. Nhãn chuẩn và mã năng lực dùng i18n. Loại trường nội bộ, tệp, thông tin liên hệ và giá mua nhận diện được. Giữ nguyên tên riêng đã khai báo, mã, số và đơn vị bằng ký hiệu thay thế. Kiểm tra ký hiệu khi nhận kết quả. 17/17 test API đạt.
  - [x] **I4.1b · Lưu phiên bản và kiểm soát bản dịch** — Migration `20261214235900_i41_catalog_translations` thêm bảng `catalog_translations` tách biệt chat. Mỗi trường có bản gốc `zh`, đích `vi`, mã băm theo ngữ cảnh, phiên bản, cụm cần giữ nguyên và trạng thái `PENDING`, `MACHINE`, `MANUAL`, `APPROVED` hoặc `FAILED`. Lưu người sửa, người duyệt và thời điểm duyệt. Khi công bố hoặc cập nhật, chỉ tạo phiên bản mới cho trường thay đổi. Trường bị gỡ được đánh dấu `retiredAt`. Không dùng bản nháp gian hàng hay tư liệu chưa duyệt. Ngày 15/12/2026 đạt 29/29 test API trên Docker dev. I4.2 phụ trách dịch nền và dịch bù, I4.3 phụ trách màn hình duyệt và hiển thị.
- [x] **I4.2 · Tác vụ dịch nền** — Khi NCC gửi hoặc cập nhật nội dung, máy chủ đưa phần thay đổi vào hàng đợi BullMQ. Dùng adapter riêng với cấu hình độc lập cho danh mục, mô phỏng trong dev/test. Lọc dữ liệu riêng tư và giá vốn trước khi dịch và trước khi công khai. Chống dịch trùng, bỏ kết quả cũ đến muộn, giới hạn chi phí, thử lại khi lỗi và cho dịch bù dữ liệu cũ theo lô. Không gọi dịch vụ dịch từ trình duyệt TQ. Kiểm tra lỗi dịch không làm mất bài đăng.
  - [x] **I4.2a · Xử lý phiên bản và hạn mức** — Kiểm tra lại nguồn công khai trước khi dịch, bảo vệ mã và số liệu, kiểm tra đầu ra khi lưu và khi duyệt. Adapter riêng `CATALOG_TRANSLATE_PROVIDER=off|stub` mặc định tắt, chỉ cho mô phỏng ở dev/test với một số cụm mẫu. Redis tính cả lần thử lại trong `CATALOG_TRANSLATE_DAILY_CHARS` theo ngày UTC (mặc định 100000 ký tự, 0 để chặn). Docker dev đạt 10/10 test và typecheck ngày 15/12/2026.
  - [x] **I4.2b · Hàng đợi và dịch bù** — API và worker dùng cùng cấu hình. Trong Docker dev, đặt `CATALOG_TRANSLATE_PROVIDER=stub` cho cả hai khi cần thử. BullMQ `catalog` chỉ nhận ID phiên bản sau khi công bố, thử tối đa 3 lần, chờ 1 rồi 2 giây. Khi vượt hạn mức hoặc hết lần thử, trường dịch chuyển sang `FAILED`, bài gốc vẫn được giữ. Nếu hàng đợi không phản hồi trong 2 giây, luồng đăng tiếp tục. Admin toàn quyền gọi `POST /api/v1/admin/catalog-translations/backfill` với `kind` là `product` hoặc `store`, `limit` từ 1–50 (mặc định 10), gửi `nextCursor` vào `cursor` ở lần sau cho tới khi trả `null`. `scanned` đếm bản ghi đã quét, `submitted` đếm trường gửi tới hàng đợi trước khi loại trùng. Có thể chạy lại sau khi khôi phục Redis hoặc sang ngày UTC mới. Khi tắt dịch, API trả 409. Ngày 15/12/2026 đạt 19/19 test Docker dev gồm MySQL, Redis, BullMQ, lỗi khi đăng bài và dịch bù gian hàng. Chưa bật dịch thật hoặc tự công khai bản dịch.
- [x] **I4.3 · Hiển thị, duyệt và tìm kiếm** — Giao diện Việt tự chọn bản dịch đúng phiên bản, có nhãn dịch máy và nút xem gốc. Giao diện Trung giữ nguyên bản gốc. Khi chưa có bản dịch hợp lệ, hiển thị bản gốc được phép công khai và trạng thái phù hợp. Admin xem song song, sửa, duyệt, yêu cầu dịch lại. Không ghi đè bản sửa tay hoặc vượt qua duyệt gian hàng. Đồng bộ tìm kiếm tiếng Việt, cache theo ngôn ngữ, trang chủ, danh bạ, gian hàng, chi tiết và các thẻ sản phẩm dùng chung trên mobile. Thử đổi ngôn ngữ, sửa bài, lỗi dịch và khôi phục.
  - [x] **I4.3a · API kiểm duyệt** — Theo quyết định ngày 15/12/2026, tự hiển thị bản máy an toàn có nhãn và nút xem gốc, bản sửa tay chờ duyệt. `admin_super` và `admin_ops` xem `GET /api/v1/admin/catalog-translations` với `status`, `page`, `q`. Gửi `POST /api/v1/admin/catalog-translations/:id/review` kèm `updatedAt`, `kind` là `manual` với `text`, `approve` với `expectedText` hoặc `retry`. Không dịch đè bản sửa tay và bản đã duyệt. Docker dev đạt 13/13 test API.
  - [x] **I4.3b · Quản trị danh mục** — Tab Bản dịch hỗ trợ đối chiếu song song, lọc trạng thái, tìm nội dung, phân trang, sửa, duyệt đúng văn bản đã xem và yêu cầu dịch lại. Khóa duyệt khi còn sửa dở. Docker dev đạt 6/6 test web và typecheck.
  - [x] **I4.3c · Danh mục công khai và tìm kiếm** — Trả thêm `translation.vi` theo đường dẫn trường trên DTO công khai, kèm `machine`, `pending`, `failed`. Đọc theo lô và kiểm tra mã băm với dữ liệu hiện hành, không gửi bản sửa chưa duyệt. Redis lưu chung bản gốc và phần tiếng Việt trong vùng `zh+vi`, làm mới khi đổi trạng thái. Tìm kiếm đối chiếu bản dịch hiện hành cùng chỉ mục gốc. Docker dev đạt 34/34 test API gồm tìm không dấu, danh bạ, sản phẩm mẫu, gian hàng, sửa và duyệt.
  - [x] **I4.3d · Giao diện khách hàng** — Giao diện Việt dùng bản dịch hiện hành, ghi rõ dịch máy hoặc bản đã duyệt, có nút đổi qua lại với bản gốc. Giao diện Trung giữ nguyên nguồn. Tách khóa truy vấn theo ngôn ngữ trên trang chủ, danh bạ, danh mục, gian hàng và chi tiết. Giữ URL và lựa chọn sản phẩm khi đổi bản dịch. Ngày 15/12/2026 đạt 19/19 test web và 2/2 Playwright Chromium tại 360 px, 1440 px với dữ liệu dịch mô phỏng. Dịch vụ dịch thật vẫn tắt.

**Các quyết định cần ghi vào `docs/decisions.md` khi được duyệt**

| Nội dung                                                              | Thời điểm cần quyết định                       |
| --------------------------------------------------------------------- | ---------------------------------------------- |
| Dịch vụ dịch thật, ngân sách, điều kiện xử lý dữ liệu và bộ thuật ngữ | Trước khi gửi văn bản đến nhà cung cấp dịch vụ |
| Tự công bố bản dịch hay cần nhân sự duyệt, ai có quyền sửa và duyệt   | Đã chốt ngày 15/12/2026 ở I4.3a                |
| Quyền xuất Excel, trường xuất và cách ghi nhận hiệu quả mỗi nguồn     | Đã chốt ngày 14/12/2026 ở I3.2b–I3.2d          |

### I5 – Nghiệm thu xuyên suốt

#### I5.2 · Dịch danh mục qua dịch vụ bên ngoài (bổ sung ngày 15/12/2026)

- [x] **I5.2a · Kết nối ở backend** — Codex đã thêm `@vitalets/google-translate-api@9.2.1`, [Gemini qua API tương thích OpenAI](https://ai.google.dev/gemini-api/docs/openai) và [OpenRouter Free](https://openrouter.ai/docs/guides/routing/routers/free-router). Gửi văn bản đã thay thông số bằng ký hiệu, khóa chỉ ở header, không chuyển hướng, timeout 12 giây, bỏ kết quả thiếu hoặc chứa thông tin riêng tư. Docker dev build lại image API, 12/12 test mô phỏng và typecheck đạt. Chưa gọi dịch vụ thật.

- [x] **I5.2b · Dịch dự phòng trong hàng đợi** — Khi một dịch vụ lỗi, thiếu ký hiệu hoặc tự thêm số, thử dịch vụ kế tiếp nếu còn hạn mức và bài vẫn công khai đúng phiên bản. Chỉ lưu kết quả hợp lệ. Ngày 15/12/2026 đạt 44/44 test ở 13 bộ trong Docker, gồm MySQL, Redis và BullMQ, cùng typecheck API. [Kiểm thử chuyển dịch vụ](../apps/api/src/catalog/i52-routing.spec.ts) dùng phản hồi giả lập, không gọi dịch vụ ngoài.

Build image API production đạt. Chạy image với mạng tắt và khóa giả đã xác nhận nạp được thư viện Google, tắt mặc định, chọn đúng dịch vụ khi có hoặc thiếu khóa và chặn gọi ngoài trong dev.

##### Bật dịch sản phẩm và gian hàng trên máy chủ

- Giữ `CATALOG_TRANSLATE_PROVIDER=off` cho đến khi sẵn sàng gửi văn bản công khai ra ngoài. Dev/test chỉ chạy mô phỏng với `stub`. Không đổi cấu hình dịch chat Deal Room. Trình duyệt không gọi dịch vụ dịch hoặc nhận khóa.
- Trong `.env` trên máy chủ, dùng `NODE_ENV=production` và `CATALOG_TRANSLATE_PROVIDER=free`. Tạo lại cả API và worker từ image mới. Với `free`, hệ thống thử Google trước, sau đó Gemini rồi OpenRouter khi lỗi hoặc bản dịch không đạt. Không có khóa AI thì chỉ dùng Google. Chọn `google` để chỉ dùng Google dù có khóa. [Thư viện Google Translate](https://github.com/vitalets/google-translate-api) không chính thức, có thể bị chặn theo IP hoặc giới hạn yêu cầu.
- Gemini dùng `gemini-3.5-flash-lite`. Chỉ đặt `CATALOG_GEMINI_FREE_API_KEY` kèm `CATALOG_GEMINI_UNBILLED_PROJECT=true` sau khi xác nhận dự án [Gemini](https://ai.google.dev/gemini-api/docs/pricing) chưa bật thanh toán. Hệ thống không tự xác minh tài khoản. Gói miễn phí có thể dùng nội dung để cải thiện sản phẩm theo [điều khoản Gemini](https://ai.google.dev/gemini-api/terms). Không nhập dữ liệu bí mật vào nội dung công khai.
- OpenRouter dùng `CATALOG_OPENROUTER_FREE_API_KEY`, chọn `openrouter/free`, giới hạn giá đầu vào và đầu ra bằng 0, yêu cầu [nhà cung cấp không thu thập dữ liệu](https://openrouter.ai/docs/guides/routing/provider-selection). Nếu không có mô hình phù hợp, tác vụ có thể thất bại. Không đưa khóa vào mã web, Git hay biên bản kiểm thử.
- Mỗi lần thử dịch vụ đều tính vào `CATALOG_TRANSLATE_DAILY_CHARS` dùng chung theo UTC. Chỉ dịch trường đã lọc, tối đa 5.000 đơn vị UTF-16 sau khi che thông số. Worker kiểm tra lại phiên bản trước mỗi lần gửi. Production nhận tối đa 1 tác vụ mỗi 4 giây, tối đa 3 lượt, đợi 30 rồi 60 giây. Tạm ngừng riêng dịch vụ 60 giây khi nhận 429, 10 phút khi nhận 401/403. Nếu không dịch được, khách vẫn đọc bản gốc. Dịch bù bài cũ theo I4.2b.
- [ ] **Nghiệm thu dịch thật** — Kiểm tra máy chủ truy cập được các dịch vụ đã chọn. Thử một bài công khai được phép sử dụng, đối chiếu bản Việt, mã hàng, thông số và nút xem gốc. Xác nhận không phát sinh phí trước khi dịch bù hàng loạt. Chưa triển khai hoặc kiểm tra từ mạng Trung Quốc đại lục.

#### Biên bản kiểm thử dev ngày 15/12/2026

Phạm vi là Phase I và các luồng liên quan. Mã ứng dụng tại `c15d7c5` cùng bộ test `52ee3d0` và ca tắt dịch bên dưới. Không cộng trùng các lần chạy lại ở từng mục. Các lệnh pnpm chạy từ `/work` trong Docker.

| Hạng mục                                                                    | Bằng chứng                                                                                                                                                                                                                                                | Kết quả                                                               |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| API, MySQL 8.4, Redis, BullMQ, lưu trữ dev                                  | `pnpm --filter api exec jest --runInBand --testTimeout=60000 i51- phase-g-and-6c sourcing-ops/ i4 catalog-text catalog.integration public-catalog-detail search.integration suppliers.integration guest-supplier-deal-room` trước khi bổ sung ca tắt dịch | 81/81, 28 bộ                                                          |
| [Tắt dịch](../apps/api/src/catalog/i51-translation-off.integration.spec.ts) | `pnpm --filter api exec jest --runInBand i51-translation-off --forceExit=false --detectOpenHandles`                                                                                                                                                       | 1/1, vẫn đăng và sửa được, không xếp hàng, hai thao tác admin trả 409 |
| Web                                                                         | `pnpm --filter web exec vitest run --maxWorkers=1 --minWorkers=1 i1- i32- i43- phase-h public-pages-p6a2`                                                                                                                                                 | 33/33, 12 bộ                                                          |
| Chromium, bản build web với Vite preview, tài khoản thử dev                 | `e2e/h6-comparison.spec.ts`, `e2e/i43-catalog.spec.ts`, `e2e/phase-h-full-sourcing-and-ui.spec.ts` với `E2E_PHASE_H_FIXTURES=1`, thêm `e2e/i51-public-zh.spec.ts` chạy riêng                                                                              | 9/9 và 1/1                                                            |
| Kiểm tra mã                                                                 | ESLint API, web, shared, e2e và kiểm tra trước commit. TypeScript API, web, shared và hai file Playwright đã thay đổi. Vite build thành công                                                                                                              | Đạt                                                                   |

Sau khi nạp lại API dev và worker, `/health`, `/ready`, danh sách sản phẩm và gian hàng trả 200. Truy cập danh sách kiểm duyệt không có phiên đăng nhập trả 401. Chưa ký nghiệm thu toàn bộ I5.1. Điều kiện chưa đạt trên tên miền được theo dõi riêng bên dưới.

#### I5.1h · Triển khai production và đối chiếu dữ liệu, 15/12/2026

- [x] Codex triển khai `3f4ebaf` lên [muahobangium.com](https://muahobangium.com/). Theo xác nhận của chủ dự án, giữ PM2, MySQL và MinIO hiện có. Đã kiểm tra bản sao trước triển khai gồm 152 bảng, cấu hình và bản chạy cũ. Hai bucket ban đầu trống. Sau khi áp dụng 12 migration, 64/64 migration đã hoàn tất. Bản sao sau nhập có 166 bảng. Đã kiểm tra tệp nén và SHA-256, chưa diễn tập phục hồi trên máy khác.
- [x] Chỉ chuyển API và worker CVC. Đã so sánh PID và trạng thái của 18 tiến trình PM2 khác, không có thay đổi. Kiểm tra Nginx đạt trước khi nạp lại cấu hình. API và worker trả 200. Trên VPS này cổng 3000 đã có dịch vụ dùng, nên bản chạy PM2 đặt riêng cổng kiểm tra worker là `127.0.0.1:13101`. Khi triển khai lại bằng PM2 cần giữ cấu hình này. Tệp không có chữ ký trả 403. Với chữ ký hợp lệ, MinIO trả đúng `NoSuchKey` cho khóa không tồn tại ở cả hai bucket. Chưa thử ghi tệp thật trên production.
- [x] Chủ dự án cho phép công khai dữ liệu Excel và ảnh. Nhập thử và hoàn tác thành công trước khi ghi chính thức. Đã nạp 40 ngành trong Excel, giữ các ngành cũ, tổng cộng 48 ngành và 146 sản phẩm gồm 30 sản phẩm cũ. Kho có thêm 116 hồ sơ sản phẩm, 115 giá vốn, 2 NCC chờ xác minh và 53 bản ghi giá tham khảo có tên NCC. Không gán NCC cho 63 dòng thiếu tên. Giá tham khảo tính theo đơn vị, ngày ghi là ngày nhập kho. Cần xác nhận MOQ, thuế và điều kiện giao hàng trước khi báo giá. Không dùng thời gian giao hàng giả lập. Chưa tạo lô Mua hộ hoặc tin Bán giùm thiếu số liệu. Kiểm tra nhập lại không thêm bản ghi. Giữ nguyên 15 tài khoản, 1 đơn hàng và 3 lô cũ.
- [x] API công khai trả đủ 116 mã sản phẩm Excel và 40 ngành tương ứng, 69 ảnh WebP tải thành công. Không thấy trường giá vốn hoặc tên hai NCC nội bộ trong danh sách sản phẩm nhập. API quản lý đội và duyệt dịch trả 401 với khách. [Kiểm thử Chromium tiếng Trung](../e2e/i51-public-zh.spec.ts) đạt trên production ở 360 px cho trang chủ, đăng nhập, danh mục và danh bạ khi chặn mọi yêu cầu khác nguồn. Kết quả này cập nhật lần kiểm tra trước triển khai ở I5.1e.
- [x] Từ VPS, gọi riêng từng bộ dịch Google, Gemini và OpenRouter bằng cụm mẫu 白色台灯. Cả ba trả về “đèn bàn màu trắng”. Quét tại chỗ 146 sản phẩm và 3 gian hàng công khai không tìm thấy trường tiếng Trung đủ điều kiện dịch bù. Chưa nghiệm thu toàn bộ luồng đăng bài, chạy hàng đợi và duyệt bản dịch thật.
- [ ] Có 9 đội CN01–CN09 nhưng chưa có nhân sự được phân vai tìm nguồn Trung Quốc. Cần danh sách tài khoản và mã đội do TTH chỉ định. Không dùng tài khoản quản trị để bàn giao cho nhân viên. Kiểm tra lại từ mạng đại lục theo I5.1e, gồm đăng nhập, tải ảnh, gửi bài, nhận và trả phiếu. Người duyệt song ngữ cần kiểm tra nội dung dịch thực tế.

#### I5.1g · Kiểm tra trạng thái worker, 15/12/2026

- [x] Image dùng chung kiểm tra `GET http://127.0.0.1:3000/health` nhưng worker trước đây không mở trình nghe HTTP. Docker báo `unhealthy` dù BullMQ vẫn xử lý tác vụ. Worker hiện chỉ lắng nghe trên địa chỉ nội bộ của container, kiểm tra kết nối Redis và các hàng đợi đang chạy. Không công khai cổng hoặc tuyến API.
- [x] Chạy lại hai bộ kiểm thử hàng đợi và trạng thái worker, đạt 9/9 ca, gồm hai ca mới. Lint, typecheck API, Compose và build image production đạt. Docker xác nhận worker mới `healthy`, `/health` trả 200 và `/api/v1/me` trả 404. Trong một tiến trình thử riêng cùng image, chủ động ngắt rồi nối lại client Redis của QueueProcessor cho kết quả 200 → 503 → 200. Không thử dừng dịch vụ Redis hay đo thời gian tự kết nối lại khi hạ tầng gặp sự cố.

#### I5.1f · Kiểm thử lại với image production, 15/12/2026

- [x] Từ `ba9c464`, chạy toàn bộ 153 bộ Jest API trên Docker với MySQL, Redis, SeaweedFS và Mailpit riêng, đạt 1.089/1.089 ca qua 4 nhóm. Vitest web đạt 78/78 ca trong 24 bộ. Hai cơ sở dữ liệu độc lập cho API và trình duyệt, không gửi thư thật hay gọi API dịch bên ngoài.
- [x] Lượt đầu qua proxy đạt 19/20 kịch bản Chromium. H7 dừng ở bước khách mời gửi ảnh sau khi đã điều phối VN–TQ và hỏi lại giá. Chrome DevTools MCP xác nhận chính sách cùng nguồn chặn URL kho tệp trên cổng 9000. Đã sửa đường dẫn cho cả gửi và nhận, giữ nguyên chính sách trình duyệt. Trên database mới, toàn bộ 20/20 kịch bản đạt, gồm 6 tình huống T6, 4 tình huống T7, H6, H7, I4.3 và I5.1. Backend dùng image production với cấu hình test và dịch mô phỏng. Kiểm tra riêng hai bộ lưu trữ đạt 5/5, gồm hai ca mới. Lint và typecheck phần thay đổi đạt.
- [x] Chrome DevTools MCP 1.16.0 trên Chromium kiểm tra 12 đường dẫn công khai ở 1440 px tiếng Việt và 360 px tiếng Trung, cùng 29 màn hình sau đăng nhập thuộc khách mua, nhà cung cấp, Mua hộ và Bán giùm. Trong 53 lượt trên bản mới không ghi nhận tràn ngang, ảnh hỏng, lỗi console hay yêu cầu tài nguyên khác tên miền. Trên website đang chạy chỉ mở 6 trang công khai ở 360 px. Cả 6 còn tham chiếu Google Fonts. Đây không phải kết quả kiểm tra từ mạng đại lục.
- Khi triển khai phải cập nhật cả API, worker và cấu hình proxy HTTP hoặc HTTPS. Đặt `APP_URL` theo đúng nguồn web, `S3_ENDPOINT=http://seaweedfs:9000`, hai bucket mặc định và `S3_FORCE_PATH_STYLE=true`. Để trống `S3_PRESIGN_ENDPOINT` trên production dùng SeaweedFS tích hợp. Giá trị `same-origin` bật cùng cơ chế trên môi trường kiểm thử có proxy. Nếu dùng cấu hình riêng cũ, kiểm tra lại URL gửi tệp trước khi bàn giao.
- Nginx chuyển tiếp GET và PUT qua `/signed-media/`. SeaweedFS xác thực chữ ký 5 phút. Tải lên và đọc thử trả 200. Thiếu chữ ký, chữ ký sai, hết hạn, sai đường dẫn hoặc truy cập trực tiếp tệp riêng đều trả 403. Phương thức không được hỗ trợ trả 405. Đã kiểm tra cú pháp cả hai cấu hình Nginx. Không mở cổng 9000 ra Internet.

#### I5.1e · Xác minh tên miền trước triển khai và phần chờ nghiệm thu, 15/12/2026

- Chỉ đọc [trang chủ](https://muahobangium.com/), [đăng nhập](https://muahobangium.com/login), [danh mục](https://muahobangium.com/market) và [danh bạ](https://muahobangium.com/gian-hang). Trang chủ tải `/assets/index-CasBM36N.js`, khác `/assets/index-C8AK6gS_.js` của build Vite dev. Chưa xác định commit, vai trò staging hay production của tên miền. Không thay đổi dữ liệu hay triển khai.
- [Kiểm tra Chromium chỉ đọc](../e2e/i51-public-zh.spec.ts) trên bản build dev đạt. Trên tên miền, cả bốn trang trả 200, hiển thị tiếng Trung ở 360 px khi chặn tài nguyên ngoài. Điều kiện không phụ thuộc bên ngoài **chưa đạt** do tham chiếu `fonts.googleapis.com` và `fonts.gstatic.com`. Tải trang chủ bình thường có yêu cầu đến cả hai. Mã nguồn dev dùng font tự lưu. Sau khi xác nhận bản triển khai và cập nhật HTML/cache, chạy lại riêng `pnpm exec playwright test e2e/i51-public-zh.spec.ts` với `E2E_APP_URL` trỏ đến môi trường cần thử. Không chạy bộ tạo đơn thử trên tên miền đang phục vụ khách.
- Chưa có bằng chứng từ mạng Trung Quốc đại lục. Khi có môi trường thử được xác nhận, ghi mã build, thời gian, tỉnh/thành, nhà mạng, trình duyệt và kết quả đăng nhập, tải ảnh, gửi hồ sơ, nhận và trả phiếu. Ghi tên miền lỗi và thời gian phản hồi, tránh ghi cookie, mã mời hoặc thông tin khách hàng. Cần người song ngữ đối chiếu bản dịch thật với bản gốc sau khi chốt nhà cung cấp và điều kiện xử lý dữ liệu.

#### I5.1d · Dịch và hiển thị, 15/12/2026

- [Kịch bản API](../apps/api/src/catalog/i51-store-workflow.integration.spec.ts) đi từ tài khoản NCC đến khách Việt qua MySQL, Redis và BullMQ. Hồ sơ chờ duyệt chưa công khai, hết hạn mức vẫn giữ bản gốc, admin yêu cầu dịch lại thành công. Bản sửa của NCC không thay thế bài đang hiển thị cho tới khi được duyệt. Tìm tiếng Việt không dấu thấy bản mới và loại bản cũ. Đạt 7/7 test cùng các bộ kiểm tra hồ sơ, tệp, quyền và riêng tư với thời hạn 60 giây mỗi test. Lượt đầu có truy vấn thử vượt giới hạn 48 và ca sao lưu tệp vượt 5 giây.
- [Playwright](../e2e/i43-catalog.spec.ts) thử giao diện với phản hồi mô phỏng ở 360 và 1440 px, chuyển Việt–Trung, giữ tùy chọn, hiện bản gốc khi chờ hoặc lỗi rồi khôi phục và xem bản gốc mới. Cùng H6 và H7 đạt 9/9 trên Chromium bằng Playwright 1.65.2 với Vite preview và API dev tại `c15d7c5`. H7 có khách, VN, TQ và khách mời thực hiện giao dịch thử trên Docker dev. Lượt dùng Vite dev server vượt ngưỡng 2 MiB do tải mã phát triển. Bản build qua đúng ngưỡng gốc.
- Để dừng dịch, đặt `CATALOG_TRANSLATE_PROVIDER=off` và tạo lại cả API lẫn worker với cấu hình mới. Xác minh không thêm job mới, API dịch bù trả 409 cho admin toàn quyền và bài gốc vẫn đọc được. Tắt tác vụ không gỡ bản dịch đã lưu. Nếu cần ẩn một bản dịch sai, lưu bản sửa tay chờ duyệt và kiểm tra lại trang công khai. Khi bật lại, dùng dịch bù theo lô I4.2b. Dev/test chỉ dùng bộ mô phỏng. Cấu hình production xem I5.2.

#### I5.1c · Kiểm tra dữ liệu công khai, 15/12/2026

- [Test hồi quy](../apps/api/src/catalog/i51-public-privacy.integration.spec.ts) tái hiện email và giá nhập trong phần văn bản gốc của gian hàng đã duyệt từ dữ liệu cũ. Đã lọc trước khi trả hồ sơ, danh bạ, chú thích, thông tin gian hàng trên thẻ sản phẩm và trước khi lưu cache. Đổi phiên bản khóa Redis để không dùng lại bản cũ. Tìm kiếm chỉ trả các khóa điều hướng cho sản phẩm và gian hàng, loại tiêu đề không an toàn kể cả chỉ mục cũ.
- Sau sửa, 29/29 test Docker đạt ở 9 bộ liên quan, gồm đọc lặp cùng URL, tìm kiếm, bản dịch, sản phẩm, gian hàng. Các test ở I5.1b kiểm tra thêm quyền xem tệp, từ chối tệp chưa quét, chặn khách đọc kho, ẩn nguồn nội bộ khi xuất bản và giới hạn cột Excel theo quyền. Đây là phạm vi mẫu đã thử. Cần duyệt nội dung và ảnh thủ công trước khi đăng.

#### I5.1b · Điều phối và kho, 15/12/2026

- Trên Docker dev từ `dc82cf4`, Jest chạy nối tiếp với MySQL và Redis. Lần đầu đạt 74/75. Ca Re-quote cũ dùng tên trùng thay cho định danh NCC. Đã sửa dữ liệu thử để lần tiếp theo chọn đúng hồ sơ cũ theo ID, giữ quy tắc I2.2 không gộp trùng tên. Chạy lại đạt 75/75 trong 25 bộ test, TypeScript API đạt.
- [Kịch bản chuyển phiếu](../apps/api/src/sourcing-ops/i51-handoff.integration.spec.ts) tạo đội và ngành mới qua API, gán nhân viên, chuyển theo ngành, kiểm tra hạn chính xác 48 giờ từ khi khách tạo phiếu. Người ngoài đội nhận 403, nhân viên TQ không thấy ba trường liên hệ khách. Gửi ba phương án từ kho, 1688 và Alibaba. Gửi lại nhận 409, VN thấy ba báo giá thuộc ba NCC, chưa mở Deal Room. NCC cũ giữ nguồn hội chợ.
- [Hỏi lại giá](../apps/api/src/sourcing-ops/sourcing-warehouse-requote.integration.spec.ts) giữ lịch sử 13,24 và 11,73 CNY, dùng lại thông số 200W. [Khách mời và liên kết](../apps/api/src/deal-rooms/guest-supplier-deal-room.integration.spec.ts) kiểm tra xác minh tài khoản, liên kết đồng thời, giữ nguồn đầu tiên và lịch sử hợp tác, thu hồi quyền khách mời khi hoàn tất.
- Lệnh Jest trong container API tại `/work` là `pnpm --filter api exec jest --runInBand sourcing-ops/ i4 catalog-text catalog.integration public-catalog-detail search.integration suppliers.integration guest-supplier-deal-room`. Jest dùng `forceExit: true` theo cấu hình dự án. Ca tắt dịch chạy riêng khi bỏ cấu hình này và kết thúc bình thường.

#### I5.1a · Sao lưu và phục hồi thử, 15/12/2026

- Prisma 5.22 báo MySQL dev đã áp dụng đủ 64 migration, gồm 6 migration Phase I từ `20261214180000_i1_1_cn_sourcing_teams` đến `20261214235900_i41_catalog_translations`. Không chạy migration hay reset trên production.
- Khôi phục trực tiếp dump MySQL 8.4 ban đầu gặp lỗi 1064 tại trigger `inventory_movements_no_update`. Bộ tạo bản sao dùng chung `infra/scripts/mysql-snapshot.sh` xử lý dấu chấm phẩy thừa ở câu SIGNAL đơn. Chỉ công bố tệp nén sau khi kiểm tra gzip thành công.
- Chạy `./infra/scripts/check-warehouse-restore.ps1` bằng PowerShell 7 khi dữ liệu dev ổn định. Docker tạo bản sao, giải nén và nạp trực tiếp vào MySQL 8.4 cách ly mạng trên tmpfs. Kết quả khớp checksum 14 bảng và tên 19 trigger. Không lưu dump lên máy hoặc Git. Với bản sao cũ cần thử khôi phục riêng trước khi dùng.
- Khi triển khai, ghi lại tag và digest các image ổn định, chạy `infra/scripts/db-backup.sh` trước migrate và xác minh bản sao trong môi trường riêng. Kiểm tra riêng bản sao tệp SeaweedFS trước khi chuyển phiên bản. Nếu cần quay lui, dừng ghi, dùng lại các image tương thích với schema hiện tại, giữ cột và bảng bổ sung, kiểm tra `/health`, `/ready`, quyền truy cập và lịch sử giá trước khi mở ghi. Chỉ chuyển sang DB khôi phục sau khi đối chiếu phát sinh và có phê duyệt. Chưa diễn tập chuyển đổi production.

- [ ] **I5.1 · Kiểm thử và bàn giao** — Chạy lint, typecheck, unit, integration MySQL và Playwright trong Docker. Ghi kết quả theo từng kịch bản dưới đây, kèm phiên bản build, môi trường, ngày, bằng chứng và lỗi còn mở. Kiểm tra migration bổ sung, sao lưu, phương án tắt dịch và quay lại bản ổn định. Chỉ ghi đã triển khai sau khi kiểm chứng đúng phiên bản trên môi trường đích.

| Kịch bản                   | Điều kiện đạt                                                                                                                                   | Kết quả          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Admin → VN → TQ            | Thêm đội và ngành ngoài danh sách cũ, phân đúng người, giữ SLA và quyền                                                                         | Đạt dev · I5.1b  |
| TQ → VN → kho              | Một phiếu ba NCC khác nguồn, có NCC mới và cũ. Không chốt vẫn lưu, gửi lại không nhân đôi                                                       | Đạt dev · I5.1b  |
| Kho → hỏi lại → Deal Room  | Giá mới và cũ tra cứu được, liên kết tài khoản không mất nguồn đầu tiên, link khách mời hết quyền đúng lúc                                      | Đạt dev · I5.1b  |
| NCC Trung → khách Việt     | Đăng, duyệt, tìm bằng tiếng Việt, xem gốc, chỉnh sửa, dịch lỗi và dịch lại trên máy tính và màn hình 360px                                      | Đạt dev · I5.1d  |
| Bảo mật                    | Khách không nhận giá vốn, liên hệ riêng, nguồn nội bộ qua bản dịch, tìm kiếm, API, cache hoặc tệp                                               | Đạt dev · I5.1c  |
| Staging và mạng Trung Quốc | Người kiểm duyệt song ngữ xác nhận chất lượng dịch thật sau phê duyệt. Kiểm tra đăng nhập, tải ảnh, gửi bài và trả phiếu từ trình duyệt đại lục | Chưa đạt · I5.1e |

---

## Phase H – Kế hoạch gốc và lịch sử nghiệm thu

> **Ngày lập kế hoạch:** 10/12/2026
> **Trạng thái:** Đã triển khai `H1`–`H6`. Đang nghiệm thu `H7.2` trên Docker và kiểm chứng bản triển khai trước khi bàn giao.
> **Mục đích:** Tài liệu kế hoạch độc lập, đầy đủ ngữ cảnh kỹ thuật và nghiệp vụ để triển khai nối tiếp toàn bộ yêu cầu chỉnh sửa giao diện của khách, nạp dữ liệu từ file Excel thực tế, cập nhật phiếu yêu cầu tìm nguồn mới và xây dựng hệ thống điều phối tìm nguồn Việt Nam ↔ Trung Quốc (SLA 48h) + Kho dữ liệu báo giá tái sử dụng + So sánh phương án + Deal Room 3 bên có link khách mời 1 lần cho nhà cung cấp.
> **Liên kết với lộ trình gốc:** Xem thêm [docs/todo.md](file:///E:/MuaHo-BanGium/docs/todo.md) (các Phase `0–8` và `10` phần kỹ thuật đã hoàn thành; toàn bộ thay đổi ở tài liệu này mở rộng bằng migration và module cộng thêm, **không phá vỡ** sổ cái tiền, máy trạng thái hay bộ test hiện có).

---

## 0. Tài liệu nguồn & Hiện trạng khảo sát

### 0.1 Danh mục tài liệu khách bàn giao trong `docs/`

1. **Bản mẫu giao diện đã chỉnh sửa:**
   - File nén gốc: [docs/giao diện đã được chỉnh sửa.zip](file:///E:/MuaHo-BanGium/docs/giao%20diện%20đã%20được%20chỉnh%20sửa.zip)
   - Đã giải nén sẵn tại (nằm trong `.gitignore`): [legacy/client-ui-2026-12-10/](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/)
   - Ghi chú bàn giao trong bản mẫu: [DOC-TRUOC.md](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/DOC-TRUOC.md)
   - Mã nguồn tham chiếu giao diện mới:
     - [company-profiles.js](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/company-profiles.js) — cấu trúc 7 mục chuẩn + mục/trường động của hồ sơ công ty NCC.
     - [company-ui.js](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/company-ui.js) & [company.css](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/company.css) — trang chủ 2 tab (`Nguồn hàng` / `Nhà cung cấp`), thanh tìm kiếm lớn `1120px × 82px`, cột ngành hàng cuộn dọc cạnh khối `Đã xem gần đây / Sản phẩm nổi bật`, lưới 6 cột, danh bạ nhà cung cấp, hồ sơ công ty công khai và trình soạn thảo hồ sơ động (`+ Thêm thông tin`, `+ Thêm mục mới`).
     - [sourcing-ui.js](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/sourcing-ui.js) & [sourcing.css](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/sourcing.css) — trang chi tiết sản phẩm kiểu Alibaba (bộ ảnh dọc + phóng to, thông số nổi bật, chọn tùy chọn cấu hình, bảng thông số kỹ thuật, đóng gói/giao nhận/chứng nhận, hộp sticky bên phải _"Trao đổi nhu cầu với CVC"_).
     - [service-banners.js](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/service-banners.js) & [service-banners.css](file:///E:/MuaHo-BanGium/legacy/client-ui-2026-12-10/Ma-nguon/dist/service-banners.css) — banner trình chiếu 3 dịch vụ ở đầu trang chủ.
2. **Tài liệu mô tả 9 điểm chỉnh sửa giao diện:** [docs/các phần chỉnh sửa giao diện.pdf](file:///E:/MuaHo-BanGium/docs/các%20phần%20chỉnh%20sửa%20giao%20diện.pdf) _(9 trang — xác nhận khôi phục nhận diện thương hiệu **CVC / CVC↗**, bỏ nhãn DEMO ở bản thật)_.
3. **Dữ liệu sản phẩm thực tế để tạo Seed Data:** [docs/demo sản phẩm mua hộ bán giùm.xlsx](file:///E:/MuaHo-BanGium/docs/demo%20sản%20phẩm%20mua%20hộ%20bán%20giùm.xlsx)
   - Kết quả khảo sát cấu trúc file (`.xlsx` ~9.0 MB):
     - Gồm **41 trang tính (sheets)**: Sheet `01: Ngành hàng` định nghĩa **40 ngành hàng chuẩn**; các Sheet `02..41` tương ứng 40 ngành hàng (_Đèn thành phẩm_ [28 dòng], _Linh kiện đèn_ [4], _Đồ điện_ [13], _Pin, ắc quy & năng lượng_ [90], 35 ngành tiếp theo mỗi ngành 6 dòng, _Khác_ [7 dòng]) — tổng cộng **~272–312 dòng dữ liệu sản phẩm**.
     - Gồm **69 ảnh sản phẩm nhúng trực tiếp** trong `xl/media/image*` neo theo ô qua `xl/drawings/drawing*.xml`.
     - Các cột chính: `Tên sản phẩm`, `Hình ảnh`, `Giá vốn (NDT)` (`CNY`), `Nhà cung cấp`, `Thông số kỹ thuật`...
4. **Biểu mẫu yêu cầu tìm nguồn mới:** [docs/mẫu phiếu yêu cầu tìm nguồn hàng.pdf](file:///E:/MuaHo-BanGium/docs/mẫu%20phiếu%20yêu%20cầu%20tìm%20nguồn%20hàng.pdf) _(4 trang — 4 phần: Sản phẩm & gợi ý ngành hàng thông minh; Thông số kỹ thuật động hoặc tải file spec; Nhu cầu mua hàng có tích "chưa xác định số lượng" & tiền tệ VND/CNY/USD; Thông tin liên hệ Cá nhân/Doanh nghiệp & kênh nhận phản hồi Điện thoại/Zalo/Email/Chat web)_.
5. **Bộ 3 tài liệu quy trình nghiệp vụ tìm nguồn VN ↔ TQ (SLA 48h):**
   - [docs/Quy trình xử lý yêu cầu mỗi ngày.pdf](file:///E:/MuaHo-BanGium/docs/Quy%20trình%20xử%20lý%20yêu%20cầu%20mỗi%20ngày.pdf) _(1 trang — nhịp vận hành hằng ngày, phân ca, kiểm soát tồn đọng & SLA 48h)_.
   - [docs/Quy trình tiếp nhận yêu cầu tìm nguồn hàng bộ phận Việt Nam.pdf](file:///E:/MuaHo-BanGium/docs/Quy%20trình%20tiếp%20nhận%20yêu%20cầu%20tìm%20nguồn%20hàng%20bộ%20phận%20Việt%20Nam.pdf) _(13 trang — 5 trạng thái tiếp nhận, khóa phiếu 1 người xử lý, giữ nguyên phiếu gốc của khách + lập phiếu chuẩn hóa nội bộ, checklist 4 mục bắt buộc, phiếu song ngữ chuyển TQ ẩn thông tin liên hệ khách)_.
   - [docs/Quy trình bộ phận trung quốc tiếp nhận tìm nguồn hàng.pdf](file:///E:/MuaHo-BanGium/docs/Quy%20trình%20bộ%20phận%20trung%20quốc%20tiếp%20nhận%20tìm%20nguồn%20hàng.pdf) _(16 trang — 9 đội tìm nguồn chuyên môn hóa theo ngành hàng `CN01–CN09`, tra cứu 31 tỉnh/thành & cụm công nghiệp Trung Quốc, 6 kênh tìm nguồn, thẩm định pháp lý NCC `营业执照`, trả nhiều phương án báo giá về VN)_.

### 0.2 Nguyên tắc kiến trúc đã chốt với khách

- **Không tách app rời:** Toàn bộ cổng Tiếp nhận VN, cổng Tìm nguồn TQ, Kho dữ liệu báo giá và Deal Room chạy chung trên cùng hệ thống web monorepo (`apps/api` + `apps/web`), phân quyền chặt theo RBAC.
- **Tương thích mạng nội địa Trung Quốc (Great Firewall):** Gỡ bỏ 100% tài nguyên Google/bên thứ ba bị chặn tại Trung Quốc (đặc biệt `fonts.googleapis.com` / `fonts.gstatic.com` hiện có trong [apps/web/index.html](file:///E:/MuaHo-BanGium/apps/web/index.html)); tự host font `.woff2` nội bộ + hỗ trợ giao diện tiếng Trung giản thể (`zh`) và email nội địa TQ (`qq.com`, `163.com`, `126.com`, tên miền doanh nghiệp).
- **Bảo mật vai trò trung gian CVC:**
  - Danh mục công khai **Tìm nguồn hàng** tuyệt đối không lộ `Giá vốn (NDT/VND)` và không lộ thông tin liên hệ trực tiếp của NCC.
  - Đội Trung Quốc (`CN_SOURCING`) chỉ thấy thông số kỹ thuật sản phẩm/số lượng trên phiếu chuyển tìm nguồn, **không thấy** SĐT/Zalo/Email/tên doanh nghiệp của khách hàng Việt Nam.
  - Khách hàng Việt Nam khi so sánh phương án báo giá chỉ thấy hồ sơ năng lực/pháp lý đã chuẩn hóa của các phương án NCC, **không thấy** SĐT/WeChat/link 1688 gốc để tránh lách trung gian trước khi vào Deal Room.

---

## Thứ tự thực thi khuyến nghị

```mermaid
flowchart LR
  H1["Phase H1: Giao diện Trang chủ, Chi tiết SP, Redirect sau Login & GFW Fonts"] --> H2["Phase H2: Danh bạ NCC & Hồ sơ Công ty động (+ Thêm trường/mục)"]
  H2 --> H3["Phase H3: Trích xuất ảnh & Seed Data từ file Excel 41 sheets"]
  H3 --> H4["Phase H4: Phiếu Yêu cầu Tìm nguồn hàng mẫu mới (4 phần)"]
  H4 --> H5["Phase H5: Điều phối VN <-> TQ (SLA 48h, 9 đội CN) & Kho dữ liệu Re-quote"]
  H5 --> H6["Phase H6: So sánh Phương án NCC & Deal Room 3 bên + Link NCC 1 lần"]
  H6 --> H7["Phase H7: Kiểm thử Unit, Integration, E2E Desktop/Mobile & Build Prod"]
```

---

## Phase H1 – Đại tu Giao diện Công khai, Trang chủ kiểu Alibaba, Chi tiết Sản phẩm, Hành vi Đăng nhập & Tương thích Mạng Trung Quốc

### [x] H1.1 Gỡ phụ thuộc Google Fonts & đảm bảo truy cập từ Trung Quốc (GFW-safe)

- **Tệp tác động:** [apps/web/index.html](file:///E:/MuaHo-BanGium/apps/web/index.html), `apps/web/public/fonts/`, `apps/web/src/styles/` (hoặc cấu hình Tailwind/CSS global), [infra/nginx/proxy.conf](file:///E:/MuaHo-BanGium/infra/nginx/proxy.conf).
- **Việc làm:**
  - Xóa các thẻ `<link rel="preconnect" href="https://fonts.googleapis.com">`, `fonts.gstatic.com` và stylesheet Google Fonts trong `apps/web/index.html` (nguyên nhân gây treo trắng trang 20–30 giây khi mở từ Trung Quốc đại lục).
  - Đóng gói font `.woff2` tự host (`Be Vietnam Pro` / `Inter` hỗ trợ đầy đủ dấu tiếng Việt + fallback font hệ thống CJK chuẩn cho tiếng Trung: `'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`).
  - Rà soát CSP header và toàn bộ bundle frontend: đảm bảo **0 request** gọi ra domain `*.google.com`, `*.googleapis.com`, `*.gstatic.com`, `*.firebaseio.com`, `recaptcha.net` trên các luồng đăng nhập, cổng nhân viên TQ và Deal Room khách mời.
- **DoD:** Mở DevTools Network khi tải trang chủ, trang đăng nhập và Deal Room chỉ tải tài nguyên từ chính domain của hệ thống (`self`); thời gian FCP không bị nghẽn khi chặn toàn bộ domain Google.

### [x] H1.2 Đổi hành vi sau khi Đăng nhập / Đăng ký (giữ khách ở Trang chủ / Trang đang xem như Alibaba, Taobao, Shopee)

- **Tệp tác động:** Trang `LoginPage`, `RegisterPage`, auth guard / redirect helper trong `apps/web/src/features/auth/`, header công khai & `AppLayout.tsx`.
- **Việc làm:**
  - Khi người dùng có vai trò khách hàng (`BUYER`, `PARTICIPANT`, `RETAILER`) đăng nhập thành công:
    - Nếu URL có `returnTo` hợp lệ (ví dụ khách đang ở trang chi tiết sản phẩm `/san-pham/:slug` hoặc đang bấm gửi phiếu tìm nguồn), chuyển đúng về `returnTo`.
    - Nếu đăng nhập bình thường từ nút "Đăng nhập" trên header (không có `returnTo` sâu trong `/app/*`), **chuyển về Trang chủ `/`** thay vì đẩy thẳng vào `/app/buyer/overview`.
  - Cập nhật Header trên mọi trang công khai (`/`, `/market`, `/san-pham/:slug`, `/gian-hang`, `/campaigns`, `/retail-catalog`...):
    - Khi đã đăng nhập, hiển thị menu/nút tài khoản rõ ràng ở góc phải: **Avatar + Tên khách**, nút nhanh **"Đơn hàng của tôi"**, **"Yêu cầu của tôi"**, chuông thông báo chưa đọc và menu **"Tổng quan tài khoản (`/app/<role>/overview`)"** để khi nào khách muốn vào quản lý tài khoản thì tự bấm.
  - Cập nhật `AppLayout.tsx` (bên trong `/app/*`):
    - Logo `CVC↗` ở góc trái trên cùng luôn dẫn thẳng về Trang chủ `/` để xem tiếp sản phẩm.
    - Thêm nút nổi bật trên thanh topbar của khách: **"← Quay về Trang chủ / Xem nguồn hàng"**.
  - Với tài khoản nội bộ (`ADMIN`, `SALES` / `VN_INTAKE`, `CN_SOURCING`, `INSPECTOR`) và `SUPPLIER`: giữ lối tắt vào thẳng bàn làm việc hoặc có nút chuyển nhanh giữa Trang chủ và Bàn làm việc.
- **DoD:** Khách `buyer` đăng nhập xong nằm ngay ở Trang chủ `/`, lướt tiếp sản phẩm mượt mà, bấm nút Tài khoản mới vào `overview`, và từ `overview` có nút 1 chạm quay lại Trang chủ.

### [x] H1.3 Chỉnh sửa Trang chủ (`/`) theo bản thiết kế 9 trang & mã nguồn ZIP

- **Đối chiếu:** Trang 1, 2, 3, 4, 9 của [các phần chỉnh sửa giao diện.pdf](file:///E:/MuaHo-BanGium/docs/các%20phần%20chỉnh%20sửa%20giao%20diện.pdf) + `company-ui.js` / `service-banners.js`.
- **Tệp tác động:** `apps/web/src/features/public/HomePage.tsx`, `CatalogPage.tsx`, các component con trong `apps/web/src/features/public/components/`.
- **Việc làm:**
  1. **Nhận diện & Đầu trang (Trang 1 PDF):** Khôi phục logo chuẩn **`CVC`** (`CVC↗`), tuyệt đối không còn chữ `DEMO`. Ngay đầu trang là **Banner trình chiếu 3 dịch vụ** (_Tìm nguồn hàng_, _Mua hộ_, _Bán giùm_) có nút điều hướng, chỉ báo vị trí, tạm dừng khi tương tác/bàn phím và CTA rõ cho từng dịch vụ.
  2. **Khối Tìm kiếm trung tâm 2 Tab cỡ lớn (Trang 2 PDF):**
     - Đặt ngay dưới banner 3 dịch vụ.
     - Phía trên ô nhập có 2 tab chuyển phạm vi rõ ràng: **`Nguồn hàng`** (mặc định — placeholder _"Tìm sản phẩm CVC đã làm"_) và **`Nhà cung cấp`** (placeholder _"Tìm tên công ty, ngành hàng hoặc sản phẩm"_).
     - Kích thước desktop rộng nổi bật (`max-width: 1120px`, khối tìm kiếm `min-height: 82px`), kèm thanh tìm kiếm thu gọn bám dính (`sticky`) khi cuộn xuống sâu.
  3. **Hàng Khám phá: Cột Ngành hàng cuộn dọc + Thẻ Đã xem gần đây / Nổi bật (Trang 3 PDF):**
     - Khi ở tab `Nguồn hàng`: chia 2 khối cạnh nhau bên dưới thanh tìm kiếm:
       - Bên trái: cột **`Ngành hàng`** cuộn dọc độc lập trên desktop (`Tất cả ngành hàng` + danh sách 40 ngành hàng), **giữ nguyên vị trí thanh cuộn (`scrollTop`)** sau khi người dùng bấm chọn ngành.
       - Bên phải: khối **`Đã xem gần đây`** (lưu tối đa 8 sản phẩm vừa mở vào `localStorage` `cvc-recent-sourcing-products`, hiển thị 3 thẻ ảnh lớn; nếu khách mới chưa xem sản phẩm nào thì tự động hiện **`Sản phẩm nổi bật`**).
  4. **Lưới Sản phẩm CVC đã tìm nguồn trải rộng toàn khung 6 cột (Trang 4 PDF):**
     - Đưa lưới _"Sản phẩm CVC đã tìm nguồn"_ xuống bên dưới hàng Ngành hàng/Khám phá để trải hết chiều ngang container: **6 cột trên màn hình desktop rộng (`≥ 1280px`)**, 4 cột trên laptop vừa, **2 cột trên điện thoại (`≤ 640px`)**.
     - Thẻ sản phẩm gọn sạch theo mẫu mới: ảnh tỷ lệ vuông/4:3 sắc nét, nút tim lưu hồ sơ, tên sản phẩm, dòng thông số tóm tắt, nhãn xác thực _"Hồ sơ sản phẩm CVC đã làm"_, nút _"Xem hồ sơ"_ & _"Nhờ CVC tìm tương tự"_ (**ẩn hoàn toàn giá mua & tên nhà cung cấp gốc**), nút _"Xem thêm"_ và liên kết _"Đến trang Tìm nguồn hàng"_.
  5. **Banner Quảng cáo Đối tác:** Đặt khối trình chiếu _Đối tác nhà cung cấp / Đối tác vận chuyển_ bên dưới lưới sản phẩm trang chủ.
- **DoD:** Giao diện desktop `1440px` và mobile `390px` khớp bố cục, tỷ lệ và luồng tương tác của 9 trang PDF; tìm kiếm bỏ dấu tiếng Việt ("ao mua", "den pha") chạy tức thì.

### [x] H1.4 Nâng cấp Trang Chi tiết Sản phẩm (`/san-pham/:slug`) & Hộp Sticky "Trao đổi nhu cầu với CVC"

- **Đối chiếu:** Trang 7, 8, 9 của [các phần chỉnh sửa giao diện.pdf](file:///E:/MuaHo-BanGium/docs/các%20phần%20chỉnh%20sửa%20giao%20diện.pdf) + `sourcing-ui.js`.
- **Tệp tác động:** [ProductDetailPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/public/ProductDetailPage.tsx), schema `Product` / `SupplierProduct` (bổ sung trường JSON `options`, `packagingInfo`, `deliveryInfo`, `certificationInfo`, `videoUrl` nếu chưa đủ).
- **Việc làm:**
  - **Cột trái / Nội dung chính:**
    - Breadcrumb rõ nguồn gốc (`Sản phẩm CVC đã làm › <Ngành hàng>` hoặc `<Tên gian hàng NCC> › <Ngành hàng>`).
    - Bộ ảnh kiểu Alibaba: dải thumbnail dọc bên trái + khung ảnh chính lớn + mũi tên chuyển ảnh + bộ đếm `1 / N` + nút phóng to toàn màn hình (`Lightbox`) hỗ trợ phím `← / →` và vuốt cảm ứng trên mobile + nút mở video sản phẩm (`https://`) nếu có.
    - Khối thông tin đầu trang: nhãn ngành hàng, tên sản phẩm `H1`, huy hiệu _"CVC đã tìm nguồn & kết nối"_ (hoặc liên kết gian hàng nếu là sản phẩm giới thiệu của gian hàng đã duyệt), đoạn mô tả tổng quan, danh sách **Thông số nổi bật** (4 thuộc tính quan trọng nhất), bộ chọn **Tùy chọn cấu hình** động khi sản phẩm có `options` (ví dụ `Dung tích: 500 ml / 700 ml / 850 ml / 1000 ml`, `Công suất: 50W / 100W / 200W`), và nút **Lưu hồ sơ**.
    - Thanh nhảy mục nội bộ (`Thông số` · `Mô tả & hình ảnh` · `Đóng gói & giao nhận` · `Sản phẩm liên quan`).
    - Bảng **Thông số kỹ thuật** 2 cột (`<th>` / `<td>`), khu vực **Mô tả và hình ảnh chi tiết**, mục **Đóng gói, giao nhận và chứng nhận**, và lưới 6 **Sản phẩm liên quan**.
  - **Cột phải Sticky trên Desktop & Thanh đáy cố định trên Mobile (Trang 8 & 9 PDF):**
    - Hộp **"Trao đổi nhu cầu với CVC"** bám dính bên phải khi cuộn:
      - Ô nhập **`Số lượng cần tìm`** + ô **`Ghi chú`** (_Mẫu, đóng gói, logo…_).
      - Nút chính **`Gửi yêu cầu tìm hàng`** (hoặc **`Gửi yêu cầu qua CVC`** nếu từ sản phẩm gian hàng NCC) → chuyển sang biểu mẫu Yêu cầu tìm nguồn (Phase H4) với toàn bộ dữ liệu đã điền sẵn (tên sản phẩm, ngành hàng, tùy chọn đã chọn như `700 ml`, số lượng, ghi chú, mã sản phẩm/gian hàng tham chiếu).
    - Trên điện thoại (`≤ 768px`): thanh hành động cố định dưới đáy màn hình hiển thị nút **`Gửi yêu cầu tìm hàng`** thuận tiện thao tác 1 ngón tay.
- **DoD:** Không lộ giá gốc/liên hệ NCC; chọn tùy chọn + nhập số lượng + ghi chú rồi bấm gửi sẽ đổ chính xác sang form RFQ.

---

## Phase H2 – Danh bạ Nhà cung cấp & Trình soạn Hồ sơ Công ty Động (`+ Thêm thông tin` / `+ Thêm mục mới`) + Admin Duyệt

### [x] H2.1 Mở rộng Schema & API Hồ sơ Công ty Động (tương thích ngược với Phase G)

- **Đối chiếu:** Trang 5, 6 của [các phần chỉnh sửa giao diện.pdf](file:///E:/MuaHo-BanGium/docs/các%20phần%20chỉnh%20sửa%20giao%20diện.pdf) + `company-profiles.js`.
- **Tệp tác động:** [schema.prisma](file:///E:/MuaHo-BanGium/apps/api/prisma/schema.prisma) (migration mới), [suppliers.service.ts](file:///E:/MuaHo-BanGium/apps/api/src/suppliers/suppliers.service.ts), [suppliers.dto.ts](file:///E:/MuaHo-BanGium/apps/api/src/suppliers/suppliers.dto.ts), [public-stores.controller.ts](file:///E:/MuaHo-BanGium/apps/api/src/suppliers/public-stores.controller.ts).
- **Việc làm:**
  - Mở rộng `SupplierStore` bằng các cột cấu trúc hóa linh hoạt (lưu song song bản `live` và bản nháp `draftData`):
    - `capabilities` (JSON string array — ví dụ `["Làm mẫu", "Theo bản vẽ", "In logo / nhãn riêng", "OEM / ODM"]`, hỗ trợ lọc trên danh bạ công khai).
    - `profileGroups` (JSON array các mục hồ sơ công ty: `[{ id, title, isStandard, fields: [{ label, value }], attachmentFileIds: [...] }]`). Khởi tạo sẵn 7 mục tiêu chuẩn như bản mẫu của khách:
      1. _Giới thiệu công ty_ (_Mô tả, Năm thành lập, Quy mô nhân sự, Ngôn ngữ làm việc_)
      2. _Nhà xưởng và máy móc_ (_Diện tích nhà xưởng, Số dây chuyền, Thiết bị chính_)
      3. _Năng lực sản xuất_ (_Công suất, Thời gian sản xuất_)
      4. _Kiểm soát chất lượng_ (_Quy trình kiểm tra, Truy xuất nguyên liệu_)
      5. _Chứng nhận_ (_Tên và phạm vi chứng nhận, Đơn vị cấp, Thời hạn_)
      6. _Kinh nghiệm xuất khẩu_ (_Thị trường chính, Số năm xuất khẩu_)
      7. _Gia công theo yêu cầu_ (_Làm mẫu, Theo bản vẽ, In logo / nhãn riêng, Nghiên cứu và phát triển_)
    - `videoUrl` (link HTTPS video nhà xưởng) và `tour360Url` (link HTTPS tham quan nhà xưởng 360°).
  - Mở rộng `SupplierProduct` (sản phẩm giới thiệu trên hồ sơ công ty): bổ sung `options` (JSON `[{ label, values }]`), `packagingInfo`, `deliveryInfo`, `certificationInfo`, `videoUrl`.
  - Áp dụng bộ quét chống lộ thông tin liên hệ trực tiếp (`detectStorefrontContactViolation`: SĐT, email, Zalo, WeChat, QQ, WhatsApp, domain riêng) trên **mọi** trường động `{ label, value }` và tên mục mới trước khi lưu/gửi duyệt; khử EXIF ảnh và giới hạn tối đa 5 tệp đính kèm (JPG/PNG/WebP/PDF) cho mỗi mục.
  - Quy tắc hiển thị công khai: **tự động ẩn hoàn toàn** mọi trường có `value` rỗng và mọi mục không có trường hay tệp đính kèm nào.
- **DoD:** Migration chạy sạch; API công khai chỉ trả các mục/trường có dữ liệu của hồ sơ đã duyệt (`APPROVED`), ẩn 100% trường trống và thông tin nhạy cảm.

### [x] H2.2 Giao diện Danh bạ Nhà cung cấp & Trang Hồ sơ Công ty Công khai

- **Tệp tác động:** [PublicStoresListPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/public/PublicStoresListPage.tsx), [PublicStoreDetailPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/public/PublicStoreDetailPage.tsx), [SupplierStoresExplorer.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/public/components/SupplierStoresExplorer.tsx).
- **Việc làm:**
  - **Danh bạ nhà cung cấp** (hiển thị ngay tại Tab `Nhà cung cấp` ở Trang chủ `/` lẫn trang `/gian-hang` / `/nha-cung-cap`):
    - Cột lọc bên trái theo **Ngành hàng** + dropdown lọc **Năng lực** (_Tất cả năng lực_, _Làm mẫu_, _Theo bản vẽ_, _In logo / nhãn riêng_...) + ô tìm kiếm tên công ty/ngành/sản phẩm.
    - Thẻ ngang giàu thông tin đúng mẫu Trang 5 PDF: Logo/chữ viết tắt + Tên công ty + `Tỉnh/Khu vực · Ngành hàng` + đoạn mô tả ngắn + chip năng lực + **3 ảnh sản phẩm giới thiệu thu nhỏ** + **ảnh đại diện nhà xưởng** + 2 nút `Xem hồ sơ` & `Gửi yêu cầu qua CVC`.
  - **Trang Hồ sơ Công ty (`/gian-hang/:slug`):**
    - Khối Hero 2 cột: bên trái là định danh công ty, mô tả, chip năng lực; bên phải là bộ ảnh nhà xưởng kèm dải thumbnail chọn ảnh + liên kết `Xem video ↗` và `Tham quan 360° ↗` (chỉ hiện khi có URL HTTPS hợp lệ).
    - Khối **Sản phẩm nổi bật** (tối đa 6 sản phẩm giới thiệu, có nút _"Hỏi CVC về sản phẩm"_ trên từng thẻ) + thanh điều hướng nhảy tới `Hồ sơ công ty` · `Đánh giá` · `Sản phẩm`.
    - Khối **Hồ sơ công ty** render toàn bộ `profileGroups` không rỗng dưới dạng bảng định nghĩa `<dl><dt>...</dt><dd>...</dd></dl>` kèm danh sách tệp/ảnh chứng nhận đính kèm của từng mục.
    - Khối **Đánh giá**, khối **Sản phẩm** (có lọc theo nhóm sản phẩm nội bộ của NCC & nút _Xem thêm_), và hộp liên hệ bám dính bên phải **"Trao đổi qua CVC → Gửi yêu cầu qua CVC"** (mời đích danh gian hàng này qua trung gian CVC).
- **DoD:** Khớp giao diện Trang 5 PDF trên cả desktop và điện thoại; mục/trường trống tự ẩn sạch sẽ.

### [x] H2.3 Trình soạn thảo Hồ sơ Công ty Động của Nhà cung cấp & Màn Duyệt Diff của Admin

- **Đối chiếu:** Trang 6 của [các phần chỉnh sửa giao diện.pdf](file:///E:/MuaHo-BanGium/docs/các%20phần%20chỉnh%20sửa%20giao%20diện.pdf).
- **Tệp tác động:** [SupplierStorefrontPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/supplier/pages/SupplierStorefrontPage.tsx), [AdminCatalogPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/admin/pages/AdminCatalogPage.tsx).
- **Việc làm:**
  - Trên `SupplierStorefrontPage.tsx`:
    - Cho phép sửa 7 mục chuẩn, bấm **`+ Thêm thông tin`** bên trong bất kỳ mục nào để thêm cặp `Tên thông tin` + `Nội dung` tùy chỉnh (có nút `Xóa thông tin` cho trường tự thêm) và đính kèm tối đa 5 ảnh/PDF cho mục đó.
    - Nút **`+ Thêm mục mới`** ở cuối hồ sơ để tạo không giới hạn các mục bổ sung riêng của nhà máy (ví dụ: _Phòng thí nghiệm nội bộ_, _Tiêu chuẩn ESG_, _Đối tác tiêu biểu_...).
    - Khu vực quản lý sản phẩm giới thiệu ngay trên hồ sơ (hỗ trợ nhập tùy chọn cấu hình dạng `Dung tích: 500 ml | 700 ml`, đóng gói, giao nhận, chứng nhận, ảnh/video).
    - Chế độ **Xem trước đúng như công khai**, **Lưu nháp** và **Gửi CVC duyệt**.
  - Trên `AdminCatalogPage.tsx` (`/admin/stores`):
    - Cập nhật khung so sánh `Bản đang hiển thị (Live) vs Bản nháp mới gửi (Draft)` để hiển thị rõ cả các mục/trường tự thêm mới và tệp đính kèm theo từng mục trước khi bấm **Duyệt công bố** hoặc **Yêu cầu chỉnh sửa / Từ chối**.
- **DoD:** Nhà cung cấp thêm trường mới + mục mới → lưu nháp → xem trước (trường trống tự ẩn) → gửi duyệt → Admin thấy bản diff và duyệt công bố lên danh bạ công khai thành công.

---

## Phase H3 – Trích xuất Ảnh & Seed Data từ `demo sản phẩm mua hộ bán giùm.xlsx`

### [x] H3.1 Bộ Parser & Trích xuất Ảnh nhúng từ Excel 41 Sheets

- **Nguồn dữ liệu:** [docs/demo sản phẩm mua hộ bán giùm.xlsx](file:///E:/MuaHo-BanGium/docs/demo%20sản%20phẩm%20mua%20hộ%20bán%20giùm.xlsx) _(1 sheet `Ngành hàng` gồm 40 ngành + 40 sheet sản phẩm gồm ~272–312 dòng dữ liệu + 69 ảnh nhúng `xl/media/*`)_.
- **Tệp tạo mới / cập nhật:** `apps/api/scripts/extract-excel-seed.ts` (hoặc tích hợp trực tiếp vào pipeline seed & Admin Excel Importer), `apps/api/prisma/seed-data/excel-catalog.json`, thư mục ảnh public seed / upload lên bucket `cvc-public`.
- **Việc làm:**
  - Viết bộ đọc `.xlsx` (giải nén XML chuẩn OOXML / ExcelJS):
    1. Đọc Sheet `01: Ngành hàng` để chuẩn hóa cây **40 ngành hàng gốc** (slug không dấu, tên tiếng Việt, tên tiếng Trung/Anh đối ứng, từ khóa gợi ý cho Phase H4 và mã đội tìm nguồn Trung Quốc `CN01–CN09` cho Phase H5).
    2. Đọc `xl/drawings/drawing*.xml` + `xl/drawings/_rels/drawing*.xml.rels` + `xl/worksheets/_rels/sheet*.xml.rels` để ánh xạ chính xác từng ảnh trong `xl/media/image*` vào đúng `(sheetName, rowIndex)`.
    3. Chuẩn hóa & nén 69 ảnh thực tế sang WebP/JPEG tối ưu kích thước (tạo bản chuẩn + thumbnail, xóa EXIF), đưa vào storage `cvc-public` (và thư mục static fallback khi chạy dev nhanh); với các dòng chưa có ảnh nhúng riêng, gán bộ ảnh minh họa sạch theo đúng nhóm ngành hàng (không bao giờ để thẻ sản phẩm lỗi ảnh `broken image`).
    4. Đọc toàn bộ các dòng sản phẩm ở 40 sheet: trích xuất `Tên sản phẩm`, `Ngành hàng` (tên sheet), `Giá vốn (NDT)` (`costPriceCny`), `Nhà cung cấp`, `Thông số kỹ thuật` (tách thành mảng thuộc tính `{ label, value }` và tùy chọn `options` khi có nhiều mức công suất/dung tích/kích thước).
- **DoD:** Script chạy độc lập, idempotent, xuất báo cáo kiểm kê rõ số ngành hàng (40), số sản phẩm, số nhà cung cấp và số ảnh trích xuất thành công (69/69 ảnh).

### [x] H3.2 Nạp Seed Data vào cả 3 Dịch vụ (Tìm nguồn hàng, Mua hộ, Bán giùm) & Kho dữ liệu Nội bộ

- **Tệp tác động:** [apps/api/prisma/seed.ts](file:///E:/MuaHo-BanGium/apps/api/prisma/seed.ts), [admin-import.service.ts](file:///E:/MuaHo-BanGium/apps/api/src/admin/admin-import.service.ts).
- **Việc làm:**
  - Chỉ chạy nạp dữ liệu mẫu từ Excel trong `seed:dev` / `seed:staging` (giữ nguyên chốt chặn an toàn của `seed:prod` không nạp dữ liệu demo vào production trừ khi admin chủ động import qua công cụ quản trị):
    1. **Danh mục 40 Ngành hàng & Sản phẩm Tìm nguồn hàng (`Product` + `ProductImage`):** Nạp toàn bộ danh mục sản phẩm từ file Excel để khách hàng lướt xem trên Trang chủ 6 cột & trang `/market`. **Ràng buộc bắt buộc:** lưu `costPriceCny` ở bảng/cột nội bộ, API công khai `/api/v1/public/products*` tuyệt đối không trả `costPriceCny`, `costPrice` hay thông tin liên hệ `Supplier`.
    2. **Kho dữ liệu Nhà cung cấp & Lịch sử Giá vốn NDT (`Supplier` + `SupplierStore` + `WarehouseQuoteHistory`):** Tạo hồ sơ các nhà cung cấp từ cột `Nhà cung cấp` trong Excel (kèm 6–8 gian hàng công ty đã duyệt có đủ mục hồ sơ & sản phẩm giới thiệu) và ghi nhận mức `Giá vốn (NDT)` ban đầu vào Kho dữ liệu nội bộ để nhân viên VN/TQ thử ngay tính năng **Hỏi lại giá nhanh (`Re-quote`)**.
    3. **Lô Mua hộ (`Campaign`) & Hàng Bán giùm (`RetailProduct`):** Tuyển chọn các mặt hàng chủ lực có ảnh thật & thông số đầy đủ từ file Excel (ví dụ: _Đèn pha/đèn năng lượng mặt trời_, _Pin & trạm điện_, _Đồ điện & gia dụng_...), quy đổi `Giá vốn (NDT)` theo tỷ giá cấu hình hệ thống sang cấu trúc chi phí lô Mua hộ và danh mục Bán giùm (giữ đúng nhãn _"Lợi nhuận dự kiến / Không cam kết lợi nhuận"_ và điều kiện hoàn 45 ngày + 3%).
    4. Cập nhật chỉ mục tìm kiếm không dấu (`SearchIndex`) cho toàn bộ sản phẩm và gian hàng vừa seed.
- **DoD:** Chạy `pnpm --filter @cvc/api prisma:seed` thành công 100%; lên web thấy đủ 40 ngành hàng, hàng trăm sản phẩm thật từ file Excel kèm ảnh sắc nét ở cả Tìm nguồn hàng, Mua hộ, Bán giùm; kiểm tra response JSON của API công khai 0 lộ giá vốn NDT.

---

## Phase H4 – Biểu mẫu Phiếu Yêu cầu Tìm nguồn hàng Mới (`mẫu phiếu yêu cầu tìm nguồn hàng.pdf`)

### [x] H4.1 Mở rộng Schema & API Yêu cầu Tìm nguồn (`SourcingRequest`)

- **Đối chiếu:** 4 trang của [docs/mẫu phiếu yêu cầu tìm nguồn hàng.pdf](file:///E:/MuaHo-BanGium/docs/mẫu%20phiếu%20yêu%20cầu%20tìm%20nguồn%20hàng.pdf).
- **Tệp tác động:** [schema.prisma](file:///E:/MuaHo-BanGium/apps/api/prisma/schema.prisma), [sourcing-requests.dto.ts](file:///E:/MuaHo-BanGium/apps/api/src/sourcing/sourcing-requests.dto.ts), [sourcing-requests.service.ts](file:///E:/MuaHo-BanGium/apps/api/src/sourcing/sourcing-requests.service.ts), `packages/shared/src/`.
- **Việc làm:**
  - Mở rộng `SourcingRequest` (migration cộng thêm, giữ tương thích các phiếu cũ):
    - **Phần 1 (Sản phẩm & Ngành hàng):** `productName`, `categoryId` (cho phép `null` khi khách tích _"Tôi không biết – Nhờ CVC hỗ trợ"_), `categoryUnknownByCustomer` (`Boolean`), `categoryBreadcrumbSnapshot` (`String?`).
    - **Phần 2 (Thông số & Tệp kỹ thuật):**
      - `specFilesProvided` (`Boolean`) + danh sách tệp tài liệu kỹ thuật đính kèm (`PDF, DOCX, XLSX, catalogue, bản vẽ` qua `FileObject`).
      - `structuredSpecs` (JSON `[{ key, label, value, unit? }]` — lưu thông số theo ngành hàng hoặc thông số khách nhập).
      - `additionalRequirements` (`Text` — yêu cầu khác / ghi chú bổ sung, in logo, bao bì...).
      - `mediaFileIds` (ảnh/video sản phẩm mẫu `JPG, PNG, WEBP, MP4`) + `referenceLinks` (JSON array các link tham khảo 1688/Alibaba/website).
    - **Phần 3 (Nhu cầu mua hàng):**
      - `quantityUndetermined` (`Boolean` — _"Tôi chưa xác định số lượng"_); khi `true` thì `quantity` được phép `null`.
      - `quantity` (`Int?`) + `quantityUnit` (`String`, mặc định `'Cái'`, hỗ trợ `Cái, Bộ, Chiếc, Hộp, Thùng, Kg, Tấn, Mét, Cuộn...`).
      - `targetUnitPrice` (`Decimal?`) + `targetCurrency` (`enum: VND | CNY | USD`, mặc định `VND`).
    - **Phần 4 (Thông tin người gửi & Kênh nhận phản hồi):**
      - `contactFullName` (`String`), `customerEntityType` (`INDIVIDUAL | BUSINESS`), `companyName` (`String?`).
      - `preferredReplyChannels` (JSON array: `['PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT']`), `contactPhone` (`String?`), `contactZalo` (`String?`), `contactEmail` (`String?`).
    - **Bảo toàn bản gốc bất biến (`customerOriginalPayload` JSON):** Ngay giây phút khách bấm gửi, chụp snapshot bất biến toàn bộ dữ liệu gốc khách nhập vào `customerOriginalPayload` để nhân viên Việt Nam luôn đối chiếu được _"Phiếu khách gửi"_ vs _"Phiếu xử lý nội bộ"_ (quy định bắt buộc trong PDF quy trình VN).
- **DoD:** Validate chặt bằng Zod/class-validator (ví dụ: không cần nhập thông số tay nếu đã tải file spec lên; không bắt nhập số lượng nếu đã tích _"Tôi chưa xác định số lượng"_; chọn kênh phản hồi nào thì bắt buộc điền thông tin liên hệ kênh đó).

### [x] H4.2 Giao diện Biểu mẫu Phiếu Yêu cầu Tìm nguồn 4 Phần & Gợi ý Ngành hàng Thông minh

- **Tệp tác động:** [BuyerCreateRfqPage.tsx](file:///E:/MuaHo-BanGium/apps/web/src/features/buyer/pages/BuyerCreateRfqPage.tsx), route công khai/khách `/yeu-cau-tim-nguon` & `/app/buyer/rfqs/new`.
- **Việc làm:**
  - Thiết kế lại giao diện form sạch, trực quan đúng 4 khối của `mẫu phiếu yêu cầu tìm nguồn hàng.pdf`:
    1. **Phần 1 — Sản phẩm cần tìm:**
       - Khi khách gõ `Tên sản phẩm *` (ví dụ _"Đèn pha LED 200W ngoài trời"_), hệ thống tự động phân tích từ khóa và hiển thị ngay các thẻ **`Ngành hàng gợi ý – bấm chọn ngành phù hợp *`** dạng đường dẫn phân cấp (_Đèn thành phẩm › Đèn ngoài trời › Đèn pha LED_), kèm nút _"Xem danh sách 40 ngành hàng"_ và nút lựa chọn **`"Tôi không biết – Nhờ CVC hỗ trợ phân loại"`**.
    2. **Phần 2 — Thông số sản phẩm:**
       - Khung kéo-thả tải tài liệu thông số (`PDF, Word, Excel, catalogue, bản vẽ kỹ thuật`) kèm thông báo rõ: _"Đã có file thông số/bản vẽ? Bạn chỉ cần tải lên tại đây, không bắt buộc nhập lại từng ô thông số bên dưới."_
       - Bộ ô nhập **Thông số kỹ thuật động theo ngành hàng đã chọn** (ví dụ chọn ngành _Đèn_: tự hiện _Công suất, Điện áp, Nhiệt độ màu, Quang thông/Độ sáng, Cấp chống nước/bụi (IP), Góc chiếu sáng, Chất liệu vỏ, Thời gian bảo hành_; chọn _Gia dụng/Bao bì_: hiện _Chất liệu, Dung tích/Kích thước, Màu sắc, Định lượng, Quy cách đóng gói_...; luôn có nút `+ Thêm thông số khác`) + ô _Yêu cầu khác / Ghi chú bổ sung_.
       - Khung tải **Ảnh / Video sản phẩm mẫu** (`JPG, PNG, WEBP, MP4`) + ô dán **Link sản phẩm tham khảo (nếu có)**.
    3. **Phần 3 — Nhu cầu mua hàng:**
       - Ô _Số lượng dự kiến_ + dropdown _Đơn vị tính_ + checkbox **`"Tôi chưa xác định số lượng"`** (bấm vào sẽ khóa mềm ô số lượng).
       - Ô _Giá mong muốn trên một đơn vị (nếu có)_ + bộ chọn tiền tệ **`VND` / `CNY (NDT)` / `USD`**.
    4. **Phần 4 — Thông tin của bạn:**
       - Tự điền sẵn từ tài khoản nếu khách đã đăng nhập; chọn **`Cá nhân`** hoặc **`Doanh nghiệp`** (hiện ô _Tên doanh nghiệp_ khi chọn _Doanh nghiệp_).
       - Nhóm chọn **`Bạn muốn nhận phản hồi qua đâu? *`** (_Gọi điện thoại_, _Zalo_, _Email_, _Chat trên web_) — tích kênh nào hiện ngay ô xác nhận SĐT / Zalo / Email của kênh đó.
  - Nhận dữ liệu pre-fill mượt mà khi khách bấm từ hộp Sticky _"Trao đổi nhu cầu với CVC"_ ở trang chi tiết sản phẩm hoặc từ nút _"Gửi yêu cầu qua CVC"_ ở hồ sơ công ty nhà cung cấp; hỗ trợ Lưu nháp và Xem trước trước khi gửi.
- **DoD:** Điền thử cả kịch bản khách rành kỹ thuật (tải PDF/nhập đủ thông số) lẫn khách chưa rõ ngành hàng/chưa chốt số lượng đều mượt mà trên desktop và mobile `390px`; gửi xong dẫn thẳng tới màn theo dõi tiến độ 5 bước của yêu cầu.

---

## Phase H5 – Hệ thống Điều phối Tìm nguồn Nội bộ Việt Nam ↔ Trung Quốc (SLA 48h, 9 Đội Ngành hàng) & Kho Dữ liệu Báo giá Tái sử dụng (`Re-quote`)

### [x] H5.1 Mô hình dữ liệu Điều phối VN ↔ TQ & Kho Dữ liệu Tích lũy

- **Đối chiếu:** 3 file PDF quy trình VN/TQ/hằng ngày + yêu cầu tái sử dụng kho dữ liệu của khách.
- **Tệp tác động:** [schema.prisma](file:///E:/MuaHo-BanGium/apps/api/prisma/schema.prisma) (migration mới), `packages/shared/src/rfq-state-machine.ts`.
- **Việc làm:**
  - Bổ sung vai trò/nhóm chuyên trách (hoặc sub-role/team trên nhân sự nội bộ):
    - Bộ phận Việt Nam: `VN_INTAKE` (Nhân viên tiếp nhận & CSKH VN), `VN_INTAKE_LEAD` (Trưởng nhóm tiếp nhận VN — có quyền xem toàn bộ tồn đọng, phân công/chuyển người phụ trách).
    - Bộ phận Trung Quốc: `CN_SOURCING` (Nhân viên tìm nguồn TQ, gắn với một hoặc nhiều mã đội ngành hàng `CN01..CN09`), `CN_SOURCING_LEAD` (Điều phối viên đầu TQ).
  - Bảng **`SourcingIntakeSheet` (1–1 với `SourcingRequest` — tách bạch phiếu nội bộ với phiếu gốc khách gửi):**
    - Trạng thái tiếp nhận VN 5 bước chuẩn PDF: `NEW` (_Yêu cầu mới_) → `IN_REVIEW` (_Đang xử lý_) → `WAITING_CUSTOMER_INFO` (_Chờ khách bổ sung_) → `READY_FOR_CN` (_Chờ chuyển tìm nguồn_) → `SENT_TO_CN` (_Đã chuyển tìm nguồn_) → nối tiếp `CN_ACCEPTED` → `CN_QUOTED` → `PROPOSALS_PUBLISHED` → `DEAL_ROOM_OPENED`.
    - Cơ chế **Claim Lock & SLA 48h**: `claimedByVnUserId`, `claimedAt`, `slaDueAt` (`createdAt + 48h`), `slaPausedAt`, `slaBreached` (`Boolean`).
    - Nội dung chuẩn hóa nội bộ: `normalizedProductNameVi`, `normalizedProductNameZh` (_Tên sản phẩm tiếng Trung_), `confirmedCategoryId`, `targetCnTeamCode` (`CN01`..`CN09`), `normalizedSpecs` (JSON song ngữ Việt–Trung), `normalizedQuantity`, `normalizedUnit`, `internalNotesForCn` (**chỉ chứa yêu cầu kỹ thuật/đóng gói, không chứa PII khách hàng**).
    - **Checklist kiểm tra phiếu 4 mục bắt buộc (`checklistState` JSON):**
      1. `hasClearProductAndCategory`: Đã rõ tên sản phẩm & phân loại đúng ngành hàng/đội TQ.
      2. `hasSufficientSpecsOrSample`: Đã đủ thông số kỹ thuật cốt lõi hoặc có file bản vẽ/ảnh mẫu rõ ràng.
      3. `hasConfirmedPurchaseDemand`: Đã xác nhận quy mô số lượng/đơn vị (hoặc mức MOQ thử nghiệm với khách).
      4. `hasVerifiedCustomerContact`: Đã xác minh thông tin khách hàng & kênh liên hệ phản hồi.
    - Nhật ký liên hệ khách hàng (`SourcingCustomerContactLog`: kênh `PHONE | ZALO | EMAIL | WEB_CHAT`, người liên hệ, thời điểm, nội dung khách bổ sung).
  - Bảng **`CnSourcingTask` & `CnSourcingClarification` (Đầu việc đội Trung Quốc `CN01–CN09`):**
    - `teamCode` (`CN01`..`CN09`), `dispatchedAt` (thời điểm VN gửi sang), `acceptedByCnUserId`, `acceptedAt` (thời điểm nhân viên TQ bấm nhận việc — tách biệt rõ với `dispatchedAt` theo đúng yêu cầu PDF quy trình TQ), `sourcingChannelsUsed` (JSON từ 6 kênh: `INTERNAL_DB`, `1688`, `ALIBABA`, `OTHER_B2B`, `INDUSTRIAL_CLUSTER`, `FAIR_WECHAT`), `completedAt`.
    - Luồng hỏi lại nội bộ `CnSourcingClarification` giữa nhân viên TQ ↔ nhân viên VN khi cần làm rõ thông số (tuyệt đối không sửa đè phiếu gốc khách gửi).
  - Bảng **`WarehouseSupplier`, `WarehouseProductSpec`, `WarehouseQuoteHistory` (Kho Dữ liệu Nguồn hàng & Lịch sử Giá theo Thời điểm):**
    - `WarehouseSupplier`: hồ sơ nhà cung cấp trong kho nội bộ (liên kết `Supplier` nếu đã có tài khoản trên web; lưu tên pháp lý tiếng Trung `公司全称`, mã số tín dụng xã hội thống nhất `统一社会信用代码`, tỉnh/cụm công nghiệp, link 1688/website gốc, danh thiếp/WeChat nội bộ chỉ nhân viên thấy, tệp ảnh giấy phép kinh doanh `营业执照`, trạng thái thẩm định pháp lý `VERIFIED | PENDING | FLAGGED`).
    - `WarehouseProductSpec`: hồ sơ sản phẩm chuẩn hóa (tên Việt, tên Trung, `categoryId`, bộ thông số kỹ thuật chuẩn JSON, bộ ảnh sản phẩm, từ khóa tìm kiếm).
    - `WarehouseQuoteHistory`: bảng chuỗi thời gian (`time-series`) lưu **mọi lần báo giá** của một `WarehouseSupplier` cho một `WarehouseProductSpec`: `quotedAt`, `rfqId`, `quotedByUserId`, `quantity`, `unit`, `unitPriceCny` (`Decimal`), `tieredPrices` (JSON theo mốc số lượng), `moq`, `incoterms` (`EXW | FOB | CIF | DDP`), `taxIncluded` (`Boolean` — 含税 / 不含税), `leadTimeDays`, `warrantyTerms`, `specMatchStatus` (`EXACT_MATCH | MINOR_DIFF | ALTERNATIVE`), `specDiffNotes`, `quoteAttachmentFileIds`.
  - Bảng **`SourcingOptionProposal` (Phương án gửi khách hàng so sánh ở Phase H6):**
    - Liên kết `SourcingRequest` với các bản ghi báo giá đã được bộ phận VN kiểm duyệt để hiển thị cho khách (có mã phương án `Phương án A / B / C`, giá hiển thị cho khách, điều kiện giao hàng, thông số đối chiếu, tóm tắt năng lực nhà máy đã ẩn liên hệ trực tiếp).
- **DoD:** Schema migrate sạch; phân tách dữ liệu rõ ràng: truy vấn của `CN_SOURCING` không bao giờ join/trả các cột PII của khách hàng Việt Nam; truy vấn của `BUYER` không bao giờ trả WeChat/SĐT/link 1688 nội bộ của `WarehouseSupplier`.

### [x] H5.2 Cổng Nhân viên Tiếp nhận Việt Nam (`/app/staff/vn-intake`) & Đồng hồ SLA 48h

- **Tệp tác động:** Module backend `apps/api/src/sourcing-ops/` (mới), giao diện `apps/web/src/features/staff/pages/VnIntakeWorkspacePage.tsx` & chi tiết xử lý phiếu.
- **Việc làm:**
  - **Bảng điều khiển hằng ngày & Hàng đợi SLA 48h (theo `Quy trình xử lý yêu cầu mỗi ngày.pdf`):**
    - Thẻ thống kê đầu ca: _Yêu cầu mới chưa ai nhận_, _Đang xử lý_, _Chờ khách bổ sung_, _Sắp chạm hạn 48h (`< 12h`)_, _Quá hạn 48h_, _Đội TQ vừa trả kết quả chờ gửi khách_.
    - Nút **"Nhận xử lý phiếu (`Claim`)"** khóa nguyên tử (atomic) cho 1 nhân viên phụ trách chính; màn Trưởng nhóm có bộ lọc tồn đọng theo nhân viên và nút **"Phân công / Chuyển người phụ trách"**.
  - **Màn hình Xử lý Phiếu 2 Cột song song:**
    - **Cột trái (Chỉ đọc — `Phiếu gốc khách gửi`):** hiển thị nguyên vẹn 100% nội dung, file đính kèm, ảnh và kênh liên hệ khách đã chọn (kèm khung ghi **Nhật ký liên hệ hỗ trợ khách bổ sung thông tin** qua Điện thoại / Zalo / Email / Chat web và nút chuyển trạng thái `Chờ khách bổ sung`).
    - **Cột phải (`Phiếu chuẩn hóa nội bộ & Checklist 4 mục`):**
      - Chuẩn hóa tên sản phẩm, nhập/gợi ý tên tiếng Trung, chốt ngành hàng → hệ thống **tự động ánh xạ sang đúng 1 trong 9 đội ngành hàng bên Trung Quốc (`CN01–CN09`)** (cho phép chọn lại nếu sản phẩm giao thoa).
      - Khung **Gợi ý từ Kho Dữ liệu Tích lũy** ngay trên màn hình: nếu kho đã từng tìm sản phẩm tương tự, hiện ngay danh sách NCC & mức giá NDT gần nhất!
      - **Checklist 4 mục kiểm tra bắt buộc**: chỉ khi tích đủ 4/4 mục thì nút **`"Xuất phiếu song ngữ & Gửi sang Đội Trung Quốc"`** mới mở khóa.
- **DoD:** 2 nhân viên bấm nhận cùng 1 phiếu lúc cao điểm chỉ 1 người nhận được (`409 Conflict` rõ ràng cho người thứ 2); chưa tích đủ 4 mục checklist không thể gửi phiếu sang TQ; phiếu gửi sang TQ tự động ẩn toàn bộ SĐT/Zalo/Email/tên công ty khách.

### [x] H5.3 Cổng Đội Tìm nguồn Trung Quốc 9 Ngành hàng (`/app/staff/cn-sourcing`, Giao diện Song ngữ `zh` / `vi`)

- **Đối chiếu:** 16 trang của [docs/Quy trình bộ phận trung quốc tiếp nhận tìm nguồn hàng.pdf](file:///E:/MuaHo-BanGium/docs/Quy%20trình%20bộ%20phận%20trung%20quốc%20tiếp%20nhận%20tìm%20nguồn%20hàng.pdf).
- **Tệp tác động:** `apps/web/src/features/staff/pages/CnSourcingWorkspacePage.tsx`, từ điển `apps/web/src/lib/i18n/locales/zh.ts` & `vi.ts`, dữ liệu danh mục cụm công nghiệp `packages/shared/src/cn-industrial-clusters.ts`.
- **Việc làm:**
  - Cấu hình sẵn **9 Đội Tìm nguồn theo Ngành hàng (`CN01–CN09`)** khớp hoàn toàn 40 ngành hàng của công ty:
    - `CN01`: Chiếu sáng, Linh kiện đèn & Thiết bị điện (_照明与电气组_)
    - `CN02`: Pin/Năng lượng, Điện tử, Điện thoại/Máy tính, Âm thanh & Nhà thông minh (_新能源与电子科技组_)
    - `CN03`: Điện gia dụng, Đồ dùng nhà bếp & Nội thất trang trí (_家电家居与厨具组_)
    - `CN04`: Vật liệu xây dựng, Cửa kính, Thiết bị vệ sinh, Bơm van, Điện lạnh & Kim khí (_建材五金与暖通卫浴组_)
    - `CN05`: Máy móc công nghiệp, Tự động hóa & Thiết bị kho vận nâng hạ (_工业机械与仓储物流设备组_)
    - `CN06`: Nguyên vật liệu sản xuất, Bao bì in ấn, Bảo hộ lao động/PCCC & Vệ sinh CN (_原材料、包装与劳保环卫组_)
    - `CN07`: Ô tô/Xe máy/Xe điện, Nông nghiệp & Thực phẩm/Thiết bị Nhà hàng Khách sạn (_汽摩农资与餐饮设备组_)
    - `CN08`: Dệt may phụ liệu, Thời trang giày túi & Mẹ và bé (_纺织服装箱包与母婴组_)
    - `CN09`: Mỹ phẩm, Y tế, Đồ chơi, Văn phòng phẩm, Thể thao, Thú cưng, Quà tặng, Quảng cáo & Trang sức (_美妆医疗文体礼品与综合组_)
  - Nhân viên TQ đăng nhập mặc định hiển thị tiếng Trung giản thể (`zh`) (hoặc chuyển `zh ↔ vi` 1 chạm), chỉ thấy hàng đợi của đội ngành hàng mình phụ trách (`CN01..CN09`).
  - Nút **`"Nhận xử lý yêu cầu / 接单处理"`** ghi nhận thời điểm bắt đầu làm việc độc lập với thời điểm VN chuyển phiếu; khung **`"Hỏi lại bộ phận VN / 向越南团队提问"`** realtime/bất đồng bộ khi thông số chưa rõ.
  - Bộ công cụ hỗ trợ tìm nguồn tích hợp sẵn trên màn xử lý phiếu:
    1. **Tra cứu 31 Tỉnh/Thành & Cụm công nghiệp chủ lực Trung Quốc** theo ngành của phiếu (ví dụ phiếu _Đèn_ tự gợi ý _Cổ Trấn – Trung Sơn (Quảng Đông), Thường Châu (Giang Tô), Ninh Ba (Chiết Giang)_ kèm từ khóa tiếng Trung & mẫu câu hỏi nhà máy 1 chạm để copy sang WeChat/1688).
    2. Đánh dấu các kênh đã rà soát trong 6 kênh chuẩn (_Kho dữ liệu nội bộ, 1688, Alibaba, Sàn B2B khác, Cụm xưởng/Chợ đầu mối, Hội chợ/WeChat_).
    3. **Biểu mẫu Nhập Phương án Nhà cung cấp & Báo giá (1..N phương án cho mỗi phiếu):**
       - Chọn NCC có sẵn trong kho hoặc thêm NCC mới (Tên pháp lý công ty TQ, mã số tín dụng xã hội, khu vực, đính kèm ảnh giấy phép kinh doanh `营业执照` & danh thiếp, tích xác nhận thẩm định pháp lý).
       - Nhập đơn giá `CNY (¥)` (hỗ trợ bậc giá theo số lượng), MOQ, `EXW / FOB`, đã gồm thuế `含税` hay chưa, thời gian sản xuất (ngày), chế độ bảo hành, đánh dấu khớp thông số (`Đúng 100%` hoặc ghi rõ điểm khác biệt từng thông số), tải ảnh thật/bảng báo giá gốc → bấm **`"Gửi kết quả về Việt Nam / 提交寻源结果"`**.
- **DoD:** Toàn bộ giao diện đội TQ hiển thị chuẩn tiếng Trung giản thể, không tải bất kỳ tài nguyên bị chặn tại TQ nào; nộp được 3 phương án NCC đầy đủ hồ sơ pháp lý + báo giá về cho đội VN trong cùng 1 phiếu.

### [x] H5.4 Tự động Tích lũy Kho Dữ liệu & Tính năng "Hỏi lại Giá Nhanh theo Thời điểm (`1-Click Re-quote`)"

- **Tệp tác động:** `apps/api/src/sourcing-ops/sourcing-warehouse.service.ts`, màn `Kho dữ liệu Nguồn hàng & Báo giá` cho VN/TQ/Admin.
- **Việc làm:**
  - **Tự động lưu kho:** Ngay khi đội TQ nộp kết quả tìm nguồn (và khi Deal Room chốt giá cuối cùng), hệ thống tự động `upsert` hồ sơ `WarehouseSupplier` (chống trùng theo Mã số tín dụng xã hội / Tên pháp lý TQ / URL 1688), `WarehouseProductSpec` và thêm một bản ghi mới vào `WarehouseQuoteHistory` (giữ nguyên toàn bộ lịch sử giá các lần hỏi trước, không ghi đè mất lịch sử).
  - **Tối ưu cho sản phẩm đã từng hỏi trước đó (`Re-quote theo thời điểm`):**
    - Khi có phiếu yêu cầu mới trùng hoặc tương tự sản phẩm trong kho (hoặc nhân viên tìm trực tiếp trong màn **Kho dữ liệu Nguồn hàng**):
      - Hiển thị toàn bộ các NCC đã từng báo giá cho sản phẩm đó + **biểu đồ/bảng lịch sử biến động giá theo thời điểm & số lượng** (ví dụ: _Lần 1 ngày 15/10: 500 cái → ¥38.0; Lần 2 ngày 20/11: 1.000 cái → ¥35.5_).
      - Nút **`"Hỏi lại giá nhanh theo thời điểm (快速重新询价)"`**:
        1. Giữ nguyên 100% bộ thông số kỹ thuật tiếng Trung, hình ảnh mẫu và mã sản phẩm đã chuẩn hóa từ lần trước (nhân viên không cần dịch hay nhập lại thông số!).
        2. Tự động sinh sẵn tin nhắn tiếng Trung gửi NCC trên WeChat/1688 kèm thông số cũ + số lượng mới cần hỏi giá hôm nay, hoặc đẩy thẳng thành tác vụ `REQUOTE_FAST_TRACK` cho đúng nhân viên TQ phụ trách chỉ cần điền `Đơn giá CNY mới hôm nay + Thời gian giao hàng hiện tại` trong 30 giây.
- **DoD:** Sản phẩm đã có trong kho có thể tạo lượt hỏi lại giá mới cho 3 NCC cũ chỉ bằng 1 cú bấm mà không phải nhập lại thông số; lịch sử giá lưu đủ từng thời điểm độc lập.

---

## Phase H6 – Giao diện Khách hàng So sánh Phương án NCC & Deal Room 3 Bên có Link Khách mời 1 Lần (`One-Time Guest Supplier Link`)

### [x] H6.1 Thanh Tiến độ 5 Bước cho Khách hàng & Bảng So sánh Phương án Nhà cung cấp / Báo giá

- **Đối chiếu:** Sơ đồ 5 bước phía khách hàng trong PDF quy trình VN + yêu cầu so sánh phương án trước khi mở Deal Room của khách.
- **Tệp tác động:** Trang chi tiết yêu cầu của khách `apps/web/src/features/buyer/pages/BuyerRfqDetailPage.tsx` (và màn kiểm duyệt/xuất bản phương án phía nhân viên VN).
- **Việc làm:**
  - [x] **Thanh tiến độ 5 bước trực quan dễ hiểu cho khách hàng:**
    1. _Đã gửi yêu cầu_ → 2. _Đã tiếp nhận_ → 3. _Đang tìm nguồn hàng_ → 4. _Nhận kết quả tìm nguồn hàng_ → 5. _Lựa chọn NCC & trao đổi (Deal Room)_ _(ẩn sự phức tạp nội bộ VN↔TQ khỏi mắt khách hàng, đồng thời hiển thị cam kết phản hồi trong 48h)_.
  - [x] **Bước nhân viên VN xuất bản phương án cho khách:**
    - Nhân viên VN xem các phương án đội TQ gửi về, kiểm tra lần cuối, chọn 1..N phương án tốt nhất, cấu hình đơn giá hiển thị (CNY kèm quy đổi ước tính VND rõ ràng) và ghi chú tư vấn của CVC → bấm **`"Gửi bảng phương án cho khách hàng"`** (gửi thông báo In-App + Email, kèm nhắc nhân viên báo qua Zalo/SĐT nếu khách đăng ký kênh đó ở Phần 4).
  - **Bảng So sánh Phương án Trực quan (`Side-by-Side Comparison Matrix`):**
    - Khách mở phiếu yêu cầu thấy bảng đặt các phương án (`Phương án NCC 01`, `Phương án NCC 02`, `Phương án NCC 03`...) cạnh nhau theo cột:
      - [x] Hình ảnh thực tế hiển thị trong bảng, tài liệu PDF mở theo quyền truy cập của chủ phiếu.
      - [x] Đơn giá, MOQ, tổng chi phí hàng ước tính theo số lượng khách cần, điều kiện giao (`EXW / FOB`), thời gian sản xuất, chính sách bảo hành.
      - [x] **Đối chiếu từng dòng Thông số kỹ thuật:** dòng nào khớp 100% hiện tích xanh `✅ Đúng yêu cầu`; dòng nào NCC đề xuất thông số thay thế hiện nhãn vàng nổi bật `⚠️ Khác biệt: <chi tiết>` để khách so sánh cực nhanh.
      - [x] **Hồ sơ năng lực & pháp lý tóm tắt của NCC** (_Khu vực tỉnh/thành, năm hoạt động, quy mô nhà máy, chứng nhận chất lượng, huy hiệu "Đã thẩm định giấy phép kinh doanh tại TQ"_ — ẩn tên pháp lý/liên hệ trực tiếp cho đến khi chốt hợp đồng theo quy chế trung gian).
    - [x] Nút hành động trên từng cột phương án: **`"Chọn phương án này & Mở Deal Room"`** (có hộp thoại xác nhận trước khi khởi tạo Deal Room).
- **Đã kiểm tra:** 3 unit test xuất bản trong `h6-publish.spec.ts`, 10 test phân tách dữ liệu H5.1, typecheck API/web. Integration test H6 trên MySQL xác nhận mở phòng đúng 3 thành viên và chọn lại chỉ có 1 đơn. Đã kiểm thử Chrome desktop/360 px; SMTP đã kiểm tra qua Mailpit và thông báo mời phòng gửi in-app/email.
- **DoD:** Khách hàng so sánh được từ 2–4 phương án cạnh nhau trên cả màn hình lớn và điện thoại (cuộn ngang cố định cột tiêu chí đầu tiên), thấy rõ điểm khác biệt thông số/giá và bấm chọn mở Deal Room thành công.

### [x] H6.2 Quy trình Mở Deal Room 3 Bên & Link Khách mời 1 Lần cho Nhà cung cấp Chưa có Tài khoản (`One-Time Guest Link`)

- **Đối chiếu:** Yêu cầu của khách về Deal Room 3 bên (_Khách tìm hàng_ + _Nhà cung cấp_ + _Nhân viên hỗ trợ CVC_) cho cả NCC đã có tài khoản và NCC chưa có tài khoản tại web.
- **Tệp tác động:** [schema.prisma](file:///E:/MuaHo-BanGium/apps/api/prisma/schema.prisma) (`DealRoomGuestInvite` / `DealRoomParticipant`), `apps/api/src/deal-rooms/`, `apps/web/src/features/deal-room/`, route mới `/guest/deal/:token`.
- **Việc làm:**
  - **Thành phần 3 bên bắt buộc trong mọi Deal Room tìm nguồn:**
    1. **Khách tìm hàng (`BUYER`)**
    2. **Nhân viên hỗ trợ của công ty (`CVC_SUPPORT` — nhân viên VN/phiên dịch viên được phân công điều phối phòng)**
    3. **Nhà cung cấp (`SUPPLIER` chính thức hoặc `GUEST_SUPPLIER` dùng link 1 lần)**
  - **Trường hợp 1 — Nhà cung cấp ĐÃ có tài khoản trên hệ thống:**
    - Khi khách chọn phương án (hoặc nhân viên CVC xác nhận mở phòng), hệ thống tự động gắn tài khoản `Supplier` đó vào Deal Room, gửi thông báo In-App + Email mời vào phòng ngay lập tức.
  - **Trường hợp 2 — Nhà cung cấp CHƯA có tài khoản trên hệ thống (`Link khách mời dùng 1 lần cho 1 Deal`):**
    - Thêm bảng **`DealRoomGuestInvite`**:
      - `dealRoomId`, `warehouseSupplierId`, `tokenHash` (SHA-256 của chuỗi token ngẫu nhiên 256-bit, không lưu raw token trong DB), `accessPinHash` (mã PIN 6 số tùy chọn để tăng bảo mật khi gửi qua WeChat/Email), `supplierDisplayName`, `preferredLocale` (mặc định `'zh'`), `status` (`ACTIVE | CLAIMED | DEAL_CLOSED_READONLY | REVOKED`), `firstJoinedAt`, `lastSeenAt`, `expiresAt`, `createdByUserId`.
    - Trên giao diện Deal Room của nhân viên CVC: nút **`"Tạo link tham gia 1 lần cho Nhà cung cấp"`** → sinh đường dẫn `/guest/deal/<token>` kèm mẫu lời mời song ngữ Trung–Anh/Việt (và mã PIN nếu bật) để nhân viên gửi qua WeChat/1688/Email cho NCC.
    - Khi NCC mở link `/guest/deal/<token>` (giao diện mặc định tiếng Trung giản thể `zh`, chạy mượt từ Trung Quốc không cần VPN):
      - Xác nhận tên người đại diện trao đổi (+ nhập PIN nếu có) → hệ thống cấp JWT phiên khách mời **`DEAL_GUEST`** bị khóa cứng phạm vi (`scope = dealRoomId` duy nhất đó).
      - Guard bảo mật: token `DEAL_GUEST` chỉ gọi được các API thuộc đúng `dealRoomId` đó (chat, gửi ảnh/file/báo giá cập nhật, xem điều khoản hợp đồng của deal đó); mọi truy cập sang URL hay API khác đều bị chặn `403`.
      - **Tự động kết thúc vòng đời sau 1 Deal:** Ngay khi Deal Room chuyển sang `COMPLETED` hoặc `CANCELLED` (hoặc nhân viên bấm Thu hồi link), phiên khách mời tự động khóa gửi tin/thao tác mới (chỉ còn xem lại biên bản giao dịch của deal đó hoặc hết hạn hoàn toàn); đồng thời có nút tùy chọn _"Mời đăng ký tài khoản Nhà cung cấp chính thức"_ nếu hai bên muốn hợp tác lâu dài.
- **DoD:** NCC chưa có tài khoản mở link 1 lần vào thẳng đúng Deal Room 3 bên bằng giao diện tiếng Trung, chat & gửi báo giá realtime với khách + nhân viên CVC; khi deal kết thúc link tự khóa, không truy cập được bất kỳ tài nguyên nào khác.

### [x] H6.3 Hoàn thiện Nghiệp vụ trong Deal Room 3 Bên: Phiên dịch, Đàm phán Báo giá, Hợp đồng Mẫu điền sẵn Thông số & Đặt cọc/Thanh toán

- **Tệp tác động:** `apps/api/src/deal-rooms/`, `apps/api/src/contracts/`, giao diện Deal Room (`BuyerDealRoomPage`, `SupplierDealRoomPage`, `StaffDealRoomPage`, `GuestSupplierDealRoomPage` dùng chung core component `ThreePartyDealRoomView`).
- **Việc làm:**
  1. **Trao đổi 3 bên & Phiên dịch (`Chat & Translation`):**
     - Khung chat realtime hiển thị rõ nhãn vai trò 3 bên (`Khách hàng`, `Nhà cung cấp`, `Hỗ trợ CVC`), trạng thái đã xem, gửi ảnh/video/tài liệu kỹ thuật.
     - Công cụ **Phiên dịch ngay trên từng tin nhắn (`VN ↔ ZH`)**: nhân viên hỗ trợ CVC có nút _"Dịch / Nhập bản dịch cho tin nhắn này"_ ngay dưới mỗi bong bóng chat tiếng Trung của NCC hoặc tiếng Việt của khách (hoặc bật gợi ý dịch nhanh để nhân viên duyệt trước khi đăng) → khách đọc tiếng Việt, NCC đọc tiếng Trung rõ ràng ngay dưới bản gốc.
  2. **Đàm phán & Cập nhật Báo giá (`Offer / Counter-Offer → Chốt thông số`):**
     - Cho phép cả NCC (kể cả `GUEST_SUPPLIER`), khách hàng và nhân viên hỗ trợ CVC tạo/cập nhật bảng **Đề nghị giá & Thông số mới** sau khi đàm phán (đơn giá mới, số lượng chốt, bảng thông số kỹ thuật cuối cùng, quy cách đóng gói/in logo, lịch giao mẫu & giao hàng, tỷ lệ cọc `%`).
     - Khi hai bên bấm đồng ý phương án cuối → khóa thành **`LockedTerms`** (đồng thời tự động cập nhật mức giá chốt thực tế này vào `WarehouseQuoteHistory` để làm dữ liệu chuẩn cho kho!).
  3. **Hợp đồng Mẫu có sẵn các mục tự động điền thông số (`Pre-built Fillable Contract Template`):**
     - Xây dựng biểu mẫu **Soạn & Điền Hợp đồng Mẫu Tìm nguồn hàng** ngay trong tab `Hợp đồng` của Deal Room (song ngữ `Việt – Trung` / `Việt – Anh`):
       - Tự động đổ toàn bộ dữ liệu từ `LockedTerms` vào các trường có cấu trúc của hợp đồng mẫu: _Thông tin Bên Mua, Thông tin Bên Bán / Trung gian CVC, Bảng danh mục & thông số kỹ thuật sản phẩm đã chốt, Số lượng & Đơn vị, Đơn giá & Tổng giá trị hợp đồng, Tỷ lệ & Số tiền Đặt cọc + Thanh toán đợt cuối, Thời hạn sản xuất & Địa điểm/Điều kiện giao nhận, Tiêu chuẩn kiểm hàng (QC) & Xử lý khiếu nại_.
       - Cho phép nhân viên CVC & hai bên rà soát, điền bổ sung các ô điều kiện đặc thù trên form hợp đồng mẫu rồi bấm **Chốt & Kết xuất PDF Hợp đồng chuẩn A4** để ký số (`vContract`) hoặc tải xuống ký đóng dấu & tải bản ký lên (`manual`).
  4. **Đặt cọc & Thanh toán Giao dịch (`Deposit & Staged Payment`):**
     - Kết nối liền mạch tab `Thanh toán` hiện có (chuyển khoản theo mã VietQR + nội dung bắt buộc + tải ảnh minh chứng + Admin duyệt ghi sổ cái cân bằng) cho cả giai đoạn **Đặt cọc** (sau khi chốt/ký hợp đồng) và **Thanh toán phần còn lại** (trước/khi giao hàng), hiển thị trạng thái minh bạch cho cả 3 bên trong Deal Room.
- **Đã kiểm tra lại:** 36 test API qua trên MySQL dev. Luồng H6 bao gồm chọn phương án, dùng và cấp lại link khách mời, nhận sự kiện chat qua WebSocket và ngắt kết nối khi thu hồi, dịch tay, thương lượng, khóa điều khoản, ghi giá CNY vào kho, cập nhật và gửi mẫu, khách duyệt mẫu, rà soát hợp đồng VI–EN, xuất PDF và xác nhận ký tay. Kiểm thử đi qua cả cọc và thanh toán phần còn lại, kiểm tra VietQR, minh chứng, duyệt admin và bút toán cân bằng cho từng đợt.
- **DoD:** Luồng tích hợp chạy từ chọn phương án qua sản xuất, QC và sang giao hàng. Phiên khách mời chuyển sang chỉ đọc khi đơn kết thúc và hết quyền khi thu hồi. Playwright kiểm tra bốn phương án, cột tiêu chí cố định và thao tác xác nhận chọn ở 1440 px và 360 px. SMTP thật, vContract, thiết bị di động thật và kiểm thử từ mạng Trung Quốc được theo dõi tại H7.

---

## Phase H7 – Kiểm thử Toàn diện, Kiểm chứng Hiệu năng / Tương thích TQ & Build Production

### [x] H7.1 Unit Test & Integration Test cho Toàn bộ Nghiệp vụ Mới

- **Tệp tạo mới:**
  - `apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts`
  - `apps/api/src/sourcing-ops/sourcing-warehouse-requote.integration.spec.ts`
  - `apps/api/src/deal-rooms/guest-supplier-deal-room.integration.spec.ts`
  - `apps/web/src/test/client-ui-and-rfq-v2.spec.tsx`
- **Kịch bản bắt buộc:**
  - Phân quyền & chống rò rỉ dữ liệu: `CN_SOURCING` không đọc được SĐT/Zalo/Email khách VN; `BUYER` không đọc được giá vốn NDT trên danh mục công khai và không đọc được SĐT/WeChat gốc của NCC trước Deal Room; `DEAL_GUEST` không gọi được sang bất kỳ Deal Room hay endpoint nào khác (`403`) và tự khóa ngay khi deal đóng.
  - Concurrency: 2 nhân viên VN bấm `Claim` cùng 1 phiếu yêu cầu song song → đúng 1 người thành công, 1 người nhận `409`.
  - Checklist 4 mục: thiếu bất kỳ 1 mục nào → chặn chuyển phiếu sang TQ (`422`).
  - Kho dữ liệu & Re-quote: nộp báo giá lần 1 và lần 2 cho cùng 1 sản phẩm/NCC → lưu đủ 2 dòng lịch sử giá độc lập theo thời điểm, tính năng `Re-quote` dựng sẵn đúng thông số tiếng Trung.
  - Giữ vững ngưỡng coverage toàn hệ thống (`Money ≥ 90%`, `Contracts ≥ 90%`, `RBAC ≥ 90%`, các module còn lại `≥ 70%`).
- **Tiến độ:** Các bài tích hợp mới đạt trên MySQL dev và bài UI đạt. Đã sửa lỗi trả kết quả báo giá phía TQ khi kho có thông tin liên hệ NCC. Phần kiểm thử nghiệp vụ đã được đẩy lên Git ở commit `18c5c4e`.
- **Kiểm thử Money:** Commit `8f9b262` bổ sung các tình huống duyệt tiền, chống trùng chứng từ, đối soát sao kê, thay đổi tài khoản nhận tiền, chi tiền, rút tiền, FX và VietQR. Lượt Money trong Docker đạt **262/262 bài** ở 26 suite, với **93,11% dòng và 80,27% nhánh**.
- **Kết quả toàn backend:** Jest trong Docker đạt **1.043/1.043 bài** ở 135 suite. `scripts/check-coverage-thresholds.mjs` đạt cả bốn nhóm. Coverage dòng/nhánh là Money **93,67% / 81,04%**, Contracts **90,78% / 77,47%**, RBAC **95,82% / 80,97%** và các module còn lại **84,36% / 60,57%**. Lint và typecheck API đạt.

### [ ] H7.2 Playwright E2E (Desktop `1440px` & Mobile `390px`/`360px`) & Kiểm chứng Build Production

- **Tệp tạo mới:** `e2e/phase-h-full-sourcing-and-ui.spec.ts`.
- **Kịch bản E2E trọn vòng:**
  1. Khách mở Trang chủ `/` (kiểm tra logo `CVC`, banner 3 dịch vụ, 2 tab `Nguồn hàng` / `Nhà cung cấp`, lưới 6 cột sản phẩm seed từ Excel, 0 request tới `googleapis.com`/`gstatic.com`).
  2. Khách đăng nhập → xác nhận **vẫn ở lại Trang chủ `/`** (không bị nhảy vào `overview`), mở 1 sản phẩm từ file Excel → xem ảnh phóng to, chọn tùy chọn, nhập số lượng & ghi chú ở hộp Sticky bên phải → bấm _Gửi yêu cầu tìm hàng_.
  3. Hoàn tất biểu mẫu Yêu cầu tìm nguồn 4 phần mới → gửi thành công.
  4. Nhân viên VN vào `/app/staff/vn-intake` → nhận phiếu (`Claim`), chuẩn hóa thông tin, tích đủ 4 mục checklist → chuyển sang đúng đội ngành hàng TQ (`CN01..CN09`).
  5. Nhân viên TQ vào `/app/staff/cn-sourcing` (giao diện `zh`) → nhận việc, nhập 2 phương án NCC + báo giá NDT → gửi về VN (kiểm tra Kho dữ liệu tự động lưu lịch sử giá & sẵn sàng `Re-quote`).
  6. Nhân viên VN xuất bản 2 phương án cho khách → khách mở bảng so sánh 2 phương án cạnh nhau → chọn Phương án 1 & Mở Deal Room.
  7. Nhân viên CVC tạo **Link khách mời 1 lần** cho NCC → mở context trình duyệt riêng (không đăng nhập) vào `/guest/deal/:token` → chat 3 bên + phiên dịch Việt–Trung + chốt báo giá + tự động điền Hợp đồng mẫu PDF + ký & đặt cọc.
  8. Kiểm tra responsive mobile `390px` & `360px` cho Trang chủ, Danh bạ NCC, Hồ sơ công ty động và Trang chi tiết sản phẩm.
  9. Chạy `pnpm lint`, `pnpm typecheck`, `pnpm test`, `node scripts/check-coverage-thresholds.mjs` và `pnpm build` (`api` + `web`) xanh 100%.
- **Kết quả đã xác minh:** Playwright đạt 3/3 trên bản web build ở 1440, 390 và 360 px. Kịch bản desktop sử dụng dữ liệu Excel, kiểm tra tài nguyên tải ban đầu dưới 2 MiB và không ghi nhận yêu cầu tới các domain Google đã nêu. Luồng đi qua nhận phiếu, báo giá, Re-quote, chat, bản dịch, mẫu hàng, PDF, ký tay và duyệt cọc 10.500.000 ₫. Một số bước điều phối và tài chính gọi API thật trên dev để nối luồng trình duyệt. Lint, typecheck, build API/web và bộ Vitest 66/66 đều đạt.
- **Chạy lại E2E:** Đặt `E2E_PHASE_H_FIXTURES=1` trên môi trường Docker đã seed và dùng ký tay. CI nightly đặt cờ này cho môi trường kiểm thử do job khởi tạo. Phần E2E và build đã được đẩy lên Git ở commit `55b7c14`.
- **Kiểm tra qua giao diện nhân viên:** Commit `c4e1bea` chuyển các bước chuẩn hóa, chọn ngành tự gán CN02, tích checklist, gửi 2 báo giá CNY, xuất bản, tạo lời mời có PIN, dịch tay và khách mời chấp nhận báo giá sang thao tác trực tiếp trên trình duyệt. Playwright đạt lại 3/3. Bài audit hash chain đã được sửa fixture để chỉ ghi các hàng cần cập nhật và chạy lại đạt 4/4.
- **Coverage:** Lượt toàn hệ thống phát hiện bộ P5.13 yêu cầu chi 60.000.000 ₫ sau khi đã hoàn 4.000.000 ₫. Kiểm thử đã sửa để xác nhận khoản vượt trần bị từ chối và khoản 56.000.000 ₫ cần đủ hai người duyệt. Chạy lại P5.13 đạt 3/3 và đã đẩy commit `21b826e`. Kết quả đầy đủ của coverage và kiểm chứng từ mạng Trung Quốc còn mở.
- **Độ ổn định của bộ kiểm thử:** Đã cô lập dữ liệu và hạn mức email của các bài KYC, schema, thanh toán và CRM khi chạy trên database có seed. Chạy lại các bộ liên quan đạt lần lượt 11/11, 18/18 (schema và thanh toán) và 8/8. Thay đổi đã được đẩy lên Git ở commit `3e9a676`. Lượt Jest trước dừng do hết heap 2 GB. Lượt xác minh mới dùng heap 4.608 MiB và thư mục coverage riêng để tránh đọc nhầm báo cáo cũ.
- **Mốc coverage toàn hệ thống:** Lượt 125 suite đạt 839/840. Bài audit bị timeout trong lượt này; bản sửa đã qua khi chạy riêng và trong lượt toàn hệ thống kế tiếp. Coverage dòng/nhánh của lượt 125 suite là Money 85,84%/64,83%, Contracts 90,78%/77,47%, RBAC 94,07%/74,74% và các module còn lại 84,46%/60,56%.
- **Bổ sung sau báo cáo:** Commit `9a071b0` bổ sung các tình huống từ chối JWT, OTP, 2FA, quyền nhóm và thu hồi phiên. Chạy riêng đạt 64/64. Đã sửa mất độ chính xác khi nhập số tiền sao kê và xác minh 21/21 bài đối soát.
- **FX và email:** Commit `aff90bd` kiểm tra tỷ giá trùng, từ chối chứng từ không thuộc người gửi, lọc danh sách và từ chối quyết toán trước khi ghi sổ. Bộ FX đạt 3/3. Lượt coverage kế tiếp ghi nhận bài thông báo chạm hạn mức Mailpit. Commit `24e9b5c` cô lập cấu hình hạn mức cho bài thông báo và KYC, chạy lại đạt 16/16.
- **Coverage trước đợt bổ sung Money:** Jest chạy 128 suite, đạt 868/869 bài. Bài thông báo đã chạy lại riêng cùng KYC sau khi cô lập hạn mức email và đạt 16/16. Coverage dòng và nhánh của lượt đó là Money 87,65% / 67,80%, Contracts 90,78% / 77,47%, RBAC 95,82% / 80,97% và các module còn lại 84,27% / 60,58%.
- **Phạm vi nghiệm thu đã chốt:** Luồng VN–TQ dùng `CONTRACT_PROVIDER=manual`, tải PDF song ngữ để ký và tải bản đã ký lên. Nhân viên VN gửi link dùng một lần cho NCC khách mời qua WeChat. SMTP xác minh với hộp thư kiểm thử của khách hàng VN. NCC đã có tài khoản tiếp tục nhận lời mời theo tùy chọn thông báo hiện hành. UAT vContract chuyển sang P5.1–P5.3 và thực hiện trước khi bật adapter thật. [Hướng dẫn vContract](integrations/vcontract.md)
- **Kiểm tra sau khi chốt phạm vi:** Playwright đạt 3/3 trên bản web build, bao gồm hướng dẫn gửi WeChat xuất hiện sau khi tạo link và khách mời mở link để vào phòng. Vitest đạt 66/66, lint các tệp sửa, typecheck và build web đều đạt.
- **Rà soát lại trước bàn giao:** Đối chiếu 41 sheet thấy 40 ngành, 116 dòng có tên sản phẩm sau khi loại tiêu đề, và 69 ảnh nhúng. File nguồn hiện có đủ 116/116 dòng sản phẩm trong seed, chưa có thêm dữ liệu để đạt mốc khoảng 300. Kiểm tra dev thấy 40 ngành và 116 sản phẩm Excel công khai, 3 lô Mua hộ, 118 lượt đăng hàng Bán giùm và 115 bản ghi báo giá Excel trong kho. Một số dòng thông số và ghi chú chứa giá mua dù trường giá vốn riêng bị loại. Lớp trả danh mục công khai, sản phẩm gian hàng và ca tìm nguồn nay lọc cả giá mua trong các trường văn bản. Dữ liệu giá trong kho nội bộ vẫn dùng cho Re-quote.
- **Giao diện trước khi triển khai I5.1h:** Đã sửa thanh điều hướng tài khoản tràn ngang ở 360 px và cách hiển thị banner để bảo toàn chữ trong ảnh. Kiểm tra HTTPS trực tiếp vẫn thấy bản production nạp Google Fonts. API công khai production trả 9 ngành và 30 sản phẩm, còn sản phẩm Excel dùng trong E2E trả 404. Bản build hiện tại dùng font tự host. Việc nghiệm thu mạng trên bản mới cần thực hiện sau khi triển khai.
- **Tài khoản NCC:** Lời mời đặt mật khẩu dùng loại email bảo mật bắt buộc, cùng quy tắc với email đặt lại mật khẩu. Hạn mức email tùy chọn không được làm hoãn lời mời đến sau khi token hết hạn. Lịch sử gửi mail không lưu nội dung chứa token.
- **Mobile Mua hộ:** `GET /api/v1/participations/:id` bổ sung `campaignName` cho người đã có quyền xem lượt tham gia. Tiêu đề và breadcrumb xuống dòng với tên dài. Bài VietQR dùng lô riêng mỗi lượt và kiểm tra quy trình ký tay, mã QR hiển thị cùng bước nộp minh chứng.
- **Chạy lại trên bản đã sửa:** Playwright đạt 15/15 trên Docker dev. Kịch bản khách mời nhập PIN, gửi ảnh thật qua trình duyệt, kiểm tra tệp đã quét và tải lại qua API. Không ghi nhận yêu cầu đến các domain Google hay Facebook được theo dõi ở các ngữ cảnh khách, nhân viên TQ và khách mời. Vitest web đạt 66/66 bài ở 19 suite. Lint, typecheck và biên dịch API/web đạt.
- **Backend sau sửa:** 13/13 bài ở 5 suite chuyên biệt đạt, gồm hồ sơ công khai, mời và khóa tài khoản NCC, điều phối VN–TQ, Re-quote và quyền khách mời Deal Room. Typecheck cùng biên dịch API và seed đều đạt.
- **Toàn backend sau khi chạy lại theo nhóm:** 1.044/1.044 bài ở 135 suite đạt. Đã cô lập tài khoản VietQR, giới hạn dọn fixture Orders vào dữ liệu kiểm thử và tìm lô vừa đóng theo thứ tự tạo để ca tranh hạn mức chạy được trên database nhiều dữ liệu. Hai lượt đo coverage toàn backend bị ngắt khi Docker Desktop mất kết nối. Lượt xác minh theo nhóm chạy Jest trên cùng bản mã nguồn và không thu coverage.
- **Kiểm chứng còn lại trên môi trường thật**
  - [ ] Xuất bản phương án cho tài khoản khách hàng VN trên staging và xác nhận email đến hộp thư kiểm thử qua SMTP thật. [Hướng dẫn SMTP](integrations/smtp-gmail.md)
  - [ ] Mở các trang công khai và luồng khách mời trên thiết bị di động thật, kiểm tra cuộn bảng so sánh, nhập PIN và tải tệp.
  - [ ] Chạy luồng khách mời từ mạng Trung Quốc đại lục, xác nhận tải được trang, chat và gửi tệp trên bản staging.
    - Ngày 14/12/2026, Globalping đo `muahobangium.com` tại Thượng Hải, Bắc Kinh, Nam Xương và Đông Hoản. DNS trả cùng IPv4 tại cả bốn điểm. Trang chủ và đường dẫn khách mời kiểm tra không chứa token thật đều trả HTTPS 200 ở cả bốn điểm. Đường dẫn khách mời mất khoảng 1,6–10,2 giây tùy điểm đo. Còn kiểm tra link có PIN, chat và gửi tệp trên điện thoại thật qua WeChat. [DNS](https://api.globalping.io/v1/measurements/2c3uFDmAiPWVISF5500021gO3) · [Trang chủ](https://api.globalping.io/v1/measurements/2YHWPgUacOHjpnaEd00021gO3) · [Đường dẫn khách mời](https://api.globalping.io/v1/measurements/28VmediBNJqK8v8BR00021gO3)

---

<a id="phase-h-dod"></a>

## Tổng kết Definition of Done (DoD) Đợt Cập nhật Phase H

- [ ] Giao diện Trang chủ, Danh bạ & Hồ sơ công ty NCC động (`+ Thêm thông tin`, `+ Thêm mục mới`), Chi tiết sản phẩm và Mobile khớp bản thiết kế 9 trang PDF + mã nguồn ZIP ngày 10/12/2026; giữ thương hiệu **CVC**, không còn nhãn `DEMO`.
- [x] Khách hàng đăng nhập xong ở lại Trang chủ `/` (hoặc trang sản phẩm đang xem) như Alibaba/Taobao/Shopee; chỉ vào `Overview` khi tự bấm menu tài khoản.
- [ ] Seed data nạp đầy đủ 40 ngành hàng, ~300 sản phẩm và 69 ảnh nhúng từ `demo sản phẩm mua hộ bán giùm.xlsx` cho Tìm nguồn hàng, Mua hộ, Bán giùm & Kho nội bộ (ẩn tuyệt đối giá vốn NDT trên trang công khai).
- [x] Biểu mẫu Phiếu yêu cầu tìm nguồn hàng 4 phần mới hoạt động đầy đủ (gợi ý ngành hàng, tải file spec hoặc nhập thông số theo ngành, tích chưa rõ số lượng, chọn tiền tệ & kênh nhận phản hồi).
- [ ] Luồng điều phối nội bộ VN ↔ TQ (SLA 48h, khóa phiếu 1 người, checklist 4 mục, ẩn PII khách hàng, 9 đội ngành hàng TQ `CN01–CN09`, 0 tài nguyên bị chặn bởi GFW) chạy thông suốt.
- [x] Kho dữ liệu tự động tích lũy NCC/sản phẩm/lịch sử báo giá theo thời điểm và hỗ trợ **Hỏi lại giá nhanh (`Re-quote`)** không cần nhập lại thông số.
- [ ] Khách hàng có bảng so sánh trực quan nhiều phương án NCC/báo giá trước khi mở Deal Room; Deal Room 3 bên hỗ trợ cả NCC có tài khoản lẫn **Link khách mời 1 lần** tự khóa sau khi xong deal, tích hợp đủ phiên dịch, đàm phán giá, hợp đồng mẫu tự điền thông số và đặt cọc/thanh toán.
