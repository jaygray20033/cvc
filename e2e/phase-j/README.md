# CVC · Biên bản nghiệm thu Phase J

**21/12/2026 · Đạt trên Docker cục bộ · Chưa triển khai production**

Bản ứng dụng kiểm tra là [2e5489d](https://github.com/jaygray20033/cvc/commit/2e5489d69947a383a053ead2c8c8dfaa2dd77322). J7.3 bổ sung bằng chứng, kiểm tra thu hồi quyền và diễn tập phục hồi. Không thay đổi tiền, hợp đồng hay đặt cọc.

## Kết quả theo mã công việc

Bảng tổng hợp kết quả tại từng mốc Git. Cột cuối là điều kiện để kiểm tra lại. Các lượt chạy riêng của J7.3 được ghi dưới bảng.

| ID   | Commit           | Kết quả đã xác nhận                                                                                                                                                              |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1.1 | 571be11          | Hai Sales nhận đồng thời chỉ một người thành công. Chỉ trưởng nhóm VN hoặc admin đủ quyền được chuyển phiếu.                                                                     |
| J1.2 | 6b36c13          | Pipeline mở đúng bước. Phiếu chuyển đổi thiếu liên kết không tạo thêm phòng.                                                                                                     |
| J1.3 | 9617138          | Tách menu VN/TQ và phạm vi đội. Tài khoản TQ không đọc được thông tin liên hệ khách.                                                                                             |
| J2.1 | 633bc69          | NCC có tài khoản báo giá theo lời mời, vào phòng khi được chọn. NCC ngoài phạm vi bị từ chối.                                                                                    |
| J2.2 | bbd8146          | Khách mời xác nhận tên và PIN, dùng link một lần, vào chat. Sau thu hồi, phiên cũ mất quyền.                                                                                     |
| J2.3 | f5525e3          | Khách và NCC dùng chung hội thoại. Gửi lại sau mất mạng không nhân đôi tin.                                                                                                      |
| J3.1 | e3f02b8          | Chỉ Sales được giao đọc lịch sử khi đang hỗ trợ. Rời phòng mất quyền API, socket và xin link tệp. Chưa giao hoặc tài khoản khóa báo admin ngay, chưa nhận sau 15 phút báo admin. |
| J3.2 | 2b46990          | Khách xem, sửa và gửi mẫu song ngữ. Chỉ khi NCC bấm gọi mới phát yêu cầu hỗ trợ.                                                                                                 |
| J4.1 | 17951d6          | Số tin chưa đọc ở trang chủ độc lập với chuông thông báo.                                                                                                                        |
| J4.2 | fd044b3          | Phân biệt hỗ trợ riêng và Deal Room. Bấm vào đúng cuộc trò chuyện.                                                                                                               |
| J4.3 | 71923d8          | Đồng bộ nhiều tab. Mở danh sách chưa đánh dấu đã đọc, xem tin trong phòng mới giảm bộ đếm.                                                                                       |
| J5.1 | b51836f          | Lưu riêng các kênh đã tìm và một nguồn thực tế cho từng phương án.                                                                                                               |
| J5.2 | 3ddec98          | Nguồn nội bộ cần tài khoản NCC liên kết. Liên hệ lại trực tiếp tách khỏi sáu nguồn tìm mới.                                                                                      |
| J5.3 | 60caa84          | Lưu hồ sơ, sản phẩm và từng lần báo giá. Gửi lại không tạo trùng.                                                                                                                |
| J5.4 | ae46c86          | Hỏi lại giá giữ đúng NCC, thông số và lượng. Quyền xem liên hệ, giá vốn và xuất dữ liệu được kiểm tra riêng.                                                                     |
| J5.5 | 614578f          | Sales duyệt phương án, khách so sánh và chọn. Chọn lại trả đúng phòng cũ, không lộ dữ liệu kho.                                                                                  |
| J6.1 | 330ebf9          | CRM giới hạn theo quyền và 12 tháng từ cập nhật cuối, không gộp khách trùng tên, khóa tiếp thị.                                                                                  |
| J6.2 | a392a97          | Tính tỷ lệ chốt theo phiếu có lựa chọn trên phiếu có báo giá của từng nguồn. Excel tổng hợp tôn trọng quyền giá vốn.                                                             |
| J7.1 | c1ce590          | Sáu phiên riêng, hai loại NCC, mỗi phòng gọi Sales hai lần.                                                                                                                      |
| J7.2 | 2e5489d          | Sửa cách đọc hạn 48 giờ, kiểm tra phiếu cũ, quyền tệp, giao diện hai ngôn ngữ và gửi lại khi có mạng.                                                                            |
| J7.3 | Bản bàn giao này | Hai luồng có ảnh, kiểm tra quyền sau khi chạy và phục hồi MySQL thử nghiệm.                                                                                                      |

**Mốc J7.2** · ESLint, TypeScript đạt. Jest đạt 634 ca, hai ca MySQL có điều kiện chạy riêng đều đạt. API + MySQL đạt 142/142 ca trong 23 bộ liên quan. Vitest đạt 123/123 ca. Đây là kết quả của lần chạy J7.2.

**Chạy lại ở J7.3** · ESLint, Prettier và TypeScript đạt cho hai tệp kiểm thử. 37/37 ca API + MySQL đạt trên 5 bộ liệt kê ở bước 3. Playwright chạy hai lượt, mỗi lượt có hai vòng từ RFQ đến đóng phòng. Kiểm tra cả hạn 48 giờ khi nhận phiếu. Dùng API cho phiếu, điều phối, báo giá, lựa chọn và hủy đơn thử ở bước đàm phán. Trên trình duyệt, đội TQ nhận phiếu, NCC vào phòng, hai bên nhắn tin, gọi Sales và xem tin từ trang chủ. Không thanh toán thật.

**Thu hồi** · Hai lượt J7.3 tạo 10 tài khoản tạm và 2 link mời. Sau mỗi lượt, [bộ tạo tài khoản](../../apps/api/test/j71-fixture.ts) kiểm tra lại sau khi khóa tài khoản, vô hiệu hóa hồ sơ nhân sự và thu hồi mọi phiên, link của lượt đó. Tổng cộng trong DB thử có 45/45 tài khoản J7 bị khóa, 8/8 link đã thu hồi, 0 phiên và 0 hồ sơ nhân sự J7 hoạt động. Phiếu và lịch sử thử vẫn nằm trong DB riêng. Tài khoản nghiệm thu J2.1 và tài khoản production nằm ngoài bộ J7.

## Ảnh nghiệm thu

Ảnh lấy từ vùng giao diện của tài khoản thử. Thanh xám che tên, mã và thông tin tham chiếu ngay lúc chụp. Thời gian trên ảnh theo UTC.

| Khách mở hộp thư khi còn một tin chưa đọc | NCC khách mời trên màn hình 360 px khi Sales vào phòng |
| ----------------------------------------- | ------------------------------------------------------ |
| ![Hộp thư trên trang chủ](inbox-vi.png)   | ![Giao diện tiếng Trung](guest-zh.png)                 |

**Cùng cuộc trò chuyện trên desktop** · Khách ở ảnh trên, NCC có tài khoản ở ảnh dưới. Hai bên nhìn thấy đúng vai trò và nội dung hỗ trợ.

![Phía khách](buyer-vi.png)

![Phía NCC](supplier-vi.png)

**Gửi lúc mất mạng** · Bản nháp còn nguyên và nút gửi bị khóa. Kiểm tra lịch sử qua API cho thấy 0 bản trước khi kết nối lại, 1 bản sau khi có mạng.

![Khách chờ có mạng](offline-vi.png)

![NCC khách mời chờ có mạng](offline-zh.png)

## Cách chạy lại

Môi trường kiểm tra gồm Docker Engine 29.10.1, Node 22.12.0, pnpm 10.12.4, MySQL 8.4.13, Redis 7.4.12, SeaweedFS 4.53, Mailpit 1.21, Playwright 1.65.2 và Chromium 159.0.8154.6. Kiểm tra ở 360 × 900 và 1280 × 900 px. Chỉ dùng dữ liệu thử trong `cvc_j22`. Không dùng khóa dịch thật hoặc trình duyệt cá nhân.

**Bước 1.** Chạy PowerShell 7 từ gốc repo. Nếu stack đã sẵn sàng, chuyển sang bước 2. Nếu tạo mới, dùng cấu hình dev và biến thể của overlay J2.1 dưới đây. Các phép thay chỉ thay tên dự án, DB và cổng trong bộ nhớ. Dùng máy có hai image dev của repo hoặc thêm `--build` khi khởi động lần đầu.

```powershell
$qa = (Get-Content -Raw infra/docker-compose.j21.yml) -replace 'j21','j22' -replace '5211','5212' -replace '9211','9212'
$qa | docker compose -p cvc-j22 -f infra/docker-compose.dev.yml -f - up -d web mailpit seaweedfs-init
docker compose -p cvc-j22 -f infra/docker-compose.dev.yml ps
```

**Bước 2.** Đợi API và web healthy. Khởi chạy trình duyệt trong mạng của web, không công bố cổng điều khiển ra ngoài. Đặt `RUN_J73=1` để bật sáu ảnh. Bỏ biến này để chạy luồng thường. Dùng thư mục kết quả mới cho mỗi lần chạy.

```powershell
$out = '/tmp/j73-' + [guid]::NewGuid()
docker run --rm -d --name cvc-j73-browser --network container:cvc-j22-web-1 --volumes-from cvc-j22-api-1:ro mcr.microsoft.com/playwright:v1.65.2-noble node /work/node_modules/@playwright/test/cli.js run-server --port 39271 --host 0.0.0.0
if ($LASTEXITCODE) { throw 'Không tạo được trình duyệt riêng' }
try {
  for ($i = 0; $i -lt 30; $i++) {
    if (docker logs cvc-j73-browser 2>&1 | Select-String 'Listening on') { break }
    Start-Sleep -Seconds 1
  }
  docker exec -w /work -e RUN_J71=1 -e RUN_J73=1 cvc-j22-api-1 node node_modules/@playwright/test/cli.js test e2e/j71-sourcing.spec.ts --project=desktop-chromium --reporter=list "--output=$out"
  if ($LASTEXITCODE) { throw 'Kiểm tra luồng hoặc thu hồi quyền thất bại' }
  docker exec cvc-j22-api-1 find $out -name '*.png'
} finally {
  docker stop cvc-j73-browser
}
```

Chỉ lấy từng PNG sau khi xem lại. Không đưa thư mục kết quả thô, ảnh PIN, token hay tệp đăng nhập lên Git. Nếu lần chạy bị ngắt trước khi dọn phiên, kiểm tra các tài khoản đúng tiền tố của lượt đó theo [fixture](../../apps/api/test/j71-fixture.ts) trước khi bàn giao.

**Bước 3.** Chạy hồi quy với MySQL và dịch vụ cục bộ. Sau khi ngừng ghi dữ liệu thử, diễn tập khôi phục.

```powershell
docker exec -w /work/apps/api -e NODE_ENV=test -e RUN_DB_TESTS=1 -e S3_PRESIGN_ENDPOINT=http://seaweedfs:9000 cvc-j22-api-1 node node_modules/jest/bin/jest.js --runInBand --testTimeout=120000 --runTestsByPath src/deal-rooms/messages.integration.spec.ts src/sourcing/quotes.integration.spec.ts src/deal-rooms/guest-supplier-deal-room.integration.spec.ts src/sourcing/sourcing.integration.spec.ts src/sourcing-ops/j55-review.integration.spec.ts
if ($LASTEXITCODE) { throw 'API chưa đạt' }
& ./infra/scripts/check-warehouse-restore.ps1 -PhaseJ
```

[Diễn tập](../../infra/scripts/check-warehouse-restore.ps1) đã khôi phục bản sao thử vào MySQL 8.4 không có mạng, lưu tạm trong RAM. Khớp checksum 168/168 bảng và 19/19 tên trigger. Có 67 migration hoàn tất. Đã kiểm tra 21 phiếu thử, không có sai lệch giữa người phụ trách RFQ và người nhận phiếu. Chưa diễn tập phục hồi tệp MinIO hoặc VPS. Không lưu bản dump trong repo.

## Trước khi triển khai thật

**Việc còn mở** · Chưa có trình duyệt tại Trung Quốc đại lục để kiểm tra phiên bản này. Kiểm tra trên mạng thực gồm đăng nhập, link và PIN trong WeChat, nhận/gửi chat, nối lại socket, tải tệp lên và xuống. Ghi ngày, nhà mạng, thiết bị và kết quả. Bài quét mã nguồn và giả lập mất mạng không thay thế bước này.

**Chuẩn bị riêng cho CVC trên VPS dùng chung**

1. Xác minh lại phiên bản đang phục vụ, đường dẫn phát hành, vhost, tên tiến trình PM2 của API và worker, cổng kiểm tra worker (lần trước là `127.0.0.1:13101`), DB và hai bucket của CVC. Ghi tình trạng các dịch vụ khác để đối chiếu. Không dùng lệnh restart toàn bộ PM2 hoặc chạy compose production đè lên VPS.
2. Chạy truy vấn chỉ đọc dưới đây trong DB CVC. Nếu có sai lệch, đối chiếu từng phiếu với nhật ký phân công trước khi chuyển bản. Không tự động sửa chủ phiếu.
3. Tạm ngừng ghi và xử lý hàng đợi của riêng CVC. Giữ bản web, API, worker, cấu hình PM2, vhost và cấu hình bí mật cũ trong vùng lưu trữ hạn chế truy cập. Sao lưu nhất quán riêng DB CVC, gồm trigger và lịch sử migration. Sao lưu tệp và metadata của đúng hai bucket CVC. Lưu mã phiên bản, thời điểm, SHA-256, số bảng và số đối tượng. Xác minh bản sao trên môi trường tách biệt trước khi áp dụng migration.
4. Đối chiếu migration thực tế, gồm các thay đổi J3.1, J4.1 và J5.4. Kiểm tra khả năng chạy bản cũ với schema mới. Chuyển riêng web, API và worker CVC. Chỉ khi đổi vhost mới kiểm tra `nginx -t` rồi nạp lại nhẹ. Kiểm tra health, đăng nhập, quyền phòng, tệp và trạng thái các dự án khác trước khi mở ghi.

```sql
SELECT COUNT(*) AS mismatches
FROM sourcing_requests r
JOIN sourcing_intake_sheets s ON s.requestId = r.id
WHERE NOT (r.assignedToId <=> s.claimedByVnUserId);
```

**Khôi phục khi có sự cố** · Nếu kiểm tra sức khỏe, quyền truy cập hoặc dữ liệu thất bại, giữ CVC ở chế độ bảo trì. Ghi lại trạng thái và các phát sinh sau điểm sao lưu. Nếu schema tương thích, chuyển về bộ web/API/worker cùng phiên bản cũ và cấu hình cũ. Nếu cần khôi phục dữ liệu, dùng DB và vùng tệp mới tách biệt, đối chiếu checksum, đối soát mọi phát sinh rồi mới chuyển kết nối riêng CVC sau khi được duyệt. Không ghi đè DB dùng chung, xóa migration hoặc sửa bút toán. Kiểm tra lại các bước trên rồi mới mở ghi và hàng đợi.
