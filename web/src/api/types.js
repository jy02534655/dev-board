/**
 * dev-board 前端 API 类型定义（JSDoc）
 *
 * 仅用于编辑器智能提示与接口契约说明，不参与运行时；api/*.js 的 @returns 通过
 * `import('./types.js').Xxx` 引用这里的类型。
 */

/**
 * 统一响应包装（后端 { success, data, total?, errors? }）。
 * @template T
 * @typedef {Object} ApiResult
 * @property {boolean} success
 * @property {T} data
 * @property {Array<{field: string, message: string}>} [errors]
 */

/**
 * 分页列表响应（ajaxBackRaw 原样返回后端结构）。
 * @template T
 * @typedef {Object} PageResult
 * @property {boolean} success
 * @property {T[]} data
 * @property {number} total
 * @property {number} [page]
 * @property {number} [limit]
 * @property {number} [total_pages]
 * @property {boolean} [has_more]
 */

/**
 * 项目登记信息。
 * @typedef {Object} Project
 * @property {string} id
 * @property {string} name
 * @property {string} path
 * @property {string} [created_at]
 * @property {number} [planCount]
 * @property {number} [bugCount]
 * @property {number} [scriptCount]
 */

/**
 * 计划动态配置 config 字段的结构（后端可能以 JSON 字符串返回）。
 * @typedef {Object} PlanConfig
 * @property {string} [summary] 概述
 * @property {string} [acceptance] 验收标准
 * @property {Array<{text?: string, done?: boolean}>} [checklist] 进度记录
 * @property {TestCase[]} [test_cases] 测试用例
 * @property {string[]} [linked_bugs] 关联 Bug 编号
 * @property {Array<{name: string, type: 'text'|'number'|'boolean', value: *}>} [fields] 自定义字段
 * @property {string} [source_dir] 来源目录
 * @property {{tables?: Array<{headers: string[], rows: Array<Array<string>>}>, note?: string, raw?: string}} [configs] 配置表格
 * @property {Record<string, string>} [docs] 关联文档
 */

/**
 * 测试用例。
 * @typedef {Object} TestCase
 * @property {string} [id]
 * @property {string} [title]
 * @property {string} [steps]
 * @property {string} [expected]
 */

/**
 * 计划。
 * @typedef {Object} Plan
 * @property {string} id
 * @property {string} project_id
 * @property {string} title
 * @property {string} [category]
 * @property {string} [priority]
 * @property {'planning'|'in_progress'|'done'|'archived'} status
 * @property {string[]} [requirement_ids]
 * @property {PlanConfig|string} [config]
 * @property {string} [created_at]
 * @property {string} [updated_at]
 */

/**
 * Bug。
 * @typedef {Object} Bug
 * @property {string} id
 * @property {string} project_id
 * @property {string} [plan_id]
 * @property {string} title
 * @property {string} [type]
 * @property {string} [description]
 * @property {string} [steps]
 * @property {string} [actual]
 * @property {string} [expected]
 * @property {string} [code_location]
 * @property {string} [source]
 * @property {'critical'|'high'|'normal'|'low'} [severity]
 * @property {'open'|'in_progress'|'fixed'|'verified'|'closed'|'transferred'|'wont_fix'|'duplicate'} status
 * @property {boolean} [focus]
 * @property {boolean} [archived]
 * @property {Object} [fix_info]
 * @property {string} [created_at]
 * @property {string} [updated_at]
 */

/**
 * 测试脚本。
 * @typedef {Object} Script
 * @property {string} id
 * @property {string} project_id
 * @property {string} name
 * @property {'unit'|'e2e'|'human-sim'|'audit'|'resident'|'integration'|'other'} type
 * @property {string} command
 * @property {string} [description]
 * @property {Object} [params]
 * @property {number} [timeout]
 * @property {'none'|'confirm'} [gate]
 * @property {string[]} [tags]
 */

/**
 * 测试记录。
 * @typedef {Object} TestRun
 * @property {string} id
 * @property {string} project_id
 * @property {string} [script_id]
 * @property {string} [bug_id]
 * @property {string} [plan_id]
 * @property {'script'|'manual'} [kind]
 * @property {'running'|'queued'|'retrying'|'passed'|'failed'|'skipped'} status
 * @property {number|null} [exit_code]
 * @property {string} [output]
 * @property {string} [started_at]
 * @property {string} [finished_at]
 */

/**
 * 需求台账条目。
 * @typedef {Object} Requirement
 * @property {string} key
 * @property {string} id
 * @property {string} project_id
 * @property {'requirement'|'pending'|'decision'|'anomaly'} [kind]
 * @property {string} title
 * @property {string} [status]
 * @property {string} [basis]
 * @property {string} [impl_status]
 * @property {string} [derived_status]
 * @property {string} [related]
 */

/**
 * 验收清单条目。
 * @typedef {Object} Acceptance
 * @property {string} key
 * @property {string} [id]
 * @property {string} project_id
 * @property {string} title
 * @property {string} [content]
 * @property {string} [status]
 */

/**
 * 资料库文档。
 * @typedef {Object} Doc
 * @property {string} id
 * @property {string} project_id
 * @property {string} title
 * @property {string} path
 * @property {string} [category]
 * @property {string} [content]
 */

/**
 * 脚本关联。
 * @typedef {Object} Link
 * @property {string} id
 * @property {string} project_id
 * @property {string} script_id
 * @property {'bug'|'plan'} source_type
 * @property {string} source_id
 */

/**
 * 附件。
 * @typedef {Object} Attachment
 * @property {string} id
 * @property {string} project_id
 * @property {string} owner_type
 * @property {string} owner_id
 * @property {string} filename
 * @property {string} path
 * @property {number} size
 * @property {string} [created_at]
 */

/**
 * 测试用例组。
 * @typedef {Object} TestGroup
 * @property {string} id
 * @property {string} project_id
 * @property {string} name
 * @property {string} [description]
 */

/**
 * 测试用例（挂在用例组下）。
 * @typedef {Object} TestCaseItem
 * @property {string} id
 * @property {string} project_id
 * @property {string} [group_id]
 * @property {string} title
 * @property {string} [detail]
 * @property {string} [module]
 */

/**
 * 阶段（进度报表分类）。
 * @typedef {Object} Stage
 * @property {string} id
 * @property {string} project_id
 * @property {string} name
 * @property {string} [ref]
 * @property {string} [status]
 */

/**
 * 代理配置。
 * @typedef {Object} ProxyConfig
 * @property {string} id
 * @property {string} alias
 * @property {'http'|'socks5'|string} type
 * @property {string} host
 * @property {number} port
 * @property {boolean} [is_default]
 */

/**
 * 保存的筛选视图。
 * @typedef {Object} SavedView
 * @property {string} id
 * @property {string} project_id
 * @property {string} page
 * @property {string} name
 * @property {Object} [payload]
 */

/**
 * 人工确认队列条目。
 * @typedef {Object} Approval
 * @property {string} id
 * @property {string} project_id
 * @property {string} entity
 * @property {string} action
 * @property {string} target_id
 * @property {string} status
 */

/**
 * 字段级变更记录。
 * @typedef {Object} ChangeLog
 * @property {string} [id]
 * @property {string} entity
 * @property {string} entity_key
 * @property {string} action
 * @property {Array<{field: string, old: *, new: *}>} changes
 * @property {string} [created_at]
 */

/**
 * 关系图数据。
 * @typedef {Object} RelationGraph
 * @property {Array<{id: string, kind: string, title?: string, status?: string}>} nodes
 * @property {Array<{from: string, to: string, kind: string}>} edges
 */

/**
 * 状态计数（状态 -> 数量）。
 * @typedef {Object<string, number>} StatusCounts
 */

/**
 * 分类分组。
 * @typedef {{entity: string, items: Array<{name: string, count?: number}>}} CategoryGroup
 */

/**
 * 约束托管状态。
 * @typedef {Object} ConstraintsStatus
 * @property {string} [latest_version]
 * @property {number} [total_projects]
 * @property {Array<{project_id: string, project_name?: string, status: string, version?: string}>} [projects]
 * @property {Object} [source]
 */

/**
 * 需求台账汇总。
 * @typedef {Object} RequirementSummary
 * @property {Object} [derived]
 * @property {Object} [gap]
 * @property {number} [total]
 */

/**
 * 同步 Provider 能力描述。
 * @typedef {Object} SyncProvider
 * @property {string} name
 * @property {Record<string, boolean>} [capabilities]
 */

/**
 * 同步状态。
 * @typedef {Object} SyncState
 * @property {string} [provider]
 * @property {string} [last_status]
 * @property {string} [last_sync_at]
 * @property {Object|string} [config]
 */

/**
 * 同步日志条目。
 * @typedef {Object} SyncLogItem
 * @property {string} [id]
 * @property {string} [status]
 * @property {string} [started_at]
 * @property {string} [finished_at]
 * @property {string} [message]
 */

export {};
