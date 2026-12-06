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

## Tạo index FAISS và truy vấn bằng E5

Chạy từ thư mục gốc của repo bằng Python 3.12.

```powershell
python -m pip install -r tools/personalization/requirements-retrieval.txt
python -B tools/personalization/kala_retrieval.py download
python -B tools/personalization/kala_retrieval.py build
python -B tools/personalization/kala_retrieval.py search "từ vựng khi gọi món ở nhà hàng" --top-k 10
```

Lệnh `download` tải khoảng 1,1 GB từ snapshot [Multilingual E5 Base đã ghim](https://huggingface.co/intfloat/multilingual-e5-base/tree/d13f1b27baf31030b7fd040960d60d909913633f) và kiểm tra SHA-256 của từng tệp. Nếu đã có đúng snapshot, truyền cùng một `--model-path` cho cả ba lệnh để dùng lại. Sau khi có model, `build` và `search` chạy offline.

Lệnh `build` ghép `manifest.review.json` với `goi-y.jsonl` theo `wordId` và `meaningId`. Mặc định nó tạo một vector 768 chiều cho mỗi nghĩa. Thư mục `.local/kala-e5-index-v2` chứa index FAISS, SQLite ánh xạ kết quả về nghĩa từ và metadata ghi phiên bản model cùng SHA-256 của dữ liệu đầu vào. Index toàn bộ có khoảng 744 MiB vector. Chuẩn bị thêm chỗ đĩa và RAM cho model và SQLite. Lệnh tự dùng CUDA khi PyTorch nhận GPU. Có thể chỉ định `--device cpu` hoặc điều chỉnh `--batch-size`.

Để chạy thử nhanh, tạo một index riêng bằng `build --limit 64 --index-dir .local/kala-e5-smoke` rồi truyền cùng `--index-dir` cho `search`. Lệnh trả JSON gồm điểm tương đồng, mã từ, mã nghĩa, nội dung và nhãn đang chờ duyệt. Có thể dùng `--output ket-qua.json` để ghi kết quả UTF-8.
