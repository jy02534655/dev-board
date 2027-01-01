// skills.js — Skill 管理（仅项目级；移植自 codewhale-tool packages/core/src/skill）
// 数据存注册库 skill 表（project_id 必填），文件落在 <项目目录>/skills/<slug>。
// 支持 GitHub 仓库 / GitHub Tree 路径 / ZIP（本地文件或远程 URL）安装到指定项目，更新（原子替换）、删除、
// 元数据/排序、文件树浏览与编辑、安装日志、磁盘扫描发现。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { regAll, regGet, regRun, now } from './db.js';
import { genId, parseJson } from './shared.js';
import { getProxyRaw } from './proxies.js';
import { checkNotifyUrl, checkNotifyUrlSync } from './netGuard.js';
import * as dl from './skillDownload.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 单个文件读写上限 2MB
const SAFE_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PENDING_TTL_MS = 10 * 60 * 1000;

export function projectSkillsDir(projectPath) {
  return path.join(projectPath, 'skills');
}

// ─── 通用辅助 ───
function projectById(id) {
  if (!id) return null;
  return regGet('SELECT id, name, path FROM project WHERE id = ?', [String(id)]) || null;
}
function allProjects() {
  return regAll('SELECT id, name, path FROM project ORDER BY created_at ASC, id ASC');
}

export function parseSkillReadmeMeta(content) {
  const lines = String(content || '').split('\n').map((l) => l.trim()).filter(Boolean);
  let name = '';
  let description = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!name && line.startsWith('# ')) {
      name = line.slice(2).trim();
      continue;
    }
    if (name && !description && !line.startsWith('#') && !line.startsWith('>') && !line.startsWith('---')) {
      description = line;
      break;
    }
  }
  if (!name) name = lines[0] || '';
  return { name, description };
}

export function extractSkillMeta(skillPath) {
  const readme = path.join(skillPath, 'SKILL.md');
  if (!fs.existsSync(readme)) return { name: path.basename(skillPath), description: '' };
  try {
    return parseSkillReadmeMeta(fs.readFileSync(readme, 'utf-8'));
  } catch {
    return { name: path.basename(skillPath), description: '' };
  }
}

function sanitizeSlug(raw) {
  const s = String(raw || '').trim();
  if (!SAFE_SLUG_RE.test(s) || s.includes('..')) return null;
  return s;
}

function resolveInside(rootDir, relPath) {
  const root = path.resolve(rootDir);
  const rel = String(relPath || '').replace(/\\/g, '/').trim();
  if (!rel || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) return null;
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

function isInsideRoot(rootDir, targetPath) {
  const root = path.resolve(rootDir);
  const target = path.resolve(String(targetPath || ''));
  return target === root || target.startsWith(root + path.sep);
}

function normalizeRow(row, project) {
  if (!row) return null;
  const out = {
    id: row.id,
    project_id: row.project_id || '',
    projectId: row.project_id || '',
    project: project ? project.name : '',
    slug: row.slug,
    name: row.name,
    description: row.description,
    alias: row.alias,
    remark: row.remark,
    tags: parseJson(row.tags, []),
    path: row.path,
    enabled: !!row.enabled,
    source: row.source,
    version: row.version,
    sort_order: row.sort_order,
    installParams: parseJson(row.install_params, {}),
    installed_at: row.installed_at,
    updated_at: row.updated_at,
  };
  return out;
}

function sortEntries(list) {
  return list.sort((a, b) => (Number(a.sort_order || 0) - Number(b.sort_order || 0))
    || String(a.installed_at || '').localeCompare(String(b.installed_at || ''))
    || String(a.id).localeCompare(String(b.id)));
}

// 扫描项目 skills/ 下未注册的本地 Skill（含 SKILL.md 的子目录）
function scanLocalDir(dir, idPrefix, project) {
  if (!dir || !fs.existsSync(dir)) return [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const skillPath = path.join(dir, dirent.name);
    if (!fs.existsSync(path.join(skillPath, 'SKILL.md'))) continue;
    const meta = extractSkillMeta(skillPath);
    out.push({
      id: idPrefix + dirent.name,
      project_id: project.id,
      projectId: project.id,
      project: project.name,
      slug: dirent.name,
      name: meta.name,
      description: meta.description,
      alias: '',
      remark: '',
      tags: [],
      path: skillPath,
      enabled: true,
      source: 'local',
      version: '',
      sort_order: 0,
      installParams: {},
      installed_at: '',
      updated_at: '',
    });
  }
  return out;
}

// ─── 查询 ───
export function listProjectSkills(projectId) {
  if (!projectId) return { errors: [{ field: 'project_id', message: 'project_id 必填（Skill 管理只针对项目）' }] };
  const project = projectById(projectId);
  if (!project) return { errors: [{ field: 'project_id', message: '项目不存在' }], notFound: true };
  const registered = regAll('SELECT * FROM skill WHERE project_id = ?', [project.id]).map((r) => normalizeRow(r, project));
  const scanned = scanLocalDir(projectSkillsDir(project.path), `local-${project.id}-`, project);
  const slugs = new Set(registered.map((s) => s.slug));
  return { data: sortEntries(registered.concat(scanned.filter((s) => !slugs.has(s.slug)))) };
}

// 按 id 查找 Skill（注册表优先；local-<projectId>-<slug> 解析为磁盘上未注册的本地 Skill）
export function findSkill(skillId) {
  const id = String(skillId || '').trim();
  if (!id) return null;
  const row = regGet('SELECT * FROM skill WHERE id = ?', [id]);
  if (row) {
    const project = projectById(row.project_id);
    return normalizeRow(row, project);
  }
  if (!id.startsWith('local-')) return null;
  const rest = id.slice(6);
  for (const p of allProjects()) {
    const prefix = `${p.id}-`;
    if (!rest.startsWith(prefix)) continue;
    const slug = rest.slice(prefix.length);
    if (!slug) continue;
    const skillPath = path.join(projectSkillsDir(p.path), slug);
    if (!fs.existsSync(path.join(skillPath, 'SKILL.md'))) continue;
    const meta = extractSkillMeta(skillPath);
    return {
      id, project_id: p.id, projectId: p.id, project: p.name, slug, name: meta.name, description: meta.description,
      alias: '', remark: '', tags: [], path: skillPath, enabled: true, source: 'local', version: '',
      sort_order: 0, installParams: {}, installed_at: '', updated_at: '',
    };
  }
  return null;
}

function rootForEntry(entry) {
  const project = projectById(entry.project_id);
  return project ? projectSkillsDir(project.path) : null;
}

function resolveProject(projectId) {
  if (!projectId) return { errors: [{ field: 'projectId', message: 'projectId 必填（Skill 只能安装到项目）' }] };
  const project = projectById(projectId);
  if (!project) return { errors: [{ field: 'projectId', message: '项目不存在，请先在「项目」页登记该项目' }] };
  return { project };
}

function resolveProxy(proxyId) {
  if (!proxyId) return { proxy: undefined };
  const p = getProxyRaw(proxyId);
  if (!p) return { errors: [{ field: 'proxyId', message: '所选代理不存在' }] };
  return { proxy: { type: p.type, host: p.host, port: p.port, auth: p.auth ? { username: p.auth.username, password: p.auth.password } : undefined } };
}

function inferType(opts) {
  const t = opts.type || opts.installMode;
  if (t === 'github' || t === 'githubPath' || t === 'zip') return t;
  return 'github';
}

function resolveSlug(opts, type) {
  if (type === 'github') {
    if (opts.skillPath) return path.basename(String(opts.skillPath).replace(/\/+$/, ''));
    try { return dl.parseRepoUrl(opts.repoUrl).repo; } catch { return ''; }
  }
  if (type === 'githubPath') {
    const parsed = dl.parseGithubTreeUrl(opts.githubTreeUrl || opts.githubUrl || opts.githubTreePath);
    if (!parsed) return '';
    return parsed.path ? path.basename(parsed.path) : parsed.repo;
  }
  if (type === 'zip') {
    if (opts.zipSkillName) return String(opts.zipSkillName).trim();
    const src = opts.zipPath || opts.zipUrl || '';
    return path.basename(String(src).replace(/\\/g, '/')).replace(/\.zip$/i, '');
  }
  return '';
}

function persistedParams(opts, type, projectId) {
  const params = {
    type,
    projectId: projectId || '',
    proxyId: opts.proxyId || '',
  };
  if (type === 'github') {
    params.repoUrl = opts.repoUrl || '';
    params.skillPath = opts.skillPath || '';
    if (opts.branch) params.branch = opts.branch;
  } else if (type === 'githubPath') {
    params.githubTreeUrl = opts.githubTreeUrl || opts.githubUrl || opts.githubTreePath || '';
  } else if (type === 'zip') {
    if (opts.zipPath) params.zipPath = opts.zipPath;
    if (opts.zipUrl) params.zipUrl = opts.zipUrl;
    params.zipSkillName = opts.zipSkillName || '';
  }
  return params;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function findSkillDir(rootDir, skillPath) {
  if (!fs.existsSync(rootDir)) return null;
  let current = rootDir;
  for (const part of String(skillPath).split('/').filter(Boolean)) {
    const joined = path.join(current, part);
    if (!fs.existsSync(joined)) return null;
    current = joined;
  }
  return fs.existsSync(path.join(current, 'SKILL.md')) ? current : null;
}

function extractZipLocal(zipPath, tempDir, zipSkillName) {
  const zip = new AdmZip(zipPath);
  zip.extractAllTo(tempDir, true);
  if (zipSkillName) {
    const found = findSkillDir(tempDir, zipSkillName);
    if (found) return found;
  }
  if (fs.existsSync(path.join(tempDir, 'SKILL.md'))) return tempDir;
  if (zipSkillName) {
    const found = findSkillDir(tempDir, zipSkillName);
    if (found) return found;
  }
  return null;
}

// 核心安装：下载/解压到 workDir（临时目录，成功后由调用方 rename 到最终目录）
async function fetchIntoWorkDir(opts, type, workDir, { onProgress, onLog }) {
  const proxyRes = resolveProxy(opts.proxyId);
  if (proxyRes.errors) return proxyRes;
  const { proxy } = proxyRes;
  const token = typeof opts.token === 'string' && opts.token.trim() ? opts.token.trim() : undefined;
  const tempExtract = `${workDir}.extract-${crypto.randomUUID().slice(0, 8)}`;

  try {
    if (type === 'github' || type === 'githubPath') {
      let repoUrl = opts.repoUrl;
      let skillName = opts.skillPath || '';
      let branch = opts.branch;
      if (type === 'githubPath') {
        const rawUrl = opts.githubTreeUrl || opts.githubUrl || opts.githubTreePath;
        const parsed = dl.parseGithubTreeUrl(rawUrl);
        if (!parsed) return { errors: [{ field: 'githubTreeUrl', message: 'GitHub 路径 URL 不合法（示例：https://github.com/owner/repo/tree/main/skills/xxx）' }] };
        repoUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;
        skillName = parsed.path || parsed.repo;
        branch = parsed.branch || branch;
      }
      try {
        dl.parseRepoUrl(repoUrl);
      } catch (err) {
        return { errors: [{ field: 'repoUrl', message: err.message }] };
      }
      await dl.downloadSkillFromGitHub({
        repoUrl,
        skillName: skillName || path.basename(repoUrl),
        destDir: workDir,
        proxy,
        token,
        onProgress,
        onLog,
        branch,
      });
      return { ok: true };
    }

    // zip
    if (opts.zipPath) {
      const zipPath = String(opts.zipPath);
      if (!/\.zip$/i.test(zipPath)) return { errors: [{ field: 'zipPath', message: 'zipPath 必须是 .zip 文件' }] };
      if (!fs.existsSync(zipPath) || !fs.statSync(zipPath).isFile()) {
        return { errors: [{ field: 'zipPath', message: `ZIP 文件不存在：${zipPath}` }] };
      }
      dl.emitSkillInstallLog(onLog, 'INFO', `解压本地 ZIP：${zipPath}`);
      dl.emitProgress(onProgress, dl.DOWNLOAD_STAGES.EXTRACTING, 40, '解压 ZIP...');
      fs.mkdirSync(tempExtract, { recursive: true });
      const sourceDir = extractZipLocal(zipPath, tempExtract, opts.zipSkillName || '');
      if (!sourceDir) return { errors: [{ field: 'zipPath', message: 'ZIP 内未找到 SKILL.md（可填写 zipSkillName 指定压缩包内的子目录）' }] };
      copyDir(sourceDir, workDir);
      return { ok: true };
    }

    if (opts.zipUrl) {
      const zipUrl = String(opts.zipUrl);
      const syncCheck = checkNotifyUrlSync(zipUrl);
      if (!syncCheck.ok) return { errors: [{ field: 'zipUrl', message: syncCheck.reason.replace(/notify\.url/g, 'zipUrl') }] };
      const asyncCheck = await checkNotifyUrl(zipUrl);
      if (!asyncCheck.ok) return { errors: [{ field: 'zipUrl', message: asyncCheck.reason.replace(/notify\.url/g, 'zipUrl') }] };
      fs.mkdirSync(tempExtract, { recursive: true });
      const sourceDir = await dl.downloadAndExtractZip(zipUrl, tempExtract, proxy, onProgress);
      if (!fs.existsSync(path.join(sourceDir, 'SKILL.md'))) {
        const found = opts.zipSkillName ? findSkillDir(tempExtract, opts.zipSkillName) : null;
        if (!found) return { errors: [{ field: 'zipUrl', message: 'ZIP 内未找到 SKILL.md（可填写 zipSkillName 指定压缩包内的子目录）' }] };
        copyDir(found, workDir);
      } else {
        copyDir(sourceDir, workDir);
      }
      return { ok: true };
    }

    return { errors: [{ field: 'zipPath', message: 'zip 安装需提供 zipPath（本地文件）或 zipUrl（远程地址）' }] };
  } finally {
    try { if (fs.existsSync(tempExtract)) fs.rmSync(tempExtract, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * 安装 Skill 到指定项目
 * opts: { projectId（必填）, type: github|githubPath|zip, repoUrl, skillPath, branch,
 *         githubTreeUrl, zipPath, zipUrl, zipSkillName, proxyId, token, sortOrder }
 */
export async function installSkill(opts = {}, { onProgress, onLog } = {}) {
  const type = inferType(opts);
  const projectId = opts.projectId ?? opts.project_id;
  const ctx = resolveProject(projectId);
  if (ctx.errors) return ctx;
  const { project } = ctx;

  // 先校验类型相关入参（仓库地址 / ZIP 来源 / 代理），再解析 slug，保证错误信息指向具体字段
  if (type === 'github') {
    try {
      dl.parseRepoUrl(opts.repoUrl);
    } catch (err) {
      return { errors: [{ field: 'repoUrl', message: err.message }] };
    }
  } else if (type === 'githubPath') {
    if (!dl.parseGithubTreeUrl(opts.githubTreeUrl || opts.githubUrl || opts.githubTreePath)) {
      return { errors: [{ field: 'githubTreeUrl', message: 'GitHub 路径 URL 不合法（示例：https://github.com/owner/repo/tree/main/skills/xxx）' }] };
    }
  } else if (type === 'zip') {
    if (!opts.zipPath && !opts.zipUrl) {
      return { errors: [{ field: 'zipPath', message: 'zip 安装需提供 zipPath（本地文件）或 zipUrl（远程地址）' }] };
    }
    if (opts.zipUrl && !opts.zipPath) {
      const syncCheck = checkNotifyUrlSync(String(opts.zipUrl));
      if (!syncCheck.ok) return { errors: [{ field: 'zipUrl', message: syncCheck.reason.replace(/notify\.url/g, 'zipUrl') }] };
    }
  }
  if (opts.proxyId && !getProxyRaw(opts.proxyId)) {
    return { errors: [{ field: 'proxyId', message: '所选代理不存在' }] };
  }

  const slug = sanitizeSlug(resolveSlug(opts, type));
  if (!slug) return { errors: [{ field: 'slug', message: 'Skill 名称（slug）不合法：仅允许字母/数字/._-，且不能包含路径分隔符' }] };

  const dup = regGet('SELECT id FROM skill WHERE project_id = ? AND slug = ?', [project.id, slug]);
  if (dup) return { errors: [{ field: 'slug', message: `该项目已安装同名 Skill「${slug}」` }] };

  const targetDir = path.join(projectSkillsDir(project.path), slug);
  if (fs.existsSync(targetDir)) {
    return { errors: [{ field: 'slug', message: `目标目录已存在同名目录：${targetDir}（请先删除或更新该 Skill）` }] };
  }

  const workDir = `${targetDir}.installing-${crypto.randomUUID().slice(0, 8)}`;
  try {
    dl.emitSkillInstallLog(onLog, 'INFO', `开始安装 Skill「${slug}」→ ${targetDir}`);
    const fetched = await fetchIntoWorkDir(opts, type, workDir, { onProgress, onLog });
    if (fetched.errors) {
      dl.emitSkillInstallLog(onLog, 'ERROR', fetched.errors[0].message);
      return fetched;
    }
    if (!fs.existsSync(workDir) || !fs.existsSync(path.join(workDir, 'SKILL.md'))) {
      const message = '安装结果缺少 SKILL.md，不是有效的 Skill 包';
      dl.emitSkillInstallLog(onLog, 'ERROR', message);
      return { errors: [{ field: 'type', message }] };
    }
    dl.emitProgress(onProgress, dl.DOWNLOAD_STAGES.REGISTERING, 90, '注册 Skill...');
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.renameSync(workDir, targetDir);

    const meta = extractSkillMeta(targetDir);
    const id = genId('skill');
    const ts = now();
    const params = persistedParams(opts, type, project.id);
    const sortOrder = Number.isFinite(Number(opts.sortOrder)) ? Number(opts.sortOrder) : 0;
    regRun(
      `INSERT INTO skill (id, project_id, slug, name, description, alias, remark, tags, path, enabled, source, version, sort_order, install_params, installed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, project.id, slug, meta.name || slug, meta.description || '', '', '', '[]', targetDir, 1,
        type === 'zip' ? 'zip' : 'community', 'latest', sortOrder, JSON.stringify(params), ts, ts],
    );
    dl.emitProgress(onProgress, dl.DOWNLOAD_STAGES.DONE, 100, '安装完成');
    dl.emitSkillInstallLog(onLog, 'INFO', `Skill「${slug}」安装完成（${targetDir}）`);
    const row = regGet('SELECT * FROM skill WHERE id = ?', [id]);
    return { data: normalizeRow(row, project) };
  } catch (err) {
    const message = `安装失败：${err.message || err}`;
    dl.emitSkillInstallLog(onLog, 'ERROR', message);
    return { errors: [{ field: 'type', message }] };
  } finally {
    try { if (fs.existsSync(workDir)) fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * 更新已安装 Skill（安全原子替换：先装到临时目录，成功后替换正式目录并更新记录）
 */
export async function updateSkill(opts = {}, { onProgress, onLog } = {}) {
  const skillId = opts.skillId || opts.id;
  if (!skillId) return { errors: [{ field: 'skillId', message: 'skillId 必填' }] };
  const existing = findSkill(skillId);
  if (!existing) return { errors: [{ field: 'skillId', message: 'Skill 不存在' }], notFound: true };
  if (String(skillId).startsWith('local-')) {
    return { errors: [{ field: 'skillId', message: '本地扫描的 Skill 未注册，无法在线更新（可先删除后重新安装）' }] };
  }
  const project = projectById(existing.project_id);
  const root = rootForEntry(existing);
  if (!project || !root || !isInsideRoot(root, existing.path)) {
    return { errors: [{ field: 'skillId', message: 'Skill 目录不在受管目录内，拒绝更新' }] };
  }
  const merged = { ...(existing.installParams || {}), ...opts, projectId: project.id };
  const type = inferType(merged);
  const baseDir = existing.path;
  const workDir = `${baseDir}.tmp-${crypto.randomUUID().slice(0, 8)}`;
  try {
    dl.emitSkillInstallLog(onLog, 'INFO', `开始更新 Skill「${existing.slug}」`);
    const fetched = await fetchIntoWorkDir(merged, type, workDir, { onProgress, onLog });
    if (fetched.errors) {
      dl.emitSkillInstallLog(onLog, 'ERROR', fetched.errors[0].message);
      return fetched;
    }
    if (!fs.existsSync(workDir) || !fs.existsSync(path.join(workDir, 'SKILL.md'))) {
      const message = '更新结果缺少 SKILL.md，不是有效的 Skill 包';
      dl.emitSkillInstallLog(onLog, 'ERROR', message);
      return { errors: [{ field: 'type', message }] };
    }
    dl.emitSkillInstallLog(onLog, 'INFO', '替换旧版本目录...');
    try {
      if (fs.existsSync(baseDir)) fs.rmSync(baseDir, { recursive: true, force: true });
      fs.renameSync(workDir, baseDir);
    } catch (err) {
      const message = `更新失败：无法替换目录（${err.message}）`;
      dl.emitSkillInstallLog(onLog, 'ERROR', message);
      return { errors: [{ field: 'skillId', message }] };
    }
    const meta = extractSkillMeta(baseDir);
    const params = persistedParams(merged, type, project.id);
    regRun(
      'UPDATE skill SET name = ?, description = ?, path = ?, install_params = ?, updated_at = ? WHERE id = ?',
      [meta.name || existing.slug, meta.description || '', baseDir, JSON.stringify(params), now(), existing.id],
    );
    dl.emitProgress(onProgress, dl.DOWNLOAD_STAGES.DONE, 100, '更新完成');
    dl.emitSkillInstallLog(onLog, 'INFO', `Skill「${existing.slug}」更新完成`);
    const row = regGet('SELECT * FROM skill WHERE id = ?', [existing.id]);
    return { data: normalizeRow(row, project) };
  } catch (err) {
    const message = `更新失败：${err.message || err}`;
    dl.emitSkillInstallLog(onLog, 'ERROR', message);
    return { errors: [{ field: 'skillId', message }] };
  } finally {
    try { if (fs.existsSync(workDir)) fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// ─── 安装待办（SSE 进度用）───
const pendingInstalls = new Map();

export function createPendingInstall(opts) {
  const ts = Date.now();
  for (const [key, val] of pendingInstalls) {
    if (ts - val.createdAt > PENDING_TTL_MS) pendingInstalls.delete(key);
  }
  const streamId = crypto.randomUUID();
  pendingInstalls.set(streamId, { opts: { ...(opts || {}) }, createdAt: ts });
  return streamId;
}

export function consumePendingInstall(streamId, onProgress, onLog) {
  const pending = pendingInstalls.get(String(streamId || ''));
  if (!pending) return { errors: [{ field: 'streamId', message: '安装会话不存在或已过期，请重新发起安装' }], notFound: true };
  pendingInstalls.delete(String(streamId));
  const opts = pending.opts;
  if (opts.skillId || opts.id) return updateSkill(opts, { onProgress, onLog });
  return installSkill(opts, { onProgress, onLog });
}

// ─── 变更 ───
export function removeSkill(skillId) {
  const entry = findSkill(skillId);
  if (!entry) return { errors: [{ field: 'id', message: 'Skill 不存在' }], notFound: true };
  const root = rootForEntry(entry);
  if (!root || !isInsideRoot(root, entry.path) || path.resolve(entry.path) === path.resolve(root)) {
    return { errors: [{ field: 'id', message: 'Skill 目录不在受管目录内，拒绝删除' }] };
  }
  if (!String(skillId).startsWith('local-')) {
    regRun('DELETE FROM skill WHERE id = ?', [entry.id]);
  }
  try {
    if (fs.existsSync(entry.path)) fs.rmSync(entry.path, { recursive: true, force: true });
  } catch (err) {
    return { errors: [{ field: 'id', message: `删除 Skill 目录失败：${err.message}` }] };
  }
  return { data: { removed: true, id: entry.id } };
}

export function updateSkillMeta(skillId, body = {}) {
  const row = regGet('SELECT * FROM skill WHERE id = ?', [String(skillId || '')]);
  if (!row) {
    return { errors: [{ field: 'id', message: 'Skill 不存在（本地扫描的 Skill 未注册，不支持修改元数据）' }], notFound: true };
  }
  const fields = [];
  const params = [];
  if (body.alias !== undefined) {
    const alias = String(body.alias ?? '').trim();
    if (alias.length > 64) return { errors: [{ field: 'alias', message: '别名最长 64 个字符' }] };
    fields.push('alias = ?');
    params.push(alias);
  }
  if (body.remark !== undefined) {
    const remark = String(body.remark ?? '');
    if (remark.length > 2000) return { errors: [{ field: 'remark', message: '备注最长 2000 个字符' }] };
    fields.push('remark = ?');
    params.push(remark);
  }
  if (body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) return { errors: [{ field: 'name', message: '名称不能为空' }] };
    if (name.length > 200) return { errors: [{ field: 'name', message: '名称最长 200 个字符' }] };
    fields.push('name = ?');
    params.push(name);
  }
  if (body.description !== undefined) {
    const description = String(body.description ?? '').trim();
    if (description.length > 2000) return { errors: [{ field: 'description', message: '描述最长 2000 个字符' }] };
    fields.push('description = ?');
    params.push(description);
  }
  if (body.tags !== undefined) {
    let tags;
    if (Array.isArray(body.tags)) tags = body.tags;
    else if (typeof body.tags === 'string') tags = body.tags.split(/[,，]/);
    else return { errors: [{ field: 'tags', message: 'tags 必须是数组或用逗号分隔的字符串' }] };
    tags = tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
    fields.push('tags = ?');
    params.push(JSON.stringify(tags));
  }
  if (!fields.length) return { errors: [{ field: 'body', message: '没有可更新的字段（alias / remark / tags / name / description）' }] };
  fields.push('updated_at = ?');
  params.push(now(), row.id);
  regRun(`UPDATE skill SET ${fields.join(', ')} WHERE id = ?`, params);
  const project = projectById(row.project_id);
  return { data: normalizeRow(regGet('SELECT * FROM skill WHERE id = ?', [row.id]), project) };
}

export function updateSkillSortOrder(skillId, sortOrder) {
  const row = regGet('SELECT * FROM skill WHERE id = ?', [String(skillId || '')]);
  if (!row) return { errors: [{ field: 'id', message: 'Skill 不存在' }], notFound: true };
  const n = Number(sortOrder);
  if (!Number.isInteger(n) || n < 0 || n > 99999) {
    return { errors: [{ field: 'sortOrder', message: 'sortOrder 必须是 0-99999 的整数' }] };
  }
  regRun('UPDATE skill SET sort_order = ?, updated_at = ? WHERE id = ?', [n, now(), row.id]);
  const project = projectById(row.project_id);
  return { data: normalizeRow(regGet('SELECT * FROM skill WHERE id = ?', [row.id]), project) };
}

// ─── 文件浏览与编辑 ───
export function getSkillFiles(skillId) {
  const entry = findSkill(skillId);
  if (!entry) return { errors: [{ field: 'id', message: 'Skill 不存在' }], notFound: true };
  if (!fs.existsSync(entry.path)) return { data: [] };
  const files = [];
  const walk = (dir, prefix) => {
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of items) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(path.join(dir, e.name), prefix ? `${prefix}/${e.name}` : e.name);
      else files.push(prefix ? `${prefix}/${e.name}` : e.name);
    }
  };
  walk(entry.path, '');
  return { data: files.sort() };
}

export function readSkillFile(skillId, filePath) {
  const entry = findSkill(skillId);
  if (!entry) return { errors: [{ field: 'id', message: 'Skill 不存在' }], notFound: true };
  const fullPath = resolveInside(entry.path, filePath);
  if (!fullPath) return { errors: [{ field: 'path', message: '非法文件路径（不允许绝对路径或 ../ 穿越）' }] };
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return { errors: [{ field: 'path', message: '文件不存在' }], notFound: true };
  }
  if (fs.statSync(fullPath).size > MAX_FILE_BYTES) {
    return { errors: [{ field: 'path', message: `文件过大（超过 ${MAX_FILE_BYTES / 1024 / 1024}MB），不支持在线预览` }] };
  }
  try {
    return { data: fs.readFileSync(fullPath, 'utf-8') };
  } catch (err) {
    return { errors: [{ field: 'path', message: `读取文件失败：${err.message}` }] };
  }
}

export function saveSkillFile(skillId, filePath, content) {
  const row = regGet('SELECT * FROM skill WHERE id = ?', [String(skillId || '')]);
  if (!row) return { errors: [{ field: 'id', message: 'Skill 不存在（本地扫描的 Skill 未注册，不支持在线编辑）' }], notFound: true };
  if (typeof content !== 'string') return { errors: [{ field: 'content', message: 'content 必须是字符串' }] };
  const fullPath = resolveInside(row.path, filePath);
  if (!fullPath) return { errors: [{ field: 'path', message: '非法文件路径（不允许绝对路径或 ../ 穿越）' }] };
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return { errors: [{ field: 'path', message: '文件不存在（保存不会创建新文件）' }], notFound: true };
  }
  if (Buffer.byteLength(content, 'utf-8') > MAX_FILE_BYTES) {
    return { errors: [{ field: 'content', message: `文件内容过大（超过 ${MAX_FILE_BYTES / 1024 / 1024}MB）` }] };
  }
  try {
    fs.writeFileSync(fullPath, content, 'utf-8');
  } catch (err) {
    return { errors: [{ field: 'path', message: `保存文件失败：${err.message}` }] };
  }
  // SKILL.md 被修改时同步刷新 name/description
  if (path.basename(fullPath).toLowerCase() === 'skill.md') {
    const meta = extractSkillMeta(row.path);
    regRun('UPDATE skill SET name = ?, description = ?, updated_at = ? WHERE id = ?', [meta.name || row.slug, meta.description || '', now(), row.id]);
  } else {
    regRun('UPDATE skill SET updated_at = ? WHERE id = ?', [now(), row.id]);
  }
  return { data: { saved: true, path: filePath } };
}

export function removeSkillFile(skillId, filePath) {
  const row = regGet('SELECT * FROM skill WHERE id = ?', [String(skillId || '')]);
  if (!row) return { errors: [{ field: 'id', message: 'Skill 不存在（本地扫描的 Skill 未注册，不支持在线删除文件）' }], notFound: true };
  const fullPath = resolveInside(row.path, filePath);
  if (!fullPath) return { errors: [{ field: 'path', message: '非法文件路径（不允许绝对路径或 ../ 穿越）' }] };
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return { errors: [{ field: 'path', message: '文件不存在' }], notFound: true };
  }
  if (path.basename(fullPath).toLowerCase() === 'skill.md') {
    return { errors: [{ field: 'path', message: 'SKILL.md 是 Skill 的入口文件，不能删除' }] };
  }
  try {
    fs.unlinkSync(fullPath);
    regRun('UPDATE skill SET updated_at = ? WHERE id = ?', [now(), row.id]);
    return { data: { removed: true, path: filePath } };
  } catch (err) {
    return { errors: [{ field: 'path', message: `删除文件失败：${err.message}` }] };
  }
}

export function getSkillReadme(skillId) {
  const r = readSkillFile(skillId, 'SKILL.md');
  if (r.errors) return { errors: r.errors, notFound: r.notFound };
  return { data: r.data };
}

export function saveSkillReadme(skillId, content) {
  return saveSkillFile(skillId, 'SKILL.md', content);
}

// ─── 扫描发现（只扫项目 skills/ 目录）───
export function discoverSkills({ projectId } = {}) {
  const result = { found: 0, added: 0, errors: [] };
  const projects = projectId ? [projectById(projectId)].filter(Boolean) : allProjects();
  if (projectId && !projects.length) return { errors: [{ field: 'projectId', message: '项目不存在' }], notFound: true };
  for (const p of projects) {
    const dir = projectSkillsDir(p.path);
    if (!fs.existsSync(dir)) continue;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { result.errors.push(`${dir}: ${err.message}`); continue; }
    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const skillPath = path.join(dir, dirent.name);
      if (!fs.existsSync(path.join(skillPath, 'SKILL.md'))) continue;
      result.found++;
      const existing = regGet('SELECT id FROM skill WHERE project_id = ? AND slug = ?', [p.id, dirent.name]);
      if (existing) continue;
      const slug = sanitizeSlug(dirent.name);
      if (!slug) { result.errors.push(`${skillPath}: 目录名不合法，跳过`); continue; }
      const meta = extractSkillMeta(skillPath);
      const ts = now();
      regRun(
        `INSERT INTO skill (id, project_id, slug, name, description, alias, remark, tags, path, enabled, source, version, sort_order, install_params, installed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`local-${p.id}-${dirent.name}`, p.id, slug, meta.name || dirent.name, meta.description || '', '', '', '[]', skillPath, 1, 'local', '', 0, '{}', ts, ts],
      );
      result.added++;
    }
  }
  return { data: result };
}
