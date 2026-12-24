// core/ai.js — 轻量 AI 调用模块（OpenAI 兼容 chat completions）
// 模型来源优先级：ai-config.json 的 active 模型 → 环境变量（DEVBOARD_AI_BASE_URL / API_KEY / MODEL）。
// 参考 10router 的 OpenAI-compatible executor：POST {base}/chat/completions，请求 { model, messages, response_format }。
// 本模块只负责「文本 → 结构化字段 / 意见」，不落库；落库仍走原有 managers 校验层。

import { getActiveModel } from './aiConfig.js';

const ENV_BASE = (process.env.DEVBOARD_AI_BASE_URL || '').trim().replace(/\/+$/, '');
const ENV_KEY = (process.env.DEVBOARD_AI_API_KEY || '').trim();
const ENV_MODEL = (process.env.DEVBOARD_AI_MODEL || '').trim();

function resolve() {
  const m = getActiveModel();
  if (m && m.base_url && m.api_key && m.model) return { baseUrl: m.base_url, apiKey: m.api_key, model: m.model };
  return { baseUrl: ENV_BASE, apiKey: ENV_KEY, model: ENV_MODEL };
}

export function aiConfigured() {
  return !!(resolve().baseUrl && resolve().apiKey && resolve().model);
}

function endpoint(baseUrl) {
  if (baseUrl.endsWith('/chat/completions')) return baseUrl;
  if (baseUrl.endsWith('/v1')) return `${baseUrl}/chat/completions`;
  return `${baseUrl}/chat/completions`;
}

// 通用：把一段自由文本交给模型，要求按 JSON Schema 返回结构化结果
export async function askStructured({ system, user, schemaHint, maxTokens = 1200 }) {
  const { baseUrl, apiKey, model } = resolve();
  if (!(baseUrl && apiKey && model)) {
    return { ok: false, message: 'AI 未配置：请在「AI 设置」页配置模型，或设置 DEVBOARD_AI_BASE_URL / DEVBOARD_AI_API_KEY / DEVBOARD_AI_MODEL' };
  }
  const systemText = `${system}\n\n只输出严格符合以下 JSON Schema 的 JSON 对象，不要输出任何解释性文字或 Markdown 代码块：\n${schemaHint}`;
  const body = {
    model,
    messages: [
      { role: 'system', content: systemText },
      { role: 'user', content: user },
    ],
    temperature: 0.2,
    response_format: { type: 'json_object' },
  };
  let res;
  try {
    res = await fetch(endpoint(baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { ok: false, message: `AI 请求失败：${e?.message || e}` };
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return { ok: false, message: `AI 服务返回 HTTP ${res.status}：${txt.slice(0, 300)}` };
  }
  let data;
  try { data = await res.json(); } catch { return { ok: false, message: 'AI 返回内容不是合法 JSON' }; }
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return { ok: false, message: 'AI 未返回内容' };
  try {
    return { ok: true, data: JSON.parse(content) };
  } catch {
    const m = String(content).match(/\{[\s\S]*\}/);
    if (m) {
      try { return { ok: true, data: JSON.parse(m[0]) }; } catch { /* fallthrough */ }
    }
    return { ok: false, message: 'AI 返回内容无法解析为 JSON' };
  }
}

// AI 结构化抽取：把自由文本按实体 schema 抽成可编辑表单字段（不落库，落库仍走 managers 校验层）
const EXTRACT_SCHEMAS = {
  bug: {
    system: '你是资深测试工程师。从给定文本中抽取 Bug 结构化字段，字段缺失时留空字符串，不要编造事实。',
    hint: {
      title: 'string（Bug 标题）',
      type: 'string（分类/模块，可为空）',
      severity: 'string（critical/high/normal/low，默认 normal）',
      description: 'string（描述）',
      steps: 'string（复现步骤）',
      expected: 'string（预期结果）',
      actual: 'string（实际结果）',
    },
  },
  requirement: {
    system: '你是资深产品经理。从给定文本中抽取需求台账字段，字段缺失时留空字符串，不要编造事实。',
    hint: {
      title: 'string（需求标题）',
      category: 'string（分类，可为空）',
      basis: 'string（依据/背景）',
      impl_status: 'string（实现状态，可为空）',
      related: 'string（关联说明，可为空）',
    },
  },
  plan: {
    system: '你是资深项目经理。从给定文本中抽取计划字段，字段缺失时留空字符串，不要编造事实。',
    hint: {
      title: 'string（计划标题）',
      category: 'string（分类，可为空）',
      priority: 'string（P0/P1/P2/P3，可为空）',
      status: 'string（planning/in_progress/done/archived，默认 planning）',
      summary: 'string（概述）',
      acceptance: 'string（验收标准）',
    },
  },
};
async function extractEntity(entity, { projectId, text }) {
  const def = EXTRACT_SCHEMAS[entity];
  if (!def) return { ok: false, message: `不支持的抽取实体：${entity}` };
  return askStructured({
    system: def.system,
    user: String(text || '').slice(0, 12000),
    schemaHint: JSON.stringify(def.hint, null, 2),
    maxTokens: 1400,
  });
}
export async function extractBug(args) { return extractEntity('bug', args); }
export async function extractRequirement(args) { return extractEntity('requirement', args); }
export async function extractPlan(args) { return extractEntity('plan', args); }

// AI 计划草稿：基于某条 Bug（或自由文本）生成一份可确认的计划草稿（确认后由前端建计划）
export async function generatePlanDraft({ record, instruction = '' }) {
  const bugCtx = `标题：${record.title || ''}\n分类：${record.type || ''}\n严重度：${record.severity || ''}\n描述：${record.description || ''}\n复现步骤：${record.steps || ''}\n预期：${record.expected || ''}\n实际：${record.actual || ''}`;
  const system = '你是资深项目经理。根据给定的 Bug（或需求描述）起草一份开发计划草稿，字段要具体可执行，不要编造事实。';
  const user = `请基于以下内容起草一份开发计划：\n${bugCtx}\n\n${instruction ? `补充要求：${instruction}` : ''}`;
  const schemaHint = JSON.stringify({
    title: 'string（计划标题）',
    category: 'string（分类，可为空）',
    priority: 'string（P0/P1/P2/P3，可为空）',
    status: 'string（planning/in_progress/done/archived，默认 planning）',
    summary: 'string（计划概述，可为空）',
    acceptance: 'string（验收标准，可为空）',
  }, null, 2);
  return askStructured({ system, user, schemaHint, maxTokens: 1200 });
}

// AI 意见：针对具体记录给出评审意见 / 建议（返回 Markdown 文本）
export async function generateOpinion({ entity, record, instruction = '' }) {
  const ctxMap = {
    bug: `标题：${record.title || ''}\n分类：${record.type || ''}\n严重度：${record.severity || ''}\n状态：${record.status || ''}\n描述：${record.description || ''}\n复现步骤：${record.steps || ''}\n预期：${record.expected || ''}\n实际：${record.actual || ''}\n代码位置：${record.code_location || ''}`,
    plan: `标题：${record.title || ''}\n分类：${record.category || ''}\n优先级：${record.priority || ''}\n状态：${record.status || ''}\n概述：${(record.config?.summary) || record.summary || ''}\n验收标准：${(record.config?.acceptance) || record.acceptance || ''}`,
    requirement: `编号：${record.id || ''}\n类型：${record.kind || ''}\n标题：${record.title || ''}\n分类：${record.category || ''}\n状态：${record.status || ''}\n实现状态：${record.impl_status || ''}\n依据：${record.basis || ''}\n关联：${record.related || ''}`,
  };
  const context = ctxMap[entity] || JSON.stringify(record).slice(0, 800);
  const system = `你是资深评审专家（${entity === 'bug' ? '测试/修复' : entity === 'plan' ? '项目管理' : '产品'}方向）。针对下方记录给出具体、可执行的意见与建议。意见要具体到字段与动作，不要空泛套话。`;
  const user = `请评审以下${entity === 'bug' ? 'Bug' : entity === 'plan' ? '计划' : '需求'}：\n${context}\n\n${instruction ? `补充要求：${instruction}` : ''}\n\n请给出具体意见。`;
  const schemaHint = JSON.stringify({ opinion: 'string（Markdown 文本，分点列出具体意见与建议）' }, null, 2);
  return askStructured({ system, user, schemaHint, maxTokens: 1500 });
}
