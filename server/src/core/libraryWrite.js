// libraryWrite.js — 资料库写入层（doc / acceptance / requirement）
// 原则：AI 只走统一接口按字段录入；服务端负责「回写源 Markdown + 刷新 SQLite」，两边永远一致。
// - doc：正文落盘为项目内 .md 文件，并直接 upsert doc 行（立即生效，全量同步也保持一致）
// - acceptance / requirement：修改 docs/验收清单.md / docs/需求台账.md 的表格，
//   再异步调用 tools/sync_legend_library.py 由唯一权威解析器重建派生表（自动维护互链与 §12 映射）
// 所有写操作按项目串行执行，失败自动回滚源文件（Python 同步本身也在事务内原子提交）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  getProjectDb, listProjectDbs, pAll, pGet, pRun, now,
} from './db.js';
import {
  validateDoc, validateAcceptance, validateRequirement,
} from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SYNC_SCRIPT = path.resolve(__dirname, '../../../tools/sync_legend_library.py');
const MAX_DOC_CHARS = 800000;
const EXCLUDE_DIRS = new Set(['.git', '.dev-board', '.godot', 'node_modules', '__pycache__']);

// 与 tools/sync_legend_library.py 的 DOC_RULES / 兜底规则保持一致（正则均为通用语法）
const DOC_RULES = [
  [/^docs\/(PRD|数值表|验收清单|实现规格)\.md$/, '需求规格'],
  [/^docs\/规范\/|^docs\/指南\/|^docs\/auto-test\/|^AGENTS\.md$/, '规范'],
  [/^docs\/设计专项\/|^docs\/design\//, '设计'],
  [/^docs\/参考\//, '参考'],
  [/^docs\/decisions\//, '决策'],
  [/^docs\/reviews\/|^(架构缺口复核|需求完善度评审|wuxing-legend-未完成盘点|交接-半成品计划|UI-023-).*\.md$/, '评审报告'],
  [/^docs\/assets_catalog\//, '资产目录'],
  [/^docs\/plans\/(_archive\/)?README\.md$|^docs\/plans\/[^/]+\/README\.md$/, '计划索引'],
  [/^docs\/bugs\/README\.md$|^docs\/bugs\/00-|^docs\/bugs\/[^/]+\/待补全.*\.md$/, 'Bug 记录'],
  [/^docs\/reports\//, '测试报告'],
];

function specificDocCategory(rel) {
  for (const [re, cat] of DOC_RULES) if (re.test(rel)) return cat;
  return '';
}
function docCategory(rel) {
  const specific = specificDocCategory(rel);
  if (specific) return specific;
  if (/^docs\/[^/]+\.md$/.test(rel)) return '需求规格';
  return '';
}

function fieldError(field, message, notFound = false) {
  const r = { errors: [{ field, message }] };
  if (notFound) r.notFound = true;
  return r;
}
function errMessage(e) {
  return e && e.message ? e.message : String(e);
}
// P2-1：默认要求编号唯一；allow_duplicate_key=true 时保留旧行为（同步脚本静默加 __2 后缀）
function checkDuplicateKey(table, entry, id, excludeKey = null, allow = false) {
  if (allow) return null;
  const pid = entry.project.id;
  const conflict = excludeKey
    ? pGet(entry, `SELECT key FROM ${table} WHERE project_id = ? AND key <> ? AND (key = ? OR id = ?) LIMIT 1`, [pid, excludeKey, id, id])
    : pGet(entry, `SELECT key FROM ${table} WHERE project_id = ? AND (key = ? OR id = ?) LIMIT 1`, [pid, id, id]);
  if (!conflict) return null;
  return fieldError('id', `编号 ${id} 已存在，请使用唯一编号或改名`);
}
function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

const normalizeAcceptance = (r) => (r ? {
  ...r,
  plan_ids: parseJson(r.plan_ids, []),
  bug_ids: parseJson(r.bug_ids, []),
} : r);
const normalizeRequirement = (r) => (r ? {
  ...r,
  acceptance_ids: parseJson(r.acceptance_ids, []),
  plan_ids: parseJson(r.plan_ids, []),
  bug_ids: parseJson(r.bug_ids, []),
  extra: parseJson(r.extra, {}),
} : r);

// ─── 变更留痕 ───
// 派生表（requirement/acceptance）会被 Python 同步重建，变更历史必须写独立 change_log 表
const CHANGE_TRACKED = {
  requirement: ['title', 'status', 'basis', 'impl_status', 'acceptance_raw', 'related', 'section'],
  acceptance: ['must', 'forbid', 'method', 'status', 'section'],
};

export function diffChanges(entity, existing, body) {
  const fields = CHANGE_TRACKED[entity] || [];
  const changes = [];
  for (const f of fields) {
    // requirement 的章节存在 category 列，body 用 section；其余字段同名直比
    const oldRaw = entity === 'requirement' && f === 'section' ? existing?.category : existing?.[f];
    const newVal = body[f] !== undefined ? body[f] : oldRaw;
    if (String(oldRaw ?? '') !== String(newVal ?? '')) {
      changes.push({ field: f, old: String(oldRaw ?? ''), new: String(newVal ?? '') });
    }
  }
  return changes;
}

export function recordChangeLog(entry, { entity, entityKey, entityId, action = 'update', changes = [], operator = '' }) {
  if (!entity || !entityKey) return;
  const id = `cl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  pRun(entry,
    'INSERT INTO change_log (id, project_id, entity, entity_key, entity_id, action, changes, operator, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, entry.project.id, entity, entityKey, entityId, action, JSON.stringify(changes), operator, now()]);
}

function requireEntry(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return fieldError('project_id', '项目不存在', true);
  return { entry };
}

function findByClientRequestId(entry, table, key) {
  if (!key) return null;
  return pGet(entry, `SELECT * FROM ${table} WHERE client_request_id = ?`, [key]);
}

function locateRow(table, idOrKey, projectId) {
  const pk = table === 'doc' ? 'id' : 'key';
  if (projectId) {
    const { entry, errors } = requireEntry(projectId);
    if (errors) return { errors };
    const row = pGet(entry, `SELECT * FROM ${table} WHERE ${pk} = ?`, [idOrKey]);
    if (!row) return fieldError(pk, '记录不存在', true);
    return { entry, row };
  }
  for (const entry of listProjectDbs()) {
    const row = pGet(entry, `SELECT * FROM ${table} WHERE ${pk} = ?`, [idOrKey]);
    if (row) return { entry, row };
  }
  return fieldError(pk, '记录不存在', true);
}

// 同一项目的资料写入串行执行，避免并发改同一 Markdown 表格或并发重建派生表
const queues = new Map();
function enqueue(projectId, task) {
  const prev = queues.get(projectId) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  queues.set(projectId, next);
  next.finally(() => {
    if (queues.get(projectId) === next) queues.delete(projectId);
  }).catch(() => {});
  return next;
}

function safeWriteFile(absPath, content) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmp = `${absPath}.tmp-devboard-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, absPath);
  } finally {
    if (fs.existsSync(tmp)) {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

// 校验并规范化项目内相对路径，防止目录穿越与未收录目录
function normalizeRelDocPath(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return fieldError('path', 'path 必须是非空字符串');
  }
  const rel = input.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (rel.startsWith('/') || rel.startsWith('//') || /^[A-Za-z]:/.test(rel)) {
    return fieldError('path', 'path 必须是项目内相对路径，不能是绝对路径');
  }
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    return fieldError('path', 'path 不能包含空段、. 或 ..');
  }
  if (parts.some((p) => EXCLUDE_DIRS.has(p) || p.startsWith('.art'))) {
    return fieldError('path', 'path 不能位于 .git/.dev-board/node_modules 等忽略目录下');
  }
  if (!rel.endsWith('.md')) {
    return fieldError('path', 'path 必须以 .md 结尾（文档库只收录 Markdown 文件）');
  }
  return { rel, parts };
}

function defaultDocRelPath(category, title) {
  const base = String(title || '未命名文档')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 80) || '未命名文档';
  const dirByCat = {
    需求规格: 'docs',
    规范: 'docs/规范',
    参考: 'docs/参考',
    决策: 'docs/decisions',
    设计: 'docs/设计专项',
    评审报告: 'docs/reviews',
    资产目录: 'docs/assets_catalog',
    测试报告: 'docs/reports',
  };
  const dir = dirByCat[category] || 'docs';
  return `${dir}/${base}.md`;
}

function titleOfContent(content, absPath, category) {
  const m = /^#\s+(.+)$/m.exec(content);
  if (m) return m[1].trim().slice(0, 160);
  const name = path.basename(absPath);
  if (name.toLowerCase() === 'readme.md') {
    return `${path.basename(path.dirname(absPath))} · ${category}索引`;
  }
  return path.basename(name, path.extname(name)).slice(0, 160);
}

// 确保 Markdown 正文里的一级标题与期望 title 一致（保证下次同步 title_of 结果不变）
function syncFirstH1(content, title) {
  if (!title) return content;
  const h1 = `# ${String(title).replace(/[\r\n]+/g, ' ').trim()}`;
  if (/^#\s+.+$/m.test(content)) {
    return content.replace(/^#\s+.+$/m, h1);
  }
  return `${h1}\n\n${content.replace(/^\s+/, '')}`;
}

// ─── Markdown 表格解析与序列化（与 Python parse_tables 行为一致，并记录行号位置） ───
function isSep(s) {
  const t = s.trim().replace(/^\|+/, '').replace(/\|+$/, '').replace(/ /g, '');
  return !!t && t.split('|').every((c) => c.includes('-') && /^[-:]+$/.test(c));
}
function parseCells(s) {
  return s.trim().replace(/^\|+/, '').replace(/\|+$/, '').split('|').map((c) => c.trim());
}
function parseMarkdown(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const tables = [];
  let cur = null;
  let section = '';
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (s.startsWith('#')) {
      section = s.replace(/^#+\s*/, '').trim();
      cur = null;
      continue;
    }
    if (s.startsWith('|') && i + 1 < lines.length && isSep(lines[i + 1])) {
      cur = { headers: parseCells(s), section, startLine: i, endLine: i, rows: [] };
      tables.push(cur);
      continue;
    }
    if (cur !== null) {
      if (s.startsWith('|')) {
        cur.endLine = i;
        if (isSep(s)) continue;
        const cells = parseCells(s);
        while (cells.length < cur.headers.length) cells.push('');
        cur.rows.push(cells);
      } else {
        cur = null;
      }
    }
  }
  return { lines, eol, tables };
}

function escCell(v) {
  return String(v ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '<br>')
    .replace(/\|/g, '｜')
    .trim();
}

function renderTableLines(headers, rows) {
  const w = headers.length;
  const pad = (r) => {
    const copy = r.slice(0, Math.max(w, r.length));
    while (copy.length < w) copy.push('');
    return `| ${copy.join(' | ')} |`;
  };
  return [
    pad(headers),
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(pad),
  ];
}

// 按别名优先级找列；找不到且需要写入非空值时追加标准列，返回列下标（无需写入返回 -1）
function resolveCol(table, aliases, canonical, value, forceEnsure = false) {
  for (const name of aliases) {
    const idx = table.headers.indexOf(name);
    if (idx !== -1) return idx;
  }
  const needAdd = value !== undefined && value !== '' && value !== null;
  if (!needAdd && !forceEnsure) return -1;
  table.headers.push(canonical);
  for (const r of table.rows) {
    while (r.length < table.headers.length - 1) r.push('');
    r.push('');
  }
  return table.headers.length - 1;
}

function setCell(row, idx, value) {
  if (idx < 0 || value === undefined) return;
  while (row.length <= idx) row.push('');
  row[idx] = escCell(value);
}

function commitTableEdit(parsed, table, tableLines) {
  parsed.lines.splice(table.startLine, table.endLine - table.startLine + 1, ...tableLines);
  return `${parsed.lines.join(parsed.eol)}`;
}

function cleanSection(s) {
  return String(s || '').replace(/^#+\s*/, '').trim();
}

function findHeading(lines, sectionText) {
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (s.startsWith('#') && cleanSection(s) === sectionText) return i;
  }
  return -1;
}

function appendNewTableSection(lines, sectionName, headers, rows) {
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  lines.push('', `## ${sectionName}`, '', ...renderTableLines(headers, rows));
  return lines.join('\n');
}

function insertTableUnderHeading(lines, headingIdx, headers, rows) {
  lines.splice(headingIdx + 1, 0, '', ...renderTableLines(headers, rows));
}

// ─── acceptance：写回 docs/验收清单.md ───
const ACC_ID_ALIASES = ['编号', '验收编号'];

function isAccItemTable(t) {
  return (t.headers.includes('编号') || t.headers.includes('验收编号')) && !t.headers.includes('测试文件');
}
function cellByAliases(table, row, aliases) {
  for (const a of aliases) {
    const idx = table.headers.indexOf(a);
    if (idx !== -1) return row[idx] || '';
  }
  return '';
}

// 按 Python build_acceptance 的 key 规则定位行在源文件中的精确位置
function findAccRowInTables(tables, targetKey) {
  const items = [];
  for (const t of tables) {
    if (!isAccItemTable(t)) continue;
    for (let ri = 0; ri < t.rows.length; ri++) {
      const aid = cellByAliases(t, t.rows[ri], ACC_ID_ALIASES).trim();
      if (!aid || !/^[A-Za-z0-9.-]+$/.test(aid)) continue;
      items.push({ table: t, rowIdx: ri, aid });
    }
  }
  const used = new Set();
  for (const it of items) {
    let ukey = it.aid;
    if (used.has(ukey)) {
      let n = 2;
      while (used.has(`${it.aid}__${n}`)) n += 1;
      ukey = `${it.aid}__${n}`;
    }
    used.add(ukey);
    if (ukey === targetKey) return { table: it.table, rowIdx: it.rowIdx };
  }
  return null;
}

function buildAccRowValues(table, payload, onlyDefined) {
  const setIf = (aliases, canonical, value) => {
    const col = resolveCol(table, aliases, canonical, value);
    return col;
  };
  const cols = {
    id: resolveCol(table, ACC_ID_ALIASES, '编号', payload.id, true),
    must: setIf(['必须项', '验收项', '必须项/禁止项'], '必须项', payload.must),
    forbid: setIf(['禁止项', '禁止项/边界'], '禁止项', payload.forbid),
    method: setIf(['验收方式'], '验收方式', payload.method),
    status: setIf(['状态'], '状态', payload.status),
  };
  return cols;
}

function applyAcceptanceCreate(text, payload) {
  const parsed = parseMarkdown(text || '# 验收清单\n');
  let section = payload.section ? cleanSection(payload.section) : '';
  let target = null;

  if (section) {
    target = parsed.tables.find((t) => isAccItemTable(t) && t.section === section);
  } else {
    section = '补充验收条目';
    target = parsed.tables.find((t) => isAccItemTable(t) && t.section === section);
  }

  if (target) {
    const cols = buildAccRowValues(target, payload, true);
    const newRow = new Array(target.headers.length).fill('');
    setCell(newRow, cols.id, payload.id);
    setCell(newRow, cols.must, payload.must);
    setCell(newRow, cols.forbid, payload.forbid);
    setCell(newRow, cols.method, payload.method);
    setCell(newRow, cols.status, payload.status);
    target.rows.push(newRow);
    return { text: commitTableEdit(parsed, target, renderTableLines(target.headers, target.rows)), section };
  }

  const headers = ['编号', '必须项', '禁止项', '验收方式', '状态'];
  const dummyTable = { headers: [...headers] };
  const cols = buildAccRowValues(dummyTable, payload, true);
  // dummyTable.headers 可能追加了列，保持与 headers 同步
  const finalHeaders = dummyTable.headers;
  const newRow = new Array(finalHeaders.length).fill('');
  setCell(newRow, cols.id, payload.id);
  setCell(newRow, cols.must, payload.must);
  setCell(newRow, cols.forbid, payload.forbid);
  setCell(newRow, cols.method, payload.method);
  setCell(newRow, cols.status, payload.status);

  if (payload.section) {
    const headingIdx = findHeading(parsed.lines, section);
    if (headingIdx === -1) {
      return fieldError('section', `docs/验收清单.md 中找不到章节「${section}」；可省略 section 自动归入「补充验收条目」，或传入已有章节名`);
    }
    insertTableUnderHeading(parsed.lines, headingIdx, finalHeaders, [newRow]);
    return { text: parsed.lines.join(parsed.eol), section };
  }

  const hasEol = parsed.eol === '\r\n' ? '\r\n' : '\n';
  // 保持原文件换行风格追加新章节
  const block = `${hasEol}${hasEol}## ${section}${hasEol}${hasEol}${renderTableLines(finalHeaders, [newRow]).join(hasEol)}`;
  return { text: parsed.lines.join(parsed.eol).replace(/\s*$/, '') + block + hasEol, section };
}

function applyAcceptanceUpdate(text, existing, payload) {
  const parsed = parseMarkdown(text);
  const found = findAccRowInTables(parsed.tables, existing.key);
  if (!found) {
    return fieldError('key', `docs/验收清单.md 中未找到 key=${existing.key} 对应的表格行（可能源文件已被手工改动）；请先调用 sync_library 同步后再改`);
  }
  const { table, rowIdx } = found;
  const patch = {
    id: payload.id !== undefined ? payload.id : existing.id,
    must: payload.must,
    forbid: payload.forbid,
    method: payload.method,
    status: payload.status,
  };
  const cols = buildAccRowValues(table, patch, true);
  // buildAccRowValues 可能给 headers 追加了列，扩展当前行长度
  while (table.rows[rowIdx].length < table.headers.length) table.rows[rowIdx].push('');
  const row = table.rows[rowIdx];
  if (payload.id !== undefined) setCell(row, cols.id, payload.id);
  setCell(row, cols.must, payload.must);
  setCell(row, cols.forbid, payload.forbid);
  setCell(row, cols.method, payload.method);
  setCell(row, cols.status, payload.status);
  return { text: commitTableEdit(parsed, table, renderTableLines(table.headers, table.rows)) };
}

// ─── requirement：写回 docs/需求台账.md ───
function isReqKindTable(t, kind) {
  const h = t.headers;
  if (kind === 'requirement') return h.includes('编号') && h.includes('标题') && h.includes('验收编号');
  if (kind === 'pending') return h.includes('编号') && h.includes('待拍板事项');
  if (kind === 'decision') return h.includes('编号') && h.includes('决策');
  if (kind === 'anomaly') return h.includes('编号') && h.includes('类型') && h.includes('涉及条目');
  return false;
}
function isAnyReqTable(t) {
  return ['requirement', 'pending', 'decision', 'anomaly'].some((k) => isReqKindTable(t, k));
}

function findReqRowInTables(tables, targetKey) {
  const seen = new Set();
  for (const t of tables) {
    if (!isAnyReqTable(t)) continue;
    for (let ri = 0; ri < t.rows.length; ri++) {
      const rid = (cellByAliases(t, t.rows[ri], ['编号']) || '').trim();
      if (!rid) continue;
      let ukey = rid;
      if (seen.has(ukey)) {
        let n = 2;
        while (seen.has(`${rid}__${n}`)) n += 1;
        ukey = `${rid}__${n}`;
      }
      seen.add(ukey);
      if (ukey === targetKey) return { table: t, rowIdx: ri };
    }
  }
  return null;
}

function canonicalReqHeaders(kind) {
  switch (kind) {
    case 'pending': return ['编号', '待拍板事项', '冲突/缺口', '影响面', '建议（仅供参考）', '验收编号'];
    case 'decision': return ['编号', '决策', '影响条目', '依据文档', '验收编号'];
    case 'anomaly': return ['编号', '类型', '涉及条目', '事实', '处理', '验收编号', '关联 bug/计划'];
    default: return ['编号', '标题', '状态', '依据文档', '实现状态', '验收编号', '关联 bug/计划'];
  }
}

function reqFieldSpecs(kind, p, isPartialUpdate) {
  const specs = [
    { key: 'id', value: p.id, aliases: ['编号'], canonical: '编号', ensure: true },
  ];
  if (kind === 'requirement') {
    specs.push(
      { key: 'title', value: p.title, aliases: ['标题'], canonical: '标题' },
      { key: 'status', value: p.status, aliases: ['状态'], canonical: '状态' },
      { key: 'basis', value: p.basis, aliases: ['依据文档', '冲突/缺口', '事实'], canonical: '依据文档' },
      { key: 'impl_status', value: p.impl_status, aliases: ['实现状态'], canonical: '实现状态' },
      { key: 'acceptance_raw', value: p.acceptance_raw, aliases: ['验收编号'], canonical: '验收编号' },
      { key: 'related', value: p.related, aliases: ['关联 bug/计划', '影响条目', '影响面'], canonical: '关联 bug/计划' },
    );
  } else if (kind === 'pending') {
    specs.push(
      { key: 'title', value: p.title, aliases: ['待拍板事项'], canonical: '待拍板事项' },
      { key: 'basis', value: p.basis, aliases: ['依据文档', '冲突/缺口', '事实'], canonical: '冲突/缺口' },
      { key: 'related', value: p.related, aliases: ['关联 bug/计划', '影响条目', '影响面'], canonical: '影响面' },
      { key: 'impl_status', value: p.impl_status, aliases: ['建议（仅供参考）'], canonical: '建议（仅供参考）' },
      { key: 'acceptance_raw', value: p.acceptance_raw, aliases: ['验收编号'], canonical: '验收编号' },
    );
  } else if (kind === 'decision') {
    specs.push(
      { key: 'title', value: p.title, aliases: ['决策'], canonical: '决策' },
      { key: 'related', value: p.related, aliases: ['关联 bug/计划', '影响条目', '影响面'], canonical: '影响条目' },
      { key: 'basis', value: p.basis, aliases: ['依据文档', '冲突/缺口', '事实'], canonical: '依据文档' },
      { key: 'acceptance_raw', value: p.acceptance_raw, aliases: ['验收编号'], canonical: '验收编号' },
    );
  } else if (kind === 'anomaly') {
    const typ = p.type !== undefined ? p.type : p.status;
    specs.push(
      { key: 'type', value: typ, aliases: ['类型'], canonical: '类型' },
      { key: 'title', value: p.title, aliases: ['涉及条目'], canonical: '涉及条目' },
      { key: 'basis', value: p.basis, aliases: ['依据文档', '冲突/缺口', '事实'], canonical: '事实' },
      { key: 'impl_status', value: p.impl_status, aliases: ['处理'], canonical: '处理' },
      { key: 'acceptance_raw', value: p.acceptance_raw, aliases: ['验收编号'], canonical: '验收编号' },
      { key: 'related', value: p.related, aliases: ['关联 bug/计划', '影响条目', '影响面'], canonical: '关联 bug/计划' },
    );
  }
  // 更新时只改调用方显式传入的字段（保证表格里原有的其他列不被误清空）
  return specs.filter((s) => !isPartialUpdate || p[s.key] !== undefined || (s.key === 'type' && (p.type !== undefined || p.status !== undefined)));
}

// 跨 kind 字段合理性检查：避免解析器固定值的列被静默忽略
function checkReqKindFields(kind, body) {
  if (kind === 'decision' && body.impl_status) {
    return fieldError('impl_status', 'kind=decision 无实现状态列（解析器固定为空），请写入 basis（依据）或 related（影响条目）');
  }
  if (body.status !== undefined && body.status !== '') {
    if (kind === 'pending' && body.status !== '待拍板') {
      return fieldError('status', 'kind=pending 的状态固定为「待拍板」，请勿传其他状态');
    }
    if (kind === 'decision' && body.status !== '已裁决') {
      return fieldError('status', 'kind=decision 的状态固定为「已裁决」，请勿传其他状态');
    }
  }
  return null;
}

function defaultReqSection(kind) {
  return {
    requirement: '补充需求',
    pending: '待拍板清单（补充）',
    decision: '产品裁决（补充）',
    anomaly: '异常条目（补充）',
  }[kind] || '补充需求';
}

function writeSpecs(table, row, specs) {
  // 先解析/补齐所需列（resolveCol 可能会给 table.headers 与已有行追加列）
  const resolved = specs.map((s) => ({
    value: s.value,
    idx: resolveCol(table, s.aliases, s.canonical, s.value, !!s.ensure),
  }));
  while (row.length < table.headers.length) row.push('');
  for (const { idx, value } of resolved) {
    if (idx >= 0 && value !== undefined) setCell(row, idx, value);
  }
}

function applyRequirementCreate(text, kind, payload) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const parsed = parseMarkdown(text || `# 需求台账${eol}`);
  let section = payload.section ? cleanSection(payload.section) : '';
  let target = null;

  if (section) {
    target = parsed.tables.find((t) => isReqKindTable(t, kind) && t.section === section);
  } else if (kind !== 'requirement') {
    target = parsed.tables.find((t) => isReqKindTable(t, kind));
    if (target) section = target.section;
    else section = defaultReqSection(kind);
  } else {
    section = defaultReqSection(kind);
    target = parsed.tables.find((t) => isReqKindTable(t, kind) && t.section === section);
  }

  if (target) {
    const row = new Array(target.headers.length).fill('');
    writeSpecs(target, row, reqFieldSpecs(kind, payload, false));
    target.rows.push(row);
    return { text: commitTableEdit(parsed, target, renderTableLines(target.headers, target.rows)), section };
  }

  const tmpTable = { headers: canonicalReqHeaders(kind), rows: [] };
  const finalRow = [];
  writeSpecs(tmpTable, finalRow, reqFieldSpecs(kind, payload, false));

  if (payload.section) {
    const headingIdx = findHeading(parsed.lines, section);
    if (headingIdx === -1) {
      return fieldError('section', `docs/需求台账.md 中找不到章节「${section}」；可省略 section 自动归类，或传入已有章节名`);
    }
    insertTableUnderHeading(parsed.lines, headingIdx, tmpTable.headers, [finalRow]);
    return { text: parsed.lines.join(parsed.eol), section };
  }

  while (parsed.lines.length && parsed.lines[parsed.lines.length - 1].trim() === '') parsed.lines.pop();
  const block = [
    '', `## ${section}`, '',
    ...renderTableLines(tmpTable.headers, [finalRow]),
  ].join(eol);
  return { text: parsed.lines.join(eol) + block + eol, section };
}

function applyRequirementUpdate(text, existing, kind, payload) {
  const parsed = parseMarkdown(text);
  const found = findReqRowInTables(parsed.tables, existing.key);
  if (!found) {
    return fieldError('key', `docs/需求台账.md 中未找到 key=${existing.key} 对应的表格行（可能源文件已被手工改动）；请先调用 sync_library 同步后再改`);
  }
  const { table, rowIdx } = found;
  writeSpecs(table, table.rows[rowIdx], reqFieldSpecs(kind, payload, true));
  return { text: commitTableEdit(parsed, table, renderTableLines(table.headers, table.rows)) };
}

// ─── 调用权威 Python 解析器同步派生表（异步，不阻塞 Express 事件循环） ───
function runPythonSync(entry) {
  return new Promise((resolve, reject) => {
    const pyBin = process.env.PYTHON_BIN || 'python';
    const dbFile = path.join(entry.dir, 'dev-board.db');
    const args = [
      '-B', SYNC_SCRIPT,
      '--project-root', entry.project.path,
      '--db', dbFile,
      '--project-id', entry.project.id,
    ];
    let out = '';
    let err = '';
    let settled = false;
    const child = spawn(pyBin, args, { cwd: path.dirname(SYNC_SCRIPT), windowsHide: true, shell: false });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error('同步超时（120s）'));
    }, 120000);

    child.stdout.on('data', (d) => { out = (out + d.toString('utf8')).slice(-20000); });
    child.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-20000); });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法启动 Python 同步脚本（${pyBin}）：${e.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`同步脚本退出码 ${code}：${(err || out).trim().slice(-1000)}`));
    });
  });
}

// ─── 公开 API：doc ───
export async function createDoc(body) {
  try {
    body = body || {};
    const errors = validateDoc(body);
    if (errors.length) return { errors };
    const { entry, errors: pErr } = requireEntry(body.project_id);
    if (errorsFrom(pErr)) return { errors: pErr };
    const pid = entry.project.id;

    return await enqueue(pid, async () => {
      const dup = findByClientRequestId(entry, 'doc', body.client_request_id);
      if (dup) return { data: dup };

      let category = body.category || '';
      let rel;
      if (body.path !== undefined) {
        const np = normalizeRelDocPath(body.path);
        if (np.errors) return np;
        rel = np.rel;
      } else {
        const rawTitle = body.title || ( /^#\s+(.+)$/m.exec(body.content || '')?.[1] || '' ).trim();
        rel = defaultDocRelPath(category, rawTitle);
      }

      const abs = path.resolve(entry.project.path, rel);
      const relCheck = path.relative(entry.project.path, abs);
      if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        return fieldError('path', 'path 解析后超出项目根目录');
      }

      const specificCat = specificDocCategory(rel);
      if (category && specificCat && category !== specificCat) {
        return fieldError('category', `路径 ${rel} 按规则固定归属「${specificCat}」，与传入 category「${category}」不一致；请改用该分类的目录或调整 category`);
      }
      category = specificCat || category || docCategory(rel) || '需求规格';

      const pathOwner = pGet(entry, 'SELECT id FROM doc WHERE project_id = ? AND path = ?', [pid, rel]);
      if (pathOwner) {
        return fieldError('path', `路径 ${rel} 已存在文档（id=${pathOwner.id}），修改请用 PUT /api/docs/${pathOwner.id} 或 update_doc`);
      }

      let content = String(body.content).slice(0, MAX_DOC_CHARS);
      if (body.title) content = syncFirstH1(content, body.title);
      const title = titleOfContent(content, abs, category);
      const did = body.id ? String(body.id) : 'doc_' + crypto.createHash('md5').update(rel, 'utf8').digest('hex').slice(0, 12);
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(did)) {
        return fieldError('id', '自定义文档 id 只允许字母、数字、下划线、点、短横线（最长 64）');
      }
      if (pGet(entry, 'SELECT id FROM doc WHERE id = ?', [did])) {
        return fieldError('id', `文档 id=${did} 已存在`);
      }

      const oldAbs = path.join(entry.project.path, rel);
      const existedFile = fs.existsSync(oldAbs);
      const prevFileText = existedFile ? fs.readFileSync(oldAbs, 'utf8') : null;
      try {
        safeWriteFile(abs, content);
        const st = fs.statSync(abs);
        const ts = now();
        pRun(entry,
          `INSERT INTO doc (id, project_id, category, title, path, content, size, mtime, created_at, updated_at, client_request_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [did, pid, category, title, rel, content, st.size, st.mtime.toISOString(), ts, ts, body.client_request_id || null]);
      } catch (e) {
        if (existedFile && prevFileText !== null) safeWriteFile(abs, prevFileText);
        else if (fs.existsSync(abs)) fs.unlinkSync(abs);
        throw e;
      }
      return { data: pGet(entry, 'SELECT * FROM doc WHERE id = ?', [did]) };
    });
  } catch (e) {
    return fieldError('server', `文档新增失败：${errMessage(e)}`);
  }
}

function errorsFrom(x) {
  return Array.isArray(x) && x.length > 0;
}

export async function updateDoc(id, body) {
  try {
    body = body || {};
    const errors = validateDoc(body, { partial: true });
    if (errors.length) return { errors };
    if (body.id !== undefined && body.id !== id) {
      return fieldError('id', 'doc 主键 id 不可修改；如需换路径请修改 path 字段');
    }
    if (!body.project_id) return fieldError('project_id', '更新资料必须传 project_id（资料编号可能跨项目重复，避免误改）');
    const loc = locateRow('doc', id, body.project_id);
    if (loc.errors) return { errors: loc.errors };
    const { entry, row: existing } = loc;
    const pid = entry.project.id;

    return await enqueue(pid, async () => {
      if (body.client_request_id && body.client_request_id === existing.client_request_id) {
        return { data: pGet(entry, 'SELECT * FROM doc WHERE id = ?', [id]) };
      }
      let rel = existing.path;
      if (body.path !== undefined) {
        const np = normalizeRelDocPath(body.path);
        if (np.errors) return np;
        rel = np.rel;
      }
      if (rel !== existing.path) {
        const owner = pGet(entry, 'SELECT id FROM doc WHERE project_id = ? AND path = ? AND id <> ?', [pid, rel, id]);
        if (owner) return fieldError('path', `路径 ${rel} 已被其他文档（id=${owner.id}）占用`);
      }

      const specificCat = specificDocCategory(rel);
      let category = body.category !== undefined ? body.category : existing.category;
      if (category && specificCat && category !== specificCat) {
        return fieldError('category', `路径 ${rel} 按规则固定归属「${specificCat}」，与目标 category「${category}」不一致`);
      }
      category = specificCat || category || docCategory(rel) || '需求规格';

      const oldAbs = path.join(entry.project.path, existing.path);
      const newAbs = path.resolve(entry.project.path, rel);
      let content = body.content !== undefined
        ? String(body.content).slice(0, MAX_DOC_CHARS)
        : (fs.existsSync(oldAbs) ? fs.readFileSync(oldAbs, 'utf8') : existing.content);
      const nextTitle = body.title !== undefined ? body.title : existing.title;
      if (body.title !== undefined) content = syncFirstH1(content, nextTitle);
      const title = titleOfContent(content, newAbs, category);

      const prevOldText = fs.existsSync(oldAbs) ? fs.readFileSync(oldAbs, 'utf8') : null;
      const prevNewText = fs.existsSync(newAbs) ? fs.readFileSync(newAbs, 'utf8') : null;
      try {
        safeWriteFile(newAbs, content);
        if (newAbs !== oldAbs && fs.existsSync(oldAbs)) fs.unlinkSync(oldAbs);
        const st = fs.statSync(newAbs);
        const ts = now();
        pRun(entry,
          `UPDATE doc SET category = ?, title = ?, path = ?, content = ?, size = ?, mtime = ?, updated_at = ? WHERE id = ?`,
          [category, title, rel, content, st.size, st.mtime.toISOString(), ts, id]);
      } catch (e) {
        try {
          if (prevOldText !== null) safeWriteFile(oldAbs, prevOldText);
          else if (fs.existsSync(oldAbs)) fs.unlinkSync(oldAbs);
          if (newAbs !== oldAbs) {
            if (prevNewText !== null) safeWriteFile(newAbs, prevNewText);
            else if (fs.existsSync(newAbs)) fs.unlinkSync(newAbs);
          }
        } catch { /* ignore rollback failure */ }
        throw e;
      }
      return { data: pGet(entry, 'SELECT * FROM doc WHERE id = ?', [id]) };
    });
  } catch (e) {
    return fieldError('server', `文档更新失败：${errMessage(e)}`);
  }
}

// 删除文档：把源 Markdown 移入项目 .dev-board/trash/<时间戳>/<原相对路径>（可恢复；该目录在同步排除列表内，不会被重新收录）
function trashDocFile(entry, relPath) {
  const projectRoot = path.resolve(entry.project.path);
  const abs = path.resolve(projectRoot, relPath);
  const relCheck = path.relative(projectRoot, abs);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return fieldError('path', '文档路径解析后超出项目根目录，拒绝删除');
  }
  if (!fs.existsSync(abs)) return { abs, trashAbs: null, trashed: null };
  const stamp = now().replace(/[-:]/g, '').replace(/\..*$/, '').replace(/\+.*$/, '') || String(Date.now());
  const baseTrashAbs = path.join(projectRoot, '.dev-board', 'trash', stamp, relPath);
  fs.mkdirSync(path.dirname(baseTrashAbs), { recursive: true });
  let trashAbs = baseTrashAbs;
  let n = 2;
  const ext = path.extname(baseTrashAbs);
  while (fs.existsSync(trashAbs)) {
    trashAbs = `${baseTrashAbs.slice(0, baseTrashAbs.length - ext.length)}-${n}${ext}`;
    n += 1;
  }
  try {
    fs.renameSync(abs, trashAbs);
  } catch {
    fs.copyFileSync(abs, trashAbs);
    fs.unlinkSync(abs);
  }
  return { abs, trashAbs, trashed: path.relative(projectRoot, trashAbs).replace(/\\/g, '/') };
}

export async function deleteDoc(id, body) {
  try {
    body = body || {};
    if (!body.project_id) return fieldError('project_id', '删除资料必须传 project_id（资料编号可能跨项目重复，避免误删）');
    const loc = locateRow('doc', id, body.project_id);
    if (loc.errors) return loc;
    const { entry } = loc;
    const pid = entry.project.id;

    return await enqueue(pid, async () => {
      const row = pGet(entry, 'SELECT * FROM doc WHERE id = ?', [id]);
      if (!row) return fieldError('id', '记录不存在', true);
      const moved = trashDocFile(entry, row.path);
      if (moved.errors) return moved;
      try {
        pRun(entry, 'DELETE FROM doc WHERE id = ?', [id]);
      } catch (e) {
        // 库删除失败：把源文件移回原位，保证文件与记录一致
        if (moved.trashAbs && fs.existsSync(moved.trashAbs)) {
          try {
            fs.mkdirSync(path.dirname(moved.abs), { recursive: true });
            fs.renameSync(moved.trashAbs, moved.abs);
          } catch { /* ignore rollback failure */ }
        }
        throw e;
      }
      return { data: { deleted: true, id: row.id, path: row.path, trashed_to: moved.trashed } };
    });
  } catch (e) {
    return fieldError('server', `文档删除失败：${errMessage(e)}`);
  }
}

// ─── 公开 API：acceptance ───
export async function createAcceptance(body) {
  body = body || {};
  const errors = validateAcceptance(body);
  if (errors.length) return { errors };
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (errorsFrom(pErr)) return { errors: pErr };
  const pid = entry.project.id;

  return enqueue(pid, async () => {
    try {
      const dup = findByClientRequestId(entry, 'acceptance', body.client_request_id);
      if (dup) return { data: normalizeAcceptance(dup) };
      const keyConflict = checkDuplicateKey('acceptance', entry, body.id, null, body.allow_duplicate_key === true);
      if (keyConflict) return keyConflict;

      const srcFile = path.join(entry.project.path, 'docs', '验收清单.md');
      const oldText = fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8') : '';
      const beforeKeys = new Set(pAll(entry, 'SELECT key FROM acceptance WHERE project_id = ?', [pid]).map((r) => r.key));
      const applied = applyAcceptanceCreate(oldText, body);
      if (applied.errors) return applied;

      safeWriteFile(srcFile, applied.text);
      try {
        await runPythonSync(entry);
      } catch (syncErr) {
        safeWriteFile(srcFile, oldText || '');
        return fieldError('sync', `写入后同步派生表失败，已回滚源文件：${errMessage(syncErr)}`);
      }

      const candidates = pAll(entry,
        `SELECT * FROM acceptance WHERE project_id = ? AND id = ? AND section = ? ORDER BY rowid`,
        [pid, body.id, applied.section]);
      let row = candidates.find((r) => !beforeKeys.has(r.key))
        || candidates.find((r) => r.must === body.must.trim())
        || candidates[candidates.length - 1];
      if (!row) return fieldError('server', '同步完成但未找到新写入的验收条目');
      if (body.client_request_id) {
        pRun(entry, 'UPDATE acceptance SET client_request_id = ? WHERE key = ?', [body.client_request_id, row.key]);
        row = pGet(entry, 'SELECT * FROM acceptance WHERE key = ?', [row.key]);
      }
      return { data: normalizeAcceptance(row) };
    } catch (e) {
      return fieldError('server', `验收条目新增失败：${errMessage(e)}`);
    }
  });
}

export async function updateAcceptance(key, body) {
  body = body || {};
  const errors = validateAcceptance(body, { partial: true });
  if (errors.length) return { errors };
  if (!body.project_id) return fieldError('project_id', '更新资料必须传 project_id（资料编号可能跨项目重复，避免误改）');
  const loc = locateRow('acceptance', key, body.project_id);
  if (loc.errors) return { errors: loc.errors };
  const { entry, row: existing } = loc;
  const pid = entry.project.id;

  return enqueue(pid, async () => {
    try {
      if (body.client_request_id && body.client_request_id === existing.client_request_id) {
        return { data: normalizeAcceptance(existing) };
      }
      if (body.id !== undefined && body.id !== existing.id) {
        const keyConflict = checkDuplicateKey('acceptance', entry, body.id, key, body.allow_duplicate_key === true);
        if (keyConflict) return keyConflict;
      }
      const srcFile = path.join(entry.project.path, 'docs', '验收清单.md');
      if (!fs.existsSync(srcFile)) return fieldError('source', '源文件 docs/验收清单.md 不存在，无法回写');
      const oldText = fs.readFileSync(srcFile, 'utf8');
      const applied = applyAcceptanceUpdate(oldText, existing, body);
      if (applied.errors) return applied;

      safeWriteFile(srcFile, applied.text);
      try {
        await runPythonSync(entry);
      } catch (syncErr) {
        safeWriteFile(srcFile, oldText);
        return fieldError('sync', `同步派生表失败，已回滚源文件：${errMessage(syncErr)}`);
      }

      let row = pGet(entry, 'SELECT * FROM acceptance WHERE key = ?', [key]);
      if (!row && body.id !== undefined && body.id !== existing.id) {
        // id 变更导致内部 key 变化：在剩余 key 中按新编号找
        const byNewId = pAll(entry, 'SELECT * FROM acceptance WHERE project_id = ? AND id = ? ORDER BY rowid', [pid, body.id]);
        row = byNewId.find((r) => r.key !== key && (r.must === (body.must !== undefined ? body.must.trim() : existing.must)))
          || byNewId[0];
      }
      if (!row) return fieldError('server', '同步完成但未找到更新后的验收条目');
      if (body.client_request_id) {
        pRun(entry, 'UPDATE acceptance SET client_request_id = ? WHERE key = ?', [body.client_request_id, row.key]);
        row = pGet(entry, 'SELECT * FROM acceptance WHERE key = ?', [row.key]);
      }
      // 变更留痕：字段级 diff（仅记录本次实际变化的字段）
      recordChangeLog(entry, {
        entity: 'acceptance',
        entityKey: key,
        entityId: row.id,
        action: 'update',
        changes: diffChanges('acceptance', existing, body),
      });
      return { data: normalizeAcceptance(row) };
    } catch (e) {
      return fieldError('server', `验收条目更新失败：${errMessage(e)}`);
    }
  });
}

function applyAcceptanceDelete(text, existing) {
  const parsed = parseMarkdown(text);
  const found = findAccRowInTables(parsed.tables, existing.key);
  if (!found) {
    return fieldError('key', `docs/验收清单.md 中未找到 key=${existing.key} 对应的表格行（可能源文件已被手工改动）；请先调用 sync_library 同步后再删`);
  }
  const { table, rowIdx } = found;
  table.rows.splice(rowIdx, 1);
  return { text: commitTableEdit(parsed, table, renderTableLines(table.headers, table.rows)) };
}

export async function deleteAcceptance(key, body) {
  body = body || {};
  if (!body.project_id) return fieldError('project_id', '删除资料必须传 project_id（资料编号可能跨项目重复，避免误删）');
  const loc = locateRow('acceptance', key, body.project_id);
  if (loc.errors) return loc;
  const { entry, row: existing } = loc;
  const pid = entry.project.id;

  return enqueue(pid, async () => {
    try {
      const srcFile = path.join(entry.project.path, 'docs', '验收清单.md');
      if (!fs.existsSync(srcFile)) return fieldError('source', '源文件 docs/验收清单.md 不存在，无法回写');
      const oldText = fs.readFileSync(srcFile, 'utf8');
      const applied = applyAcceptanceDelete(oldText, existing);
      if (applied.errors) return applied;

      safeWriteFile(srcFile, applied.text);
      try {
        await runPythonSync(entry);
      } catch (syncErr) {
        safeWriteFile(srcFile, oldText);
        return fieldError('sync', `同步派生表失败，已回滚源文件：${errMessage(syncErr)}`);
      }
      if (pGet(entry, 'SELECT key FROM acceptance WHERE key = ?', [key])) {
        return fieldError('server', '同步完成但验收条目仍存在，删除未生效');
      }
      recordChangeLog(entry, {
        entity: 'acceptance',
        entityKey: key,
        entityId: existing.id,
        action: 'delete',
        changes: [{ field: 'deleted', old: existing.must || existing.id, new: '' }],
      });
      return { data: { deleted: true, key, id: existing.id } };
    } catch (e) {
      return fieldError('server', `验收条目删除失败：${errMessage(e)}`);
    }
  });
}

// ─── 公开 API：requirement ───
export async function createRequirement(body) {
  body = body || {};
  const errors = validateRequirement(body);
  if (errors.length) return { errors };
  const kind = body.kind || 'requirement';
  const kindErr = checkReqKindFields(kind, body);
  if (kindErr) return kindErr;
  const { entry, errors: pErr } = requireEntry(body.project_id);
  if (errorsFrom(pErr)) return { errors: pErr };
  const pid = entry.project.id;

  return enqueue(pid, async () => {
    try {
      const dup = findByClientRequestId(entry, 'requirement', body.client_request_id);
      if (dup) return { data: normalizeRequirement(dup) };
      const keyConflict = checkDuplicateKey('requirement', entry, body.id, null, body.allow_duplicate_key === true);
      if (keyConflict) return keyConflict;

      const srcFile = path.join(entry.project.path, 'docs', '需求台账.md');
      const oldText = fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8') : '';
      const beforeKeys = new Set(pAll(entry, 'SELECT key FROM requirement WHERE project_id = ?', [pid]).map((r) => r.key));
      const sectionArg = body.section || (body.category ? body.category : '');
      const applied = applyRequirementCreate(oldText, kind, { ...body, section: sectionArg });
      if (applied.errors) return applied;

      safeWriteFile(srcFile, applied.text);
      try {
        await runPythonSync(entry);
      } catch (syncErr) {
        safeWriteFile(srcFile, oldText || '');
        return fieldError('sync', `写入后同步派生表失败，已回滚源文件：${errMessage(syncErr)}`);
      }

      const candidates = pAll(entry,
        `SELECT * FROM requirement WHERE project_id = ? AND id = ? ORDER BY rowid`,
        [pid, body.id]);
      let row = candidates.find((r) => !beforeKeys.has(r.key) && r.category === applied.section)
        || candidates.find((r) => !beforeKeys.has(r.key))
        || candidates.find((r) => r.category === applied.section)
        || candidates[candidates.length - 1];
      if (!row) return fieldError('server', '同步完成但未找到新写入的需求台账条目');
      if (body.client_request_id) {
        pRun(entry, 'UPDATE requirement SET client_request_id = ? WHERE key = ?', [body.client_request_id, row.key]);
        row = pGet(entry, 'SELECT * FROM requirement WHERE key = ?', [row.key]);
      }
      return { data: normalizeRequirement(row) };
    } catch (e) {
      return fieldError('server', `需求台账新增失败：${errMessage(e)}`);
    }
  });
}

export async function updateRequirement(key, body) {
  body = body || {};
  const errors = validateRequirement(body, { partial: true });
  if (errors.length) return { errors };
  if (!body.project_id) return fieldError('project_id', '更新资料必须传 project_id（资料编号可能跨项目重复，避免误改）');
  const loc = locateRow('requirement', key, body.project_id);
  if (loc.errors) return { errors: loc.errors };
  const { entry, row: existing } = loc;
  const pid = entry.project.id;
  const kind = body.kind !== undefined ? body.kind : existing.kind;
  if (kind !== existing.kind) {
    return fieldError('kind', `kind 创建后不可修改（当前为 ${existing.kind}）；如需变更类型请新建对应 kind 条目`);
  }
  const kindErr = checkReqKindFields(kind, body);
  if (kindErr) return kindErr;

  return enqueue(pid, async () => {
    try {
      if (body.client_request_id && body.client_request_id === existing.client_request_id) {
        return { data: normalizeRequirement(existing) };
      }
      if (body.id !== undefined && body.id !== existing.id) {
        const keyConflict = checkDuplicateKey('requirement', entry, body.id, key, body.allow_duplicate_key === true);
        if (keyConflict) return keyConflict;
      }
      const srcFile = path.join(entry.project.path, 'docs', '需求台账.md');
      if (!fs.existsSync(srcFile)) return fieldError('source', '源文件 docs/需求台账.md 不存在，无法回写');
      const oldText = fs.readFileSync(srcFile, 'utf8');
      const applied = applyRequirementUpdate(oldText, existing, kind, body);
      if (applied.errors) return applied;

      safeWriteFile(srcFile, applied.text);
      try {
        await runPythonSync(entry);
      } catch (syncErr) {
        safeWriteFile(srcFile, oldText);
        return fieldError('sync', `同步派生表失败，已回滚源文件：${errMessage(syncErr)}`);
      }

      let row = pGet(entry, 'SELECT * FROM requirement WHERE key = ?', [key]);
      if (!row && body.id !== undefined && body.id !== existing.id) {
        const byNewId = pAll(entry, 'SELECT * FROM requirement WHERE project_id = ? AND id = ? ORDER BY rowid', [pid, body.id]);
        row = byNewId[0];
      }
      if (!row) return fieldError('server', '同步完成但未找到更新后的需求台账条目');
      if (body.client_request_id) {
        pRun(entry, 'UPDATE requirement SET client_request_id = ? WHERE key = ?', [body.client_request_id, row.key]);
        row = pGet(entry, 'SELECT * FROM requirement WHERE key = ?', [row.key]);
      }
      // 变更留痕：字段级 diff（仅记录本次实际变化的字段）
      recordChangeLog(entry, {
        entity: 'requirement',
        entityKey: key,
        entityId: row.id,
        action: 'update',
        changes: diffChanges('requirement', existing, body),
      });
      return { data: normalizeRequirement(row) };
    } catch (e) {
      return fieldError('server', `需求台账更新失败：${errMessage(e)}`);
    }
  });
}

// ─── 手动全量同步（外部直接改了源 Markdown 后调用） ───
export async function syncLibrary({ projectId } = {}) {
  let entries = [];
  if (projectId) {
    const entry = getProjectDb(projectId);
    if (!entry) return fieldError('project_id', '项目不存在', true);
    entries = [entry];
  } else {
    entries = listProjectDbs();
  }

  const results = [];
  for (const entry of entries) {
    try {
      await enqueue(entry.project.id, () => runPythonSync(entry));
      results.push({
        project_id: entry.project.id,
        success: true,
        doc_count: pGet(entry, 'SELECT COUNT(*) c FROM doc WHERE project_id = ?', [entry.project.id]).c,
        acceptance_count: pGet(entry, 'SELECT COUNT(*) c FROM acceptance WHERE project_id = ?', [entry.project.id]).c,
        requirement_count: pGet(entry, 'SELECT COUNT(*) c FROM requirement WHERE project_id = ?', [entry.project.id]).c,
      });
    } catch (e) {
      results.push({ project_id: entry.project.id, success: false, message: errMessage(e) });
    }
  }
  const failed = results.filter((r) => !r.success);
  if (failed.length && results.length === 1) {
    return fieldError('sync', failed[0].message);
  }
  return { data: { results } };
}
