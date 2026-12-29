// projectZip.js — 项目数据包（zip）：导出/导入项目全部数据表 + 附件，用于换机迁移/归档
// 包结构：manifest.json（格式/版本/项目名/行数统计/附件清单）+ data.json（backup.exportProjectData）+ uploads/<文件名>
// 导入语义与 backup.importProjectData 一致：全量替换目标项目的可导出表；附件路径重写到目标项目 uploads 目录。
import fs from 'node:fs';
import path from 'node:path';
import { getProjectDb, pRun } from './db.js';
import { exportProjectData, importProjectData } from './backup.js';
import { createZip, readZip } from './zip.js';

export const PROJECT_ZIP_FORMAT = 'dev-board-project-zip';
export const PROJECT_ZIP_VERSION = 1;
const MAX_UNZIP_BYTES = 512 * 1024 * 1024; // 解压后总大小上限，防 zip 炸弹

const safeFileBase = (name) => {
  // 只接受纯文件名（拒绝目录、盘符、.. 等路径成分）
  if (typeof name !== 'string' || !name) return '';
  if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') return '';
  return name;
};

export function exportProjectZip(projectId) {
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  const dataOut = exportProjectData(projectId);
  if (dataOut.errors) return dataOut;
  const tables = dataOut.data.tables || {};
  const atts = Array.isArray(tables.attachment) ? tables.attachment : [];
  const uploads = [];
  const seen = new Set();
  for (const a of atts) {
    const base = safeFileBase(path.basename(String(a.path || '')));
    if (!base || seen.has(base)) continue;
    const abs = path.join(entry.uploadsDir, base);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) { seen.add(base); uploads.push(base); }
  }
  const manifest = {
    format: PROJECT_ZIP_FORMAT,
    version: PROJECT_ZIP_VERSION,
    exported_at: dataOut.data.meta?.exported_at || '',
    project: { id: entry.project.id, name: entry.project.name },
    counts: dataOut.data.meta?.counts || {},
    uploads,
  };
  const entries = [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    { name: 'data.json', data: JSON.stringify(dataOut.data) },
  ];
  for (const base of uploads) entries.push({ name: `uploads/${base}`, data: fs.readFileSync(path.join(entry.uploadsDir, base)) });
  const buffer = createZip(entries);
  const safeName = String(entry.project.name || 'project').replace(/[\\/:*?"<>|\s]+/g, '-');
  const day = new Date().toISOString().slice(0, 10);
  return { data: { filename: `dev-board-${safeName}-${day}.zip`, buffer, manifest } };
}

export function importProjectZip(projectId, buffer, { confirm } = {}) {
  if (confirm !== true) {
    return { errors: [{ field: 'confirm', message: '导入会全量替换目标项目的数据（含附件），需 confirm=true 确认' }] };
  }
  const entry = getProjectDb(projectId);
  if (!entry) return { errors: [{ field: 'project_id', message: '项目不存在' }] };
  if (!buffer || !buffer.length) return { errors: [{ field: 'file', message: '缺少数据包内容' }] };
  let files;
  try { files = readZip(buffer); } catch (e) { return { errors: [{ field: 'file', message: `无法解析数据包：${e.message}` }] }; }
  const manifestBuf = files.get('manifest.json');
  const dataBuf = files.get('data.json');
  if (!manifestBuf || !dataBuf) return { errors: [{ field: 'file', message: '数据包缺少 manifest.json 或 data.json' }] };
  let manifest;
  let data;
  try {
    manifest = JSON.parse(manifestBuf.toString('utf8'));
    data = JSON.parse(dataBuf.toString('utf8'));
  } catch { return { errors: [{ field: 'file', message: '数据包内容不是合法 JSON' }] }; }
  if (!manifest || manifest.format !== PROJECT_ZIP_FORMAT) {
    return { errors: [{ field: 'file', message: '不是 dev-board 项目数据包（manifest.format 不匹配）' }] };
  }
  if (Number(manifest.version) > PROJECT_ZIP_VERSION) {
    return { errors: [{ field: 'file', message: `数据包版本（${manifest.version}）高于当前支持版本（${PROJECT_ZIP_VERSION}）` }] };
  }
  // 解压总量上限（防 zip 炸弹）
  let total = 0;
  for (const [, buf] of files) { total += buf.length; if (total > MAX_UNZIP_BYTES) return { errors: [{ field: 'file', message: '数据包解压后过大，已拒绝导入' }] }; }

  const out = importProjectData(projectId, data, { confirm: true });
  if (out.errors) return out;

  // 附件：只写 uploads/ 下的纯文件名条目（拒绝路径成分），再重写 attachment.path 到目标项目目录
  let restoredFiles = 0;
  fs.mkdirSync(entry.uploadsDir, { recursive: true });
  for (const [name, buf] of files) {
    if (!name.startsWith('uploads/')) continue;
    const base = safeFileBase(name.slice('uploads/'.length));
    if (!base) continue;
    fs.writeFileSync(path.join(entry.uploadsDir, base), buf);
    restoredFiles += 1;
  }
  const atts = Array.isArray(data.tables?.attachment) ? data.tables.attachment : [];
  let pathsRewritten = 0;
  for (const a of atts) {
    const base = safeFileBase(path.basename(String(a.path || '')));
    if (!base || !a.id) continue;
    pRun(entry, 'UPDATE attachment SET path = ? WHERE id = ?', [path.join(entry.uploadsDir, base), a.id]);
    pathsRewritten += 1;
  }
  const importedRows = Object.values(out.data.imported || {}).reduce((a, n) => a + n, 0);
  return {
    data: {
      imported: out.data.imported,
      imported_rows: importedRows,
      uploads_restored: restoredFiles,
      attachment_paths_rewritten: pathsRewritten,
      source: manifest.project || null,
      exported_at: manifest.exported_at || '',
    },
  };
}
