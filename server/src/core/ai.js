// core/ai.js — 轻量 AI 调用模块（OpenAI 兼容 chat completions）
// 参考 10router 的 OpenAI-compatible executor：POST {base}/chat/completions，
// 请求 { model, messages, response_format:{type:'json_object'} }，解析 choices[0].message.content。
// 配置（环境变量）：DEVBOARD_AI_BASE_URL（OpenAI 兼容地址，须以 /v1 结尾或含 /chat/completions）、
//   DEVBOARD_AI_API_KEY、DEVBOARD_AI_MODEL。未配置时返回明确错误，前端据此提示「未配置 AI」。
// 本模块只负责「文本 → 结构化字段」，不落库；落库仍走原有 managers 校验层。

const BASE_URL = (process.env.DEVBOARD_AI_BASE_URL || '').trim().replace(/\/+$/, '');
const API_KEY = (process.env.DEVBOARD_AI_API_KEY || '').trim();
const MODEL = (process.env.DEVBOARD_AI_MODEL || '').trim();

export function aiConfigured() {
  return !!(BASE_URL && API_KEY && MODEL);
}

function endpoint() {
  if (BASE_URL.endsWith('/chat/completions')) return BASE_URL;
  if (BASE_URL.endsWith('/v1')) return `${BASE_URL}/chat/completions`;
  return `${BASE_URL}/chat/completions`;
}

// 通用：把一段自由文本交给模型，要求按 JSON Schema 返回结构化结果
export async function askStructured({ system, user, schemaHint, maxTokens = 1200 }) {
  if (!aiConfigured()) {
    return { ok: false, message: 'AI 未配置：请设置 DEVBOARD_AI_BASE_URL / DEVBOARD_AI_API_KEY / DEVBOARD_AI_MODEL' };
  }
  const systemText = `${system}\n\n只输出严格符合以下 JSON Schema 的 JSON 对象，不要输出任何解释性文字或 Markdown 代码块：\n${schemaHint}`;
  const body = {
    model: MODEL,
    messages: [
      { role: 'system', content: systemText },
      { role: 'user', content: user },
    ],
    temperature: 0.2,
    response_format: { type: 'json_object' },
  };
  let res;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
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
    // 兜底：模型可能仍裹了代码块或前后缀，提取首个 JSON 对象
    const m = String(content).match(/\{[\s\S]*\}/);
    if (m) {
      try { return { ok: true, data: JSON.parse(m[0]) }; } catch { /* fallthrough */ }
    }
    return { ok: false, message: 'AI 返回内容无法解析为 JSON' };
  }
}

// Bug 快速录入：自由文本 → 结构化字段
export async function extractBug({ projectId, text }) {
  const schemaHint = JSON.stringify({
    title: 'string（简洁的问题标题）',
    type: 'string（分类，如 界面/地图/NPC/战斗/性能/其他）',
    severity: 'string（critical/high/normal/low）',
    description: 'string（问题描述）',
    steps: 'string（复现步骤，可为空）',
    expected: 'string（期望行为，可为空）',
    actual: 'string（实际行为，可为空）',
  }, null, 2);
  const system = `你是资深测试工程师，负责把用户粘贴的问题描述整理成结构化的 Bug 记录。字段缺失时留空字符串，不要编造。`;
  const user = `项目 id：${projectId || '(未指定)'}\n\n用户描述：\n${text || ''}`;
  return askStructured({ system, user, schemaHint });
}

// 需求快速录入：自由文本 → 结构化字段
export async function extractRequirement({ projectId, text }) {
  const schemaHint = JSON.stringify({
    id: 'string（台账编号，可为空由系统生成）',
    kind: 'string（requirement/pending/decision/anomaly，默认 requirement）',
    title: 'string（标题/待拍板事项）',
    category: 'string（分类，可为空）',
    basis: 'string（依据文档/冲突缺口，可为空）',
    impl_status: 'string（实现状态/建议，可为空）',
    related: 'string（关联 bug/计划等文本，可为空）',
  }, null, 2);
  const system = `你是资深产品经理，负责把用户粘贴的需求描述整理成结构化的需求台账条目。字段缺失时留空，不要编造。`;
  const user = `项目 id：${projectId || '(未指定)'}\n\n用户描述：\n${text || ''}`;
  return askStructured({ system, user, schemaHint });
}

// 计划快速录入：自由文本 → 结构化字段
export async function extractPlan({ projectId, text }) {
  const schemaHint = JSON.stringify({
    title: 'string（计划标题）',
    category: 'string（分类，可为空）',
    priority: 'string（P0/P1/P2/P3，可为空）',
    status: 'string（planning/in_progress/done/archived，默认 planning）',
    summary: 'string（计划概述，可为空）',
    acceptance: 'string（验收标准，可为空）',
  }, null, 2);
  const system = `你是资深项目经理，负责把用户粘贴的计划描述整理成结构化的开发计划。字段缺失时留空，不要编造。`;
  const user = `项目 id：${projectId || '(未指定)'}\n\n用户描述：\n${text || ''}`;
  return askStructured({ system, user, schemaHint });
}
