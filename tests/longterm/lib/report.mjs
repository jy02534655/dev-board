// tests/longterm/lib/report.mjs — 控制台汇总 + Markdown/JSON 报告（latest + 历史）
import fs from 'node:fs';
import path from 'node:path';
import { REPORT_DIR, ensureDir, writeJson, readJson, stamp, rel } from './util.mjs';

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export function summarize(report) {
  const all = [...report.functional, ...report.ui, ...report.autoCases];
  const passed = all.filter((x) => x.status === 'passed').length;
  const failed = all.filter((x) => x.status === 'failed').length;
  const skipped = all.filter((x) => x.status === 'skipped').length;
  return { total: all.length, passed, failed, skipped };
}

export function buildMarkdown(report) {
  const t = report.totals;
  const lines = [];
  lines.push(`# dev-board 长期自动回归报告`);
  lines.push('');
  lines.push(`- 结论：**${report.verdict}**`);
  lines.push(`- 时间：${report.started_at} → ${report.finished_at}（${report.duration_text}）`);
  lines.push(`- 提交：\`${String(report.commit || '').slice(0, 12)}\`${report.auto?.fromLabel ? `；自动用例范围 \`${report.auto.fromLabel}..${String(report.commit).slice(0, 8)}\`` : ''}`);
  lines.push(`- 用例：通过 ${t.passed} / 失败 ${t.failed} / 跳过 ${t.skipped}（共 ${t.total}，通过率 ${pct(t.passed, t.total)}）`);
  lines.push(`- 云端同步：${report.sync_excluded || '按需求排除'}`);
  lines.push('');
  lines.push(`## 1. 模块结果`);
  lines.push('');
  lines.push('| 模块 | 功能用例 | 通过 | 失败 | 跳过 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const row of report.module_summary) {
    lines.push(`| ${esc(row.name)}（${row.id}） | ${row.total} | ${row.passed} | ${row.failed} | ${row.skipped} |`);
  }
  lines.push('');
  lines.push(`## 2. 功能用例明细`);
  lines.push('');
  lines.push('| 用例 | 模块 | 结果 | 耗时 | 证据 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const r of report.functional) {
    lines.push(`| ${esc(r.id)} ${esc(r.name)} | ${esc(r.module)} | ${r.status} | ${r.duration_ms ?? 0}ms | ${esc(String(r.detail || '').slice(0, 500))} |`);
  }
  lines.push('');
  lines.push(`## 3. 交互与布局一致性`);
  lines.push('');
  if (report.ui_skipped) {
    lines.push(`> SKIP：${report.ui_skip_reason}`);
  } else {
    lines.push('| 检查 | 结果 | 证据 |');
    lines.push('| --- | --- | --- |');
    for (const r of report.ui) {
      lines.push(`| ${esc(r.id)} ${esc(r.name)} | ${r.status} | ${esc(String(r.detail || '').slice(0, 600))} |`);
    }
    if (report.ui_metrics) {
      lines.push('');
      lines.push('| 页面 | 留白 | 标题 | 卡片头部 | 标题字号 | 网格间距 | 复制按钮 | 操作行 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const [id, m] of Object.entries(report.ui_metrics)) {
        lines.push(`| ${id} | ${m.paddingTop}/${m.paddingLeft} | ${m.titleFontSize}px/${m.titleFontWeight} | ${m.cardHeaderHeight ?? '—'} | ${m.cardTitleFontSize ?? '—'} | ${m.gridGap ?? '—'} | ${m.copyCount ?? '—'} | ${m.actionsJustify || '—'} |`);
      }
    }
  }
  lines.push('');
  lines.push(`## 4. 提交驱动的自动用例`);
  lines.push('');
  if (report.auto) {
    lines.push(`- 本次处理：${report.auto.commits} 个提交（${report.auto.fromLabel}..${String(report.commit).slice(0, 8)}），新增 ${report.auto.added?.length || 0} 条，排除同步 ${report.auto.skippedSync?.length || 0} 条，累计 ${report.auto.total} 条。`);
    if (report.auto.added?.length) {
      lines.push(`- 新增：${report.auto.added.map((c) => `\`${c.id}\`（${c.module}）`).join('、')}`);
    }
    if (report.auto.skippedSync?.length) {
      lines.push(`- 排除同步提交：${report.auto.skippedSync.map((c) => `\`${c.short}\` ${esc(c.subject)}`).join('；')}`);
    }
  }
  lines.push('');
  if (report.autoCases?.length) {
    lines.push('| 自动用例 | 模块 | 结果 | 证据 |');
    lines.push('| --- | --- | --- | --- |');
    for (const r of report.autoCases) {
      lines.push(`| ${esc(r.id)} ${esc(r.name)} | ${esc(r.module)} | ${r.status} | ${esc(String(r.detail || '').slice(0, 400))} |`);
    }
    lines.push('');
  }
  lines.push(`## 5. 测试数据清理`);
  lines.push('');
  const c = report.cleanup;
  if (c) {
    lines.push(`- 结果：${c.ok ? 'PASS' : 'FAIL'}`);
    lines.push(`- 列表残留：${JSON.stringify(c.lists)}（plans/bugs/scripts/requirements/links 应为 0）`);
    lines.push(`- 项目目录：${c.dirGone ? '已删除' : '仍存在'}；项目登记：${c.registry_ok ? '已移除' : '仍存在'}`);
    lines.push(`- 文档 ${c.docsTotal}、测试记录 ${c.runsTotal}：${c.note}`);
    if (report.real_db_note) lines.push(`- 真实库：${report.real_db_note}`);
  }
  lines.push('');
  lines.push(`## 6. 环境与限制`);
  lines.push('');
  for (const [k, v] of Object.entries(report.environment || {})) lines.push(`- ${k}：${v}`);
  if (report.limitations?.length) {
    lines.push('');
    for (const l of report.limitations) lines.push(`- ${l}`);
  }
  if (report.failures?.length) {
    lines.push('');
    lines.push(`## 7. 失败详情`);
    lines.push('');
    for (const f of report.failures) {
      lines.push(`### ${f.id} ${f.name}`);
      lines.push('');
      lines.push('```');
      lines.push(String(f.detail || '').slice(0, 4000));
      lines.push('```');
      lines.push('');
    }
  }
  lines.push('');
  lines.push(`> 报告由 \`tests/longterm/run.mjs\` 生成；自动用例状态在 \`.state/auto_cases.json\`，人工用例目录在 \`cases/catalog.json\`。`);
  return `${lines.join('\n')}\n`;
}

export function writeReports(report, { keepHistory = true, historyLimit = 30 } = {}) {
  ensureDir(REPORT_DIR);
  const latestJson = path.join(REPORT_DIR, 'latest.json');
  const latestMd = path.join(REPORT_DIR, 'latest.md');
  writeJson(latestJson, report);
  fs.writeFileSync(latestMd, buildMarkdown(report), 'utf8');
  let historyPath = null;
  if (keepHistory) {
    const dir = path.join(REPORT_DIR, 'history');
    ensureDir(dir);
    historyPath = path.join(dir, `${stamp(new Date(report.started_at))}.json`);
    writeJson(historyPath, report);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    while (files.length > historyLimit) {
      const old = files.shift();
      try { fs.rmSync(path.join(dir, old), { force: true }); } catch { /* ignore */ }
    }
  }
  return { latestJson, latestMd, historyPath };
}

export function printSummary(report, paths) {
  const t = report.totals;
  console.log('');
  console.log(`================ 长测结论：${report.verdict} ================`);
  console.log(`用例 ${t.passed} 通过 / ${t.failed} 失败 / ${t.skipped} 跳过（${report.duration_text}）`);
  for (const row of report.module_summary) {
    const mark = row.failed ? 'FAIL' : (row.skipped ? 'SKIP' : 'PASS');
    console.log(`  ${mark.padEnd(4)} ${row.name.padEnd(6)} ${row.passed}/${row.total}${row.skipped ? `（跳过 ${row.skipped}）` : ''}`);
  }
  if (report.auto) console.log(`  自动用例：累计 ${report.auto.total} 条，本次新增 ${report.auto.added?.length || 0} 条，排除同步 ${report.auto.skippedSync?.length || 0} 条`);
  console.log(`  报告：${rel(paths.latestMd)}`);
  console.log(`  JSON：${rel(paths.latestJson)}`);
  if (report.failures?.length) {
    console.log('  失败项：');
    for (const f of report.failures.slice(0, 12)) console.log(`   - ${f.id} ${f.name}：${String(f.detail || '').split('\n')[0].slice(0, 160)}`);
  }
  console.log('=======================================================');
}

// 兼容旧报告：读取历史 JSON（供 --update-only 或人工查询）
export function readLatestReport() {
  return readJson(path.join(REPORT_DIR, 'latest.json'), null);
}

export { stamp };
