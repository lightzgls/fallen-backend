import type {
  AnswerOptionId,
  EnglishLevel,
} from "../contracts/learning/english-level.js";

interface Question {
  id: string;
  cefrLevel: EnglishLevel["cefrLevel"];
  context: string;
  target: string;
  options: Record<AnswerOptionId, string>;
  correct: AnswerOptionId;
}

export const legacyAssessmentVersion = "en-vocab-v1";
export const assessmentVersion = "en-vocab-v2";

// v1 and v2 use the same questions and answer key. Only their scoring differs.
// Pilot CEFR bands refer to the target sense in context.
export const questions: readonly Question[] = [
  {
    id: "milk-drink",
    cefrLevel: "A1",
    context: "Mai puts cold milk in her coffee.",
    target: "milk",
    options: {
      a: "đường",
      b: "sữa",
      c: "muối",
      d: "nước chanh",
    },
    correct: "b",
  },
  {
    id: "ticket-travel",
    cefrLevel: "A1",
    context: "You need a ticket to take this train.",
    target: "ticket",
    options: {
      a: "bản đồ",
      b: "chìa khóa",
      c: "túi xách",
      d: "vé",
    },
    correct: "d",
  },
  {
    id: "breakfast-meal",
    cefrLevel: "A1",
    context: "I eat breakfast before I leave for school in the morning.",
    target: "breakfast",
    options: {
      a: "bữa sáng",
      b: "bữa trưa",
      c: "bữa tối",
      d: "món tráng miệng",
    },
    correct: "a",
  },
  {
    id: "map-navigation",
    cefrLevel: "A1",
    context: "Can you show me our hotel on the map?",
    target: "map",
    options: {
      a: "hộ chiếu",
      b: "tờ hóa đơn",
      c: "bản đồ",
      d: "thực đơn",
    },
    correct: "c",
  },
  {
    id: "luggage-travel",
    cefrLevel: "A2",
    context: "We left our luggage at the hotel and went out for lunch.",
    target: "luggage",
    options: {
      a: "lịch trình",
      b: "đồ ăn mang đi",
      c: "hành lý",
      d: "tiền lẻ",
    },
    correct: "c",
  },
  {
    id: "laundry-clothes",
    cefrLevel: "A2",
    context: "I do the laundry every Sunday afternoon.",
    target: "do the laundry",
    options: {
      a: "giặt quần áo",
      b: "rửa bát",
      c: "dọn phòng",
      d: "đi mua đồ",
    },
    correct: "a",
  },
  {
    id: "spicy-taste",
    cefrLevel: "A2",
    context: "I tried the soup, but it was too spicy for me.",
    target: "spicy",
    options: {
      a: "nguội",
      b: "chua",
      c: "nhạt",
      d: "cay",
    },
    correct: "d",
  },
  {
    id: "timetable-classes",
    cefrLevel: "A2",
    context: "Check the timetable to see when the English class starts.",
    target: "timetable",
    options: {
      a: "danh sách học sinh",
      b: "thời khóa biểu",
      c: "bảng điểm",
      d: "giấy xin phép nghỉ học",
    },
    correct: "b",
  },
  {
    id: "deadline-school",
    cefrLevel: "B1",
    context: "We need to finish the project by Monday's deadline.",
    target: "deadline",
    options: {
      a: "đề bài",
      b: "lịch họp",
      c: "hạn chót",
      d: "điểm số",
    },
    correct: "c",
  },
  {
    id: "portion-food",
    cefrLevel: "B1",
    context: "I ordered a smaller portion of rice this time.",
    target: "portion",
    options: {
      a: "dụng cụ nấu ăn",
      b: "khẩu phần",
      c: "món ăn kèm",
      d: "gia vị",
    },
    correct: "b",
  },
  {
    id: "destination-travel",
    cefrLevel: "B1",
    context: "We changed trains in Hue, but our final destination was Da Nang.",
    target: "destination",
    options: {
      a: "nơi khởi hành",
      b: "điểm đổi tàu",
      c: "giờ khởi hành",
      d: "điểm đến",
    },
    correct: "d",
  },
  {
    id: "commute-daily",
    cefrLevel: "B1",
    context: "My commute takes about forty minutes by bus.",
    target: "commute",
    options: {
      a: "việc đi lại giữa nhà và nơi làm việc",
      b: "chuyến du lịch cuối tuần",
      c: "việc đi mua đồ",
      d: "chuyến công tác",
    },
    correct: "a",
  },
];
