// db.js — 数据访问层：注册库（项目登记）+ 每项目独立本地数据库
//
// 存储约定（本地优先，数据不进 git）：
//   - 注册库：<dev-board>/server/data/registry.db   仅存 project 表（项目名 / 项目路径）
//   - 项目库：<项目目录>/.dev-board/dev-board.db     每个项目独立一个 SQLite，随项目本地存放
//   - 附件：  <项目目录>/.dev-board/uploads/
// 项目目录下的 .dev-board/ 应加入该项目的 .gitignore（本地数据，不提交）
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
fs.mkdirSync(DATA_DIR, { recursive: true });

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
  config     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT,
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
  status      TEXT NOT NULL DEFAULT 'running',
  exit_code   INTEGER,
  output      TEXT NOT NULL DEFAULT '',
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
  updated_at TEXT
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
  updated_at  TEXT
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
  created_at     TEXT NOT NULL,
  updated_at     TEXT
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
CREATE INDEX IF NOT EXISTS idx_req_id ON requirement(id);
CREATE INDEX IF NOT EXISTS idx_req_project ON requirement(project_id);
CREATE INDEX IF NOT EXISTS idx_req_kind ON requirement(kind);
`;

const projectDbs = new Map(); // key: `${project.id}::${project.path}` → { db, project, dir, uploadsDir }

export function projectDataDir(projectPath) {
  return path.join(projectPath, PROJECT_DATA_DIR);
}

function ensureSchema(db) {
  db.exec(PROJECT_SCHEMA);
  migrateTestRun(db);
  migrateScriptDescription(db);
}

// 迁移 script：老库补 description（功能详细说明）列
function migrateScriptDescription(db) {
  const cols = db.prepare('PRAGMA table_info(script)').all().map((c) => c.name);
  if (!cols.includes('description')) {
    db.exec("ALTER TABLE script ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
}

// 迁移 test_run：老库 script_id NOT NULL 且缺 test_case_id/plan_id 时重建表
function migrateTestRun(db) {
  const cols = db.prepare("PRAGMA table_info(test_run)").all().map((c) => c.name);
  const needs = !cols.includes('test_case_id') || !cols.includes('plan_id') || cols.includes('script_id') && db.prepare("SELECT 1 FROM test_run WHERE script_id IS NULL LIMIT 1").get();
  if (!needs) return;
  db.exec(`
    CREATE TABLE test_run_new (
      id          TEXT PRIMARY KEY,
      project_id  TEXT NOT NULL,
      script_id   TEXT,
      bug_id      TEXT,
      plan_id     TEXT,
      test_case_id TEXT,
      status      TEXT NOT NULL DEFAULT 'running',
      exit_code   INTEGER,
      output      TEXT NOT NULL DEFAULT '',
      started_at  TEXT NOT NULL,
      finished_at TEXT,
      client_request_id TEXT
    );
    INSERT INTO test_run_new (id, project_id, script_id, bug_id, status, exit_code, output, started_at, finished_at)
      SELECT id, project_id, script_id, bug_id, status, exit_code, output, started_at, finished_at FROM test_run;
    DROP TABLE test_run;
    ALTER TABLE test_run_new RENAME TO test_run;
  `);
}

// 打开（必要时创建）某项目的本地库
export function openProjectDb(project) {
  const key = `${project.id}::${project.path}`;
  const cached = projectDbs.get(key);
  if (cached) return cached;

  const dir = projectDataDir(project.path);
  const uploadsDir = path.join(dir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'dev-board.db'));
  ensureSchema(db);

  const entry = { db, project, dir, uploadsDir };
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
export function pAll(entry, sql, params = []) {
  return entry.db.prepare(sql).all(...params);
}
export function pGet(entry, sql, params = []) {
  return entry.db.prepare(sql).get(...params);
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
