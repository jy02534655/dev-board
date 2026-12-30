// validation.js — 单一校验层（MCP 与 REST 共用），字段级报错
// 所有写操作必须经过这里，不允许绕过。
// 枚举与 docs/规范/DATA_SPEC.md、core/schemas.js、前端下拉保持一致。

import { checkNotifyUrlSync } from './netGuard.js';

export const PLAN_STATUSES = ['planning', 'in_progress', 'done', 'archived'];
export const PLAN_PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const BUG_SEVERITIES = ['critical', 'high', 'normal', 'low'];
export const BUG_STATUSES = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];
export const SCRIPT_TYPES = ['unit', 'e2e', 'human-sim', 'audit', 'resident', 'integration', 'other'];
// 脚本执行门控：none=默认无额外确认（沿用现有 confirm=true / 前端确认框）；confirm=高风险，REST 与 MCP 均需显式确认+复核理由
export const SCRIPT_GATES = ['none', 'confirm'];
export const LINK_SOURCE_TYPES = ['bug', 'plan'];
export const LINK_RELATIONS = ['regression', 'verify', 'feature', 'other'];
export const ATTACHMENT_OWNER_TYPES = ['bug', 'plan', 'script'];
export const DOC_CATEGORIES = ['需求规格', '规范', '决策', '设计', '资产目录', '计划索引', '评审报告', '测试报告', 'Bug 记录'];
export const REQUIREMENT_KINDS = ['requirement', 'pending', 'decision', 'anomaly'];
export const TEST_RUN_KINDS = ['script', 'manual'];
export const MANUAL_RESULTS = ['passed', 'failed'];
// 脚本执行冲突处理：skip=已有同一脚本在跑就跳过（门禁互斥默认），wait=排队等待
export const RUN_MODES = ['skip', 'wait'];

// 每个实体允许的字段（含 meta 字段）；未列出的字段会被拒绝，和 JSON Schema 的 additionalProperties:false 对齐
const META_FIELDS = ['id', 'client_request_id'];
const PROJECT_FIELDS = ['name', 'path', ...META_FIELDS];
const PLAN_FIELDS = ['project_id', 'title', 'category', 'priority', 'status', 'stage_id', 'requirement_ids', 'config', ...META_FIELDS];
const BUG_FIELDS = [
  'project_id', 'plan_id', 'title', 'type', 'description', 'steps', 'actual', 'expected',
  'code_location', 'source', 'related_bugs', 'fix_info', 'env', 'severity', 'status',
  'focus', 'focus_reason', 'raw_md', ...META_FIELDS,
];
const SCRIPT_FIELDS = ['project_id', 'name', 'type', 'command', 'description', 'params', 'timeout', 'gate', 'secret_params', 'tags', 'schedule', 'retry_policy', 'notify', 'params_schema', 'profiles', ...META_FIELDS];
const LINK_FIELDS = ['project_id', 'source_type', 'source_id', 'script_id', 'relation_type', ...META_FIELDS];
const DOC_FIELDS = ['project_id', 'title', 'category', 'path', 'content', ...META_FIELDS];
const ACCEPTANCE_FIELDS = ['project_id', 'id', 'section', 'must', 'forbid', 'method', 'status', 'allow_duplicate_key', ...META_FIELDS];
const REQUIREMENT_FIELDS = [
  'project_id', 'id', 'kind', 'section', 'category', 'title', 'type', 'status', 'basis',
  'impl_status', 'acceptance_raw', 'related', 'extra', 'test_group_ids', 'allow_duplicate_key', ...META_FIELDS,
];
// 需求 ↔ 用例组绑定的专用写入点白名单（PUT /api/requirements/:key/test-groups）
const REQUIREMENT_TEST_GROUP_FIELDS = ['project_id', 'test_group_ids'];
const TEST_GROUP_FIELDS = ['project_id', 'name', 'description', ...META_FIELDS];
const TEST_CASE_FIELDS = ['project_id', 'group_id', 'title', 'detail', 'module', ...META_FIELDS];
const STAGE_FIELDS = ['project_id', 'name', 'description', 'sort', ...META_FIELDS];
// 菜单配置（全局，不按项目隔离）：名称覆盖 + 排序
const NAV_NAME_FIELDS = ['key', 'name'];
const NAV_ORDER_FIELDS = ['order'];

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function isString(v) {
  return typeof v === 'string';
}
function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isValidId(v) {
  return isNonEmptyString(v) && v.length <= 128;
}

function checkUnknown(body, allowed) {
  const errors = [];
  for (const key of Object.keys(body || {})) {
    if (!allowed.includes(key)) {
      errors.push({ field: key, message: `${key} 不是允许的字段（允许：${allowed.join(' / ')}）` });
    }
  }
  return errors;
}

// 通用结构校验：required 缺失、类型错误、枚举非法、长度超限；partial=true 时缺失字段跳过（但显式传空仍报错）
function checkShape(body, spec, partial = false) {
  const errors = [];
  for (const [field, rule] of Object.entries(spec)) {
    const value = body[field];
    if (value === undefined || value === null) {
      if (!partial && rule.required) errors.push({ field, message: `${field} 为必填项` });
      continue;
    }
    if (rule.required && isString(value) && value.trim() === '') {
      errors.push({ field, message: `${field} 不能为空` });
      continue;
    }
    if (rule.type === 'string' && !isString(value)) {
      errors.push({ field, message: `${field} 必须为字符串` });
    } else if (rule.type === 'integer' && !Number.isInteger(value)) {
      errors.push({ field, message: `${field} 必须为整数` });
    } else if (rule.type === 'object' && !isObject(value)) {
      errors.push({ field, message: `${field} 必须为对象` });
    } else if (rule.type === 'array' && !Array.isArray(value)) {
      errors.push({ field, message: `${field} 必须为数组` });
    }
    if (rule.enum && !rule.enum.includes(value)) {
      errors.push({ field, message: `${field} 取值非法，允许：${rule.enum.join(' / ')}` });
    }
    if (rule.maxLength && isString(value) && value.length > rule.maxLength) {
      errors.push({ field, message: `${field} 长度不能超过 ${rule.maxLength}` });
    }
  }
  return errors;
}

function checkStringArray(value, field, errors) {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) {
    errors.push({ field, message: `${field} 必须为字符串数组` });
    return;
  }
  if (value.some((v) => typeof v !== 'string')) {
    errors.push({ field, message: `${field} 必须为字符串数组` });
  }
}

// 编码损坏检测：写入方若把中文按 ASCII / 单字节编码输出（Python encode('ascii','replace')、
// 非 UTF-8 控制台、PowerShell 5.1 Invoke-RestMethod 默认不按 UTF-8 发 body），
// 不可编码的字符会被逐个替换成 '?'。这种损坏不可逆（问号不携带原字符），必须在入库前拦住。
// 判定：文本不短、问号占比高、且整段一个汉字都没有；正常中文/中英混排不会命中。
const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
export function looksEncodingDamaged(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (text.length < 6) return false;
  if (CJK_CHAR_RE.test(text)) return false;
  // 中文被逐个替换时会出现长串连续问号（如 "??NPC??????"）；正常英文文本极少有连续 3 个问号
  if (/\?{3,}/.test(text)) return true;
  const marks = (text.match(/\?/g) || []).length;
  return marks >= 4 && marks / text.length >= 0.5;
}
function checkEncodingDamage(body, fields, errors) {
  for (const field of fields) {
    if (looksEncodingDamaged(body[field])) {
      errors.push({
        field,
        message: `${field} 疑似编码损坏：中文被替换成了 "?"。写入方没有按 UTF-8 提交（常见于非 UTF-8 控制台、PowerShell 5.1 不带 charset=utf-8），请改用 UTF-8 后重试`,
      });
    }
  }
}

function checkPlanConfig(config, errors) {
  if (config === undefined || config === null) return;
  if (!isObject(config)) return; // 类型错误由 checkShape 报
  if (config.summary !== undefined && !isString(config.summary)) {
    errors.push({ field: 'config.summary', message: 'config.summary 必须为字符串' });
  }
  if (config.acceptance !== undefined && !isString(config.acceptance)) {
    errors.push({ field: 'config.acceptance', message: 'config.acceptance 必须为字符串' });
  }
  checkStringArray(config.linked_bugs, 'config.linked_bugs', errors);
  if (config.checklist !== undefined && !Array.isArray(config.checklist)) {
    errors.push({ field: 'config.checklist', message: 'config.checklist 必须为数组' });
  }
  if (config.test_cases !== undefined && !Array.isArray(config.test_cases)) {
    errors.push({ field: 'config.test_cases', message: 'config.test_cases 必须为数组' });
  }
  if (config.fields !== undefined) {
    if (!Array.isArray(config.fields)) {
      errors.push({ field: 'config.fields', message: 'config.fields 必须为数组' });
    } else {
      config.fields.forEach((f, i) => {
        if (!isObject(f)) {
          errors.push({ field: `config.fields[${i}]`, message: '自定义字段必须为对象' });
          return;
        }
        if (!isNonEmptyString(f.name)) errors.push({ field: `config.fields[${i}].name`, message: '字段名必填' });
        if (!['text', 'number', 'boolean'].includes(f.type)) {
          errors.push({ field: `config.fields[${i}].type`, message: '字段类型允许：text / number / boolean' });
        }
      });
    }
  }
}

export function validateProject(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, PROJECT_FIELDS)];
  errors.push(...checkShape(body, {
    name: { required: true, type: 'string', maxLength: 128 },
    path: { required: true, type: 'string', maxLength: 512 },
  }, partial));
  return errors;
}

export function validatePlan(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, PLAN_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    title: { required: true, type: 'string', maxLength: 256 },
    category: { type: 'string', maxLength: 64 },
    priority: { type: 'string', enum: ['', ...PLAN_PRIORITIES] },
    status: { type: 'string', enum: PLAN_STATUSES },
    stage_id: { type: 'string' },
    requirement_ids: { type: 'array' },
    config: { type: 'object' },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkPlanConfig(body.config, errors);
  checkStringArray(body.requirement_ids, 'requirement_ids', errors);
  checkEncodingDamage(body, ['title'], errors);
  return errors;
}

export function validateBug(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, BUG_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    plan_id: { type: 'string' },
    title: { required: true, type: 'string', maxLength: 256 },
    type: { type: 'string', maxLength: 32 },
    description: { type: 'string', maxLength: 20000 },
    steps: { type: 'string', maxLength: 10000 },
    actual: { type: 'string', maxLength: 10000 },
    expected: { type: 'string', maxLength: 10000 },
    code_location: { type: 'string', maxLength: 2000 },
    source: { type: 'string', maxLength: 500 },
    fix_info: { type: 'object' },
    env: { type: 'string', maxLength: 500 },
    severity: { type: 'string', enum: BUG_SEVERITIES },
    status: { type: 'string', enum: BUG_STATUSES },
    focus_reason: { type: 'string', maxLength: 500 },
    raw_md: { type: 'string', maxLength: 60000 },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkStringArray(body.related_bugs, 'related_bugs', errors);
  checkEncodingDamage(body, ['title', 'description', 'steps', 'actual', 'expected', 'source', 'env', 'raw_md'], errors);
  if (body.focus !== undefined && body.focus !== null && ![true, false, 0, 1].includes(body.focus)) {
    errors.push({ field: 'focus', message: 'focus 必须为布尔值' });
  }
  // 转需求必须有目标计划
  if (!partial && body.status === 'transferred' && !isNonEmptyString(body.plan_id)) {
    errors.push({ field: 'plan_id', message: 'status 为 transferred 时 plan_id 必填' });
  }
  if (partial && body.status === 'transferred' && body.plan_id === undefined) {
    // 仅当显式把状态改为 transferred 且未带 plan_id 时提示（由 managers 结合库内已有 plan_id 再判）
  }
  return errors;
}

// 5 字段 cron 校验（供 validateScript 与 managers 调度解析共用）
function cronFieldValid(field, min, max) {
  if (!isString(field) || !field.trim()) return false;
  for (const part of field.split(',')) {
    if (!/^(\*|\d+|\d+-\d+)(\/\d+)?$/.test(part)) return false;
    const [rangePart, stepPart] = part.split('/');
    if (stepPart !== undefined) {
      const step = Number(stepPart);
      if (!Number.isInteger(step) || step < 1 || step > max - min + 1) return false;
    }
    if (rangePart === '*') continue;
    if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) return false;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n) || n < min || n > max) return false;
    }
  }
  return true;
}
export function isValidCronExpr(expr) {
  const fields = String(expr || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  return fields.every((f, i) => cronFieldValid(f, ranges[i][0], ranges[i][1]));
}

export function validateScript(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, SCRIPT_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    name: { required: true, type: 'string', maxLength: 128 },
    type: { required: true, type: 'string', enum: SCRIPT_TYPES },
    command: { required: true, type: 'string', maxLength: 1024 },
    description: { type: 'string', maxLength: 8000 },
    params: { type: 'object' },
    timeout: { type: 'integer' },
    gate: { type: 'string', enum: SCRIPT_GATES },
    tags: { type: 'array' },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (body.timeout !== undefined && body.timeout !== null && (body.timeout < 1 || body.timeout > 7200)) {
    errors.push({ field: 'timeout', message: 'timeout 取值范围 1-7200 秒' });
  }
  if (body.tags && Array.isArray(body.tags)) {
    for (const tag of body.tags) {
      if (typeof tag !== 'string' || !SCRIPT_TYPES.includes(tag)) {
        errors.push({ field: 'tags', message: `标签 "${tag}" 不在允许列表中，允许值：${SCRIPT_TYPES.join(', ')}` });
      }
    }
  }
  if (body.params && isObject(body.params)) {
    for (const [k, v] of Object.entries(body.params)) {
      if (!/^[A-Za-z0-9_.-]+$/.test(k)) {
        errors.push({ field: `params.${k}`, message: '参数名只允许字母、数字、下划线、点、短横线' });
      }
      if (!['string', 'number', 'boolean'].includes(typeof v)) {
        errors.push({ field: `params.${k}`, message: '参数值只允许字符串/数字/布尔' });
      }
    }
  }
  checkStringArray(body.secret_params, 'secret_params', errors);
  if (Array.isArray(body.secret_params)) {
    body.secret_params.forEach((k, i) => {
      if (!/^[A-Za-z0-9_.-]+$/.test(k)) {
        errors.push({ field: `secret_params[${i}]`, message: '敏感参数名只允许字母、数字、下划线、点、短横线' });
      }
    });
  }
  if (body.schedule !== undefined && body.schedule !== null) {
    let sched = body.schedule;
    let ok = true;
    if (isString(sched)) {
      if (sched.trim()) {
        try { sched = JSON.parse(sched); } catch { ok = false; errors.push({ field: 'schedule', message: 'schedule 不是合法的 JSON 配置' }); }
      } else sched = null;
    }
    if (ok && sched !== null && sched !== undefined) {
      if (!isObject(sched)) errors.push({ field: 'schedule', message: 'schedule 必须为 JSON 对象' });
      else if (sched.kind === 'every') {
        if (!Number.isInteger(sched.minutes) || sched.minutes < 1 || sched.minutes > 1440) errors.push({ field: 'schedule.minutes', message: 'every 调度的 minutes 必须为 1-1440 的整数' });
      } else if (sched.kind === 'daily') {
        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(sched.at || ''))) errors.push({ field: 'schedule.at', message: 'daily 调度的 at 必须为 HH:mm（00:00-23:59）' });
      } else if (sched.kind === 'cron') {
        if (!isValidCronExpr(sched.expr)) errors.push({ field: 'schedule.expr', message: 'cron 表达式需为 5 字段：分 时 日 月 周（支持 * n a-b /step）' });
      } else {
        errors.push({ field: 'schedule.kind', message: 'schedule.kind 只支持 every / daily / cron' });
      }
    }
  }
  if (body.retry_policy !== undefined && body.retry_policy !== null && !isObject(body.retry_policy)) {
    errors.push({ field: 'retry_policy', message: 'retry_policy 必须为对象' });
  } else if (isObject(body.retry_policy)) {
    const rp = body.retry_policy;
    for (const k of Object.keys(rp)) if (!['max_attempts', 'backoff_ms', 'retry_on'].includes(k)) errors.push({ field: `retry_policy.${k}`, message: 'retry_policy 只支持 max_attempts / backoff_ms / retry_on' });
    if (rp.max_attempts !== undefined && (!Number.isInteger(rp.max_attempts) || rp.max_attempts < 1 || rp.max_attempts > 5)) {
      errors.push({ field: 'retry_policy.max_attempts', message: 'max_attempts 必须为 1-5 的整数' });
    }
    if (rp.backoff_ms !== undefined && (!Number.isInteger(rp.backoff_ms) || rp.backoff_ms < 0 || rp.backoff_ms > 600000)) {
      errors.push({ field: 'retry_policy.backoff_ms', message: 'backoff_ms 必须为 0-600000 的整数' });
    }
    if (rp.retry_on !== undefined) {
      if (!Array.isArray(rp.retry_on) || rp.retry_on.some((n) => !Number.isInteger(n))) errors.push({ field: 'retry_policy.retry_on', message: 'retry_on 必须为退出码整数数组' });
    }
  }
  if (body.notify !== undefined && body.notify !== null) {
    if (!isObject(body.notify)) {
      errors.push({ field: 'notify', message: 'notify 必须为对象' });
    } else {
      const n = body.notify;
      for (const k of Object.keys(n)) if (!['enabled', 'url', 'on', 'headers'].includes(k)) errors.push({ field: `notify.${k}`, message: 'notify 只支持 enabled / url / on / headers' });
      if (n.enabled !== undefined && typeof n.enabled !== 'boolean') errors.push({ field: 'notify.enabled', message: 'enabled 必须为布尔值' });
      if (n.enabled === true) {
        if (!/^https?:\/\/[^\s]+$/i.test(String(n.url || ''))) {
          errors.push({ field: 'notify.url', message: 'notify.url 只允许合法的 http/https 地址' });
        } else {
          // SSRF 防护：内网 / 回环 / 保留地址默认拒绝（主机白名单见 DEVBOARD_NOTIFY_ALLOW_HOSTS）
          const guard = checkNotifyUrlSync(n.url);
          if (!guard.ok) errors.push({ field: 'notify.url', message: guard.reason });
        }
      }
      if (n.on !== undefined && !['failure', 'always', 'change'].includes(n.on)) errors.push({ field: 'notify.on', message: 'notify.on 只支持 failure / always / change' });
      if (n.headers !== undefined) {
        if (!isObject(n.headers)) errors.push({ field: 'notify.headers', message: 'notify.headers 必须为对象' });
        else for (const [k, v] of Object.entries(n.headers)) {
          if (!/^[A-Za-z0-9-]+$/.test(k) || !['string', 'number', 'boolean'].includes(typeof v)) errors.push({ field: `notify.headers.${k}`, message: '请求头名只允许字母/数字/短横线，值只允许字符串/数字/布尔' });
        }
      }
    }
  }
  if (body.params_schema !== undefined && body.params_schema !== null) {
    if (!Array.isArray(body.params_schema)) errors.push({ field: 'params_schema', message: 'params_schema 必须为数组' });
    else body.params_schema.forEach((p, i) => {
      if (!isObject(p) || !isString(p.name) || !/^[A-Za-z0-9_.-]+$/.test(p.name)) errors.push({ field: `params_schema[${i}].name`, message: '参数定义需包含合法 name' });
      else if (p.type !== undefined && !['string', 'number', 'boolean', 'enum'].includes(p.type)) errors.push({ field: `params_schema[${i}].type`, message: 'type 只支持 string / number / boolean / enum' });
    });
  }
  if (body.profiles !== undefined && body.profiles !== null) {
    if (!Array.isArray(body.profiles)) errors.push({ field: 'profiles', message: 'profiles 必须为数组' });
    else body.profiles.forEach((p, i) => {
      if (!isObject(p)) { errors.push({ field: `profiles[${i}]`, message: 'profile 必须为对象' }); return; }
      if (p.params !== undefined) {
        if (!isObject(p.params)) errors.push({ field: `profiles[${i}].params`, message: 'profile.params 必须为对象' });
        else {
          const tmp = [];
          checkRunParamValues(p.params, tmp);
          for (const e of tmp) errors.push({ field: `profiles[${i}].${e.field}`, message: e.message });
        }
      }
    });
  }
  return errors;
}

export function validateLink(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, LINK_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    source_type: { required: true, type: 'string', enum: LINK_SOURCE_TYPES },
    source_id: { required: true, type: 'string' },
    script_id: { required: true, type: 'string' },
    relation_type: { type: 'string', enum: LINK_RELATIONS },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  return errors;
}

const RUN_OPTION_FIELDS = ['params', 'bug_id', 'plan_id', 'mode', 'confirm', 'confirm_note', 'trigger_source', 'trigger_actor', 'profile', 'idempotency_key', 'session_id'];
const RUN_TRIGGER_SOURCES = ['manual', 'mcp', 'api', 'ui', 'webhook', 'schedule', 'replay'];
const MANUAL_VERIFY_FIELDS = [
  'project_id', 'bug_id', 'result', 'note', 'target_status', 'plan_id', ...META_FIELDS,
];

function checkRunParamValues(params, errors) {
  for (const [k, v] of Object.entries(params)) {
    if (!/^[A-Za-z0-9_.-]+$/.test(k)) {
      errors.push({ field: `params.${k}`, message: '参数名只允许字母、数字、下划线、点、短横线' });
    }
    if (v === null) continue; // 运行时传 null 表示移除脚本静态参数中的同名项
    if (!['string', 'number', 'boolean'].includes(typeof v)) {
      errors.push({ field: `params.${k}`, message: '参数值只允许字符串/数字/布尔（传 null 可移除该静态参数）' });
    }
  }
}

// 一键执行的运行时覆盖项：临时 params（浅合并，null 删键）、本次关联 bug_id / plan_id
export function validateScriptRunOptions(body = {}) {
  if (!isObject(body)) return [{ field: 'body', message: '请求体必须为对象' }];
  const errors = [...checkUnknown(body, RUN_OPTION_FIELDS)];
  if (body.params !== undefined && body.params !== null) {
    if (!isObject(body.params)) errors.push({ field: 'params', message: 'params 必须为对象' });
    else checkRunParamValues(body.params, errors);
  }
  for (const k of ['bug_id', 'plan_id']) {
    if (body[k] !== undefined && body[k] !== null && !isNonEmptyString(body[k])) {
      errors.push({ field: k, message: `${k} 必须为非空字符串或 null` });
    }
  }
  if (body.mode !== undefined && body.mode !== null && !RUN_MODES.includes(body.mode)) {
    errors.push({ field: 'mode', message: 'mode 只能是 skip（同一脚本在跑就跳过）或 wait（排队等待）' });
  }
  if (body.confirm !== undefined && body.confirm !== null && body.confirm !== true) {
    errors.push({ field: 'confirm', message: 'confirm 只能传 true 表示显式确认' });
  }
  if (body.confirm_note !== undefined && body.confirm_note !== null) {
    if (!isString(body.confirm_note)) errors.push({ field: 'confirm_note', message: 'confirm_note 必须为字符串' });
    else if (body.confirm_note.length > 500) errors.push({ field: 'confirm_note', message: 'confirm_note 长度不能超过 500' });
  }
  if (body.trigger_source !== undefined && body.trigger_source !== null && !RUN_TRIGGER_SOURCES.includes(body.trigger_source)) {
    errors.push({ field: 'trigger_source', message: `trigger_source 只支持 ${RUN_TRIGGER_SOURCES.join(' / ')}` });
  }
  if (body.trigger_actor !== undefined && body.trigger_actor !== null && (!isString(body.trigger_actor) || body.trigger_actor.length > 200)) {
    errors.push({ field: 'trigger_actor', message: 'trigger_actor 必须为不超过 200 字的字符串' });
  }
  for (const k of ['profile', 'idempotency_key']) {
    if (body[k] !== undefined && body[k] !== null && (!isNonEmptyString(body[k]) || body[k].length > 200)) {
      errors.push({ field: k, message: `${k} 必须为不超过 200 字的非空字符串` });
    }
  }
  if (body.session_id !== undefined && body.session_id !== null && (!isString(body.session_id) || body.session_id.length > 128)) {
    errors.push({ field: 'session_id', message: 'session_id 必须为不超过 128 字的字符串（同一 Agent 会话内多次调用共享）' });
  }
  return errors;
}

// 人工验证记录：写一条 kind='manual' 的 test_run，并把 Bug 状态推进到 target_status
export function validateManualVerification(body) {
  const errors = [...checkUnknown(body, MANUAL_VERIFY_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    bug_id: { required: true, type: 'string' },
    result: { required: true, type: 'string', enum: MANUAL_RESULTS },
    note: { type: 'string', maxLength: 20000 },
    target_status: { type: 'string', enum: BUG_STATUSES },
    plan_id: { type: 'string' },
  }, false));
  if (body.bug_id !== undefined && !isNonEmptyString(body.bug_id)) {
    errors.push({ field: 'bug_id', message: 'bug_id 不能为空' });
  }
  if (body.target_status === 'transferred' && !isNonEmptyString(body.plan_id)) {
    errors.push({ field: 'plan_id', message: 'target_status 为 transferred 时需指定 plan_id' });
  }
  return errors;
}

export function validateDoc(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, DOC_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    title: { type: 'string', maxLength: 160 },
    category: { type: 'string', maxLength: 32 },
    path: { type: 'string', maxLength: 500 },
    content: { required: true, type: 'string', maxLength: 800000 },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  return errors;
}

export function validateAcceptance(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, ACCEPTANCE_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    id: { required: true, type: 'string', maxLength: 32 },
    section: { type: 'string', maxLength: 200 },
    must: { required: true, type: 'string', maxLength: 10000 },
    forbid: { type: 'string', maxLength: 10000 },
    method: { type: 'string', maxLength: 10000 },
    status: { type: 'string', maxLength: 2000 },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (body.allow_duplicate_key !== undefined && typeof body.allow_duplicate_key !== 'boolean') {
    errors.push({ field: 'allow_duplicate_key', message: 'allow_duplicate_key 必须为布尔值' });
  }
  if (body.id !== undefined && body.id !== null && body.id !== '' && !/^[A-Za-z0-9.-]+$/.test(body.id)) {
    errors.push({ field: 'id', message: '验收编号 id 只允许字母、数字、点、短横线（如 A22 / ELEM-1）' });
  }
  return errors;
}

// 项目自定义约束（约束管理模块 REQ-CONSMGR-002）：content 必填字符串，长度上限与托管块标记防护
export function validateCustomConstraints(body) {
  const errors = [];
  if (typeof body.content !== 'string') {
    errors.push({ field: 'content', message: 'content 必须为字符串' });
    return errors;
  }
  if (body.content.length > 100000) {
    errors.push({ field: 'content', message: '自定义约束内容过长（> 100000 字符）' });
  }
  if (/dev-board:(custom-)?constraints:(start|end)/.test(body.content)) {
    errors.push({ field: 'content', message: '自定义约束不能包含托管块起止标记（dev-board:constraints / dev-board:custom-constraints）' });
  }
  checkEncodingDamage(body, ['content'], errors);
  return errors;
}

export function validateRequirement(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, REQUIREMENT_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    id: { required: true, type: 'string', maxLength: 64 },
    kind: { type: 'string', enum: REQUIREMENT_KINDS },
    section: { type: 'string', maxLength: 200 },
    category: { type: 'string', maxLength: 200 },
    title: { required: true, type: 'string', maxLength: 2000 },
    type: { type: 'string', maxLength: 100 },
    status: { type: 'string', maxLength: 200 },
    basis: { type: 'string', maxLength: 10000 },
    impl_status: { type: 'string', maxLength: 10000 },
    acceptance_raw: { type: 'string', maxLength: 2000 },
    related: { type: 'string', maxLength: 5000 },
    extra: { type: 'object' },
    test_group_ids: { type: 'array' },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (body.test_group_ids !== undefined && Array.isArray(body.test_group_ids)) {
    body.test_group_ids.forEach((v, i) => {
      if (typeof v !== 'string' || !v.trim()) {
        errors.push({ field: `test_group_ids[${i}]`, message: '测试用例组 ID 必须为非空字符串' });
      }
    });
  }
  if (body.allow_duplicate_key !== undefined && typeof body.allow_duplicate_key !== 'boolean') {
    errors.push({ field: 'allow_duplicate_key', message: 'allow_duplicate_key 必须为布尔值' });
  }
  if (!partial && typeof body.id === 'string' && /[\r\n|]/.test(body.id)) {
    errors.push({ field: 'id', message: '编号 id 不能包含换行或竖线' });
  }
  checkEncodingDamage(body, ['title', 'basis', 'related', 'category'], errors);
  return errors;
}

// 需求 ↔ 用例组绑定（PUT /api/requirements/:key/test-groups）：只允许 project_id + test_group_ids
export function validateRequirementTestGroups(body) {
  body = body || {};
  const errors = [...checkUnknown(body, REQUIREMENT_TEST_GROUP_FIELDS)];
  if (!isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (!Array.isArray(body.test_group_ids)) {
    errors.push({ field: 'test_group_ids', message: 'test_group_ids 必须为字符串数组' });
    return errors;
  }
  body.test_group_ids.forEach((v, i) => {
    if (typeof v !== 'string' || !v.trim()) {
      errors.push({ field: `test_group_ids[${i}]`, message: '测试用例组 ID 必须为非空字符串' });
    }
  });
  return errors;
}

export function validateTestGroup(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, TEST_GROUP_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    name: { required: true, type: 'string', maxLength: 200 },
    description: { type: 'string', maxLength: 2000 },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkEncodingDamage(body, ['name', 'description'], errors);
  return errors;
}

export function validateTestCase(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, TEST_CASE_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    group_id: { type: 'string' },
    title: { required: true, type: 'string', maxLength: 500 },
    detail: { type: 'string', maxLength: 20000 },
    module: { type: 'string', maxLength: 100 },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkEncodingDamage(body, ['title', 'detail', 'module'], errors);
  return errors;
}

export function validateStage(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, STAGE_FIELDS)];
  errors.push(...checkShape(body, {
    project_id: { type: 'string' },
    name: { required: true, type: 'string', maxLength: 200 },
    description: { type: 'string', maxLength: 2000 },
    sort: { type: 'integer' },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkEncodingDamage(body, ['name', 'description'], errors);
  return errors;
}

export function validateNavName(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, NAV_NAME_FIELDS)];
  errors.push(...checkShape(body, {
    key: { required: true, type: 'string', maxLength: 64 },
    name: { type: 'string', maxLength: 40 },
  }, partial));
  checkEncodingDamage(body, ['name'], errors);
  return errors;
}

export function validateNavOrder(body, { partial = false } = {}) {
  const errors = [...checkUnknown(body, NAV_ORDER_FIELDS)];
  errors.push(...checkShape(body, {
    order: { required: true, type: 'array' },
  }, partial));
  if (Array.isArray(body.order)) {
    body.order.forEach((v, i) => {
      if (typeof v !== 'string') errors.push({ field: `order[${i}]`, message: '排序项必须为字符串' });
    });
  }
  return errors;
}

export { isValidId };
