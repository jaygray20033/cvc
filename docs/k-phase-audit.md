# Rà soát Phase K trước phát hành

Đối chiếu 54 mục trong [kế hoạch](../todo-requirements.md) tại `19d463b` với PDF Việt Nam 42 trang, PDF Trung Quốc 26 trang, hai hướng dẫn mở mẫu, hai bản HTML trong ZIP và hai ảnh trao đổi ngày 24/12. Dùng các quyết định Q1–Q8 để xác định phạm vi bên được xem và cách tính tiền. Hai ảnh xác định bộ tài liệu áp dụng cho từng đội.

| Nhóm | Nguồn | Điểm cần giữ khi phát hành |
| --- | --- | --- |
| K0–K1 | VN 2–3, 6, 18, 33–42 và TQ 3–4, 24–26 | Tách bản gốc, bản nội bộ, bản đã gửi và quyền tệp. Giữ SLA và dữ liệu cũ. [Vòng đời](k1-1-lifecycle.md) |
| K2 | VN 3–12 | Nhật ký khách, dừng và tiếp tục SLA, duyệt riêng từng tệp, [5 xác nhận và đúng đội](k2-6-dispatch-checklist.md). |
| K3 | VN 13–18 và TQ 19–20, 25 | Phản hồi đúng câu hỏi và chuyển bản bổ sung là hai bước riêng. [Lịch sử](k3-4-revision-history.md) |
| K4 | TQ 3–10, 19–20 | Phiếu chỉ đọc, năm công cụ, kho cũ, kênh đã tìm và [nháp theo thẻ](k4-6-cn-drafts.md). |
| K5 | TQ 11–18, 21–26 | Nhận diện NCC, thông số, bậc giá, giao hàng, sáu xác nhận, [tiến độ](k5-8-cn-progress.md), từng đợt và phiên bản. |
| K6 | VN 19–28 và TQ 26 | Tách giá nội bộ, quyền tệp khách, duyệt và [bổ sung từng NCC](k6-5-supplier-followup.md). |
| K7 | VN 29–42 | V3.1 thay cách sửa giá ở trang 31–32. Mọi cập nhật cần duyệt, gửi riêng và giữ [lịch sử](k7-6-proposal-history.md). |
| K8 | VN 29–30, 36–42 và TQ 20 | Khách chỉ xem bản đã gửi, khóa khi chọn, thông báo đúng người, [đổi ngôn ngữ](k8-4-ui-locales.md). |
| K9 | TQ 24–26 và VN 33–42 | Đối chiếu [kịch bản](k9-2-sourcing-e2e.md), [ảnh desktop và mobile](k9-3-ui-acceptance.md) và [diễn tập](k9-4-release.md). Đây là bằng chứng các lượt trước. |

## Lỗi đã sửa

- K5.3 và K8.4. Khi trường có cả hai ngôn ngữ, nhãn tiếng Việt đi kèm giá trị tiếng Trung. Giờ hiển thị và sao chép cùng ngôn ngữ, bản tiếng Trung thiếu giá trị sẽ dùng bản Việt. Việc đổi ngôn ngữ không sửa dữ liệu NCC đã nhập.
- K5.3 và K5.8. Liên kết video có cổng ngoài phạm vi hoặc tên máy chủ sai từng vượt qua bước kiểm tra trước khi gửi. Dùng chung kiểm tra URL hợp lệ trên web và API. Vẫn cho phép bỏ trống đường dẫn và dùng tên miền quốc tế.
- K9.4. Cổng kiểm tra worker bị cố định ở 3000, trùng với dịch vụ khác trên VPS. Đặt `WORKER_HEALTH_PORT=13101` riêng trong môi trường PM2 của worker CVC. Docker giữ mặc định 3000. Worker chỉ lắng nghe trên 127.0.0.1.

## Kiểm thử lại

- MySQL 8.4 trên mạng Docker riêng, đủ 81 migration, Redis, Mailpit và hai bucket SeaweedFS thử. Đã bật các ca K1.1, K1.2 và K9.1 cần cấu hình DB riêng. Lượt Jest chung vượt giới hạn heap. Chạy lại theo 9 nhóm, mỗi nhóm tối đa 6 bộ. Tổng 45 bộ đạt 133/133 ca, gồm 2 ca kiểm tra worker. Jest dùng `--forceExit`.
- Vitest đạt 92/92 ca trong 26 bộ Phase K. Kiểm tra riêng hiển thị, sao chép khi chọn tiếng Việt và tiếng Trung và từ chối liên kết video có cổng không hợp lệ.
- Không chạy lại toàn bộ Playwright hay thử tải trên production. Không dùng dữ liệu production làm dữ liệu kiểm thử nghiệp vụ.
