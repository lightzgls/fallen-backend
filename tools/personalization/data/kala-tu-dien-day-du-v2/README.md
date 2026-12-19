# KALA Anh–Việt có chủ đề và CEFR

Bộ dữ liệu cho mô hình gồm **111.881 mục từ** và **254.019 nghĩa**. Mỗi nghĩa có ít nhất một chủ đề trong danh sách 18 chủ đề và một mức CEFR. Hai tệp dùng cùng mã từ và mã nghĩa.

| Tệp                                          | Nội dung                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [manifest.review.json](manifest.review.json) | Nội dung gốc đã chuẩn hóa, gồm từ loại, nghĩa tiếng Việt và ví dụ nếu có.                 |
| [goi-y.jsonl](goi-y.jsonl)                   | Một dòng mỗi nghĩa với các trường topicIds, cefr, topicSource, cefrSource và needsReview. |
| [bao-cao.json](bao-cao.json)                 | Thống kê độ phủ theo chủ đề, CEFR và cách gán.                                            |
| [supplemental.jsonl](supplemental.jsonl)     | Nội dung bổ sung và định nghĩa dài.                                                       |
| [rejected.jsonl](rejected.jsonl)             | Danh sách dòng nguồn không chuyển thành thẻ, kèm lý do.                                   |

Các nhãn đều ở trạng thái cần duyệt. E5 chỉ chạy trên mẫu trước đó. Phần còn lại dùng tham chiếu EnglishCue và các mô hình ước lượng từ vựng cục bộ.

| Trình độ | Số nghĩa |
| -------- | -------: |
| A1       |   31,311 |
| A2       |   40,049 |
| B1       |   88,271 |
| B2       |   94,388 |

| Chủ đề                    |    A1 |    A2 |     B1 |     B2 |
| ------------------------- | ----: | ----: | -----: | -----: |
| Ăn uống                   |   980 | 1,296 |  2,933 |  2,758 |
| Sinh hoạt hằng ngày       | 1,579 | 1,640 |  3,121 |  2,970 |
| Du lịch                   |   410 |   504 |  1,068 |  1,079 |
| Cắm trại                  |   446 |   580 |  1,239 |  1,110 |
| Gia đình và bạn bè        | 1,828 | 1,481 |  2,334 |  2,540 |
| Nhà cửa                   |   540 |   600 |  1,488 |  1,560 |
| Mua sắm                   | 1,153 | 1,066 |  2,493 |  2,465 |
| Công việc                 | 1,400 | 1,599 |  3,955 |  4,381 |
| Học tập                   | 3,392 | 4,315 | 11,416 | 12,446 |
| Sức khỏe                  | 5,518 | 8,131 | 20,883 | 23,420 |
| Công nghệ và Internet     |   712 | 1,122 |  2,522 |  4,142 |
| Thể thao và vận động      | 1,041 | 1,382 |  2,663 |  3,007 |
| Giải trí và sở thích      | 2,186 | 2,395 |  4,591 |  4,558 |
| Thiên nhiên và môi trường | 1,672 | 2,321 |  4,974 |  4,589 |
| Đường sá và phương tiện   | 4,974 | 6,764 | 12,907 | 11,165 |
| Tiền bạc và ngân hàng     | 2,217 | 2,861 |  6,425 |  6,935 |
| Cảm xúc và tính cách      | 1,957 | 2,717 |  5,980 |  7,668 |
| Văn hóa và lễ hội         |   917 |   980 |  2,156 |  2,820 |

Một nghĩa có thể tính ở nhiều chủ đề. Các nhãn ước lượng từ chuỗi ký tự hoặc nhãn dự phòng có độ tin cậy thấp, đặc biệt với thuật ngữ chuyên ngành.

Metadata giấy phép trong manifest được giữ theo bản đánh giá đã xuất. Nhóm dự án đã xác nhận quyền đăng công khai bộ dữ liệu này.

## Đồng nghĩa cho trò chơi

`connections.review.json` chứa quan hệ đồng nghĩa trích xuất từ section 3 của `av.entry_html` trong SQLite KALA 9.5.2. Dữ liệu có SHA-256 của SQLite nguồn và manifest đích, cùng tham chiếu tới từng mục từ gốc. Không suy luận đồng nghĩa từ bản dịch hoặc độ gần vector E5.

Chỉ giữ quan hệ được ghi nhận hai chiều, cùng từ loại, và mỗi đầu có đúng một nghĩa thuộc từ loại đó trong manifest. Mục trái nghĩa, mục từ không tìm thấy và nghĩa mơ hồ được loại. Bộ hiện tại có 5.812 quan hệ có hướng. Đây là tập con thận trọng của dữ liệu KALA.

Tái tạo từ [SQLite nguồn](https://github.com/lightzgls/fallen-backend/releases/tag/kala-dictionary-9.5.2), với đường dẫn phù hợp máy đang chạy:

```powershell
py -3.12 -B tools/dictionary/kala/export_synonyms.py --input .local/kala-source/dictionary-full.sqlite --manifest tools/personalization/data/kala-tu-dien-day-du-v2/manifest.review.json --output .local/kala-synonyms.review.json
```

Script chỉ đọc SQLite và từ chối ghi đè đầu ra. Sau khi đối chiếu kết quả, thay `connections.review.json` bằng tệp đã tạo. Seed KALA tự kiểm tra checksum manifest, ghép ID/phiên bản theo kho đang có và xuất bản release local mới chứa các quan hệ. Chạy `npm run setup:all` như bình thường, hoặc `npm run seed` với biến môi trường emulator và `FALLEN_SEED_KALA=1` khi các dịch vụ đã mở. Các lần seed sau dùng lại cùng release.

Game chỉ hỏi đồng nghĩa khi cả hai nghĩa đã có trong vốn từ người chơi và đủ đáp án nhiễu. Khi chưa có cặp phù hợp, game chọn dạng câu khác. Các quan hệ đã nhập được dùng để loại những từ đồng nghĩa đã biết khỏi đáp án nhiễu. Không đổi dữ liệu lexical hay chỉ mục E5/FAISS đang ghim.

Với `SEED_SURVIVAL_V4=true`, tài khoản learner mẫu được thêm vài nghĩa từ các quan hệ đã xuất bản, do seed tự chọn từ dữ liệu. Không thêm từ vào lịch sử của tài khoản thật.

Kiểm tra đủ 6 dạng qua Callable khi emulator và seed đã sẵn sàng:

```powershell
. ./tools/emulator-env.ps1
npx tsx tools/verify-kala-survival.ts
```

Script tạo tài khoản QA riêng, lấy từ/nghĩa từ release đang hoạt động, chơi bằng Callable và xác nhận server chấm đúng cả 6 dạng. Script tự dọn tài khoản QA và dữ liệu của nó; không reset emulator hay ván learner đang chơi.

## Chạy lại export

Từ thư mục gốc của repo, chạy bằng Python 3.11 trở lên. Ví dụ sau dùng các tệp đầu vào trong workspace tạo bản này.

```powershell
python -B tools/personalization/export-kala-learning.py --converted .local/kala-converted --reference ../artifacts/ml-02-englishcue-source.json --pilot ../artifacts/kala-topic-pilot-v2 --essential ../kala-dictionary/essential3000.txt --output .local/kala-learning-v2
```

Thay đường dẫn theo workspace của bạn. `--converted` trỏ tới thư mục đầu ra từ [trình chuyển đổi KALA](../../../../docs/kala-conversion.md), `--reference` trỏ tới snapshot EnglishCue, `--pilot` trỏ tới thư mục chứa `goi-y.csv` của lượt thử E5 và `--essential` trỏ tới danh sách từ thiết yếu từ nguồn KALA. `--output` phải là một thư mục mới. Script đọc danh mục 18 chủ đề từ `tools/personalization/kala-topics.json`.

## Setup trên máy mới

Cần Git, Python 3.12 64-bit và kết nối tới GitHub, PyPI và Hugging Face trong lần cài đầu. Hướng dẫn dùng CPU trên Windows x64, Linux có glibc 2.28 trở lên hoặc macOS 15 trở lên trên Apple Silicon. Dành vài GB trống cho môi trường Python, khoảng 1,1 GB trọng số E5 và index FAISS. Các bước này chạy độc lập với Firebase.

### 1. Clone repo và dữ liệu KALA

```sh
git clone --depth 1 --branch beta https://github.com/lightzgls/fallen-backend.git fallEN
cd fallEN
```

Git tải sẵn bản KALA v2 trong `tools/personalization/data/kala-tu-dien-day-du-v2/`. Hai tệp mà model dùng là `manifest.review.json` và `goi-y.jsonl`. Nếu đã clone repo, chạy `git fetch origin` rồi chuyển sang `beta` và cập nhật nhánh trước khi tiếp tục.

### 2. Chạy một lệnh setup

**Windows PowerShell**

```powershell
py -3.12 -X utf8 -B tools/personalization/setup_kala.py
```

**Linux và macOS**

```sh
python3 -X utf8 -B tools/personalization/setup_kala.py
# Hoặc trên Ubuntu dùng npm script:
npm run kala:setup
```

Lệnh kiểm tra đủ **111.881 mục từ và 254.019 nghĩa** của KALA, cài dependencies trong môi trường Python riêng, tải đúng snapshot E5 rồi tải index FAISS dựng sẵn. Lệnh in năm kết quả cho truy vấn thử tiếng Việt và báo `KALA setup complete.` khi tìm kiếm thành công.

Chạy lại cùng lệnh sẽ dùng lại môi trường Python, các tệp model đã khớp SHA-256 và index tương thích. Model nằm trong `.local/models/` và index nằm trong `.local/kala-e5-index-v2`. Trên Windows, môi trường Python nằm tại `%LOCALAPPDATA%\fallen-kala\venv312` để tránh đường dẫn dài khi pip giải nén PyTorch. Trên Linux và macOS, môi trường nằm trong `.local/kala-venv`.

Dùng `--venv` khi cần chọn thư mục môi trường Python riêng. Nếu thư mục index mặc định đang chứa bản khác, dùng `--index-dir .local/kala-e5-v2-may-moi` để cài vào thư mục mới. Truyền cùng `--index-dir` khi chạy `search` sau đó.

### Dùng từng lệnh riêng

Trên Windows PowerShell, lấy đường dẫn Python từ môi trường setup rồi chạy lệnh sau. Trên Linux hoặc macOS, thay `& $KalaPython` ở đầu mỗi lệnh bằng `./.local/kala-venv/bin/python`.

```powershell
# Windows (PowerShell)
$KalaPython = Join-Path $env:LOCALAPPDATA "fallen-kala\venv312\Scripts\python.exe"
& $KalaPython -B tools/personalization/kala_retrieval.py search "ảnh hưởng của thời tiết đến du lịch" --top-k 10
```

```bash
# Ubuntu / Linux (Bash)
./.local/kala-venv/bin/python -B tools/personalization/kala_retrieval.py search "ảnh hưởng của thời tiết đến du lịch" --top-k 10
# Hoặc dùng npm script:
npm run kala:verify
npm run kala:search -- "ảnh hưởng của thời tiết đến du lịch" --top-k 10
```

Các lệnh `download`, `verify` và `download-index` cũng có thể chạy riêng. `download` lấy [Multilingual E5 Base tại commit đã ghim](https://huggingface.co/intfloat/multilingual-e5-base/tree/d13f1b27baf31030b7fd040960d60d909913633f). `download-index` kiểm tra SHA-256 của ZIP và đối chiếu metadata với từ điển đang dùng. [Tải ZIP từ GitHub Release](https://github.com/lightzgls/fallen-backend/releases/download/kala-faiss-v2/kala-e5-index-v2.zip) · [SHA-256](https://github.com/lightzgls/fallen-backend/releases/download/kala-faiss-v2/kala-e5-index-v2.zip.sha256)

Nếu tải ZIP bằng trình duyệt, hãy đối chiếu checksum rồi giải nén `index.json`, `meanings.faiss` và `senses.sqlite` vào `.local/kala-e5-index-v2`.

### Tạo lại index khi bộ từ điển thay đổi

Khi cập nhật bộ từ điển, dùng `build` với `--dataset` trỏ tới bản đã format và `--index-dir` trỏ tới thư mục mới. Ví dụ dưới đây tạo lại index từ KALA v2 trong repo.

```powershell
# Windows (PowerShell)
& $KalaPython -B tools/personalization/kala_retrieval.py build --index-dir .local/kala-e5-rebuilt
```

```bash
# Ubuntu / Linux (Bash)
./.local/kala-venv/bin/python -B tools/personalization/kala_retrieval.py build --index-dir .local/kala-e5-rebuilt
```

Lượt build KALA v2 báo `meaningCount: 254019`. Riêng vector chiếm khoảng 744 MiB. Quá trình mã hóa toàn bộ trên CPU có thể mất nhiều thời gian. Lệnh tự dùng CUDA khi PyTorch nhận GPU. Có thể hạ `--batch-size` nếu thiếu RAM.

## Từ liên quan cho màn chi tiết từ

`related.review.json` chứa đồng nghĩa và trái nghĩa (section 3) cùng họ từ (section 4) của mỗi mục từ KALA, nhóm theo từ loại. Khác với `connections.review.json`, tệp này giữ cả từ nhiều nghĩa và quan hệ một chiều vì chỉ dùng để hiển thị, không dùng để chấm điểm. Mọi từ trong tệp đều là một mục từ KALA. App Android đưa dữ liệu này vào từ điển đóng sẵn bằng `tools/build-offline.ps1`.

```powershell
py -3.12 -B tools/dictionary/kala/export_related.py --input .local/kala-source/dictionary-full.sqlite --output .local/kala-related.review.json
```
