# K1.1 · Vòng đời phiếu, yêu cầu bổ sung, phương án và đợt gửi

[Tiến độ](../todo-requirements.md#k1) · [Quyền Q2, Q3, Q7, Q8](decisions-k0-2.md) · [Nhãn giao diện](k0-3-layout.md) · [Quy tắc TypeScript](../packages/shared/src/sourcing-lifecycle.ts) · [Kiểm thử](../apps/api/src/sourcing-ops/k11-lifecycle.spec.ts)

Phạm vi K1.1 là quy tắc dùng chung và bản chụp dữ liệu từng lần gửi. Hàm `startSourcingFlow` tạo phiếu, `transitionSourcingFlow` nhận trạng thái hiện có, người thao tác và sự kiện rồi trả về trạng thái mới hoặc từ chối. Các hàm đọc trạng thái tính nhãn riêng cho từng đối tượng. Hệ thống hiện tại vẫn dùng luồng cũ cho tới khi có lưu trữ K1.2 và kiểm tra phía máy chủ K1.3. Không đổi enum đang chạy hay tự chuyển phiếu cũ.

## 1. Phiếu VN → TQ

| Trạng thái trước                 | Sự kiện và người thực hiện                                     | Kết quả                                                                                                 |
| -------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chưa có                          | Chủ phiếu gửi lần đầu                                          | SUBMITTED. Đóng băng bản khách gốc v1, không ghi đè.                                                    |
| Đã nhận, đã chuyển hoặc đang sửa | VN · EDIT_REQUEST                                              | VN_DRAFT. Nháp mới không thay đổi bản mà TQ đang xem.                                                   |
| Chưa khóa                        | VN · WAIT_FOR_BUYER có câu hỏi                                 | WAITING_CUSTOMER_INFO. Vẫn lưu được nháp. Chặn tạo đợt mới.                                             |
| Đang chờ                         | VN · RESUME có mã phản hồi đã xác thực                         | Trở lại bản nháp, bản đã chuyển hoặc trạng thái đã nhận gần nhất.                                       |
| VN_DRAFT                         | VN · PREVIEW rồi CONFIRM tới CN                                | DISPATCHED. Lần tiếp theo phải thay đổi dữ liệu. Đánh giá lại các phương án theo phiên bản yêu cầu mới. |
| Có ít nhất một phương án đã gửi  | Chủ phiếu · SELECT đúng phiên bản bảng và phương án đã công bố | SELECTED. Khóa mọi thao tác thay đổi luồng. Đàm phán tiếp trong Deal Room.                              |

Đây là trạng thái bản yêu cầu. Trạng thái nhân sự nhận việc, SLA và tiến độ khách hiện hành vẫn do [máy trạng thái tiếp nhận](../packages/shared/src/rfq-state-machine.ts) xử lý. Việc đang sửa phiếu không làm mất các bản đã giao.

## 2. Yêu cầu bổ sung

| Trước           | Sự kiện                                   | Sau                   |
| --------------- | ----------------------------------------- | --------------------- |
| Chưa có         | ASK có mã riêng, câu hỏi và trường đích   | OPEN · 0/2            |
| OPEN            | REPLY đúng mã, có nội dung                | AWAITING_CHANGE · 1/2 |
| OPEN            | CONFIRM bản sửa đúng trường và đúng chiều | AWAITING_REPLY · 1/2  |
| AWAITING_CHANGE | CONFIRM bản sửa đúng yêu cầu              | RESOLVED · 2/2        |
| AWAITING_REPLY  | REPLY đúng yêu cầu                        | RESOLVED · 2/2        |

- TQ hỏi VN về yêu cầu chung khi `optionId = null`. Chặn mọi đợt báo giá tới VN và khách cho tới khi đủ hai bước. VN vẫn được chuyển phiếu bổ sung.
- VN hỏi TQ về một phương án khi có mã phương án. Chỉ phương án đó bị chặn duyệt và gửi khách. TQ vẫn được gửi bản sửa.
- Mã yêu cầu phải nằm trong danh sách xử lý của lần xác nhận. So sánh trường đích với phiên bản gửi liền trước. Trường `files` phải có ít nhất một mã tệp mới được phép chia sẻ. Tin thường, bản nháp, câu trả lời rỗng hoặc thay đổi sai trường không hoàn tất yêu cầu.

## 3. Từng phương án

| Đối tượng     | Sự kiện              | Trạng thái và điều kiện                                                                                  |
| ------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| TQ            | EDIT_QUOTE           | DRAFT. Dùng mã phương án riêng cho mỗi model. Tối đa 10 mã trên phiếu, sửa cùng mã không tăng số lượng.  |
| TQ → VN       | CONFIRM tới VN       | SENT ở TQ, RECEIVED ở VN. Mỗi bản giao tham chiếu phiên bản phiếu VN đã nhận. Cần lý do khi giao lại.    |
| Sales         | EDIT_OFFER           | REVIEWING. Nháp tham chiếu bản TQ mới nhất, sửa lại mất duyệt.                                           |
| Sales         | ASK về một phương án | WAITING_CN. Duyệt cũ hết hiệu lực.                                                                       |
| Sales         | APPROVE              | APPROVED khi có quyền giá vốn, đủ kiểm tra, đúng bản và hết việc chặn. Chưa công bố.                     |
| Sales → khách | CONFIRM tới BUYER    | PUBLISHED. Lưu cả người duyệt và người xác nhận gửi. Chỉ thay bản của các phương án được chọn trong đợt. |
| Khách         | SELECT               | SELECTED với phương án đã chọn. Các phương án còn lại bị khóa theo bảng.                                 |

Bản nháp TQ, phiên bản giao VN, nháp Sales và phiên bản gửi khách là bốn nguồn riêng. Khi TQ gửi v2, nháp Sales dựa trên v1 còn để đối chiếu nhưng phải cập nhật trước khi duyệt. Khách vẫn thấy bản đã nhận. Giá và tỷ giá nằm trong dữ liệu gửi khách đã được định dạng bằng chuỗi thập phân. Chỉ sửa giá vẫn phải duyệt và gửi lại.

## 4. Đợt gửi và phiên bản

| Trước           | Sự kiện                                        | Sau                                                                                                            |
| --------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Chưa có         | PREVIEW với mã đợt mới và tập phương án hợp lệ | PREVIEW. Đích CN gửi cả bản yêu cầu, không chọn phương án. Đích VN hoặc BUYER cần ít nhất một mã, không trùng. |
| PREVIEW         | Có thay đổi trạng thái sau khi xem trước       | STALE. Tạo lại bản xem trước, không gửi theo bản cũ.                                                           |
| PREVIEW         | CONFIRM đúng quyền và đủ kiểm tra              | SENT. Lưu thời điểm và danh sách mã phương án, số phiên bản thực gửi.                                          |
| SENT hoặc STALE | CONFIRM lại                                    | Từ chối. K1.3 xử lý trả kết quả cũ khi thử lại cùng khóa giao dịch.                                            |

Mỗi chuỗi lưu `version`, `previous`, `sourceVersion`, `by`, `at`, `reason` và nội dung độc lập. Bản gốc không có nguồn trước nên dùng 0. Phiên bản đầu mỗi chuỗi có `previous = null`. Phân biệt bộ đếm thay đổi nội bộ `revision` và phiên bản bảng công khai `boardVersion`. Chỉ gửi khách thành công mới tăng phiên bản bảng. Không cho chọn nếu bảng đổi trước khi khách xác nhận. Số đợt hợp lệ không giới hạn.

## Giao cho bước tích hợp

- K1.2 lưu bản chụp, liên kết phiên bản, dấu duyệt, mốc chờ và thành viên từng đợt. K1.3 lấy vai trò, phạm vi được giao, thời gian, quyền giá vốn, bằng chứng phản hồi, trường đã lọc, quyền tệp và kết quả kiểm tra từ máy chủ. Không nhận các cờ này trực tiếp từ trình duyệt. Lưu trong giao dịch kiểm tra phiên bản, chống gửi trùng và chỉ phát thông báo sau khi ghi thành công.
- Không trả toàn bộ đối tượng nội bộ cho khách hay TQ. Chỉ lấy bản đã gửi gần nhất theo chiều, lọc lại quyền tệp kể cả khi mở lịch sử. K5 xử lý bậc giá và kiểm tra A–D, K6–K7 kiểm tra giá, điều kiện và duyệt lại. K8 kiểm tra lựa chọn đồng thời với gửi.
- Mốc 24/12/2026. 8 ca quy tắc K1.1, 1 ca ghi và đọc lại JSON qua bảng tạm MySQL theo kết nối trên Docker `cvc_j22` và 4 ca tích hợp hiện trạng đều đạt. Bảng tạm không thay schema chính thức. Chưa kiểm chứng lưu bền hoặc tranh chấp trên API phiên bản mới.
