// validation.js — 单一校验层（MCP 与 REST 共用），字段级报错
// 所有写操作必须经过这里，不允许绕过。
// 枚举与 docs/DATA_SPEC.md、core/schemas.js、前端下拉保持一致。

export const PLAN_STATUSES = ['planning', 'in_progress', 'done', 'archived'];
export const PLAN_PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const BUG_SEVERITIES = ['critical', 'high', 'normal', 'low'];
export const BUG_STATUSES = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];
export const SCRIPT_TYPES = ['unit', 'e2e', 'human-sim', 'audit', 'other'];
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
const PLAN_FIELDS = ['project_id', 'title', 'category', 'priority', 'status', 'config', ...META_FIELDS];
const BUG_FIELDS = [
  'project_id', 'plan_id', 'title', 'type', 'description', 'steps', 'actual', 'expected',
  'code_location', 'source', 'related_bugs', 'fix_info', 'env', 'severity', 'status',
  'focus', 'focus_reason', 'raw_md', ...META_FIELDS,
];
const SCRIPT_FIELDS = ['project_id', 'name', 'type', 'command', 'description', 'params', 'timeout', 'gate', 'secret_params', ...META_FIELDS];
const LINK_FIELDS = ['project_id', 'source_type', 'source_id', 'script_id', 'relation_type', ...META_FIELDS];
const DOC_FIELDS = ['project_id', 'title', 'category', 'path', 'content', ...META_FIELDS];
const ACCEPTANCE_FIELDS = ['project_id', 'id', 'section', 'must', 'forbid', 'method', 'status', ...META_FIELDS];
const REQUIREMENT_FIELDS = [
  'project_id', 'id', 'kind', 'section', 'category', 'title', 'type', 'status', 'basis',
  'impl_status', 'acceptance_raw', 'related', 'extra', ...META_FIELDS,
];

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
    config: { type: 'object' },
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkPlanConfig(body.config, errors);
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
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (body.timeout !== undefined && body.timeout !== null && (body.timeout < 1 || body.timeout > 7200)) {
    errors.push({ field: 'timeout', message: 'timeout 取值范围 1-7200 秒' });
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

const RUN_OPTION_FIELDS = ['params', 'bug_id', 'plan_id', 'mode', 'confirm', 'confirm_note'];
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
  if (body.id !== undefined && body.id !== null && body.id !== '' && !/^[A-Za-z0-9.-]+$/.test(body.id)) {
    errors.push({ field: 'id', message: '验收编号 id 只允许字母、数字、点、短横线（如 A22 / ELEM-1）' });
  }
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
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  if (!partial && typeof body.id === 'string' && /[\r\n|]/.test(body.id)) {
    errors.push({ field: 'id', message: '编号 id 不能包含换行或竖线' });
  }
  checkEncodingDamage(body, ['title', 'basis', 'related', 'category'], errors);
  return errors;
}

export { isValidId };
