// schemas.js — JSON Schema 数据契约（draft 2020-12），AI 录入的唯一格式依据
// 与 core/validation.js 的规则保持一致：字段、类型、枚举、必填全部显式定义

const PLAN_STATUSES = ['planning', 'in_progress', 'done', 'archived'];
const BUG_SEVERITIES = ['critical', 'high', 'normal', 'low'];
const BUG_STATUSES = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];
const DOC_CATEGORIES = ['需求规格', '规范', '决策', '设计', '资产目录', '计划索引', '评审报告', '测试报告', 'Bug 记录'];

export const schemas = {
  project: {
    $id: 'https://dev-board.local/schemas/project.json',
    title: '项目',
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 128, description: '项目名称' },
      path: { type: 'string', minLength: 1, maxLength: 512, description: '项目根目录绝对路径（数据存到 <path>/.dev-board/）' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['name', 'path'],
    additionalProperties: false,
  },
  plan: {
    $id: 'https://dev-board.local/schemas/plan.json',
    title: '计划',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      title: { type: 'string', minLength: 1, maxLength: 256, description: '计划名称' },
      category: { type: 'string', maxLength: 64, description: '分类（如 01-世界地图与NPC）' },
      priority: { type: 'string', enum: ['', 'P0', 'P1', 'P2', 'P3'], description: '优先级' },
      status: { type: 'string', enum: PLAN_STATUSES, description: '状态' },
      requirement_ids: {
        type: 'array',
        items: { type: 'string' },
        description: '关联需求编号（至少 1 条）。创建计划时必填，服务端会写入需求台账「关联 bug/计划」列，形成需求→计划闭环；完成计划（status=done）前也会校验该关联。',
      },
      config: {
        type: 'object',
        description: '动态配置：summary 概述；acceptance 验收标准；checklist 进度记录；test_cases 测试用例（完成计划前必须非空）；linked_bugs 关联 Bug；fields 自定义字段；source_dir 来源目录',
        properties: {
          summary: { type: 'string' },
          acceptance: { type: 'string' },
          checklist: { type: 'array', items: { type: 'object' } },
          test_cases: { type: 'array' },
          linked_bugs: { type: 'array', items: { type: 'string' } },
          source_dir: { type: 'string' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                type: { type: 'string', enum: ['text', 'number', 'boolean'] },
                value: {},
              },
              required: ['name', 'type'],
            },
          },
        },
      },
      client_request_id: { type: 'string' },
    },
    required: ['project_id', 'title'],
    additionalProperties: false,
  },
  bug: {
    $id: 'https://dev-board.local/schemas/bug.json',
    title: 'Bug',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      plan_id: { type: 'string', description: '关联计划 id（转需求时必填）' },
      title: { type: 'string', minLength: 1, maxLength: 256, description: 'Bug 标题' },
      type: { type: 'string', maxLength: 32, description: '分类/类型，如 界面/地图/NPC/掉落/物品/战斗/场景/开发流程/其他' },
      description: { type: 'string', description: '问题描述' },
      steps: { type: 'string', description: '复现步骤' },
      actual: { type: 'string', description: '实际行为' },
      expected: { type: 'string', description: '预期行为' },
      code_location: { type: 'string', description: '代码定位' },
      source: { type: 'string', description: '来源（截图/口述/代码核对）' },
      related_bugs: { type: 'array', items: { type: 'string' }, description: '关联 Bug 编号' },
      fix_info: { type: 'object', description: '修复信息：fix_date / commit / gate_result / fix_note 等' },
      env: { type: 'string', description: '环境信息' },
      severity: { type: 'string', enum: BUG_SEVERITIES, description: '严重度' },
      status: { type: 'string', enum: BUG_STATUSES, description: '状态' },
      focus: { type: 'boolean', description: '是否重点关注（反复出现/复发）' },
      focus_reason: { type: 'string', maxLength: 500, description: '重点关注原因' },
      raw_md: { type: 'string', maxLength: 60000, description: '原始 Markdown 章节原文（文档下线后追溯用）' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'title'],
    additionalProperties: false,
  },
  script: {
    $id: 'https://dev-board.local/schemas/script.json',
    title: '测试脚本',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      name: { type: 'string', minLength: 1, maxLength: 128, description: '脚本名称' },
      type: { type: 'string', enum: ['unit', 'e2e', 'human-sim', 'audit', 'resident', 'integration', 'other'], description: '脚本类型' },
      command: { type: 'string', minLength: 1, maxLength: 1024, description: '调用命令（在项目目录执行，支持带引号的参数）' },
      description: { type: 'string', maxLength: 8000, description: '脚本功能详细说明（测什么、前置依赖、产物位置、注意事项）' },
      params: { type: 'object', description: '追加参数（key=value，键名仅字母数字_.-，值仅字符串/数字/布尔）' },
      timeout: { type: 'integer', minimum: 1, maximum: 7200, description: '超时秒数' },
      gate: { type: 'string', enum: ['none', 'confirm'], description: '执行门控：none=默认；confirm=高风险，REST 与 MCP 均需显式 confirm=true 与 confirm_note 复核理由' },
      secret_params: { type: 'array', items: { type: 'string' }, description: '敏感参数名列表，这些参数的值在命令行预览与执行输出/历史中自动遮蔽为 ***，子进程仍收到真实值' },
      tags: { type: 'array', items: { type: 'string', enum: ['unit', 'e2e', 'human-sim', 'audit', 'resident', 'integration', 'other'] }, description: '标签（可多选），用于分类筛选' },
      client_request_id: { type: 'string' },
    },
    required: ['project_id', 'name', 'type', 'command'],
    additionalProperties: false,
  },
  link: {
    $id: 'https://dev-board.local/schemas/link.json',
    title: '脚本关联',
    type: 'object',
    properties: {
      project_id: { type: 'string' },
      source_type: { type: 'string', enum: ['bug', 'plan'], description: '关联对象类型' },
      source_id: { type: 'string', description: '关联对象 id' },
      script_id: { type: 'string', description: '脚本 id' },
      relation_type: { type: 'string', enum: ['regression', 'verify', 'feature', 'other'] },
      client_request_id: { type: 'string' },
    },
    required: ['project_id', 'source_type', 'source_id', 'script_id'],
    additionalProperties: false,
  },
  doc: {
    $id: 'https://dev-board.local/schemas/doc.json',
    title: '资料-文档',
    description: '资料库文档。服务端会把 content 落盘为项目内 .md 源文件并写入 doc 表，下次全量同步不会丢失。path 省略时按 category 自动放到 docs/ 等收录目录；也可显式指定项目内相对路径（必须以 .md 结尾，不能含 .. 或指向 .dev-board/.git/node_modules）。',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id（先调 list_projects 获取）' },
      title: { type: 'string', maxLength: 160, description: '文档标题；省略时取正文首个 # 一级标题，再没有则取文件名' },
      category: { type: 'string', maxLength: 32, description: `分类，推荐：${DOC_CATEGORIES.join(' / ')}；省略时按路径规则归类` },
      path: { type: 'string', maxLength: 500, description: '项目内相对路径（POSIX 斜杠，.md 结尾），如 docs/decisions/ADR-xxx.md 或 docs/新说明.md' },
      content: { type: 'string', minLength: 1, maxLength: 800000, description: 'Markdown 正文（写入源文件）' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'content'],
    additionalProperties: false,
  },
  acceptance: {
    $id: 'https://dev-board.local/schemas/acceptance.json',
    title: '资料-验收清单条目',
    description: '验收清单条目。服务端会把条目写入项目 docs/验收清单.md 的 Markdown 表格（自动匹配列名、缺列时补标准列），再同步刷新 acceptance 表。test_file 等 §12 测试映射请直接按测试规范维护源文件 §12，不在本接口修改。',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      id: { type: 'string', pattern: '^[A-Za-z0-9.-]+$', maxLength: 32, description: '验收编号（显示用 id，如 A22、ELEM-1）；跨章重号时内部 key 自动加 __2 后缀区分' },
      section: { type: 'string', maxLength: 200, description: '目标章节标题（不带 # 号），如 "1. 基础交互（PRD §15.1）"；省略时归入文末「补充验收条目」章节' },
      must: { type: 'string', minLength: 1, maxLength: 10000, description: '必须项 / 验收项内容' },
      forbid: { type: 'string', maxLength: 10000, description: '禁止项 / 边界' },
      method: { type: 'string', maxLength: 10000, description: '验收方式' },
      status: { type: 'string', maxLength: 2000, description: '状态' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'id', 'must'],
    additionalProperties: false,
  },
  requirement: {
    $id: 'https://dev-board.local/schemas/requirement.json',
    title: '资料-需求台账条目',
    description: '需求台账条目。服务端会把条目写入项目 docs/需求台账.md 对应类型的表格并刷新 requirement 表。字段到列的映射：kind=requirement 时 title→标题、status→状态、basis→依据文档、impl_status→实现状态、acceptance_raw→验收编号、related→关联 bug/计划；pending 时 title→待拍板事项、basis→冲突/缺口、related→影响面、impl_status→建议（仅供参考）（status 固定为待拍板）；decision 时 title→决策、related→影响条目（status 固定为已裁决）；anomaly 时 title→涉及条目、type→类型（也作为 status）、impl_status→处理、basis→事实。',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      id: { type: 'string', minLength: 1, maxLength: 64, description: '台账编号（唯一，建议带业务前缀避免与计划编号混淆时可检索）' },
      kind: { type: 'string', enum: ['requirement', 'pending', 'decision', 'anomaly'], description: '条目类型：requirement 需求主表（默认）/ pending 待拍板 / decision 产品裁决 / anomaly 异常条目' },
      section: { type: 'string', maxLength: 200, description: '目标章节标题（不带 #）。kind=requirement 建议指定章节（如 "2.1 世界地图与 NPC（01）"），省略时归入文末「补充需求」章节；其余 kind 省略时自动归入该类已有表格' },
      title: { type: 'string', minLength: 1, maxLength: 2000, description: '标题 / 待拍板事项 / 决策内容 / 异常涉及条目（随 kind 而定）' },
      type: { type: 'string', maxLength: 100, description: '仅 kind=anomaly 使用：异常「类型」列（不传则取 status 或「异常」）' },
      status: { type: 'string', maxLength: 200, description: '状态（仅 kind=requirement 生效；anomaly 未传 type 时作为类型兜底）' },
      basis: { type: 'string', maxLength: 10000, description: '依据文档 / 冲突缺口 / 事实' },
      impl_status: { type: 'string', maxLength: 10000, description: '实现状态 / 建议 / 处理' },
      acceptance_raw: { type: 'string', maxLength: 2000, description: '关联验收编号原文，支持区间与列表（如 A22–A24、P1/P8），同步时自动展开并链接到 acceptance.key' },
      related: { type: 'string', maxLength: 5000, description: '关联 bug/计划、影响条目或影响面（文本中提及库内已存在的计划/Bug 编号会自动建立 plan_ids/bug_ids 互链）' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'id', 'title'],
    additionalProperties: false,
  },
  test_group: {
    $id: 'https://dev-board.local/schemas/test-group.json',
    title: '测试用例组',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      name: { type: 'string', minLength: 1, maxLength: 200, description: '用例组名称（如 长期回归-项目模块）' },
      description: { type: 'string', maxLength: 2000, description: '组说明' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'name'],
    additionalProperties: false,
  },
  test_case: {
    $id: 'https://dev-board.local/schemas/test-case.json',
    title: '测试用例',
    type: 'object',
    properties: {
      project_id: { type: 'string', description: '所属项目 id' },
      group_id: { type: 'string', description: '所属用例组 id（可空，归「未分组」）' },
      title: { type: 'string', minLength: 1, maxLength: 500, description: '用例标题/编号（如 TC-ARCH-001）' },
      detail: { type: 'string', maxLength: 20000, description: '用例说明/步骤/预期' },
      module: { type: 'string', maxLength: 100, description: '模块标签（如 project / requirement / plan）' },
      client_request_id: { type: 'string', description: '幂等键，AI 重试时保持不变' },
    },
    required: ['project_id', 'title'],
    additionalProperties: false,
  },
};

export const examples = {
  project: { name: '我的传奇', path: 'E:\\游戏\\我的传奇', client_request_id: 'ai-req-001' },
  plan: {
    project_id: 'proj_xxx', title: 'K6 地图接入', category: '01-世界地图与NPC', priority: 'P1', status: 'in_progress',
    config: { summary: '地图连通', acceptance: '地图连通且可走', fields: [{ name: '难度', type: 'number', value: 5 }] },
    client_request_id: 'ai-req-002',
  },
  bug: {
    project_id: 'proj_xxx', title: 'BOSS 不掉血', type: '战斗', severity: 'critical', status: 'open',
    description: '进入地图 A 后 BOSS 血量不减少', steps: '1. 进入地图A 2. 攻击BOSS', actual: 'BOSS 血量不变',
    expected: 'BOSS 正常掉血', code_location: 'scripts/core/g_combat.gd:120', env: 'Godot 4.7 / Windows',
    client_request_id: 'ai-req-003',
  },
  script: {
    project_id: 'proj_xxx', name: 'GUT 全量单测', type: 'unit',
    command: 'check_all.cmd --gut --test=xxx.gd', params: { test: 'xxx.gd' }, timeout: 600,
    client_request_id: 'ai-req-004',
  },
  link: {
    project_id: 'proj_xxx', source_type: 'bug', source_id: 'bug_xxx',
    script_id: 'script_xxx', relation_type: 'regression',
  },
  doc: {
    project_id: 'proj_xxx', title: '背包交互补充规范', category: '规范',
    path: 'docs/auto-test/背包交互补充规范.md',
    content: '# 背包交互补充规范\n\n## 范围\n- 背包格子点击与拖拽边界。\n',
  },
  acceptance: {
    project_id: 'proj_xxx', id: 'A100', section: '补充验收条目',
    must: '背包满时拾取物品弹出提示', forbid: '禁止静默丢弃物品', method: '自动测试', status: '待验证',
  },
  requirement: {
    project_id: 'proj_xxx', id: 'REQ-DEMO-001', kind: 'requirement', section: '补充需求',
    title: '背包满提示补充需求', status: '有效', acceptance_raw: 'A100',
    basis: 'docs/PRD.md', related: 'BUG-界面-045',
  },
  test_group: {
    project_id: 'proj_xxx', name: '长期回归-项目模块', description: '项目登记与初始化的长期回归用例组',
    client_request_id: 'ai-req-tg-001',
  },
  test_case: {
    project_id: 'proj_xxx', group_id: 'tg_xxx', title: 'TC-PROJ-01', detail: '创建项目并初始化 .dev-board / AGENTS.md / 需求台账', module: 'project',
    client_request_id: 'ai-req-tc-001',
  },
};

export function getTemplate(entity) {
  const schema = schemas[entity];
  if (!schema) return null;
  return { entity, schema, example: examples[entity] };
}
