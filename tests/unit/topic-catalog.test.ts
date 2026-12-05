import { expect, it } from "vitest";
import { legacyLearningTopics } from "../../functions/src/services/learning/topic-recommendations.js";

it("loads bundled topic descriptions and packaged images through the catalog schema", () => {
  expect(legacyLearningTopics).toMatchObject([
    {
      id: "food",
      description: "Gọi món, hỏi giá và thanh toán",
      image: "topic-food.jpg",
    },
    {
      id: "daily",
      description: "Thói quen và việc nhà",
      image: "topic-daily.jpg",
    },
    {
      id: "travel",
      description: "Mua vé và tìm đường",
      image: "topic-travel.jpg",
    },
    {
      id: "camping",
      description: "Chuẩn bị đồ và dựng lều",
      image: "topic-camping.jpg",
    },
  ]);
});
