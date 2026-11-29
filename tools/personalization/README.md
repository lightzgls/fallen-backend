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

## So sánh E5 và tìm từ khóa trong ML-02

Chạy từ thư mục gốc của `fallEN` với CPython 3.12. Lần chạy đầu tải mô hình công khai từ Hugging Face. Nếu đã tải bản sao cục bộ của đúng phiên bản mô hình, thêm `--model-path <thư-mục>` để chạy offline.

```sh
python -m pip install -r tools/personalization/requirements-retrieval.txt
python tools/personalization/compare_retrieval.py --output retrieval-report.json
```

Chỉ định `--method keyword` để thử tìm từ khóa bằng Python chuẩn. Chỉ định `--seed` và `--cases` để chạy trên bộ dữ liệu và bộ nhãn khác. Mặc định chấm 10 kết quả đầu.

[Multilingual E5 Base](https://huggingface.co/intfloat/multilingual-e5-base/tree/d13f1b27baf31030b7fd040960d60d909913633f) mã hóa từng nghĩa, câu ví dụ và bản dịch. FAISS dùng tích vô hướng trên vector đã chuẩn hóa. Bộ tìm từ khóa đếm số token chung giữa truy vấn và cùng văn bản đầu vào. Cả hai dùng chung điều kiện về chủ đề, độ khó tối đa và các nghĩa đã học. Nội dung truy vấn trong bộ thử đại diện cho sở thích của hồ sơ mẫu. Người học chọn chủ đề và sở thích từ thẻ có sẵn.

`retrieval-cases.json` có nhãn liên quan do nhóm đặt trước khi chạy mô hình. Điểm `ndcg` ưu tiên các nghĩa được chấm cao xuất hiện đầu danh sách. Nghĩa chưa chấm có điểm 0 trong phép đo thử này. Ca không có ứng viên trả danh sách rỗng và điểm `null`. Hai ca sau khi học `coffee` đưa cùng mã nghĩa đã học vào hai bộ để kiểm tra kết quả tìm từ. Việc cập nhật các bộ từ sự kiện học thuộc `ADP-01`.

### Kết quả trên bộ mẫu ngày 29/11/2026

| Ca thử | Từ khóa nDCG@10 | E5 nDCG@10 |
|---|---:|---:|
| Du lịch A2, ăn ngoài | 0,2518 | 0,8488 |
| Du lịch A2, ngoài trời | 0,2348 | 0,5425 |
| Du lịch B1, lên máy bay | 0,6978 | 0,8036 |
| Cắm trại A2, tấm ván | 0,8262 | 0,9243 |
| Cắm trại B1, sinh hoạt ban đêm | 0,6960 | 0,7727 |
| Ăn uống A1, sau khi học `coffee` | 0,7903 | 0,8139 |
| Sinh hoạt hằng ngày A1, sau khi học `coffee` | 0,7520 | 0,9586 |
| Cắm trại A1, đã học hết ứng viên | Danh sách rỗng | Danh sách rỗng |
| **Trung bình 7 ca có điểm** | **0,6070** | **0,8092** |

Trong kết quả E5, `board` nghĩa *tấm ván* đứng đầu ở ca Cắm trại, còn nghĩa *lên phương tiện* nằm trong ba kết quả đầu ở ca Du lịch B1. Hai ca sau khi học `coffee` cho danh sách riêng của từng bộ, ví dụ `juice` ở Ăn uống và `brush` nghĩa *đánh răng* ở Sinh hoạt hằng ngày. Thứ hạng ở ca Du lịch ngoài trời còn có ứng viên kém sát sở thích trong nhóm đầu.

Kết quả dùng 50 nghĩa và 4 chủ đề, với nhãn thử nghiệm tự soạn. Phép đo EnglishCue bên dưới kiểm tra khả năng tìm nghĩa theo chủ đề trên kho lớn hơn.

### Đánh giá trên 29 chủ đề EnglishCue

Tải [English vocabulary by topic and level của EnglishCue](https://englishcue.app/datasets) ở dạng JSON. Nguồn công bố [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Bản đánh giá dùng định nghĩa và ví dụ tiếng Anh từ EnglishCue, lọc A1–B1 và bổ sung bản dịch tiếng Việt cho tên các chủ đề. Tệp nguồn dùng cho lần chạy có SHA-256 `e16a70bdf0b4d06387bab2fe2efde692dc27dcde69f724a32988039f43950003`.

```sh
curl -L --fail https://englishcue.app/datasets/english-vocabulary-by-topic.json -o englishcue-source.json
python -B tools/personalization/compare_englishcue.py --source englishcue-source.json --output englishcue-report.json
```

Có thể thêm `--model-path <thư-mục>` để dùng trọng số E5 local. Báo cáo JSON lưu điểm và 10 kết quả của từng ca theo ngôn ngữ, chủ đề và mức tối đa.

- Có 1.887 dòng A1–B1 và 1.820 mục sau khi gộp theo từ, từ loại và định nghĩa chuẩn hóa. Khi cùng một mục xuất hiện ở nhiều chủ đề, giữ mức thấp nhất do nguồn ghi trong từng chủ đề.
- Cả hai cách tìm dùng toàn bộ kho từ ở độ khó cho phép. Nhãn chủ đề EnglishCue dùng để chấm kết quả sau khi xếp hạng. Một nghĩa được tính đúng nếu nguồn gắn nó với chủ đề truy vấn ở mức vừa sức. Truy vấn hai ngôn ngữ giúp phân biệt trường hợp tìm cùng ngôn ngữ với trường hợp tên chủ đề tiếng Việt và kho tiếng Anh.
- Đo Precision@10 và nDCG@10 trên 29 chủ đề × 3 mức tối đa × 2 ngôn ngữ. Điểm đối chiếu nhãn EnglishCue có thể bỏ sót liên kết chủ đề hợp lệ chưa có trong nguồn. Bộ 50 nghĩa Anh–Việt phía trên kiểm tra thêm ca cá nhân hóa, đa nghĩa và kho hết ứng viên.

| Ngôn ngữ truy vấn | Từ khóa Precision@10 | E5 Precision@10 | Từ khóa nDCG@10 | E5 nDCG@10 |
|---|---:|---:|---:|---:|
| Tiếng Việt, 87 ca | 0,0483 | 0,6253 | 0,0530 | 0,6232 |
| Tiếng Anh, 87 ca | 0,2057 | 0,6506 | 0,2490 | 0,6574 |

Không có kết quả vượt mức CEFR của ca thử. E5 có nDCG@10 cao hơn từ khóa ở 86/87 ca tiếng Việt và 80/87 ca tiếng Anh.

Soát mẫu kết quả tiếng Việt ở A2 cho thấy hai nguyên nhân làm điểm giảm. Ở **Tiền bạc và ngân hàng**, `cash` với nghĩa *money in coins and notes* hợp chủ đề về nội dung nhưng nguồn chỉ gắn nhãn **Mua sắm**; `bank` nghĩa nơi giữ tiền và cho vay được tính đúng. Ở **Sinh hoạt hằng ngày**, cả danh từ và động từ `exercise` đứng cao dù hai nghĩa được đặt trong chủ đề **Sức khỏe** và **Thể thao** và chiếm chỗ của các thói quen thường ngày khác. Nhóm sẽ dùng nhãn chủ đề và độ khó để chọn ứng viên cho các bộ cố định, rồi dùng E5 để xếp thứ tự các nghĩa trong nhóm ứng viên theo hồ sơ người học.
