// skillDownload.js — Skill 下载引擎（移植自 codewhale-tool packages/core/src/download）
// 统一使用 node:http(s) 发请求（带 proxy-agent 支持 http / socks5 代理），支持：
//   1. GitHub 仓库：前缀探测 → tarball 大小探测 → Tar 流式解压（codeload.github.com）→ 失败回退 GitHub Git Tree/Blob API
//   2. GitHub Tree 路径（仓库子目录）
//   3. ZIP：远程 URL 下载解压 / 本地 ZIP 直接解压
// 安装日志写入 <DEVBOARD_DATA_DIR>/skill-install.log（由 skills.js 读取/清除）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import * as tar from 'tar';
import AdmZip from 'adm-zip';
import ProxyAgent from 'proxy-agent';
import { DATA_DIR } from './db.js';

export const DOWNLOAD_STAGES = {
  CONNECTING: 'connecting',
  DETECTED: 'detected',
  SIZING: 'sizing',
  FETCHING_TREE: 'fetching-tree',
  DOWNLOADING: 'downloading',
  EXTRACTING: 'extracting',
  FALLBACK: 'fallback',
  REGISTERING: 'registering',
  DONE: 'done',
};

const MAX_RETRIES = 3;
const CONCURRENCY = 3;
const TARBALL_SIZE_THRESHOLD = 5 * 1024 * 1024;
const TREE_COUNT_THRESHOLD = 300;
const HTTP_TIMEOUT_TAR = 30000;
const HTTP_TIMEOUT_ZIP = 120000;
const USER_AGENT = 'dev-board-skill-downloader';

// ─── 安装日志 ───
const LOG_FILE = path.join(DATA_DIR, 'skill-install.log');

export function skillLogPath() { return LOG_FILE; }

function formatTimestamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export function writeSkillLog(level, message) {
  try {
    fs.appendFileSync(LOG_FILE, `[${formatTimestamp()}] [${level}] ${message}\n`, 'utf-8');
  } catch { /* 日志写入失败不阻塞流程 */ }
}

export function emitSkillInstallLog(onLog, level, message) {
  const line = `[${formatTimestamp()}] [${level}] ${message}`;
  if (onLog) {
    try { onLog({ level, message: line }); } catch { /* ignore */ }
  }
  writeSkillLog(level, message);
}

export function getInstallLog() {
  if (!fs.existsSync(LOG_FILE)) return { data: '' };
  const lines = fs.readFileSync(LOG_FILE, 'utf-8').split('\n');
  return { data: lines.slice(Math.max(0, lines.length - 200)).join('\n') };
}

export function clearInstallLog() {
  if (fs.existsSync(LOG_FILE)) fs.unlinkSync(LOG_FILE);
  return { data: { cleared: true } };
}

// ─── 代理 ───
const PROXY_PROTOCOL_MAP = { http: 'http:', https: 'https:', socks5: 'socks5:', socks4: 'socks4:' };

export function proxyToUrl(proxy) {
  if (!proxy || proxy.type === 'none' || proxy.type === '') return '';
  const protocol = PROXY_PROTOCOL_MAP[proxy.type];
  if (!protocol) throw new Error(`不支持的代理类型：${proxy.type}`);
  const auth = proxy.auth && (proxy.auth.username || proxy.auth.password)
    ? `${encodeURIComponent(proxy.auth.username || '')}:${encodeURIComponent(proxy.auth.password || '')}@`
    : '';
  return `${protocol}//${auth}${proxy.host}:${proxy.port}`;
}

export function createAgent(proxy) {
  const url = proxyToUrl(proxy);
  if (!url) return undefined;
  return new ProxyAgent(url);
}

// ─── 通用 HTTP(S) 请求 ───
function httpGetOnce(url, { method = 'GET', headers = {}, agent, timeoutMs = 30000 }) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { reject(new Error(`非法 URL：${url}`)); return; }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, { method, headers: { 'User-Agent': USER_AGENT, ...headers }, agent, timeout: timeoutMs }, (res) => {
      resolve({ status: res.statusCode || 0, headers: res.headers || {}, stream: res });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）：${url}`));
    });
    req.on('error', reject);
    req.end();
  });
}

async function httpGetStream(url, opts = {}, maxRedirects = 5) {
  const res = await httpGetOnce(url, opts);
  if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
    res.stream.resume();
    if (maxRedirects <= 0) throw new Error('重定向次数过多');
    const next = new URL(res.headers.location, url).toString();
    return httpGetStream(next, { ...opts, method: res.status === 303 ? 'GET' : opts.method }, maxRedirects - 1);
  }
  return res;
}

async function readBodyText(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf-8');
}

async function getJson(url, { agent, headers = {}, timeoutMs = 30000 } = {}) {
  const res = await httpGetStream(url, {
    agent,
    timeoutMs,
    headers: { Accept: 'application/vnd.github.v3+json', ...headers },
  });
  const text = await readBodyText(res.stream);
  if (res.status < 200 || res.status >= 300) {
    let msg = text.slice(0, 200);
    try { msg = JSON.parse(text).message || msg; } catch { /* 原样 */ }
    const err = new Error(`GitHub API 请求失败（HTTP ${res.status}）：${msg}`);
    err.status = res.status;
    throw err;
  }
  try { return JSON.parse(text); } catch { throw new Error('GitHub API 返回非 JSON 响应'); }
}

// ─── URL / 路径解析 ───
export function parseRepoUrl(repoUrl) {
  const cleaned = String(repoUrl || '').trim().replace(/\.git\/?$/, '').replace(/\/$/, '');
  const match = cleaned.match(/github\.com\/([^/]+)\/([^/]+)$/);
  if (!match) throw new Error(`不是合法的 GitHub 仓库地址：${repoUrl}（示例：https://github.com/owner/repo）`);
  return { owner: match[1], repo: match[2] };
}

export function parseGithubTreeUrl(url) {
  const cleaned = String(url || '').trim().replace(/\?.*$/, '').replace(/\/$/, '');
  const match = cleaned.match(/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)/);
  if (!match) {
    const simple = cleaned.match(/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)/);
    if (!simple) return null;
    return { owner: simple[1], repo: simple[2], branch: simple[3], path: '' };
  }
  return { owner: match[1], repo: match[2], branch: match[3], path: match[4] };
}

export function applyRenameMap(filePath, renameMap) {
  if (!renameMap) return filePath;
  let result = filePath;
  for (const [oldName, newName] of Object.entries(renameMap)) {
    if (oldName.endsWith('/')) {
      if (result.startsWith(oldName) && (result.length === oldName.length || result[oldName.length] === '/')) {
        result = newName + result.slice(oldName.length);
      }
    } else if (result === oldName || path.basename(result) === oldName) {
      if (typeof newName === 'function') result = newName(result);
      else result = result === oldName ? newName : path.join(path.dirname(result), newName);
    }
  }
  return result;
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function emitProgress(onProgress, stage, percent, message, extra = {}) {
  if (!onProgress) return;
  try { onProgress({ stage, percent, message, ...extra }); } catch { /* ignore */ }
}

class ProgressEmitter {
  constructor(onProgress) {
    this.onProgress = onProgress || (() => {});
    this.lastTime = Date.now();
    this.lastBytes = 0;
    this.speed = 0;
  }
  emit(data) {
    const nowTs = Date.now();
    const dt = (nowTs - this.lastTime) / 1000;
    if (dt >= 0.3) {
      this.speed = (data.downloaded - this.lastBytes) / dt;
      this.lastTime = nowTs;
      this.lastBytes = data.downloaded;
    }
    this.onProgress({ ...data, speed: this.speed, speedFormatted: `${formatBytes(this.speed)}/s` });
  }
}

// ─── 探测 ───
export async function detectTarballSize(owner, repo, branch, agent) {
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodeURIComponent(branch)}`;
  try {
    const res = await httpGetStream(url, { method: 'HEAD', agent, timeoutMs: HTTP_TIMEOUT_TAR });
    res.stream.resume();
    if (res.status >= 200 && res.status < 300) {
      return parseInt(res.headers['content-length'] || 0, 10) || null;
    }
  } catch { /* 探测失败按未知处理 */ }
  return null;
}

export async function detectSkillPrefix(owner, repo, skillName, branch, agent, token) {
  const name = String(skillName || '').trim().replace(/^\/+|\/+$/g, '');
  if (name.includes('/')) return { prefix: `${name}/`, treeCount: 0, apiOk: true };
  const candidatePrefixes = [`skills/${name}/`, `${name}/`];
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  try {
    const data = await getJson(treeUrl, {
      agent,
      timeoutMs: HTTP_TIMEOUT_TAR,
      headers: token ? { Authorization: `bearer ${token}` } : {},
    });
    const tree = Array.isArray(data.tree) ? data.tree : [];
    const treeCount = tree.length;
    for (const prefix of candidatePrefixes) {
      if (tree.some((f) => f.type === 'blob' && f.path.startsWith(prefix))) {
        return { prefix, treeCount, apiOk: true };
      }
    }
    return { prefix: candidatePrefixes[0], treeCount, apiOk: true, noMatch: true };
  } catch {
    // API 不可用（限流/网络/代理）：交给 tar 策略按候选前缀尝试
    return { prefix: candidatePrefixes[0], treeCount: 0, apiOk: false };
  }
}

// ─── Tar 流式下载 ───
export async function downloadViaTar({ owner, repo, branch, skillPrefix, targetDir, agent, onProgress, renameMap }) {
  const downloadUrl = `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodeURIComponent(branch)}`;
  const res = await httpGetStream(downloadUrl, { agent, timeoutMs: HTTP_TIMEOUT_TAR });
  if (res.status < 200 || res.status >= 300) {
    res.stream.resume();
    throw new Error(`Tar 下载失败：HTTP ${res.status}`);
  }
  const total = parseInt(res.headers['content-length'] || 0, 10) || null;
  const emitter = new ProgressEmitter(onProgress);
  let downloaded = 0;
  let extractedFiles = 0;

  if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  const progressStream = new PassThrough();
  progressStream.on('data', (chunk) => {
    downloaded += chunk.length;
    emitter.emit({
      stage: DOWNLOAD_STAGES.DOWNLOADING,
      downloaded,
      total,
      percent: total ? Math.min(99, (downloaded / total) * 100) : null,
      currentFile: `${owner}/${repo}.tar.gz`,
      completed: 0,
      totalFiles: 1,
    });
  });

  const extractor = tar.extract({
    cwd: targetDir,
    // 只提取 skillPrefix 下的文件：去掉 tar 顶层目录（{repo}-{branch}/）与 skillPrefix，并按 renameMap 重命名
    filter: (entryPath, entry) => {
      if (!entry || (entry.type !== 'File' && entry.type !== 'Directory')) return false;
      const slash = entryPath.indexOf('/');
      if (slash === -1) return false;
      const rel = entryPath.slice(slash + 1);
      if (!rel.startsWith(skillPrefix)) return false;
      const out = rel.slice(skillPrefix.length);
      if (!out) return false;
      const mapped = applyRenameMap(out, renameMap);
      if (!mapped) return false;
      entry.path = mapped;
      return true;
    },
  });
  extractor.on('entry', () => {
    extractedFiles++;
    emitter.emit({
      stage: DOWNLOAD_STAGES.EXTRACTING,
      downloaded,
      total,
      percent: total ? Math.min(99, (downloaded / total) * 100) : null,
      filesExtracted: extractedFiles,
    });
  });

  const gunzip = zlib.createGunzip();
  await new Promise((resolve, reject) => {
    res.stream.on('error', reject);
    progressStream.on('error', reject);
    gunzip.on('error', reject);
    extractor.on('error', reject);
    extractor.on('finish', resolve);
    res.stream.pipe(progressStream).pipe(gunzip).pipe(extractor);
  });
  emitter.emit({ stage: DOWNLOAD_STAGES.DONE, downloaded, total, percent: 100, currentFile: null, completed: 1, totalFiles: 1 });
  return targetDir;
}

// ─── GitHub Git Tree + Blob API 并发下载（大仓库 / Tar 失败回退）───
export async function downloadViaApi({ owner, repo, branch, skillPrefix, targetDir, agent, token, onProgress }) {
  const authHeaders = token ? { Authorization: `bearer ${token}` } : {};
  let tree;
  try {
    const data = await getJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
      agent,
      timeoutMs: 60000,
      headers: authHeaders,
    });
    tree = Array.isArray(data.tree) ? data.tree : [];
  } catch (err) {
    if (err.status === 403 && /rate limit/i.test(err.message)) {
      throw new Error('GitHub API 触发限流（rate limit），请稍后重试或提供 GitHub Token', { cause: err });
    }
    throw new Error(`Tree API 失败：${err.message}`, { cause: err });
  }
  const files = tree.filter((f) => f.type === 'blob' && f.path.startsWith(skillPrefix));
  if (!files.length) throw new Error(`未在仓库前缀 "${skillPrefix}" 下找到文件`);
  const totalFiles = files.length;
  const totalBytes = files.reduce((s, f) => s + (f.size || 0), 0);

  if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const emitter = new ProgressEmitter(onProgress);
  let completed = 0;
  let downloaded = 0;
  const targetRoot = path.resolve(targetDir);

  async function downloadFile(file) {
    const relative = file.path.slice(skillPrefix.length);
    const localPath = path.resolve(targetRoot, relative);
    // 防路径穿越：目标文件必须落在 targetDir 内
    if (localPath !== targetRoot && !localPath.startsWith(targetRoot + path.sep)) {
      throw new Error(`非法文件路径：${file.path}`);
    }
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const blob = await getJson(`https://api.github.com/repos/${owner}/${repo}/git/blobs/${file.sha}`, {
          agent,
          timeoutMs: 60000,
          headers: authHeaders,
        });
        if (!blob.content) throw new Error('Git Blob API 未返回内容');
        const buf = blob.encoding === 'base64' ? Buffer.from(blob.content, 'base64') : Buffer.from(String(blob.content), 'utf-8');
        fs.writeFileSync(localPath, buf);
        downloaded += file.size || buf.length;
        completed++;
        emitter.emit({
          stage: DOWNLOAD_STAGES.DOWNLOADING,
          completed,
          totalFiles,
          downloaded,
          total: totalBytes,
          percent: totalBytes ? (downloaded / totalBytes) * 100 : (completed / totalFiles) * 100,
          currentFile: file.path,
        });
        return;
      } catch (err) {
        if (attempt === MAX_RETRIES) throw new Error(`下载 ${file.path} 失败：${err.message}`, { cause: err });
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }

  const queue = [...files];
  await Promise.all(Array(Math.min(CONCURRENCY, files.length)).fill(0).map(async () => {
    while (queue.length > 0) {
      await downloadFile(queue.shift());
    }
  }));
  return targetDir;
}

// ─── 主入口：从 GitHub 仓库下载 Skill ───
function safeRm(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function runApiStrategy({ owner, repo, branch, tryPrefixes, destDir, agent, token, onProgress }) {
  emitProgress(onProgress, DOWNLOAD_STAGES.FETCHING_TREE, 20, '通过 GitHub API 获取文件列表...');
  for (let i = 0; i < tryPrefixes.length; i++) {
    const prefix = tryPrefixes[i];
    try {
      await downloadViaApi({ owner, repo, branch, skillPrefix: prefix, targetDir: destDir, agent, token, onProgress });
      if (fs.existsSync(destDir) && fs.existsSync(path.join(destDir, 'SKILL.md')) && fs.readdirSync(destDir).length > 0) return;
      safeRm(destDir);
      emitProgress(onProgress, DOWNLOAD_STAGES.FALLBACK, 70, `前缀 "${prefix}" 解压后未找到 SKILL.md，尝试下一个前缀`);
    } catch (err) {
      safeRm(destDir);
      if (i === tryPrefixes.length - 1) {
        throw new Error(`所有下载策略均失败：${err.message}`, { cause: err });
      }
    }
  }
}

async function runTarWithFallback({ owner, repo, branch, tryPrefixes, destDir, agent, token, onProgress }) {
  emitProgress(onProgress, DOWNLOAD_STAGES.DOWNLOADING, 15, '通过 tarball 流式下载并解压...');
  for (let i = 0; i < tryPrefixes.length; i++) {
    const prefix = tryPrefixes[i];
    try {
      await downloadViaTar({ owner, repo, branch, skillPrefix: prefix, targetDir: destDir, agent, onProgress });
      if (fs.existsSync(path.join(destDir, 'SKILL.md')) && fs.readdirSync(destDir).length > 0) return;
      safeRm(destDir);
      emitProgress(onProgress, DOWNLOAD_STAGES.FALLBACK, 50, `前缀 "${prefix}" 解压后未找到 SKILL.md，尝试下一个前缀`);
    } catch (err) {
      safeRm(destDir);
      emitProgress(onProgress, DOWNLOAD_STAGES.FALLBACK, 50, `Tar 下载失败：${err.message}，回退 API 下载`);
      await runApiStrategy({ owner, repo, branch, tryPrefixes: tryPrefixes.slice(i), destDir, agent, token, onProgress });
      return;
    }
  }
  // 所有 tar 前缀都未拿到 SKILL.md：回退 API 再试一轮
  await runApiStrategy({ owner, repo, branch, tryPrefixes, destDir, agent, token, onProgress });
}

export async function downloadSkillFromGitHub({ repoUrl, skillName, destDir, proxy, token, renameMap, onProgress, onLog, branch }) {
  const started = Date.now();
  emitSkillInstallLog(onLog, 'INFO', `开始从 GitHub 下载 Skill：${repoUrl}`);
  const { owner, repo } = parseRepoUrl(repoUrl);
  const agent = createAgent(proxy);
  let effectiveBranch = branch;
  if (!effectiveBranch) {
    const treeParsed = parseGithubTreeUrl(repoUrl);
    effectiveBranch = (treeParsed && treeParsed.branch) || 'main';
  }
  emitSkillInstallLog(onLog, 'INFO', `仓库：${owner}/${repo}，分支：${effectiveBranch}${agent ? '，使用代理' : ''}`);

  emitProgress(onProgress, DOWNLOAD_STAGES.CONNECTING, 5, '解析仓库信息...');
  const { prefix, treeCount, noMatch } = await detectSkillPrefix(owner, repo, skillName, effectiveBranch, agent, token);
  if (noMatch) {
    throw new Error(`仓库 ${owner}/${repo} 中未找到 Skill "${skillName}"（已检查 skills/${skillName}/ 与 ${skillName}/）`);
  }
  emitProgress(onProgress, DOWNLOAD_STAGES.DETECTED, 10, `已定位 Skill 路径：${prefix}`);

  const tarballSize = await detectTarballSize(owner, repo, effectiveBranch, agent);
  emitProgress(onProgress, DOWNLOAD_STAGES.SIZING, 15, tarballSize ? `仓库压缩包大小：${formatBytes(tarballSize)}` : '无法探测压缩包大小，按小仓库处理');

  const fallbackPrefixes = String(skillName || '').includes('/') ? [] : [`skills/${skillName}/`, `${skillName}/`];
  const tryPrefixes = [...new Set([prefix, ...fallbackPrefixes])];
  const useApi = (tarballSize && tarballSize >= TARBALL_SIZE_THRESHOLD) || (!tarballSize && treeCount > TREE_COUNT_THRESHOLD);

  if (useApi) {
    await runApiStrategy({ owner, repo, branch: effectiveBranch, tryPrefixes, destDir, agent, token, onProgress });
  } else {
    await runTarWithFallback({ owner, repo, branch: effectiveBranch, tryPrefixes, destDir, agent, token, onProgress });
  }

  if (!fs.existsSync(destDir) || !fs.readdirSync(destDir).length) {
    throw new Error('下载结果为空');
  }
  if (!fs.existsSync(path.join(destDir, 'SKILL.md'))) {
    throw new Error('下载结果缺少 SKILL.md，不是有效的 Skill 包');
  }
  emitSkillInstallLog(onLog, 'INFO', `GitHub 下载完成（${Date.now() - started}ms）`);
  return { targetDir: destDir };
}

// ─── ZIP ───
export async function downloadAndExtractZip(zipUrl, targetDir, proxy, onProgress) {
  const tmpFile = path.join(tmpdir(), `skill-${randomUUID()}.zip`);
  try {
    emitProgress(onProgress, DOWNLOAD_STAGES.CONNECTING, 5, '连接下载 ZIP...');
    const agent = createAgent(proxy);
    const res = await httpGetStream(zipUrl, {
      agent,
      timeoutMs: HTTP_TIMEOUT_ZIP,
      headers: { Accept: 'application/zip, application/octet-stream, */*' },
    });
    if (res.status < 200 || res.status >= 300) {
      res.stream.resume();
      throw new Error(`ZIP 下载失败：HTTP ${res.status}`);
    }
    const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
    let received = 0;
    const out = fs.createWriteStream(tmpFile);
    await new Promise((resolve, reject) => {
      res.stream.on('data', (chunk) => {
        received += chunk.length;
        if (onProgress && total > 0) {
          const pct = Math.min(99, Math.round((received / total) * 100));
          emitProgress(onProgress, DOWNLOAD_STAGES.DOWNLOADING, pct, `下载 ZIP ${pct}%`);
        }
      });
      res.stream.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      res.stream.pipe(out);
    });
    emitProgress(onProgress, DOWNLOAD_STAGES.EXTRACTING, 60, '解压 ZIP...');
    if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    const zip = new AdmZip(tmpFile);
    zip.extractAllTo(targetDir, true);
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    return dirs.length === 1 && entries.length === 1 ? path.join(targetDir, dirs[0].name) : targetDir;
  } finally {
    try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
  }
}
