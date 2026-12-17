# Gợi ý từ trong Vô tận

Vô tận dùng lại truy xuất E5 + FAISS và danh mục KALA đã phát hành của luồng Chủ đề. Backend xếp hạng ở bước nạp từ mới theo cùng quy tắc với Flashcard Android. Hành trình không gọi phần gợi ý này.

Lệnh prepareSurvivalV4Vocabulary nhận runId, interestTopicIds, cefrLevel và tối đa 12 lượt tra gần đây trong recentQueries. Trình độ trong hồ sơ backend được ưu tiên. KALA xác minh nghĩa, chủ đề và mức CEFR. Từ vừa tra chỉ được ưu tiên trực tiếp nếu có một nghĩa đủ điều kiện trong nhóm ứng viên. Khi kết quả ôn gần đây cho thấy người học quên nhiều nghĩa qua nhiều ngày, bộ xếp hạng ưu tiên các nghĩa dễ hơn và tạm ngừng chọn từ thử ở mức liền kề.

Mỗi ván có một gói tối đa 30 nghĩa tại `users/{uid}/survivalV4Runs/{runId}/vocabulary/discovery`. Gói chỉ chứa tham chiếu đúng `wordId`, `wordVersion`, `senseId`, thứ tự và những nghĩa đã dùng. Loại những từ đã học, đã gặp hoặc đã có trong gói trước khi thêm ứng viên. Khi còn tối đa 8 nghĩa, tải bổ sung nhưng giữ nguyên các nghĩa chưa dùng cùng phiên bản. Khóa revision của gói ngăn kết quả tải cũ ghi đè gói đã được sử dụng trong lúc truy xuất.

Android chuẩn bị gói khi vào ván và kiểm tra bổ sung sau mỗi 5 câu. Chỉ lần chuẩn bị đầu tiên cần xong trước khi mở điều khiển; các lượt sau chạy nền. Câu hỏi đã phát hành luôn nằm trong trạng thái ván và không bị đổi bởi tải bổ sung, retry hoặc tiếp tục ván.

Nguồn câu hỏi vẫn kết hợp lịch sử và gói gợi ý theo các nhóm cần ôn/mới/củng cố với trọng số 50/30/20, cùng quy tắc hỏi lại từ sai và tránh ba từ vừa hỏi. Đây là ưu tiên lựa chọn khi dữ liệu cho phép, không phải hạn ngạch cứng. Riêng Vô tận, chọn nhóm trước khi chọn dạng câu hỏi; từ sai đến hạn chỉ được ưu tiên trong nhóm ôn tập, giúp nhóm từ mới không bị hàng đợi từ sai lấn hết. Chọn một từ mới trong câu hỏi không lưu từ vào kho và không ghi nhận là đã thuộc; chỉ ghi nhận lượt trả lời như trước. Người chơi chủ động lưu qua bảng Từ vừa gặp.

Nếu ML lỗi, giữ gói đã có và tiếp tục dùng nguồn lịch sử. Chờ 30 giây trước khi thử truy xuất lại; nếu không còn ứng viên phù hợp thì chờ 60 giây. Không tự tạo từ hoặc quan hệ đồng nghĩa để bù thiếu dữ liệu.

Dịch vụ E5 hiện có chỉ hỗ trợ môi trường local `demo-fallen`, cổng 8786, như luồng Chủ đề. Tích hợp này chưa đưa model lên production.

Kiểm tra với `npm run setup:all`, sau đó trong terminal khác có môi trường emulator:

```powershell
$env:GCLOUD_PROJECT = 'demo-fallen'
$env:FUNCTIONS_EMULATOR = 'true'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FALLEN_KALA_RECOMMENDER_PORT = '8786'
npx tsx tools/verify-endless-discovery.ts
```

Script tạo và dọn tài khoản QA riêng, không reset emulator hoặc thay đổi ván demo. Các ca gồm chuẩn bị bằng E5 thật khi chưa có lịch sử, không tự lưu/đánh dấu đã học, retry, tiếp tục câu hỏi, bổ sung giữ phiên bản, ML không khả dụng, cách ly chủ ván và từ chối Hành trình.
