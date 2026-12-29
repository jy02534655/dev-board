// tests/project_zip_unit.mjs — 项目数据包（zip 导出/导入）单元 + zip 读写自检
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';
import { getProjectDb, pRun, pGet } from '../server/src/core/db.js';
import { exportProjectZip, importProjectZip, PROJECT_ZIP_FORMAT } from '../server/src/core/projectZip.js';
import { createZip, readZip } from '../server/src/core/zip.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

// 0. zip 基础读写：中文名、可压缩/不可压缩、CRC 校验
const z = createZip([
  { name: 'a.txt', data: 'hello '.repeat(200) },
  { name: '中文/条目.json', data: JSON.stringify({ k: 1 }) },
]);
const back = readZip(z);
ok('zip 往返：文本条目一致', back.get('a.txt').toString() === 'hello '.repeat(200));
ok('zip 往返：UTF-8 文件名条目一致', back.get('中文/条目.json')?.toString() === '{"k":1}');
let bad = false;
try { readZip(Buffer.from('not a zip at all')); } catch { bad = true; }
ok('zip 非法输入抛错', bad);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-zip-'));
const projDir = path.join(tmp, 'proj');
fs.mkdirSync(projDir, { recursive: true });
const proj = m.createProject({ name: '数据包回归', path: projDir });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;
const entry = getProjectDb(pid);

// 1. 造数据：一条 bug + 一个附件文件
pRun(entry, "INSERT INTO bug (id, project_id, title, created_at) VALUES (?, ?, ?, ?)", ['bug_zip_1', pid, '数据包里的Bug', '2026-01-01T00:00:00.000Z']);
fs.mkdirSync(entry.uploadsDir, { recursive: true });
const attFile = '1700000000_abc_shot.txt';
fs.writeFileSync(path.join(entry.uploadsDir, attFile), 'attachment-body');
pRun(entry,
  'INSERT INTO attachment (id, project_id, owner_type, owner_id, filename, path, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ['att_zip_1', pid, 'bug', 'bug_zip_1', 'shot.txt', path.join(entry.uploadsDir, attFile), 15, '2026-01-01T00:00:00.000Z']);

// 2. 导出
const exp = exportProjectZip(pid);
ok('导出成功且产物是 Buffer', !exp.errors && Buffer.isBuffer(exp.data?.buffer) && exp.data.buffer.length > 0, JSON.stringify(exp.errors || {}));
ok('导出文件名带项目名与日期', /^dev-board-数据包回归-\d{4}-\d{2}-\d{2}\.zip$/.test(exp.data?.filename || ''), exp.data?.filename);
const files = readZip(exp.data.buffer);
const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
ok('包内含 manifest.json + data.json + uploads', files.has('data.json') && manifest.format === PROJECT_ZIP_FORMAT && files.has(`uploads/${attFile}`));
ok('manifest 记录附件清单与行数', Array.isArray(manifest.uploads) && manifest.uploads.includes(attFile) && manifest.counts?.bug >= 1, JSON.stringify(manifest.uploads));

// 3. 模拟换机：清掉数据 + 删掉附件文件
pRun(entry, 'DELETE FROM bug');
pRun(entry, 'DELETE FROM attachment');
fs.rmSync(path.join(entry.uploadsDir, attFile), { force: true });
ok('清空后 bug 不存在', !pGet(entry, 'SELECT id FROM bug WHERE id = ?', ['bug_zip_1']));

// 4. 导入：无 confirm 被拒绝
const noConfirm = importProjectZip(pid, exp.data.buffer, {});
ok('未 confirm 被拒绝', !!noConfirm.errors && noConfirm.errors[0].field === 'confirm', JSON.stringify(noConfirm.errors || {}));

// 5. 导入成功
const imp = importProjectZip(pid, exp.data.buffer, { confirm: true });
ok('导入成功', !imp.errors && imp.data.imported_rows > 0, JSON.stringify(imp.errors || {}));
ok('bug 行已恢复', !!pGet(entry, 'SELECT id FROM bug WHERE id = ?', ['bug_zip_1']));
const attRow = pGet(entry, 'SELECT * FROM attachment WHERE id = ?', ['att_zip_1']);
ok('attachment.path 重写到目标项目 uploads 目录', attRow && path.dirname(attRow.path) === entry.uploadsDir && fs.existsSync(attRow.path), attRow?.path);
ok('附件内容已恢复', fs.readFileSync(path.join(entry.uploadsDir, attFile), 'utf8') === 'attachment-body');
ok('返回统计含附件恢复数', imp.data.uploads_restored >= 1 && imp.data.attachment_paths_rewritten >= 1, JSON.stringify(imp.data));

// 6. 非法包
const garbage = importProjectZip(pid, Buffer.from('not a zip'), { confirm: true });
ok('非法 zip 返回字段级错误', !!garbage.errors && garbage.errors[0].field === 'file', JSON.stringify(garbage.errors || {}));
const wrongFmt = createZip([{ name: 'manifest.json', data: JSON.stringify({ format: 'other' }) }, { name: 'data.json', data: '{"tables":{}}' }]);
const wf = importProjectZip(pid, wrongFmt, { confirm: true });
ok('非 dev-board 数据包被拒绝（且清库前就拦截）', !!wf.errors && wf.errors[0].field === 'file' && !!pGet(entry, 'SELECT id FROM bug WHERE id = ?', ['bug_zip_1']), JSON.stringify(wf.errors || {}));
const newVer = createZip([
  { name: 'manifest.json', data: JSON.stringify({ format: PROJECT_ZIP_FORMAT, version: 99 }) },
  { name: 'data.json', data: '{"tables":{}}' },
]);
ok('版本过高的数据包被拒绝', !!importProjectZip(pid, newVer, { confirm: true }).errors);

// 7. 路径穿越条目：uploads/../evil.txt 不被写出
const evil = createZip([
  { name: 'manifest.json', data: JSON.stringify({ format: PROJECT_ZIP_FORMAT, version: 1, uploads: [] }) },
  { name: 'data.json', data: JSON.stringify({ meta: {}, tables: {} }) },
  { name: 'uploads/../evil.txt', data: 'evil' },
  { name: 'uploads/sub/nested.txt', data: 'nested' },
]);
const evilDir = path.join(entry.dir, 'evil.txt');
const ev = importProjectZip(pid, evil, { confirm: true });
ok('路径穿越条目未被写出', !ev.errors && !fs.existsSync(evilDir) && !fs.existsSync(path.join(entry.uploadsDir, 'sub')), JSON.stringify(ev.errors || ev.data || {}));

m.deleteProject(pid);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('project zip unit ALL PASS');
