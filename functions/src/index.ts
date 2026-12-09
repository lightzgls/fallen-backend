export {
  getPublicDeckSource,
  getPublicImageAsset,
  importGuestProgress,
} from "./routes/guest.js";
/** Firebase discovers only public endpoints and jobs re-exported here. */
export {
  ensureProfile,
  getProfile,
  saveProfile,
  getAccess,
  getAccountState,
  getDeletionInfo,
  beginAvatarUpload,
  finalizeAvatar,
} from "./routes/profile.js";
export { requestDeletion, getDeletionStatus } from "./routes/deletion.js";
export {
  findWords,
  getWord,
  getWordVersion,
  findConnections,
  getPublishedDecks,
  getOfflineDictionary,
} from "./routes/dictionary.js";
export {
  saveWord,
  removeWord,
  getSavedWords,
  getSavedWordCount,
  syncVocabulary,
  getDueWords,
  getStudySource,
  getStudyPlace,
  getRatingContext,
  startStudy,
  startReview,
  saveRating,
  endStudy,
  getStats,
  getDashboard,
  getLearningDays,
  getHeatmap,
  getDayActivity,
  getChart,
  getRecentSets,
} from "./routes/learning.js";
export {
  getLearningTopics,
  getLearningTopicRecommendations,
  getTopicCollection,
  getOfflineTopicPack,
  syncOfflineTopic,
  recordTopicStudy,
} from "./routes/topic-recommendations.js";
export {
  getEnglishLevelAssessment,
  estimateEnglishLevel,
  saveEnglishLevel,
} from "./routes/english-level.js";
export {
  startGame,
  createRound,
  saveRound,
  endGame,
  getEligibleGameSource,
} from "./routes/game.js";
export {
  getEligibleSurvivalSource,
  startSurvival,
  continueSurvival,
  getSurvival,
  getLatestSurvival,
  answerSurvival,
  stopSurvival,
  useSurvivalLeaf,
} from "./routes/survival.js";
export {
  startSurvivalV4,
  getSurvivalV4,
  getSurvivalV4Summary,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Upgrade,
  rerollSurvivalV4Draft,
  chooseSurvivalV4Rest,
  chooseSurvivalV4Action,
  answerSurvivalV4,
  fallbackSurvivalV4Listening,
} from "./routes/survival-v4.js";
export {
  createDeck,
  openDraft,
  getDraft,
  saveDraft,
  publishSet,
  listDecks,
  setDeckActive,
  previewImport,
  applyImport,
  resolveImportRow,
  getImport,
  listImports,
  beginContentUpload,
  finalizeContentUpload,
  getImageAsset,
  getSpeech,
  saveSpeech,
  listTopics,
  getTopic,
  saveTopic,
  getLimit,
  saveLimit,
} from "./routes/content.js";
export {
  submitReport,
  getReportContext,
  getMyReports,
  getMyReport,
  listReports,
  getReport,
  updateReportStatus,
  closeReport,
} from "./routes/reports.js";
export {
  getChatWords,
  getTopics,
  startChat,
  sendMessage,
  acknowledgeTurn,
  endChat,
  getChatHistory,
  getChatSummary,
} from "./routes/chat.js";
export { getCommandStatus } from "./routes/commands.js";
export {
  backgroundWorker,
  dispatchDeletion,
  dispatchGame,
  dispatchImport,
  dispatchPublication,
  avatarGarbageCollection,
} from "./handlers/jobs.js";

export {
  getAdminAssessment,
  saveAdminAssessment,
  discardAdminAssessment,
  publishAdminAssessment,
} from "./routes/assessment-admin.js";
export {
  getDictionaryEdit,
  listDictionaryEdits,
  saveDictionaryEdit,
} from "./routes/dictionary-admin.js";
