// db.js — 数据访问层：注册库（项目登记）+ 每项目独立本地数据库
//
// 存储约定（本地优先，数据不进 git）：
//   - 注册库：<dev-board>/server/data/registry.db（可用 DEVBOARD_DATA_DIR 覆盖，供测试隔离）   仅存 project 表（项目名 / 项目路径）
//   - 项目库：<项目目录>/.dev-board/dev-board.db     每个项目独立一个 SQLite，随项目本地存放
//   - 附件：  <项目目录>/.dev-board/uploads/
// 项目目录下的 .dev-board/ 应加入该项目的 .gitignore（本地数据，不提交）
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 测试可通过 DEVBOARD_DATA_DIR 指定隔离数据目录，避免写真实 server/data/registry.db
const DATA_DIR = process.env.DEVBOARD_DATA_DIR
  ? path.resolve(process.env.DEVBOARD_DATA_DIR)
  : path.resolve(__dirname, '../../data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export { DATA_DIR };

// ─── 注册库 ───
const REGISTRY_PATH = path.join(DATA_DIR, 'registry.db');
export const registry = new DatabaseSync(REGISTRY_PATH);
registry.exec(`
CREATE TABLE IF NOT EXISTS project (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  path       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS nav_config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- 代理配置（全局，供 Skill 下载等场景使用）
CREATE TABLE IF NOT EXISTS proxy (
  id            TEXT PRIMARY KEY,
  alias         TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'http',
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL,
  auth_username TEXT NOT NULL DEFAULT '',
  auth_password TEXT NOT NULL DEFAULT '',
  is_default    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
-- Skill 注册表（仅项目级：project_id=<项目id>，文件落在 <项目>/skills/<slug>）
CREATE TABLE IF NOT EXISTS skill (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL DEFAULT '',
  slug           TEXT NOT NULL,
  name           TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  alias          TEXT NOT NULL DEFAULT '',
  remark         TEXT NOT NULL DEFAULT '',
  tags           TEXT NOT NULL DEFAULT '[]',
  path           TEXT NOT NULL DEFAULT '',
  enabled        INTEGER NOT NULL DEFAULT 1,
  source         TEXT NOT NULL DEFAULT 'community',
  version        TEXT NOT NULL DEFAULT 'latest',
  sort_order     INTEGER NOT NULL DEFAULT 0,
  install_params TEXT NOT NULL DEFAULT '{}',
  installed_at   TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE(project_id, slug)
);
`);

export function regAll(sql, params = []) {
  return registry.prepare(sql).all(...params);
}
export function regGet(sql, params = []) {
  return registry.prepare(sql).get(...params);
}
export function regRun(sql, params = []) {
  return registry.prepare(sql).run(...params);
}

// ─── 项目库 ───
export const PROJECT_DATA_DIR = '.dev-board';

const PROJECT_SCHEMA = `
CREATE TABLE IF NOT EXISTS plan (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title      TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  priority   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'planning',
  stage_id   TEXT,
  config     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS plan_test_case (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  plan_id     TEXT NOT NULL,
  seq         INTEGER NOT NULL DEFAULT 0,
  case_id     TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  raw         TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_ptc_plan ON plan_test_case(plan_id);
CREATE INDEX IF NOT EXISTS idx_ptc_project ON plan_test_case(project_id);
CREATE TABLE IF NOT EXISTS stage (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS bug (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL,
  plan_id       TEXT,
  title         TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  steps         TEXT NOT NULL DEFAULT '',
  actual        TEXT NOT NULL DEFAULT '',
  expected      TEXT NOT NULL DEFAULT '',
  code_location TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT '',
  related_bugs  TEXT NOT NULL DEFAULT '[]',
  fix_info      TEXT NOT NULL DEFAULT '{}',
  env           TEXT NOT NULL DEFAULT '',
  severity      TEXT NOT NULL DEFAULT 'normal',
  status        TEXT NOT NULL DEFAULT 'open',
  focus         INTEGER NOT NULL DEFAULT 0,
  focus_reason  TEXT NOT NULL DEFAULT '',
  raw_md        TEXT NOT NULL DEFAULT '',
  archived      INTEGER NOT NULL DEFAULT 0,
  verified_at   TEXT,
  ai_fixed_at   TEXT,
  ai_opinion    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS script (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL,
  command    TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  params     TEXT NOT NULL DEFAULT '{}',
  timeout    INTEGER NOT NULL DEFAULT 300,
  gate       TEXT NOT NULL DEFAULT 'none',
  secret_params TEXT NOT NULL DEFAULT '[]',
  schedule       TEXT NOT NULL DEFAULT '',
  retry_policy   TEXT NOT NULL DEFAULT '{}',
  notify         TEXT NOT NULL DEFAULT '{}',
  params_schema  TEXT NOT NULL DEFAULT '[]',
  profiles       TEXT NOT NULL DEFAULT '[]',
  tags       TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS link (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL,
  source_type  TEXT NOT NULL,
  source_id    TEXT NOT NULL,
  script_id    TEXT NOT NULL,
  relation_type TEXT NOT NULL DEFAULT 'regression',
  created_at   TEXT NOT NULL,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS test_run (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  script_id   TEXT,
  bug_id      TEXT,
  plan_id     TEXT,
  test_case_id TEXT,
  kind        TEXT NOT NULL DEFAULT 'script',
  status      TEXT NOT NULL DEFAULT 'running',
  exit_code   INTEGER,
  output      TEXT NOT NULL DEFAULT '',
  script_snapshot TEXT NOT NULL DEFAULT '{}',
  duration_ms INTEGER,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  trigger_actor TEXT NOT NULL DEFAULT '',
  attempt     INTEGER NOT NULL DEFAULT 1,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  params_json TEXT NOT NULL DEFAULT '{}',
  env_fingerprint TEXT NOT NULL DEFAULT '{}',
  session_id TEXT NOT NULL DEFAULT '',
  summary     TEXT NOT NULL DEFAULT '',
  log_path    TEXT NOT NULL DEFAULT '',
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS attachment (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  filename   TEXT NOT NULL,
  path       TEXT NOT NULL,
  size       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doc (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  path       TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '',
  size       INTEGER NOT NULL DEFAULT 0,
  mtime      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS acceptance (
  key         TEXT PRIMARY KEY,
  id          TEXT NOT NULL,
  project_id  TEXT NOT NULL,
  series      TEXT NOT NULL DEFAULT '',
  section     TEXT NOT NULL DEFAULT '',
  must        TEXT NOT NULL DEFAULT '',
  forbid      TEXT NOT NULL DEFAULT '',
  method      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT '',
  test_file   TEXT NOT NULL DEFAULT '',
  test_type   TEXT NOT NULL DEFAULT '',
  test_status TEXT NOT NULL DEFAULT '',
  plan_ids    TEXT NOT NULL DEFAULT '[]',
  bug_ids     TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS requirement (
  key            TEXT PRIMARY KEY,
  id             TEXT NOT NULL,
  project_id     TEXT NOT NULL,
  kind           TEXT NOT NULL DEFAULT 'requirement',
  category       TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT '',
  basis          TEXT NOT NULL DEFAULT '',
  impl_status    TEXT NOT NULL DEFAULT '',
  acceptance_raw TEXT NOT NULL DEFAULT '',
  acceptance_ids TEXT NOT NULL DEFAULT '[]',
  related        TEXT NOT NULL DEFAULT '',
  plan_ids       TEXT NOT NULL DEFAULT '[]',
  bug_ids        TEXT NOT NULL DEFAULT '[]',
  extra          TEXT NOT NULL DEFAULT '{}',
  archived       INTEGER NOT NULL DEFAULT 0,
  verified_at    TEXT,
  ai_opinion     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  updated_at     TEXT,
  client_request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_plan_project ON plan(project_id);
CREATE INDEX IF NOT EXISTS idx_plan_category ON plan(category);
CREATE INDEX IF NOT EXISTS idx_bug_project ON bug(project_id);
CREATE INDEX IF NOT EXISTS idx_bug_plan ON bug(plan_id);
CREATE INDEX IF NOT EXISTS idx_bug_type ON bug(type);
CREATE INDEX IF NOT EXISTS idx_script_project ON script(project_id);
CREATE INDEX IF NOT EXISTS idx_link_project ON link(project_id);
CREATE INDEX IF NOT EXISTS idx_link_script ON link(script_id);
CREATE INDEX IF NOT EXISTS idx_run_project ON test_run(project_id);
CREATE INDEX IF NOT EXISTS idx_run_script ON test_run(script_id);
CREATE INDEX IF NOT EXISTS idx_att_owner ON attachment(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_doc_project ON doc(project_id);
CREATE INDEX IF NOT EXISTS idx_doc_category ON doc(category);
CREATE INDEX IF NOT EXISTS idx_acc_project ON acceptance(project_id);
CREATE INDEX IF NOT EXISTS idx_acc_series ON acceptance(series);
CREATE INDEX IF NOT EXISTS idx_acc_id ON acceptance(id);
CREATE TABLE IF NOT EXISTS test_group (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS test_case (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  group_id    TEXT,
  title       TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  module      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_req_id ON requirement(id);
CREATE INDEX IF NOT EXISTS idx_req_project ON requirement(project_id);
CREATE INDEX IF NOT EXISTS idx_req_kind ON requirement(kind);
CREATE INDEX IF NOT EXISTS idx_testgroup_project ON test_group(project_id);
CREATE INDEX IF NOT EXISTS idx_testcase_project ON test_case(project_id);
CREATE INDEX IF NOT EXISTS idx_testcase_group ON test_case(group_id);
-- 需求/验收变更留痕：派生表会被同步重建，变更历史必须独立成表
CREATE TABLE IF NOT EXISTS change_log (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_key  TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  action      TEXT NOT NULL,
  changes     TEXT NOT NULL DEFAULT '[]',
  operator    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_changelog_entity ON change_log(entity, entity_key);
-- 云端同步：outbox（v1 用快照式同步，保留表结构供后续增量）+ 状态 + 冲突记录
CREATE TABLE IF NOT EXISTS sync_state (
  project_id   TEXT PRIMARY KEY,
  provider     TEXT NOT NULL DEFAULT '',
  config       TEXT NOT NULL DEFAULT '{}',
  cursor       TEXT NOT NULL DEFAULT '',
  last_sync_at TEXT,
  last_status  TEXT NOT NULL DEFAULT '',
  last_error   TEXT NOT NULL DEFAULT '',
  sync_interval_min INTEGER,
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_conflicts (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_key  TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  local_version  INTEGER NOT NULL,
  remote_version INTEGER NOT NULL,
  payload     TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_entity ON sync_conflicts(entity, entity_key);
-- 同步手动合并冲突：双方自上次同步后都改过的分歧行，供弹窗手动选版本
CREATE TABLE IF NOT EXISTS sync_merge_conflict (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  table_name  TEXT NOT NULL,
  row_id      TEXT NOT NULL,
  local_json  TEXT NOT NULL DEFAULT '{}',
  remote_json TEXT NOT NULL DEFAULT '{}',
  resolution  TEXT NOT NULL DEFAULT '',
  resolved_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_merge_conflict_project ON sync_merge_conflict(project_id, created_at DESC);
-- 同步记录：每次同步（成功/失败）落一条，供前端分页查看与清除
CREATE TABLE IF NOT EXISTS sync_log (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  provider    TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT '',
  pushed      INTEGER,
  pulled      INTEGER,
  duration_ms INTEGER,
  error       TEXT NOT NULL DEFAULT '',
  started_at  TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_log_project ON sync_log(project_id, started_at DESC);
`;

const projectDbs = new Map(); // key: `${project.id}::${project.path}` → { db, project, dir, uploadsDir }

export function projectDataDir(projectPath) {
  return path.join(projectPath, PROJECT_DATA_DIR);
}

function ensureSchema(db) {
  db.exec(PROJECT_SCHEMA);
  migrateTestRun(db);
  migrateScriptDescription(db);
  migrateScriptGate(db);
  migrateExecutionColumns(db);
  migrateScriptAutomation(db);
  migrateScriptTags(db);
  migrateLibraryClientRequestId(db);
  migrateBugRawMd(db);
  migrateBugArchiveVerify(db);
  migrateBugAiOpinion(db);
  migrateBugAiFixedAt(db);
  migrateRequirementArchiveVerify(db);
  migrateRequirementTestGroupIds(db);
  migrateRequirementAiOpinion(db);
  migratePlanStageId(db);
  ensureStageTable(db);
  ensureRunIndexes(db);
  ensureScriptScheduleTable(db);
  ensureTriggerTokenTable(db);
  ensureApprovalTable(db);
  ensureSavedViewTable(db);
  migratePlanTestCases(db);
  ensureSyncStateTable(db);
  ensureSyncMergeConflictTable(db);
}
export { ensureSchema };

// 迁移资料表：老库补 client_request_id 幂等键列（新建库已在 PROJECT_SCHEMA 中包含）
function migrateLibraryClientRequestId(db) {
  for (const tbl of ['doc', 'acceptance', 'requirement']) {
    const cols = db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name);
    if (!cols.includes('client_request_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN client_request_id TEXT`);
    }
  }
}

// 迁移 bug：老库补 raw_md（原始 Markdown 章节原文，供文档下线后追溯）列
function migrateBugRawMd(db) {
  const cols = db.prepare('PRAGMA table_info(bug)').all().map((c) => c.name);
  if (!cols.includes('raw_md')) {
    db.exec("ALTER TABLE bug ADD COLUMN raw_md TEXT NOT NULL DEFAULT ''");
  }
}

// 迁移 bug：老库补归档（archived）与人工核验时间（verified_at）列
function migrateBugArchiveVerify(db) {
  const cols = db.prepare('PRAGMA table_info(bug)').all().map((c) => c.name);
  if (!cols.includes('archived')) db.exec('ALTER TABLE bug ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('verified_at')) db.exec('ALTER TABLE bug ADD COLUMN verified_at TEXT');
  if (!cols.includes('ai_fixed_at')) db.exec('ALTER TABLE bug ADD COLUMN ai_fixed_at TEXT');
}

// 迁移 requirement：老库补归档（archived）与人工核验时间（verified_at）列
function migrateRequirementArchiveVerify(db) {
  const cols = db.prepare('PRAGMA table_info(requirement)').all().map((c) => c.name);
  if (!cols.includes('archived')) db.exec('ALTER TABLE requirement ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('verified_at')) db.exec('ALTER TABLE requirement ADD COLUMN verified_at TEXT');
}
// 迁移 requirement：老库补测试用例组关联（test_group_ids）列
function migrateRequirementTestGroupIds(db) {
  const cols = db.prepare('PRAGMA table_info(requirement)').all().map((c) => c.name);
  if (!cols.includes('test_group_ids')) {
    db.exec("ALTER TABLE requirement ADD COLUMN test_group_ids TEXT NOT NULL DEFAULT '[]'");
  }
}

// 迁移 bug / requirement：老库补 AI 意见列（AI 生成的意见落库，详情页可回显）
function migrateBugAiOpinion(db) {
  const cols = db.prepare('PRAGMA table_info(bug)').all().map((c) => c.name);
  if (!cols.includes('ai_opinion')) db.exec('ALTER TABLE bug ADD COLUMN ai_opinion TEXT NOT NULL DEFAULT \'\'');
}
function migrateRequirementAiOpinion(db) {
  const cols = db.prepare('PRAGMA table_info(requirement)').all().map((c) => c.name);
  if (!cols.includes('ai_opinion')) db.exec("ALTER TABLE requirement ADD COLUMN ai_opinion TEXT NOT NULL DEFAULT ''");
}

// 迁移 bug：老库补 AI 修复时间（ai_fixed_at）列
function migrateBugAiFixedAt(db) {
  const cols = db.prepare('PRAGMA table_info(bug)').all().map((c) => c.name);
  if (!cols.includes('ai_fixed_at')) db.exec('ALTER TABLE bug ADD COLUMN ai_fixed_at TEXT');
}

// 迁移 plan：老库补阶段关联（stage_id）列
function migratePlanStageId(db) {
  const cols = db.prepare('PRAGMA table_info(plan)').all().map((c) => c.name);
  if (!cols.includes('stage_id')) {
    db.exec('ALTER TABLE plan ADD COLUMN stage_id TEXT');
  }
}

// 阶段表（老库补表；新库已在 PROJECT_SCHEMA 中包含）
function ensureStageTable(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS stage (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_stage_project ON stage(project_id);
  `);
}

// 保存的筛选视图（每页常用筛选条件存成命名视图，按项目隔离）
function ensureSavedViewTable(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS saved_view (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  page        TEXT NOT NULL,
  name        TEXT NOT NULL,
  query       TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_saved_view_page ON saved_view(project_id, page);
  `);
}

// MCP 高风险写操作的人工确认队列：AI 发起的 update/delete script 需在 Web 界面批准后才生效
function ensureApprovalTable(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS approval (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  entity      TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  payload     TEXT NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'pending',
  reason      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  decided_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_approval_project ON approval(project_id);
CREATE INDEX IF NOT EXISTS idx_approval_status ON approval(status);
  `);
}

// 计划验收用例字段提取：条目可以是字符串（用例编号）或对象 { id|case_id, title|name, detail|desc }
export function planCaseFields(item) {
  if (item === null || item === undefined) return { case_id: '', title: '', detail: '' };
  if (typeof item === 'string' || typeof item === 'number') return { case_id: String(item), title: '', detail: '' };
  if (typeof item !== 'object') return { case_id: String(item), title: '', detail: '' };
  return {
    case_id: String(item.id ?? item.case_id ?? ''),
    title: String(item.title ?? item.name ?? ''),
    detail: String(item.detail ?? item.desc ?? item.description ?? ''),
  };
}

// 迁移：plan.config.test_cases（JSON 列）→ plan_test_case 独立表（一行一条验收用例）。
// 老库一次性搬运：把 config.test_cases 拆成表行并从 config JSON 移除该键，之后以表为唯一权威；
// 搬完 config 里不再有 test_cases 数组，所以重复启动不会再触发（幂等）。
function migratePlanTestCases(db) {
  let rows = [];
  try {
    rows = db.prepare("SELECT id, project_id, config FROM plan WHERE json_valid(config) AND json_type(config, '$.test_cases') = 'array'").all();
  } catch { return; }
  if (!rows.length) return;
  const ins = db.prepare(`INSERT OR REPLACE INTO plan_test_case
    (id, project_id, plan_id, seq, case_id, title, detail, raw, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.exec('BEGIN');
  try {
    for (const p of rows) {
      let cfg;
      try { cfg = JSON.parse(p.config); } catch { continue; }
      const cases = Array.isArray(cfg && cfg.test_cases) ? cfg.test_cases : [];
      const ts = now();
      cases.forEach((item, i) => {
        const f = planCaseFields(item);
        ins.run(`${p.id}#${i + 1}`, p.project_id, p.id, i, f.case_id, f.title, f.detail, JSON.stringify(item ?? null), ts, ts);
      });
      delete cfg.test_cases;
      db.prepare('UPDATE plan SET config = ? WHERE id = ?').run(JSON.stringify(cfg), p.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// 迁移 script：老库补 description（功能详细说明）列
function migrateScriptDescription(db) {
  const cols = db.prepare('PRAGMA table_info(script)').all().map((c) => c.name);
  if (!cols.includes('description')) {
    db.exec("ALTER TABLE script ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
}

// 迁移 script：老库补确认门控（gate）与敏感参数（secret_params）列
function migrateScriptGate(db) {
  const cols = db.prepare('PRAGMA table_info(script)').all().map((c) => c.name);
  if (!cols.includes('gate')) {
    db.exec("ALTER TABLE script ADD COLUMN gate TEXT NOT NULL DEFAULT 'none'");
  }
  if (!cols.includes('secret_params')) {
    db.exec("ALTER TABLE script ADD COLUMN secret_params TEXT NOT NULL DEFAULT '[]'");
  }
}

// 迁移 test_run：老库补执行闭环增强列（耗时/触发来源/尝试次数/环境指纹/摘要/日志路径）
function migrateExecutionColumns(db) {
  const cols = db.prepare('PRAGMA table_info(test_run)').all().map((c) => c.name);
  const add = (name, ddl) => { if (!cols.includes(name)) db.exec(ddl); };
  add('duration_ms', 'ALTER TABLE test_run ADD COLUMN duration_ms INTEGER');
  add('trigger_source', "ALTER TABLE test_run ADD COLUMN trigger_source TEXT NOT NULL DEFAULT 'manual'");
  add('trigger_actor', "ALTER TABLE test_run ADD COLUMN trigger_actor TEXT NOT NULL DEFAULT ''");
  add('attempt', 'ALTER TABLE test_run ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1');
  add('max_attempts', 'ALTER TABLE test_run ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 1');
  add('params_json', 'ALTER TABLE test_run ADD COLUMN params_json TEXT NOT NULL DEFAULT \'{}\'');
  add('env_fingerprint', 'ALTER TABLE test_run ADD COLUMN env_fingerprint TEXT NOT NULL DEFAULT \'{}\'');
  add('summary', 'ALTER TABLE test_run ADD COLUMN summary TEXT NOT NULL DEFAULT \'\'');
  add('log_path', 'ALTER TABLE test_run ADD COLUMN log_path TEXT NOT NULL DEFAULT \'\'');
}

// 迁移 script：老库补调度/重试/通知/参数 schema/Profile 列
function migrateScriptAutomation(db) {
  const cols = db.prepare('PRAGMA table_info(script)').all().map((c) => c.name);
  const add = (name, ddl) => { if (!cols.includes(name)) db.exec(ddl); };
  add('schedule', "ALTER TABLE script ADD COLUMN schedule TEXT NOT NULL DEFAULT ''");
  add('retry_policy', "ALTER TABLE script ADD COLUMN retry_policy TEXT NOT NULL DEFAULT '{}'");
  add('notify', "ALTER TABLE script ADD COLUMN notify TEXT NOT NULL DEFAULT '{}'");
  add('params_schema', "ALTER TABLE script ADD COLUMN params_schema TEXT NOT NULL DEFAULT '[]'");
  add('profiles', "ALTER TABLE script ADD COLUMN profiles TEXT NOT NULL DEFAULT '[]'");
}

// 迁移 script：老库补标签（tags）列
function migrateScriptTags(db) {
  const cols = db.prepare('PRAGMA table_info(script)').all().map((c) => c.name);
  if (!cols.includes('tags')) {
    db.exec("ALTER TABLE script ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
  }
}

// 调度去重状态表（P4）：记录每个脚本上次触发的分钟，避免重启重复触发
function ensureScriptScheduleTable(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS script_schedule_state (
  script_id          TEXT PRIMARY KEY,
  last_fired_minute  TEXT,
  last_run_id        TEXT
);
  `);
}

// 入站触发令牌表（P3）：持久化 hash（明文不落库），支持过期与吊销
function ensureTriggerTokenTable(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS trigger_token (
  token_hash  TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_run_client_req ON test_run(client_request_id);
  `);
}

// test_run 重建表的目标列（顺序与 PROJECT_SCHEMA 的 test_run 一致；第二项是旧表没这列时的取值表达式，null = NULL）
// 建表列与 INSERT 列都从这一份清单生成，避免「建表少列 / INSERT 多列」漂移（评审 bug_76634acb）
const TEST_RUN_COLS = [
  ['id', null, 'TEXT PRIMARY KEY'],
  ['project_id', null, 'TEXT NOT NULL'],
  ['script_id', null, 'TEXT'],
  ['bug_id', null, 'TEXT'],
  ['plan_id', null, 'TEXT'],
  ['test_case_id', null, 'TEXT'],
  ['kind', "'script'", "TEXT NOT NULL DEFAULT 'script'"],
  ['status', "'running'", "TEXT NOT NULL DEFAULT 'running'"],
  ['exit_code', null, 'INTEGER'],
  ['output', "''", "TEXT NOT NULL DEFAULT ''"],
  ['script_snapshot', "'{}'", "TEXT NOT NULL DEFAULT '{}'"],
  ['duration_ms', null, 'INTEGER'],
  ['trigger_source', "'manual'", "TEXT NOT NULL DEFAULT 'manual'"],
  ['trigger_actor', "''", "TEXT NOT NULL DEFAULT ''"],
  ['attempt', '1', 'INTEGER NOT NULL DEFAULT 1'],
  ['max_attempts', '1', 'INTEGER NOT NULL DEFAULT 1'],
  ['params_json', "'{}'", "TEXT NOT NULL DEFAULT '{}'"],
  ['env_fingerprint', "'{}'", "TEXT NOT NULL DEFAULT '{}'"],
  ['session_id', "''", "TEXT NOT NULL DEFAULT ''"],
  ['summary', "''", "TEXT NOT NULL DEFAULT ''"],
  ['log_path', "''", "TEXT NOT NULL DEFAULT ''"],
  ['started_at', "''", 'TEXT NOT NULL'],
  ['finished_at', null, 'TEXT'],
  ['client_request_id', null, 'TEXT'],
];

// 迁移 test_run：老库 script_id 带 NOT NULL 约束或缺 plan_id/test_case_id 时重建表（保留已有数据）
function migrateTestRun(db) {
  const info = db.prepare('PRAGMA table_info(test_run)').all();
  const cols = info.map((c) => c.name);
  const scriptCol = info.find((c) => c.name === 'script_id');
  const scriptNullable = scriptCol && Number(scriptCol.notnull) === 0;
  const needsRebuild = !scriptNullable || !cols.includes('plan_id') || !cols.includes('test_case_id');
  if (needsRebuild) {
    // 旧表有哪些列就搬哪些列，没的列用默认值；旧表里该列是 NULL 的也补默认值（NOT NULL 列不能塞 NULL）
    const pick = ([name, fallback]) => {
      if (!cols.includes(name)) return fallback === null ? 'NULL' : fallback;
      return fallback === null ? name : `COALESCE(${name}, ${fallback})`;
    };
    const ddl = TEST_RUN_COLS.map(([name, , type]) => `          ${name} ${type}`).join(',\n');
    const insertCols = TEST_RUN_COLS.map(([name]) => name).join(', ');
    const selectCols = TEST_RUN_COLS.map(pick).join(', ');
    db.exec('BEGIN');
    try {
      db.exec(`
        DROP TABLE IF EXISTS test_run_new;
        CREATE TABLE test_run_new (
${ddl}
        );
        INSERT INTO test_run_new (${insertCols})
          SELECT ${selectCols}
          FROM test_run;
        DROP TABLE test_run;
        ALTER TABLE test_run_new RENAME TO test_run;
      `);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  const afterCols = db.prepare('PRAGMA table_info(test_run)').all().map((c) => c.name);
  if (!afterCols.includes('kind')) {
    db.exec("ALTER TABLE test_run ADD COLUMN kind TEXT NOT NULL DEFAULT 'script'");
  }
  if (!afterCols.includes('script_snapshot')) {
    db.exec("ALTER TABLE test_run ADD COLUMN script_snapshot TEXT NOT NULL DEFAULT '{}'");
  }
  if (!afterCols.includes('session_id')) {
    db.exec("ALTER TABLE test_run ADD COLUMN session_id TEXT NOT NULL DEFAULT ''");
  }
}

// test_run 索引兜底：历史重建表时索引会随旧表 DROP 丢失，每次开库补建（IF NOT EXISTS 幂等）
function ensureRunIndexes(db) {
  db.exec(`
CREATE INDEX IF NOT EXISTS idx_run_project ON test_run(project_id);
CREATE INDEX IF NOT EXISTS idx_run_script ON test_run(script_id);
CREATE INDEX IF NOT EXISTS idx_run_bug ON test_run(bug_id);
CREATE INDEX IF NOT EXISTS idx_run_plan ON test_run(plan_id);
CREATE INDEX IF NOT EXISTS idx_run_session ON test_run(session_id);
`);
}

// 同步状态表：补 sync_interval_min 列（老库迁移）
function ensureSyncStateTable(db) {
  const cols = db.prepare('PRAGMA table_info(sync_state)').all().map((c) => c.name);
  if (!cols.includes('sync_interval_min')) {
    db.exec('ALTER TABLE sync_state ADD COLUMN sync_interval_min INTEGER');
  }
}

// 同步手动合并冲突表：老库补表（新库已在 PROJECT_SCHEMA 中包含）
function ensureSyncMergeConflictTable(db) {
  const cols = db.prepare('PRAGMA table_info(sync_merge_conflict)').all().map((c) => c.name);
  if (!cols.length) {
    db.exec(`CREATE TABLE IF NOT EXISTS sync_merge_conflict (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL,
      local_json TEXT NOT NULL DEFAULT '{}', remote_json TEXT NOT NULL DEFAULT '{}',
      resolution TEXT NOT NULL DEFAULT '', resolved_at TEXT, created_at TEXT NOT NULL
    )`);
  }
}

// 打开（必要时创建）某项目的本地库
export function openProjectDb(project) {
  const key = `${project.id}::${project.path}`;
  const cached = projectDbs.get(key);
  if (cached) return cached;

  const dir = projectDataDir(project.path);
  const uploadsDir = path.join(dir, 'uploads');
  const logsDir = path.join(dir, 'logs');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'dev-board.db'));
  db.exec('PRAGMA busy_timeout = 10000;');
  db.exec('PRAGMA journal_mode = WAL;');
  ensureSchema(db);

  const entry = { db, project, dir, uploadsDir, logsDir };
  projectDbs.set(key, entry);
  return entry;
}

export function getProjectDb(projectId) {
  if (!projectId) return null;
  const project = regGet('SELECT * FROM project WHERE id = ?', [projectId]);
  if (!project) return null;
  return openProjectDb(project);
}

// 遍历全部项目的库（跨项目查询 / 按 id 定位用）
export function listProjectDbs() {
  const projects = regAll('SELECT * FROM project ORDER BY created_at DESC');
  const out = [];
  for (const p of projects) {
    try {
      out.push(openProjectDb(p));
    } catch (err) {
      console.error(`[db] 无法打开项目库 ${p.name} (${p.path}): ${err.message}`);
    }
  }
  return out;
}

// 关闭某项目的库连接（删除/改路径后调用）
export function closeProjectDbs(projectId) {
  for (const [key, entry] of projectDbs) {
    if (entry.project.id === projectId || key.startsWith(`${projectId}::`)) {
      try { entry.db.close(); } catch { /* 已关闭 */ }
      projectDbs.delete(key);
    }
  }
}

export function closeAllProjectDbs() {
  for (const entry of projectDbs.values()) {
    try { entry.db.close(); } catch { /* 已关闭 */ }
  }
  projectDbs.clear();
}

// 项目库通用查询封装（绑定到某个 entry）
// 资料库同步脚本会 DROP/CREATE doc/acceptance/requirement 三张派生表；
// 同一连接上紧接着执行 SELECT * 时，node:sqlite 可能仍持有旧列名缓存
// （表现为 "Cannot get name of column N"）。这里对该错误重试一次，强制重新读取 schema。
function isStaleSchemaError(e) {
  return /Cannot get name of column/i.test(String(e && e.message ? e.message : e));
}
function prepareAndRun(entry, sql, params, method) {
  try {
    return entry.db.prepare(sql)[method](...params);
  } catch (e) {
    if (!isStaleSchemaError(e)) throw e;
    try { entry.db.exec('PRAGMA schema_version'); } catch { /* ignore */ }
    return entry.db.prepare(sql)[method](...params);
  }
}
export function pAll(entry, sql, params = []) {
  return prepareAndRun(entry, sql, params, 'all');
}
export function pGet(entry, sql, params = []) {
  return prepareAndRun(entry, sql, params, 'get');
}
export function pRun(entry, sql, params = []) {
  return entry.db.prepare(sql).run(...params);
}

// 兼容旧调用：默认库（注册库）查询，仅用于 project 表
export function all(sql, params = []) {
  return regAll(sql, params);
}
export function get(sql, params = []) {
  return regGet(sql, params);
}
export function run(sql, params = []) {
  return regRun(sql, params);
}

export function now() {
  return new Date().toISOString();
}
