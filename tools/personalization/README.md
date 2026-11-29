# Kho từ thử nghiệm ML-01

`seed.json` có 50 nghĩa Anh–Việt do fallEN soạn cho bản thử. Nghĩa, câu ví dụ và bản dịch có thể dùng trong phát triển và demo của dự án. Nhãn A1–B1 là ước lượng ban đầu phục vụ gợi ý từ. Nhóm cần duyệt lại nhãn trước khi dùng cho người học thật.

## Đọc dữ liệu

- `wordId` nhận diện mục từ. `meaningId` nhận diện nghĩa cụ thể. Hai nghĩa của `board` dùng cùng `wordId` và có hai `meaningId`. Giữ mã ổn định khi chỉnh văn bản hoặc nhãn độ khó.
- `topicIds` chứa các mã chủ đề có sẵn. `coffee-drink` thuộc `food` và `daily`. Bộ gợi ý đọc cả hai mã khi chọn thêm từ chưa học cho từng chủ đề.
- `cefr` là nhãn độ khó của nghĩa. `text` là nghĩa tiếng Việt, `example` là câu tiếng Anh và `exampleTranslation` là bản dịch. Mỗi bản ghi mô tả một nghĩa để mô hình phân biệt các cách dùng khác nhau của cùng một từ.
- Đây là dữ liệu thử độc lập. Khi xuất bản một bản từ điển Firebase, đối chiếu `wordId` và `meaningId` với mã trong bản phát hành rồi gắn phiên bản từ điển cho kết quả gửi sang Android.

Từ thư mục gốc của `fallEN`, chạy lệnh sau để kiểm tra trường bắt buộc, mã trùng và liên kết chủ đề, rồi xem số nghĩa ở mỗi mức.

```sh
npx tsx tools/personalization/check-seed.ts
```

## Mở rộng kho từ

Nguồn dự kiến là [EnglishCue English vocabulary by topic and level](https://englishcue.app/datasets). EnglishCue công bố giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Khi nhập dữ liệu, giữ thông tin nguồn và ghi công EnglishCue, lọc A1–B1, kiểm tra nghĩa theo ngữ cảnh và bổ sung nghĩa tiếng Việt trước khi chia sẻ cho người học. Seed hiện tại do fallEN soạn và chưa chứa các dòng nhập từ EnglishCue.

[CEFR-J Wordlist v1.6](https://cefr-j.org/download_eng.html) có thể dùng để đối chiếu theo từ gốc và từ loại. Với mục đa nghĩa, kiểm tra từng nghĩa trước khi cập nhật nhãn. KALA/TFlat cần xác minh quyền sử dụng trước khi đưa vào kho dùng chung.
