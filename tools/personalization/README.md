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

## API gợi ý chủ đề SES-01

| Firebase Callable | Dữ liệu Android gửi | Kết quả |
|---|---|---|
| `getLearningTopics` | `{}` | `{ items: [{ id, title }] }` theo thứ tự mặc định. Android có thể đưa các chủ đề yêu thích lên trước. |
| `getLearningTopicRecommendations` | `{ topicId: "travel", cefrLevel: "A2", interestTopicIds: ["camping"] }` | `{ topicId, cefrLevel, releaseId, items }` với tối đa 10 nghĩa. |

`cefrLevel` mặc định là `A1`. `interestTopicIds` mặc định là `[]`. Android gửi sở thích và mức hiện có trong hồ sơ, còn backend dùng danh mục và điểm E5 để xếp hạng. Hai API đọc nội dung công khai, dùng được cho chế độ khách và vẫn qua lớp App Check của dự án trên môi trường thật.

Trong phiên flashcard, Android có thể gửi thêm danh sách mã nghĩa đã đưa vào phiên qua `excludeMeaningIds` để lấy thẻ tiếp theo, kể cả ở chế độ khách.

Mỗi phần tử trong `items` có `wordId`, `wordVersion`, `meaningId`, `cefr`, `spelling`, trường `phonetic` nếu có, và đối tượng `meaning` có `id`, `partOfSpeech`, `text`, ví dụ và ảnh nếu có. `meaningId` xác định đúng nghĩa trong phiên bản từ điển của từ đó. Khi bấm **Học ngay**, Android dùng lại các mục đang hiển thị cùng `releaseId` để mở và lưu bài. Kết quả có thể ngắn hơn 10 mục nếu kho không đủ từ phù hợp.

Backend lọc chủ đề và độ khó trước. Trong cùng mức độ khó, điểm xếp hạng dùng 60% độ liên quan với chủ đề đang mở và 40% độ liên quan cao nhất với các chủ đề yêu thích khác. Khi người dùng bỏ qua sở thích, điểm của chủ đề đang mở quyết định thứ tự trong cùng mức độ khó. Phiên bản từ được đọc theo `releaseId` bằng lô Firestore. API trả `RELEASE_UNAVAILABLE` khi bản phát hành tương ứng chưa công khai.

### Chuẩn bị dữ liệu thử cho emulator

Chạy từ thư mục `fallEN` để tạo đồng thời danh mục điểm và bản từ điển tương ứng. Thêm `--model-path <thư-mục>` để dùng trọng số E5 local.

```sh
python -B tools/personalization/export_topic_catalog.py --additions tools/personalization/adaptation-additions.json --release-id personalization-pilot-v2 --catalog functions/src/services/learning/topic-catalog.json --manifest ../artifacts/adp-01-dictionary-manifest.json
npx tsx tools/dictionary/check-local.ts ../artifacts/adp-01-dictionary-manifest.json
```

Danh mục đi kèm bản thử có 4 chủ đề và dùng bản phát hành `personalization-pilot-v2`. Bản này thêm 5 nghĩa so với v1 để các bộ có đủ ứng viên thử bổ sung từ mới. Trên **emulator `demo-fallen` cô lập và còn trống**, đặt `GCLOUD_PROJECT` và `GOOGLE_CLOUD_PROJECT` bằng `demo-fallen`, đồng thời trỏ `FIRESTORE_EMULATOR_HOST` và `STORAGE_EMULATOR_HOST` tới hai emulator đang chạy. Lệnh nạp manifest cập nhật bản phát hành đang hoạt động trong emulator.

```sh
npx tsx tools/dictionary/publish-file.ts ../artifacts/adp-01-dictionary-manifest.json demo-fallen 0 adp-01-publish-pilot-v2
```

Khi mở rộng kho, tạo cùng lúc cặp manifest và danh mục điểm mới, với mã từ và mã nghĩa đã được đối chiếu.

## Xác định trình độ tiếng Anh ban đầu LVL-01 và LVL-02

Android hiển thị các nhãn CEFR **A1, A2 và B1**. Bài `en-vocab-v2` gồm 12 câu nhận biết từ vựng trong câu tiếng Anh, mỗi mức có 4 câu với lựa chọn nghĩa tiếng Việt. Nhóm fallEN tự soạn ngữ cảnh và lựa chọn, đối chiếu từ đích và mức với kho EnglishCue đã ghi nguồn ở trên. Bài thử đo khả năng nhận biết nghĩa để chọn độ khó gợi ý. Các kỹ năng khác và việc hiệu chỉnh ngưỡng trên người học thật thuộc các bước đánh giá riêng. Xem phạm vi của [khung CEFR](https://www.coe.int/en/web/common-european-framework-reference-languages/cefr-companion-volume-and-its-language-versions).

Backend dùng A1 làm mức khởi điểm mặc định và chấm theo phần trăm tổng số câu đúng (`scorePercent = floor(totalCorrect * 100 / totalQuestions)`): đạt từ `45%` trở lên gợi ý **A2**, đạt từ `75%` trở lên gợi ý **B1** (trên 12 câu: 0–5 câu → A1, 6–8 câu → A2, 9–12 câu → B1). Các ngưỡng là giả định thử nghiệm. Khi đổi câu hỏi hoặc quy tắc chấm, đổi `assessmentVersion` để app có thể tải lại phiên bản mới.

Backend chỉ cấp đề v2 cho lượt mới. Với bài v1 đã mở, backend vẫn chấm và lưu theo quy tắc cũ: cần đúng ít nhất 3/4 câu ở cả A1 và A2 để đạt A2, và thêm ít nhất 3/4 câu B1 để đạt B1. Kết quả giữ phiên bản bài đã nộp.

| Firebase Callable | Đầu vào | Kết quả |
|---|---|---|
| `getEnglishLevelAssessment` | `{}` | `{ assessmentVersion, questions }`. Mỗi câu có `id`, `context`, `target` và `options: [{ id, text }]`. |
| `estimateEnglishLevel` | `{ assessmentVersion, answers: [{ questionId, optionId }] }` | `{ cefrLevel, assessmentVersion, totalCorrect, totalQuestions, scorePercent, correctByLevel }`. Mỗi câu xuất hiện đúng một lần. Gửi `optionId: null` nếu chọn **Không biết**. |
| `saveEnglishLevel` | `{ commandId, expectedProfileVersion, source: "SELF_SELECTED", cefrLevel }` hoặc `{ commandId, expectedProfileVersion, source: "ESTIMATED", assessmentVersion, answers }` | `{ englishLevel, profileVersion }`. Với `ESTIMATED`, backend chấm lại từ câu trả lời. |

Hai bước lấy câu hỏi và ước lượng dùng được cho chế độ khách. Android có thể lưu lựa chọn hoặc kết quả trong hồ sơ local. Người đã đăng nhập gọi `saveEnglishLevel` để lưu vào `getProfile().user.englishLevel`. Đọc `profileVersion` từ hồ sơ trước khi lưu. Khi lỗi `CONFLICT`, tải lại hồ sơ trước khi gửi một thao tác mới. Khi thử lại thao tác vì chưa nhận phản hồi, dùng đúng `commandId` và cùng dữ liệu để nhận lại kết quả.

Khi mở tab Chủ đề, Android gửi `englishLevel.cefrLevel` đã chọn hoặc đã ước lượng vào `getLearningTopicRecommendations`. Các hồ sơ tạo trước tính năng này có thể thiếu `englishLevel` và dùng mức khởi điểm mặc định của API gợi ý.

## Điều chỉnh gợi ý theo quá trình học ADP-01

Người đã đăng nhập gửi một lô tối đa 30 kết quả từ tab Chủ đề qua `recordTopicStudy`. Các trường `topicId`, `releaseId` và `meaningId` lấy từ bài đang học.

```json
{
  "commandId": "study-food-001",
  "topicId": "food",
  "releaseId": "personalization-pilot-v2",
  "attempts": [
    { "meaningId": "coffee-drink", "outcome": "LEARNED", "occurredAt": "2026-11-29T09:00:00Z" }
  ]
}
```

- `LEARNED` xác nhận người học đã học xong nghĩa. `REMEMBERED` và `NOT_REMEMBERED` là kết quả thử nhớ lại. Khi lưu offline, giữ thời điểm làm bài và đồng bộ các lô theo thứ tự. Backend bỏ qua lượt ôn quá sớm hoặc lượt thứ hai của cùng một nghĩa trong cùng ngày UTC+7. Khi gửi lại do mất kết nối, giữ nguyên `commandId` và payload. Phản hồi có `{ learned, reviews, affectedTopicIds }`.
- Gửi `useLearningProgress: true` khi người đã đăng nhập gọi `getLearningTopicRecommendations` để lọc nghĩa đã học và lấy gợi ý mới cho bộ đang mở. Mọi bộ gắn với nghĩa vừa học nhận tín hiệu bổ sung từ mới. Phản hồi ghi `effectiveCefrLevel` và đánh dấu từ khó thử bằng `isChallenge`. Mức `cefrLevel` ban đầu vẫn nằm trong hồ sơ. SRS hiện có tiếp tục xử lý lịch ôn.
- `getLearningTopics` nhận `interestTopicIds` và `useLearningProgress`. Các sở thích được đưa lên đầu. Trong mỗi nhóm, lượt học chủ động gần đây có thể đưa một chủ đề lên trước. Cả hai tham số đều tùy chọn. Khách tiếp tục dùng danh mục và gợi ý cơ bản.
- Quy tắc thử nghiệm cần ít nhất 3 nghĩa nhớ đúng ở một mức trên ít nhất 2 ngày, tỷ lệ đúng từ 80% trong các lượt ôn gần đây, và lượt ôn cách lần học đầu tối thiểu 24 giờ. Backend thử tối đa 2 từ ở mức kế tiếp và giảm còn 1 khi tỷ lệ quên các từ thử là từ một nửa. Chỉ tăng mức gợi ý khi bằng chứng ở mức hiện tại và mức kế tiếp cùng đạt ngưỡng. Backend dùng tối đa 30 lượt ôn gần đây trên mỗi bộ trong khoảng 3 tuần.

### Xuất bản danh mục Chủ đề

Thêm `learningCatalog` vào manifest phát hành từ điển. `topics` chứa danh sách `{ id, title }` theo thứ tự hiển thị. `candidates` chứa các mục `{ wordId, meaningId, cefr, topicIds, scores? }`. Mỗi mục trỏ đến một nghĩa thuộc từ đang hoạt động trong cùng manifest. `cefr` hỗ trợ A1, A2 và B1. Một nghĩa có thể thuộc nhiều chủ đề. Có thể bỏ qua `scores` nếu chỉ có nhãn chủ đề và độ khó.

`export_topic_catalog.py` tạo sẵn phần này từ danh sách chủ đề và nghĩa trong tệp seed. Sau khi chạy `tools/dictionary/publish-file.ts`, danh mục đã xuất bản xuất hiện trong tab Chủ đề. Giữ nguyên mã chủ đề và mã nghĩa qua các lần chỉnh sửa để người học giữ được danh sách từ tích lũy và tiến độ. Khi cập nhật chủ đề, gửi toàn bộ danh mục muốn hiển thị. Bản phát hành chỉ cập nhật từ điển có thể bỏ qua `learningCatalog` để giữ danh mục Chủ đề hiện hành.
