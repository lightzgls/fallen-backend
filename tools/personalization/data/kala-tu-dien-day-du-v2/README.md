# KALA Anh–Việt có chủ đề và CEFR

Bộ dữ liệu cho mô hình gồm **111.881 mục từ** và **254.019 nghĩa**. Mỗi nghĩa có ít nhất một chủ đề trong danh sách 18 chủ đề và một mức CEFR. Hai tệp dùng cùng mã từ và mã nghĩa.

| Tệp | Nội dung |
|---|---|
| [manifest.review.json](manifest.review.json) | Nội dung gốc đã chuẩn hóa, gồm từ loại, nghĩa tiếng Việt và ví dụ nếu có. |
| [goi-y.jsonl](goi-y.jsonl) | Một dòng mỗi nghĩa với các trường topicIds, cefr, topicSource, cefrSource và needsReview. |
| [bao-cao.json](bao-cao.json) | Thống kê độ phủ theo chủ đề, CEFR và cách gán. |
| [supplemental.jsonl](supplemental.jsonl) | Nội dung bổ sung và định nghĩa dài. |
| [rejected.jsonl](rejected.jsonl) | Danh sách dòng nguồn không chuyển thành thẻ, kèm lý do. |

Các nhãn đều ở trạng thái cần duyệt. E5 chỉ chạy trên mẫu trước đó. Phần còn lại dùng tham chiếu EnglishCue và các mô hình ước lượng từ vựng cục bộ.

| Trình độ | Số nghĩa |
|---|---:|
| A1 | 31,311 |
| A2 | 40,049 |
| B1 | 88,271 |
| B2 | 94,388 |

| Chủ đề | A1 | A2 | B1 | B2 |
|---|---:|---:|---:|---:|
| Ăn uống | 980 | 1,296 | 2,933 | 2,758 |
| Sinh hoạt hằng ngày | 1,579 | 1,640 | 3,121 | 2,970 |
| Du lịch | 410 | 504 | 1,068 | 1,079 |
| Cắm trại | 446 | 580 | 1,239 | 1,110 |
| Gia đình và bạn bè | 1,828 | 1,481 | 2,334 | 2,540 |
| Nhà cửa | 540 | 600 | 1,488 | 1,560 |
| Mua sắm | 1,153 | 1,066 | 2,493 | 2,465 |
| Công việc | 1,400 | 1,599 | 3,955 | 4,381 |
| Học tập | 3,392 | 4,315 | 11,416 | 12,446 |
| Sức khỏe | 5,518 | 8,131 | 20,883 | 23,420 |
| Công nghệ và Internet | 712 | 1,122 | 2,522 | 4,142 |
| Thể thao và vận động | 1,041 | 1,382 | 2,663 | 3,007 |
| Giải trí và sở thích | 2,186 | 2,395 | 4,591 | 4,558 |
| Thiên nhiên và môi trường | 1,672 | 2,321 | 4,974 | 4,589 |
| Đường sá và phương tiện | 4,974 | 6,764 | 12,907 | 11,165 |
| Tiền bạc và ngân hàng | 2,217 | 2,861 | 6,425 | 6,935 |
| Cảm xúc và tính cách | 1,957 | 2,717 | 5,980 | 7,668 |
| Văn hóa và lễ hội | 917 | 980 | 2,156 | 2,820 |

Một nghĩa có thể tính ở nhiều chủ đề. Các nhãn ước lượng từ chuỗi ký tự hoặc nhãn dự phòng có độ tin cậy thấp, đặc biệt với thuật ngữ chuyên ngành.

Metadata giấy phép trong manifest được giữ theo bản đánh giá đã xuất. Nhóm dự án đã xác nhận quyền đăng công khai bộ dữ liệu này.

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
git clone --depth 1 --branch feat/ml-01b-kala-topic-pilot https://github.com/lightzgls/fallen-backend.git
cd fallen-backend
```

Git tải sẵn bản KALA v2 trong `tools/personalization/data/kala-tu-dien-day-du-v2/`. Hai tệp mà model dùng là `manifest.review.json` và `goi-y.jsonl`. Nếu đã clone repo, chạy `git fetch origin` rồi chuyển sang `feat/ml-01b-kala-topic-pilot` và cập nhật nhánh trước khi tiếp tục.

### 2. Cài Python dependencies, tải model và kiểm tra

**Windows PowerShell**

Môi trường Python nằm dưới `%LOCALAPPDATA%` để hạn chế lỗi đường dẫn dài khi pip giải nén PyTorch. Nên clone repo vào thư mục ngắn, chẳng hạn `C:\Users\<tên-bạn>\src\fallen-backend`.

```powershell
$KalaVenv = Join-Path $env:LOCALAPPDATA "fallen-kala\venv312"
py -3.12 -m venv $KalaVenv
$KalaPython = Join-Path $KalaVenv "Scripts\python.exe"
& $KalaPython -m pip install -r tools/personalization/requirements-retrieval.txt
& $KalaPython -m pip check
& $KalaPython -B tools/personalization/kala_retrieval.py download
& $KalaPython -B tools/personalization/kala_retrieval.py verify
```

**Linux và macOS**

```sh
python3.12 -m venv .local/kala-venv
KALA_PYTHON="./.local/kala-venv/bin/python"
# Trên Linux, cài bản CPU của PyTorch trước. Bỏ qua dòng này trên macOS.
"$KALA_PYTHON" -m pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
"$KALA_PYTHON" -m pip install -r tools/personalization/requirements-retrieval.txt
"$KALA_PYTHON" -m pip check
"$KALA_PYTHON" -B tools/personalization/kala_retrieval.py download
"$KALA_PYTHON" -B tools/personalization/kala_retrieval.py verify
```

`download` lấy [Multilingual E5 Base tại commit đã ghim](https://huggingface.co/intfloat/multilingual-e5-base/tree/d13f1b27baf31030b7fd040960d60d909913633f) vào `.local/models/` và kiểm tra SHA-256 từng tệp. Có thể chạy lại nếu tải gián đoạn. Nếu đã có snapshot, truyền cùng một `--model-path` cho các lệnh.

`verify` phải báo `wordCount: 111881`, `meaningCount: 254019` và model revision `d13f1b27baf31030b7fd040960d60d909913633f`. Lệnh kiểm tra đủ tệp của bản KALA, ghép từng nghĩa với nhãn theo ID và xác minh checksum model. Có thể chạy kiểm tra này offline sau khi tải xong.

### 3. Tải index FAISS dựng sẵn và truy vấn

Index đã có đủ 254.019 nghĩa trong bản KALA v2, mỗi nghĩa có một vector 768 chiều. Ví dụ PowerShell bên dưới dùng `$KalaPython` từ bước 2. Trên Linux hoặc macOS, dùng `"$KALA_PYTHON"` ở đầu mỗi lệnh thay cho `& $KalaPython`.

```powershell
& $KalaPython -B tools/personalization/kala_retrieval.py download-index
& $KalaPython -B tools/personalization/kala_retrieval.py search "từ vựng khi gọi món ở nhà hàng" --top-k 10
```

Lệnh `download-index` đối chiếu SHA-256 của ZIP, phiên bản E5 và checksum của `manifest.review.json` cùng `goi-y.jsonl`. Khi khớp, lệnh giải nén vào `.local/kala-e5-index-v2`. Các lần `search` sau dùng lại index này và model đã tải ở bước 2. [Tải ZIP từ GitHub Release](https://github.com/lightzgls/fallen-backend/releases/download/kala-faiss-v2/kala-e5-index-v2.zip) · [SHA-256](https://github.com/lightzgls/fallen-backend/releases/download/kala-faiss-v2/kala-e5-index-v2.zip.sha256)

Nếu tải ZIP bằng trình duyệt, hãy đối chiếu checksum rồi giải nén `index.json`, `meanings.faiss` và `senses.sqlite` vào `.local/kala-e5-index-v2`. Nếu thư mục này đang chứa một index khác, có thể tải vào thư mục mới bằng `--index-dir` rồi truyền cùng đường dẫn đó khi chạy `search`.

### Tạo lại index khi bộ từ điển thay đổi

Khi cập nhật bộ từ điển, dùng `build` với `--dataset` trỏ tới bản đã format và `--index-dir` trỏ tới thư mục mới. Ví dụ dưới đây tạo lại index từ KALA v2 trong repo.

```powershell
& $KalaPython -B tools/personalization/kala_retrieval.py build --index-dir .local/kala-e5-rebuilt
```

Lượt build KALA v2 báo `meaningCount: 254019`. Riêng vector chiếm khoảng 744 MiB. Quá trình mã hóa toàn bộ trên CPU có thể mất nhiều thời gian. Lệnh tự dùng CUDA khi PyTorch nhận GPU. Có thể hạ `--batch-size` nếu thiếu RAM.
