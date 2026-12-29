// tests/conflict_merge_unit.mjs — 同步冲突「按字段合并」纯逻辑单元（web/src/utils/conflictMerge.js）
import { buildFieldRows, mergeByField, textOf } from '../web/src/utils/conflictMerge.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

// 1. 顶层字段 diff：只列不同字段
const local = { id: 'plan_1', title: '本地标题', priority: 'P1', updated_at: '2026-01-01' };
const remote = { id: 'plan_1', title: '远端标题', priority: 'P1', updated_at: '2026-01-02' };
const rows = buildFieldRows(local, remote);
ok('字段 diff：只列不同字段', rows.map((r) => r.key).join(',') === 'title,updated_at', JSON.stringify(rows.map((r) => r.key)));
ok('字段 diff：带 path 与两侧值', rows[0].path.join('/') === 'title' && rows[0].local === '本地标题' && rows[0].remote === '远端标题');

// 2. plan.config（JSON 字符串）拆到子字段
const cfgL = JSON.stringify({ summary: '本地摘要', acceptance: '本地验收', docs: { a: 1 } });
const cfgR = JSON.stringify({ summary: '远端摘要', acceptance: '本地验收', docs: { a: 2 } });
const planL = { id: 'plan_1', config: cfgL, status: 'in_progress' };
const planR = { id: 'plan_1', config: cfgR, status: 'in_progress' };
const planRows = buildFieldRows(planL, planR);
ok('config 子字段拆开', planRows.map((r) => r.key).join(',') === 'config.docs,config.summary'
  && planRows.every((r) => r.path[0] === 'config'), JSON.stringify(planRows.map((r) => r.key)));
ok('config 相同子字段不列出', !planRows.some((r) => r.key === 'config.acceptance'), JSON.stringify(planRows.map((r) => r.key)));
ok('config 差异子字段都在', planRows.some((r) => r.key === 'config.summary') && planRows.some((r) => r.key === 'config.docs'),
  JSON.stringify(planRows.map((r) => r.key)));

// 3. mergeByField：逐字段选择 → 以本地为底合成；config 仍回写成字符串
const merged = mergeByField(planL, planR, { 'config.summary': 'remote', 'config.docs': 'local' });
ok('按字段合并：选远端的字段取远端', JSON.parse(merged.config).summary === '远端摘要', merged.config);
ok('按字段合并：选本地的字段保留本地', JSON.parse(merged.config).docs.a === 1, merged.config);
ok('按字段合并：选择本地的子字段走本地值', JSON.parse(merged.config).acceptance === '本地验收');
ok('按字段合并：config 仍为 JSON 字符串', typeof merged.config === 'string', typeof merged.config);
ok('按字段合并：不污染原 local 对象', JSON.parse(planL.config).summary === '本地摘要');

// 4. 没选的一律走本地（默认 local）
const m2 = mergeByField(local, remote, {});
ok('默认全本地', m2.title === '本地标题' && m2.updated_at === '2026-01-01');
const m3 = mergeByField(local, remote, { title: 'remote' });
ok('只换选中的字段', m3.title === '远端标题' && m3.updated_at === '2026-01-01');

// 5. 远端独有的顶层字段、本地独有字段
const a = { id: 'x', only_local: 'L' };
const b = { id: 'x', only_remote: 'R' };
const m4 = mergeByField(a, b, { only_remote: 'remote' });
ok('远端独有字段可合入', m4.only_remote === 'R', JSON.stringify(m4));
ok('本地独有字段默认保留', m4.only_local === 'L', JSON.stringify(m4));
const m5 = mergeByField(a, b, { only_local: 'remote' });
ok('选远端但远端没有该字段 → 删除', !('only_local' in m5), JSON.stringify(m5));

// 6. 主键始终保留
const m6 = mergeByField(local, remote, { title: 'remote', updated_at: 'remote' });
ok('合并后主键仍在', m6.id === 'plan_1');

// 7. textOf
ok('textOf：undefined 显示 —', textOf(undefined) === '—');
ok('textOf：长文本截断', textOf('a'.repeat(400)).length === 301 && textOf('a'.repeat(400)).endsWith('…'));

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('conflict merge unit ALL PASS');
