// validation.js — 单一校验层（MCP 与 REST 共用），字段级报错
// 所有写操作必须经过这里，不允许绕过。
// 枚举与 docs/DATA_SPEC.md、core/schemas.js、前端下拉保持一致。

export const PLAN_STATUSES = ['planning', 'in_progress', 'done', 'archived'];
export const PLAN_PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const BUG_SEVERITIES = ['critical', 'high', 'normal', 'low'];
export const BUG_STATUSES = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];
export const SCRIPT_TYPES = ['unit', 'e2e', 'human-sim', 'audit', 'other'];
export const LINK_SOURCE_TYPES = ['bug', 'plan'];
export const LINK_RELATIONS = ['regression', 'verify', 'feature', 'other'];
export const ATTACHMENT_OWNER_TYPES = ['bug', 'plan', 'script'];

// 每个实体允许的字段（含 meta 字段）；未列出的字段会被拒绝，和 JSON Schema 的 additionalProperties:false 对齐
const META_FIELDS = ['id', 'client_request_id'];
const PROJECT_FIELDS = ['name', 'path', ...META_FIELDS];
const PLAN_FIELDS = ['project_id', 'title', 'category', 'priority', 'status', 'config', ...META_FIELDS];
const BUG_FIELDS = [
  'project_id', 'plan_id', 'title', 'type', 'description', 'steps', 'actual', 'expected',
  'code_location', 'source', 'related_bugs', 'fix_info', 'env', 'severity', 'status',
  'focus', 'focus_reason', ...META_FIELDS,
];
const SCRIPT_FIELDS = ['project_id', 'name', 'type', 'command', 'description', 'params', 'timeout', ...META_FIELDS];
const LINK_FIELDS = ['project_id', 'source_type', 'source_id', 'script_id', 'relation_type', ...META_FIELDS];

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
  }, partial));
  if (!partial && !isNonEmptyString(body.project_id)) {
    errors.push({ field: 'project_id', message: 'project_id 为必填项' });
  }
  checkStringArray(body.related_bugs, 'related_bugs', errors);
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

export { isValidId };
