// mcp/server.js — dev-board MCP Server（stdio）
// 与 REST API 同一套 managers 层：AI 通过 MCP 或直接 API 操作，规则不分叉。
// 枚举/字段规则统一由 core/validation.js 产出字段级错误（Zod 只做传输层类型）。
// 启动：node src/mcp/server.js（或 npm run mcp）
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import * as m from '../core/managers.js';
import { getTemplate } from '../core/schemas.js';

const server = new McpServer({ name: 'dev-board', version: '0.4.0' });

const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ success: true, data }) }] });
const fail = (message, errors) => ({
  content: [{ type: 'text', text: JSON.stringify({ success: false, message, errors }) }],
  isError: true,
});

const idSchema = z.string().min(1);
const projectIdSchema = z.string().min(1).describe('项目 id（先调 list_projects 获取）');
const listResult = (r) => ok({ list: r.list, total: r.total });

// 列表通用可选参数
const projectFilter = { project_id: z.string().optional().describe('按项目过滤（省略则返回全部项目）') };
const pageParams = {
  page: z.number().int().min(1).optional().describe('页码（省略则返回全部）'),
  limit: z.number().int().min(1).max(500).optional().describe('每页条数（省略则返回全部）'),
};

// ─── 模板 ───
server.tool(
  'get_template',
  '获取录入模板（JSON Schema + 示例）。AI 录入任何数据前必须先调用对应模板，按 schema 填，杜绝自由发挥。',
  { entity: z.enum(['project', 'plan', 'bug', 'script', 'link']).describe('实体类型') },
  async (args) => {
    const tpl = getTemplate(args.entity);
    if (!tpl) return fail('未知实体', [{ field: 'entity', message: '可选 project/plan/bug/script/link' }]);
    return ok(tpl);
  },
);

// ─── 项目 ───
server.tool('list_projects', '列出全部项目（含计划/Bug/脚本数量统计）', {}, async () => ok(m.listProjects()));
server.tool(
  'create_project',
  '登记项目。数据会存到 <path>/.dev-board/ 本地目录（不进 git）。client_request_id 为幂等键，重试时保持不变。',
  {
    name: z.string().min(1).max(128),
    path: z.string().min(1).max(512),
    client_request_id: z.string().optional(),
  },
  async (args) => {
    const r = m.createProject(args);
    if (r.errors) return fail('项目创建被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── Bug ───
server.tool(
  'list_bugs',
  '查询 Bug 列表。可按 project_id / plan_id / category(分类=type) / status / severity / focus(重点关注) 过滤，q 为多关键词模糊搜索（空格分隔，AND）。',
  {
    ...projectFilter,
    plan_id: z.string().optional(),
    q: z.string().optional().describe('模糊搜索关键词，空格分隔多个词'),
    category: z.string().optional().describe('分类（Bug 类型，如 界面/地图/NPC）'),
    status: z.string().optional(),
    severity: z.string().optional(),
    focus: z.boolean().optional().describe('true 只看重点关注（反复出现）'),
    ...pageParams,
  },
  async (args) => listResult(m.listBugs({
    projectId: args.project_id,
    planId: args.plan_id,
    q: args.q,
    category: args.category,
    status: args.status,
    severity: args.severity,
    focus: args.focus,
    page: args.page,
    limit: args.limit,
  })),
);
server.tool(
  'get_bug',
  '按 id 读取单个 Bug 详情。',
  { id: idSchema, project_id: z.string().optional() },
  async (args) => {
    const r = m.getBug(args.id, args.project_id);
    if (r.errors) return fail('Bug 不存在', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'create_bug',
  '录入 Bug。字段级校验：title/project_id 必填；severity/status 枚举见 get_template。client_request_id 幂等。',
  {
    project_id: projectIdSchema,
    plan_id: z.string().optional(),
    title: z.string().max(256),
    type: z.string().max(32).optional().describe('分类/类型，如 界面/地图/NPC'),
    description: z.string().optional(),
    steps: z.string().optional(),
    actual: z.string().optional(),
    expected: z.string().optional(),
    code_location: z.string().optional(),
    source: z.string().optional(),
    related_bugs: z.array(z.string()).optional(),
    env: z.string().optional(),
    severity: z.string().optional(),
    status: z.string().optional(),
    focus: z.boolean().optional(),
    focus_reason: z.string().optional(),
    client_request_id: z.string().optional(),
  },
  async (args) => {
    const r = m.createBug(args);
    if (r.errors) return fail('Bug 录入被拒绝', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'update_bug',
  '更新 Bug（部分更新，只传要改的字段）。status=transferred 时需有 plan_id。',
  {
    id: idSchema,
    project_id: z.string().optional(),
    plan_id: z.string().nullable().optional(),
    title: z.string().max(256).optional(),
    type: z.string().max(32).optional(),
    description: z.string().optional(),
    steps: z.string().optional(),
    actual: z.string().optional(),
    expected: z.string().optional(),
    code_location: z.string().optional(),
    source: z.string().optional(),
    related_bugs: z.array(z.string()).optional(),
    env: z.string().optional(),
    severity: z.string().optional(),
    status: z.string().optional(),
    focus: z.boolean().optional(),
    focus_reason: z.string().optional(),
  },
  async (args) => {
    const r = m.updateBug(args.id, args);
    if (r.errors) return fail('Bug 更新被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── 计划 ───
server.tool(
  'list_plans',
  '查询计划列表。可按 project_id / category(分类) / status / priority 过滤，q 为多关键词模糊搜索。',
  {
    ...projectFilter,
    q: z.string().optional(),
    category: z.string().optional().describe('分类（如 01-世界地图与NPC）'),
    status: z.string().optional().describe('planning / in_progress / done / archived'),
    priority: z.string().optional().describe('P0 / P1 / P2 / P3'),
    ...pageParams,
  },
  async (args) => listResult(m.listPlans({
    projectId: args.project_id,
    q: args.q,
    category: args.category,
    status: args.status,
    priority: args.priority,
    page: args.page,
    limit: args.limit,
  })),
);
server.tool(
  'get_plan',
  '按 id 读取单个计划详情。',
  { id: idSchema, project_id: z.string().optional() },
  async (args) => {
    const r = m.getPlan(args.id, args.project_id);
    if (r.errors) return fail('计划不存在', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'create_plan',
  '创建计划。config 为动态配置（summary / acceptance / checklist / test_cases / linked_bugs / fields）。',
  {
    project_id: projectIdSchema,
    title: z.string().max(256),
    category: z.string().max(64).optional(),
    priority: z.string().optional(),
    status: z.string().optional(),
    config: z.object({
      summary: z.string().optional(),
      acceptance: z.string().optional(),
      linked_bugs: z.array(z.string()).optional(),
      checklist: z.array(z.unknown()).optional(),
      test_cases: z.array(z.unknown()).optional(),
      fields: z.array(z.object({
        name: z.string(),
        type: z.enum(['text', 'number', 'boolean']),
        value: z.unknown().optional(),
      })).optional(),
    }).passthrough().optional(),
    client_request_id: z.string().optional(),
  },
  async (args) => {
    const r = m.createPlan(args);
    if (r.errors) return fail('计划创建被拒绝', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'update_plan',
  '更新计划（部分更新）。',
  {
    id: idSchema,
    project_id: z.string().optional(),
    title: z.string().max(256).optional(),
    category: z.string().max(64).optional(),
    priority: z.string().optional(),
    status: z.string().optional(),
    config: z.object({
      summary: z.string().optional(),
      acceptance: z.string().optional(),
      linked_bugs: z.array(z.string()).optional(),
      fields: z.array(z.object({
        name: z.string(),
        type: z.enum(['text', 'number', 'boolean']),
        value: z.unknown().optional(),
      })).optional(),
    }).passthrough().optional(),
  },
  async (args) => {
    const r = m.updatePlan(args.id, args);
    if (r.errors) return fail('计划更新被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── 脚本 ───
server.tool(
  'list_scripts',
  '查询测试脚本列表。可按 project_id 过滤，q 模糊搜索名称/命令。',
  { ...projectFilter, q: z.string().optional(), ...pageParams },
  async (args) => listResult(m.listScripts({
    projectId: args.project_id,
    q: args.q,
    page: args.page,
    limit: args.limit,
  })),
);
server.tool(
  'register_script',
  '注册测试脚本（只注册调用，不编写脚本）。command 在项目目录执行；params 为追加的 key=value。',
  {
    project_id: projectIdSchema,
    name: z.string().max(128),
    type: z.string(),
    command: z.string().max(1024),
    params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    timeout: z.number().int().min(1).max(7200).optional(),
    client_request_id: z.string().optional(),
  },
  async (args) => {
    const r = m.createScript(args);
    if (r.errors) return fail('脚本注册被拒绝', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'update_script',
  '更新脚本（部分更新）。',
  {
    id: idSchema,
    project_id: z.string().optional(),
    name: z.string().max(128).optional(),
    type: z.string().optional(),
    command: z.string().max(1024).optional(),
    params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    timeout: z.number().int().min(1).max(7200).optional(),
  },
  async (args) => {
    const r = m.updateScript(args.id, args);
    if (r.errors) return fail('脚本更新被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── 关联 ───
server.tool(
  'list_links',
  '查询脚本关联列表。可按 project_id / script_id / source_type / source_id 过滤。',
  {
    ...projectFilter,
    script_id: z.string().optional(),
    source_type: z.string().optional(),
    source_id: z.string().optional(),
    ...pageParams,
  },
  async (args) => listResult(m.listLinks({
    projectId: args.project_id,
    scriptId: args.script_id,
    sourceType: args.source_type,
    sourceId: args.source_id,
    page: args.page,
    limit: args.limit,
  })),
);
server.tool(
  'link_script',
  '关联脚本与 Bug/计划（多对多）。relation_type: regression/verify/feature/other。',
  {
    project_id: projectIdSchema,
    source_type: z.string(),
    source_id: idSchema,
    script_id: idSchema,
    relation_type: z.string().optional(),
    client_request_id: z.string().optional(),
  },
  async (args) => {
    const r = m.createLink(args);
    if (r.errors) return fail('关联创建被拒绝', r.errors);
    return ok(r.data);
  },
);
server.tool(
  'unlink_script',
  '删除一条脚本关联。',
  { id: idSchema, project_id: z.string().optional() },
  async (args) => {
    const r = m.deleteLink(args.id, args.project_id);
    if (r.errors) return fail('关联删除被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── 执行 ───
server.tool(
  'run_script',
  '一键执行脚本（异步，立即返回 run 记录；结果落 test_run 并按 link 回写 Bug 状态）。',
  { script_id: idSchema },
  async (args) => {
    const r = m.runScript(args.script_id);
    if (r.errors) return fail('执行触发被拒绝', r.errors);
    return ok(r.data);
  },
);

// ─── 测试记录 ───
server.tool(
  'list_test_runs',
  '查询测试执行记录（按时间倒序）。可按 project_id / script_id / bug_id / status 过滤。',
  { ...projectFilter, script_id: z.string().optional(), bug_id: z.string().optional(), status: z.string().optional(), ...pageParams },
  async (args) => listResult(m.listTestRuns({
    projectId: args.project_id,
    scriptId: args.script_id,
    bugId: args.bug_id,
    status: args.status,
    page: args.page,
    limit: args.limit,
  })),
);

// ─── 资源：录入模板（MCP resource，AI 可直接读取） ───
for (const entity of ['project', 'plan', 'bug', 'script', 'link']) {
  server.resource(
    `template.${entity}`,
    `dev-board://template/${entity}`,
    `${entity} 录入模板（JSON Schema + 示例）`,
    async () => {
      const tpl = getTemplate(entity);
      return { contents: [{ uri: `dev-board://template/${entity}`, text: JSON.stringify(tpl) }] };
    },
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
