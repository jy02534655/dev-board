// tests/report_export_unit.mjs — 进度报告 Markdown 导出（exportProgressReportMarkdown）单元
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as m from '../server/src/core/managers.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-report-'));
const proj = m.createProject({ name: '报告回归', path: tmp });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
const pid = proj.data.id;

const r = m.exportProgressReportMarkdown(pid);
const md = r.data?.markdown || '';
ok('导出：文件名带项目名与日期、后缀 .md', /^进度报告-报告回归-\d{4}-\d{2}-\d{2}\.md$/.test(r.data?.filename || ''), r.data?.filename);
ok('导出：Markdown 含总览/阶段/状态/缺口/flaky 五个小节',
  md.includes('# 项目进度报告 · 报告回归') && md.includes('## 总览') && md.includes('## 阶段进度')
    && md.includes('## 计划状态分布') && md.includes('## 需求闭环缺口') && md.includes('## 最不稳定的测试脚本'),
  md.slice(0, 200));

const bad = m.exportProgressReportMarkdown('proj_not_exist');
ok('导出：项目不存在返回字段级错误', !!bad.errors && bad.errors[0]?.field === 'project_id', JSON.stringify(bad.errors || {}));

m.deleteProject(pid);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('report export unit ALL PASS');
