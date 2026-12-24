// schemas.js — JSON Schema 数据契约（draft 2020-12），AI 录入的唯一格式依据
// 与 core/validation.js 的规则保持一致：字段、类型、枚举、必填全部显式定义

const PLAN_STATUSES = ['planning', 'in_progress', 'done', 'archived'];
const BUG_SEVERITIES = ['critical', 'high', 'normal', 'low'];
const BUG_STATUSES = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];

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
      config: {
        type: 'object',
        description: '动态配置：summary 概述；acceptance 验收标准；checklist 进度记录；test_cases 测试用例；linked_bugs 关联 Bug；fields 自定义字段；source_dir 来源目录',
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
      type: { type: 'string', enum: ['unit', 'e2e', 'human-sim', 'audit', 'other'], description: '脚本类型' },
      command: { type: 'string', minLength: 1, maxLength: 1024, description: '调用命令（在项目目录执行，支持带引号的参数）' },
      description: { type: 'string', maxLength: 8000, description: '脚本功能详细说明（测什么、前置依赖、产物位置、注意事项）' },
      params: { type: 'object', description: '追加参数（key=value，键名仅字母数字_.-，值仅字符串/数字/布尔）' },
      timeout: { type: 'integer', minimum: 1, maximum: 7200, description: '超时秒数' },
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
};

export function getTemplate(entity) {
  const schema = schemas[entity];
  if (!schema) return null;
  return { entity, schema, example: examples[entity] };
}
