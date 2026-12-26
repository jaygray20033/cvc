# K2.6 · Xác nhận chuyển phiếu từ Việt Nam sang Trung Quốc

Sales lưu nháp riêng hoặc mở hộp xác nhận. Hộp dùng dữ liệu vừa lưu, hiện tên sản phẩm, ngành, đội và số tệp chia sẻ. Chọn **Điều chỉnh** để quay lại sửa. Chỉ khi xác nhận gửi, đội TQ mới nhận phiếu.

## Kiểm tra phía máy chủ

`PATCH /api/v1/staff/vn-intake/:requestId` nhận `checklistState` gồm năm giá trị boolean khi cập nhật checklist.

| Trường | Xác nhận |
|---|---|
| hasClearProductAndCategory | Sản phẩm, ngành và đội nhận |
| hasConfirmedPurchaseDemand | Nhu cầu, số lượng và đơn vị, cho phép khảo sát MOQ khi chưa rõ lượng |
| hasSufficientSpecsOrSample | Đủ thông số hoặc mẫu, có thể không cần tệp |
| hasReviewedFiles | Đã quyết định từng tệp gốc và tệp bổ sung đưa vào phiếu |
| hasProtectedCustomerData | Đã kiểm tra bảo mật thông tin khách |

Đổi quyết định tệp làm mất xác nhận 4 và 5. Đưa tệp từ nhật ký vào phiếu còn yêu cầu kiểm tra lại mục 3. Bản nháp cũ cần xác nhận lại hai mục cuối.

`POST /api/v1/staff/vn-intake/:requestId/dispatch-cn` kiểm tra `expectedVersion`, trạng thái chờ khách, dữ liệu và quyết định tệp trong giao dịch. Nếu phiên bản đổi, tải lại và kiểm tra trước khi gửi. Máy chủ loại thông tin liên hệ và lọc liên kết tham khảo trước khi chuyển.

Kết quả có `bilingualHandoffSheet`. Chi tiết VN trả `dispatchedHandoff` từ lịch sử VN_DISPATCH. Thu hồi quyền tệp vẫn có hiệu lực dù bản đã chuyển ghi nhận tệp đó. Với phiếu cũ chưa lưu bản chuyển, chỉ có thể xem trước. Phát hành shared, API và web cùng phiên bản, không cần migration.

## Bằng chứng trên Docker riêng

- Jest đạt 42/42 ca trong 12 bộ, gồm [chuyển phiếu và kiểm tra phiên bản](../apps/api/src/sourcing-ops/vn-cn-workflow.integration.spec.ts) và [tệp nhật ký](../apps/api/src/sourcing-ops/k24-contact-files.integration.spec.ts).
- Vitest đạt 18/18 ca trên màn hình VN, TQ và tệp khi chạy tuần tự.
- [Kịch bản Chromium](../e2e/k01-sourcing-baseline.spec.ts) kiểm tra 1440, 768 và 360 px, lưu nháp, điều chỉnh, xác nhận và chuyển 2/3 tệp. Đội TQ chỉ thấy hai tệp được duyệt, không nhận nội dung nhật ký hay liên hệ khách.
