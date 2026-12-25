/**
 * 约束管理相关 API（约束管理模块，需求 REQ-CONSMGR-001）
 */
import { ajaxBack, ajaxPostBack } from '@/utils/request';

/** 约束托管块状态总览（权威版本 + 各项目 AGENTS.md 托管块对照，只读） */
export function getConstraintsStatus() {
  return ajaxBack('/projects/constraints-status');
}

/** 把最新通用约束同步到已登记项目（projectIds 缺省 = 全部适用项目；dryRun 只预览不写入） */
export function syncProjectConstraints({ projectIds = null, dryRun = false } = {}) {
  return ajaxPostBack('/projects/sync-constraints', { project_ids: projectIds, dry_run: dryRun });
}
