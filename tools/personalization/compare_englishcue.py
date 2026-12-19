import argparse
import hashlib
import json
import unicodedata
from pathlib import Path
from statistics import mean

from compare_retrieval import LEVELS, MODEL_ID, MODEL_REVISION, dcg, e5_scores, keyword_scores


VI_TOPICS = {
    "Animals and pets": "Động vật và thú cưng",
    "Books and reading": "Sách và đọc sách",
    "Childhood and memories": "Tuổi thơ và ký ức",
    "Cities and hometowns": "Thành phố và quê hương",
    "Clothes and fashion": "Quần áo và thời trang",
    "Culture and traditions": "Văn hóa và truyền thống",
    "Daily routines": "Sinh hoạt hằng ngày",
    "Family": "Gia đình",
    "Food and drink": "Ăn uống",
    "Friends and friendship": "Bạn bè và tình bạn",
    "Health and the body": "Sức khỏe và cơ thể",
    "Hobbies and free time": "Sở thích và thời gian rảnh",
    "Holidays and celebrations": "Ngày lễ và lễ kỷ niệm",
    "Home and housing": "Nhà cửa và nơi ở",
    "Love and relationships": "Tình yêu và các mối quan hệ",
    "Money and banking": "Tiền bạc và ngân hàng",
    "Movies and TV": "Phim ảnh và truyền hình",
    "Music": "Âm nhạc",
    "Nature and the environment": "Thiên nhiên và môi trường",
    "News and media": "Tin tức và truyền thông",
    "School and education": "Trường học và giáo dục",
    "Shopping": "Mua sắm",
    "Social media": "Mạng xã hội",
    "Sports and exercise": "Thể thao và tập luyện",
    "Technology and the internet": "Công nghệ và Internet",
    "The future and plans": "Tương lai và kế hoạch",
    "Travel and holidays": "Du lịch và kỳ nghỉ",
    "Weather and seasons": "Thời tiết và các mùa",
    "Work and jobs": "Công việc và nghề nghiệp",
}


def source_senses(rows):
    senses = {}
    for row in rows:
        key = tuple(
            " ".join(unicodedata.normalize("NFC", row[field]).casefold().split())
            for field in ("word", "part_of_speech", "meaning")
        )
        sense = senses.setdefault(key, {"row": row, "topicLevels": {}})
        levels = sense["topicLevels"]
        level = LEVELS.index(row["level"])
        levels[row["topic"]] = min(levels.get(row["topic"], level), level)
    return [senses[key] for key in sorted(senses)]


def evaluate(scores, senses, topic, max_level, limit):
    candidates = []
    relevant_count = 0
    for index, sense in enumerate(senses):
        levels = sense["topicLevels"]
        if min(levels.values()) > max_level:
            continue
        relevant = topic in levels and levels[topic] <= max_level
        relevant_count += relevant
        candidates.append((scores[index], index, relevant))

    ranked = sorted(candidates, key=lambda item: (-item[0], item[1]))[:limit]
    grades = [int(relevant) for _, _, relevant in ranked]
    ideal = dcg([1] * min(relevant_count, limit))
    return {
        "precision": round(sum(grades) / len(ranked), 4) if ranked else None,
        "ndcg": round(dcg(grades) / ideal, 4) if ideal else None,
        "sourceRelevantCount": relevant_count,
        "entries": [
            {
                "word": senses[index]["row"]["word"],
                "partOfSpeech": senses[index]["row"]["part_of_speech"],
                "definition": senses[index]["row"]["meaning"],
                "sourceLevel": LEVELS[min(senses[index]["topicLevels"].values())],
                "sourceTopics": sorted(senses[index]["topicLevels"]),
                "relevantBySource": relevant,
            }
            for _, index, relevant in ranked
        ],
    }


def averages(scored):
    result = {}
    for metric in ("precision", "ndcg"):
        values = [item[metric] for item in scored if item[metric] is not None]
        result[metric] = round(mean(values), 4) if values else None
    return result


def main():
    parser = argparse.ArgumentParser(description="Benchmark retrieval on the EnglishCue topic catalog.")
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--model-path", type=Path)
    parser.add_argument("--method", choices=("both", "keyword", "e5"), default="both")
    parser.add_argument("--limit", type=int, default=10)
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be positive")

    source_bytes = args.source.read_bytes()
    source = json.loads(source_bytes)
    rows = [row for row in source["data"] if row["level"] in LEVELS]
    topics = sorted({row["topic"] for row in rows})
    if set(topics) - VI_TOPICS.keys():
        parser.error(f"Missing Vietnamese titles: {sorted(set(topics) - VI_TOPICS.keys())}")
    if not topics:
        parser.error("No A1–B1 rows in the source")

    senses = source_senses(rows)
    passages = [
        f"{row['word']} ({row['part_of_speech']}). {row['meaning']}. {row['example']}"
        for row in (sense["row"] for sense in senses)
    ]
    queries = [
        (topic, language, title)
        for topic in topics
        for language, title in (("vi", VI_TOPICS[topic]), ("en", topic))
    ]
    scores_by_method = {}
    if args.method in ("both", "keyword"):
        scores_by_method["keyword"] = [keyword_scores(title, passages) for _, _, title in queries]
    if args.method in ("both", "e5"):
        scores_by_method["e5"] = e5_scores([title for _, _, title in queries], passages, args.model_path)

    cases = [
        {
            "topic": topic,
            "query": title,
            "language": language,
            "maxCefr": cefr,
            "methods": {
                method: evaluate(scores[index], senses, topic, max_level, args.limit)
                for method, scores in scores_by_method.items()
            },
        }
        for index, (topic, language, title) in enumerate(queries)
        for max_level, cefr in enumerate(LEVELS)
    ]

    summary = {}
    for language in ("vi", "en"):
        summary[language] = {}
        for method in scores_by_method:
            scored = [case["methods"][method] for case in cases if case["language"] == language]
            summary[language][method] = averages(scored)

    report = {
        "source": source["source"],
        "license": source["license"],
        "attribution": source["attribution"],
        "sourceSha256": hashlib.sha256(source_bytes).hexdigest(),
        "rowCount": len(rows),
        "senseCount": len(senses),
        "topicCount": len(topics),
        "model": {"id": MODEL_ID, "revision": MODEL_REVISION} if "e5" in scores_by_method else None,
        "limit": args.limit,
        "summary": summary,
        "cases": cases,
    }
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
