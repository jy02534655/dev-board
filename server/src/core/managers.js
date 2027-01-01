// managers.js — 业务层入口：按实体拆分后的聚合层（re-export），调用方无需改动
// 存储：注册库（project 表）+ 每项目独立本地库 <project>/.dev-board/dev-board.db
// 写操作全部经过 validation；REST 与 MCP 共用本层
//
// 按实体拆分（server/src/core/managers/）：
//   common.js      共享辅助：normalizePlan/slimPlan/normalizeBug/normalizeScript/normalizeRun、
//                  列表摘要 applySummary、过期日志清理 cleanupOldLogs
//   project.js     项目注册库 CRUD
//   plan.js        计划 CRUD / 分类 / 状态统计
//   testcase.js    用例组 + 项目阶段 + 测试用例
//   bug.js         Bug CRUD / 归档 / 验证 / AI 意见
//   script.js      脚本 CRUD
//   link.js        脚本 ↔ Bug/计划 多对多关联
//   testrun.js     测试记录 + 人工/计划验证
//   execution.js   脚本执行 / 执行闭环 / 运行互斥与排队 / 读取·对比·重放·触发 / 调度
//   attachment.js  附件
//   library.js     资料库（doc / acceptance / requirement）+ 分类管理
//   approval.js    MCP 高风险写操作人工确认队列
//
// 同域模块（继续 re-export）：
//   shared.js / requirementStats.js / progressReport.js / testRunStats.js / navConfig.js

export { listProjects, getProject, createProject, updateProject, deleteProject } from './managers/project.js';
export { listPlans, getPlanCategories, getPlanStatusCounts, getPlan, createPlan, updatePlan, deletePlan } from './managers/plan.js';
export { listTestGroups, getTestGroup, createTestGroup, updateTestGroup, deleteTestGroup, listStages, getStage, createStage, updateStage, deleteStage, listTestCases, getTestCase, createTestCase, updateTestCase, deleteTestCase } from './managers/testcase.js';
export { listBugs, getBugCategories, getBugStatusCounts, getBug, createBug, updateBug, deleteBug, setBugArchived, verifyBug, setBugAiOpinion } from './managers/bug.js';
export { listScripts, getScript, createScript, updateScript, deleteScript } from './managers/script.js';
export { listLinks, createLink, deleteLink } from './managers/link.js';
export { listTestRuns, getTestRun, createManualVerification, createPlanVerification, clearTestRuns } from './managers/testrun.js';
export { clearEnvProbeCache, getEnvProbeStats, resetEnvProbeStats, collectEnvFingerprint, getNotifyFailureCount, runScript, getRunStats, reconcileRunningRuns, getExecution, getExecutionLogs, getExecutionLogChunk, getExecutionLogLines, waitExecution, compareRuns, replayRun, registerTriggerToken, resolveTriggerToken, revokeTriggerToken, triggerRun, parseSchedule, scheduleDue, startScheduleTick } from './managers/execution.js';
export { listAttachments, getAttachment, resolveProjectIdForOwner, createAttachment, deleteAttachment } from './managers/attachment.js';
export { listDocs, getDoc, getDocCategories, getCategoryGroups, renameCategory, deleteCategory, listAcceptance, expandAcceptanceTokens, getAcceptanceGaps, getAcceptance, getAcceptanceSeries, listRequirements, getRequirement, getChangeLogs, checkRequirementTestGroupIds, setRequirementTestGroups, setRequirementArchived, batchArchiveRequirements, verifyRequirement, setRequirementAiOpinion, deleteRequirement } from './managers/library.js';
export { createApproval, listApprovals, decideApproval } from './managers/approval.js';

// 同域模块原导出（保持对外契约）
export { getNavConfig, saveNavName, saveNavOrder, resetNavConfig } from './navConfig.js';
export { getRequirementSummary } from './requirementStats.js';
export { pruneTestRuns, getFlakyStats } from './testRunStats.js';
export { getProjectProgressReport, exportProgressReportMarkdown } from './progressReport.js';
