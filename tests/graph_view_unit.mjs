// tests/graph_view_unit.mjs — 关系图视图纯逻辑单元（web/src/utils/graphView.js）：
// 需求聚焦、阶段聚焦、Bug 折叠、范围过滤、列内按父节点排序、布局尺寸
import { buildGraphView, orderColumns, layoutColumns, layoutForce, edgePath, LAYOUT_KINDS, isOpenNode, traceChain, edgeKey, isDense, DENSE_THRESHOLD, CLOSED_BUG, NODE_W, NODE_H, COL_W, PAD_X } from '../web/src/utils/graphView.js';

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

// ─── 构造数据：2 个需求 → 3 个计划 → 5 个 Bug + 1 个没归属计划的 Bug + 2 个脚本 ───
const nodes = [
  { id: 'req:R1', kind: 'requirement', ref: 'R1', code: 'R1', label: '需求一', status: 'in_progress' },
  { id: 'req:R2', kind: 'requirement', ref: 'R2', code: 'R2', label: '需求二', status: 'implemented' },
  { id: 'plan:P1', kind: 'plan', ref: 'P1', code: 'P1', label: '计划一', status: 'in_progress' },
  { id: 'plan:P2', kind: 'plan', ref: 'P2', code: 'P2', label: '计划二', status: 'done' },
  { id: 'plan:P3', kind: 'plan', ref: 'P3', code: 'P3', label: '计划三', status: 'planning' },
  { id: 'bug:B1', kind: 'bug', ref: 'B1', code: 'B1', label: 'Bug1', status: 'open' },
  { id: 'bug:B2', kind: 'bug', ref: 'B2', code: 'B2', label: 'Bug2', status: 'fixed' },
  { id: 'bug:B3', kind: 'bug', ref: 'B3', code: 'B3', label: 'Bug3', status: 'verified' },
  { id: 'bug:B4', kind: 'bug', ref: 'B4', code: 'B4', label: 'Bug4', status: 'open' },
  { id: 'bug:B5', kind: 'bug', ref: 'B5', code: 'B5', label: 'Bug5', status: 'closed' },
  { id: 'bug:B6', kind: 'bug', ref: 'B6', code: 'B6', label: 'Bug6（无计划）', status: 'open' },
  { id: 'script:S1', kind: 'script', ref: 'S1', code: 'S1', label: '脚本一', status: 'unit' },
  { id: 'script:S2', kind: 'script', ref: 'S2', code: 'S2', label: '脚本二', status: 'e2e' },
];
const edges = [
  { from: 'req:R1', to: 'plan:P1', kind: 'requirement_plan' },
  { from: 'req:R1', to: 'plan:P2', kind: 'requirement_plan' },
  { from: 'req:R2', to: 'plan:P3', kind: 'requirement_plan' },
  { from: 'plan:P1', to: 'bug:B1', kind: 'plan_bug' },
  { from: 'plan:P1', to: 'bug:B2', kind: 'plan_bug' },
  { from: 'plan:P1', to: 'bug:B3', kind: 'plan_bug' },
  { from: 'plan:P3', to: 'bug:B4', kind: 'plan_bug' },
  { from: 'plan:P3', to: 'bug:B5', kind: 'plan_bug' },
  { from: 'plan:P1', to: 'script:S1', kind: 'script_link' },
  { from: 'plan:P3', to: 'script:S2', kind: 'script_link' },
];
const ids = (v) => v.visible.map((n) => n.id).sort().join(',');

// 1. 默认（全部 + 折叠）：Bug 只剩没归属计划的
{
  const v = buildGraphView({ nodes, edges });
  ok('默认折叠：只留无计划归属的 Bug', ids(v) === 'bug:B6,plan:P1,plan:P2,plan:P3,req:R1,req:R2,script:S1,script:S2', ids(v));
  ok('折叠计数 = 5', v.foldedBugCount === 5, String(v.foldedBugCount));
  ok('计划 Bug 统计：P1 = 3/2 未完成', JSON.stringify(v.planBugStats.get('plan:P1')) === '{"total":3,"open":2}', JSON.stringify(v.planBugStats.get('plan:P1')));
  ok('计划 Bug 统计：P3 = 2 且 1 未完成（closed 不算）', JSON.stringify(v.planBugStats.get('plan:P3')) === '{"total":2,"open":1}', JSON.stringify(v.planBugStats.get('plan:P3')));
}

// 2. 展开一个计划 → 只出现它的 Bug
{
  const v = buildGraphView({ nodes, edges, expandedPlans: new Set(['plan:P1']) });
  ok('展开 P1：出现 B1/B2/B3', v.visible.some((n) => n.id === 'bug:B1') && v.visible.some((n) => n.id === 'bug:B2') && v.visible.some((n) => n.id === 'bug:B3'));
  ok('展开 P1：P3 的 Bug 仍折叠', !v.visible.some((n) => n.id === 'bug:B4'));
  ok('展开后折叠计数 2', v.foldedBugCount === 2, String(v.foldedBugCount));
}

// 3. 需求聚焦：只看 R1 的子树
{
  const v = buildGraphView({ nodes, edges, focusReq: 'R1' });
  ok('聚焦 R1：只有 R1 及其计划与脚本', ids(v) === 'plan:P1,plan:P2,req:R1,script:S1', ids(v));
  const v2 = buildGraphView({ nodes, edges, focusReq: 'R1', expandedPlans: new Set(['plan:P1']) });
  ok('聚焦 R1 + 展开 P1：出现 R1 的 3 个 Bug', ['bug:B1', 'bug:B2', 'bug:B3'].every((b) => v2.visible.some((n) => n.id === b)), ids(v2));
  ok('聚焦 R1：不出现 R2 的 Bug', !v2.visible.some((n) => n.id === 'bug:B4'));
}

// 4. 范围：只看未完成
{
  const v = buildGraphView({ nodes, edges, scope: 'open' });
  ok('只看未完成：已实现需求不在', !v.visible.some((n) => n.id === 'req:R2'));
  ok('只看未完成：done 计划不在', !v.visible.some((n) => n.id === 'plan:P2'));
}

// 5. 单纯的 isOpenNode 口径
{
  ok('fixed（AI说修了）仍算未完成', !CLOSED_BUG.has('fixed') && isOpenNode({ kind: 'bug', status: 'fixed' }));
  ok('verified / closed / transferred 算完成', ['verified', 'closed', 'transferred'].every((s) => !isOpenNode({ kind: 'bug', status: s })));
  ok('archived 需求算完成', !isOpenNode({ kind: 'requirement', status: 'archived' }));
}

// 6. 列内排序：计划按所属需求在需求列的位置分组；Bug 按所属计划在计划列的位置分组
{
  const visible = nodes;
  const cols = orderColumns(visible, [
    ...edges,
    // 故意把 R2 的顺序搞乱：R2 的 P3 排在 P1/P2 之前
  ]);
  const planCol = cols[1];
  ok('计划按需求分组（R1 的 P1/P2 在 R2 的 P3 前）', planCol.map((n) => n.id).join(',') === 'plan:P1,plan:P2,plan:P3', planCol.map((n) => n.id).join(','));
  const v = buildGraphView({ nodes, edges, expandedPlans: new Set(['plan:P1', 'plan:P3']) });
  const bugCol = v.columns[2].map((n) => n.id);
  ok('Bug 按所属计划分组（B1/B2/B3 在 B4/B5 前）', bugCol.indexOf('bug:B3') < bugCol.indexOf('bug:B4'), bugCol.join(','));

  // 父列顺序调换时，子列跟着父列走：计划列 Q2 在前，则 Q2 的 Bug 也排在前
  const flipped = [
    { id: 'plan:Q2', kind: 'plan', status: 'planning' },
    { id: 'plan:Q1', kind: 'plan', status: 'planning' },
    { id: 'bug:X1', kind: 'bug', status: 'open' },
    { id: 'bug:X2', kind: 'bug', status: 'open' },
  ];
  const fcols = orderColumns(flipped, [
    { from: 'plan:Q1', to: 'bug:X1', kind: 'plan_bug' },
    { from: 'plan:Q2', to: 'bug:X2', kind: 'plan_bug' },
  ]);
  ok('子节点跟随父节点顺序', fcols[2].map((n) => n.id).join(',') === 'bug:X2,bug:X1', fcols[2].map((n) => n.id).join(','));
}

// 7. 布局：列宽固定、高度随最长列、位置不重叠
{
  const v = buildGraphView({ nodes, edges, expandedPlans: new Set(['plan:P1']) });
  const lo = layoutColumns(v.columns);
  ok('布局宽度', lo.width === PAD_X * 2 + 4 * COL_W - (COL_W - NODE_W), String(lo.width));
  ok('每个可见节点都有坐标', v.visible.every((n) => lo.pos.has(n.id)));
  const ys = v.columns.flat().map((n) => lo.pos.get(n.id).y);
  ok('同一列 y 递增不重叠', (() => {
    for (const col of v.columns) {
      const list = col.map((n) => lo.pos.get(n.id).y);
      for (let i = 1; i < list.length; i++) if (list[i] <= list[i - 1]) return false;
    }
    return true;
  })());
  void ys;
}

// 8. 边界：空数据 / 聚焦不存在的需求
{
  const empty = buildGraphView({});
  ok('空数据不报错', empty.visible.length === 0 && empty.foldedBugCount === 0);
  const bad = buildGraphView({ nodes, edges, focusReq: 'NOT-EXIST' });
  ok('聚焦不存在的需求 → 退化为全部', bad.visible.length > 0);
}

// 9. 无归属 Bug：只留 open / in_progress，其余（fixed 等）当噪声忽略并单独计数
{
  const nn = [
    { id: 'plan:K1', kind: 'plan', ref: 'K1', code: 'K1', label: '计划', status: 'in_progress' },
    { id: 'bug:O1', kind: 'bug', ref: 'O1', code: 'O1', label: '游离 open', status: 'open' },
    { id: 'bug:O2', kind: 'bug', ref: 'O2', code: 'O2', label: '游离 in_progress', status: 'in_progress' },
    { id: 'bug:O3', kind: 'bug', ref: 'O3', code: 'O3', label: '游离 fixed', status: 'fixed' },
    { id: 'bug:O4', kind: 'bug', ref: 'O4', code: 'O4', label: '游离 closed', status: 'closed' },
  ];
  const v = buildGraphView({ nodes: nn, edges: [] });
  const bugIds = v.visible.filter((n) => n.kind === 'bug').map((n) => n.id).sort();
  ok('游离 Bug：只画 open / in_progress', bugIds.join(',') === 'bug:O1,bug:O2', bugIds.join(','));
  ok('游离 Bug 忽略计数 = 2', v.orphanBugCount === 2, String(v.orphanBugCount));
  ok('游离 Bug 不计入折叠数', v.foldedBugCount === 0, String(v.foldedBugCount));
}

// 10. 计划已归档（不在节点里）的 Bug 也归为游离：不画
{
  const nn = [
    { id: 'plan:K1', kind: 'plan', ref: 'K1', code: 'K1', label: '计划', status: 'in_progress' },
    { id: 'bug:Z1', kind: 'bug', ref: 'Z1', code: 'Z1', label: '孤儿 Bug', status: 'fixed' },
  ];
  const v = buildGraphView({ nodes: nn, edges: [] });
  ok('无父计划的已修复 Bug 不画', !v.visible.some((n) => n.id === 'bug:Z1') && v.orphanBugCount === 1, JSON.stringify({ n: v.visible.length, o: v.orphanBugCount }));
}

// 11. 上下游链路（选中节点高亮整条链路）
{
  const allEdges = edges;
  // 选中中间的计划 P1：上游是需求 R1，下游是它的 3 个 Bug + 脚本 S1
  const c1 = traceChain(allEdges, 'plan:P1');
  ok('链路：P1 上游 = R1', [...c1.up].join(',') === 'req:R1', [...c1.up].join(','));
  ok('链路：P1 下游 = B1/B2/B3 + S1', [...c1.down].sort().join(',') === 'bug:B1,bug:B2,bug:B3,script:S1', [...c1.down].sort().join(','));
  ok('链路：P1 节点集合含自身', c1.nodes.has('plan:P1') && c1.nodes.size === 6, String(c1.nodes.size));
  ok('链路：P1 激活边不包括别的需求', !c1.edgeKeys.has(edgeKey({ from: 'req:R2', to: 'plan:P3', kind: 'requirement_plan' }))
    && c1.edgeKeys.has(edgeKey({ from: 'req:R1', to: 'plan:P1', kind: 'requirement_plan' }))
    && c1.edgeKeys.has(edgeKey({ from: 'plan:P1', to: 'script:S1', kind: 'script_link' })), String(c1.edgeKeys.size));

  // 选中需求 R1：没有上游，下游覆盖它的计划、计划下的 Bug、脚本，但不含 R2 分支
  const c2 = traceChain(allEdges, 'req:R1');
  ok('链路：R1 上游为空', c2.up.size === 0, String(c2.up.size));
  ok('链路：R1 下游不含 R2 分支', ['plan:P1', 'plan:P2', 'bug:B1', 'script:S1'].every((id) => c2.down.has(id))
    && !c2.down.has('plan:P3') && !c2.down.has('bug:B4') && !c2.down.has('script:S2') && !c2.down.has('req:R2'), [...c2.down].join(','));

  // 选中叶子 Bug B1：上游是 P1 与 R1，下游为空
  const c3 = traceChain(allEdges, 'bug:B1');
  ok('链路：B1 上游 = P1 + R1', [...c3.up].sort().join(',') === 'plan:P1,req:R1', [...c3.up].sort().join(','));
  ok('链路：B1 下游为空', c3.down.size === 0, String(c3.down.size));

  // 孤立节点 / 空边集合
  const c4 = traceChain([], 'req:R1');
  ok('链路：无边时只有自己', c4.nodes.size === 1 && c4.edgeKeys.size === 0 && c4.up.size === 0 && c4.down.size === 0);

  // 有环也不会死循环
  const cyc = [
    { from: 'a', to: 'b', kind: 'requirement_plan' },
    { from: 'b', to: 'a', kind: 'requirement_plan' },
  ];
  const c5 = traceChain(cyc, 'a');
  ok('链路：有环可终止且不含自身于上下游', c5.up.size === 1 && c5.down.size === 1 && c5.nodes.size === 2, JSON.stringify({ u: c5.up.size, d: c5.down.size }));
}

// 12. 布局抽象：分层 / 力导向 + 连线路由
{
  ok('布局可选项 = 分层 + 力导向', LAYOUT_KINDS.join(',') === 'columns,force', LAYOUT_KINDS.join(','));

  const v = buildGraphView({ nodes, edges, expandedPlans: new Set(['plan:P1', 'plan:P3']) });
  const lo = layoutForce(v.columns, edges);
  ok('力导向：每个可见节点都有坐标', v.visible.every((n) => lo.pos.has(n.id)));
  ok('力导向：坐标都是有限数', [...lo.pos.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  ok('力导向：返回宽高包住所有节点', [...lo.pos.values()].every((p) => p.x >= 0 && p.y >= 0 && p.x + NODE_W <= lo.width && p.y + NODE_H <= lo.height),
    JSON.stringify({ w: lo.width, h: lo.height }));
  ok('力导向：kind = force', lo.kind === 'force', String(lo.kind));

  // 确定性：同样输入两次结果完全一致（无随机数）
  const lo2 = layoutForce(v.columns, edges);
  ok('力导向：确定性（两次结果一致）', JSON.stringify([...lo.pos]) === JSON.stringify([...lo2.pos]));

  // 语义：有边相连的节点平均距离 < 无关联节点平均距离
  const ids = [...lo.pos.keys()];
  const linked = new Set(edges.map((e) => `${e.from}>${e.to}`));
  const lk = [];
  const un = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = lo.pos.get(ids[i]);
      const b = lo.pos.get(ids[j]);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      (linked.has(`${ids[i]}>${ids[j]}`) || linked.has(`${ids[j]}>${ids[i]}`) ? lk : un).push(d);
    }
  }
  const avg = (arr) => arr.reduce((x, y) => x + y, 0) / (arr.length || 1);
  ok('力导向：相连节点比无关节点更近', avg(lk) < avg(un), `linked=${Math.round(avg(lk))} unlinked=${Math.round(avg(un))}`);

  // 边界：空列 / 单节点
  const empty = layoutForce([[], [], [], []], []);
  ok('力导向：空数据不报错', empty.kind === 'force' && empty.pos.size === 0);
  const one = layoutForce([[nodes[0]]], []);
  ok('力导向：单节点也返回坐标', one.pos.size === 1 && one.pos.has(nodes[0].id));

  // 连线路由：分层走横向贝塞尔（C），力导向走直线（L），起点终点跟节点坐标一致
  const a = { x: 10, y: 20 };
  const b = { x: 400, y: 200 };
  const pCol = edgePath(a, b, 'columns');
  const pForce = edgePath(a, b, 'force');
  ok('路由：分层 = 右缘出发的贝塞尔', pCol.startsWith(`M ${a.x + NODE_W} ${a.y + NODE_H / 2}`) && pCol.includes(' C '), pCol);
  ok('路由：力导向 = 中心到中心的直线', pForce === `M ${a.x + NODE_W / 2} ${a.y + NODE_H / 2} L ${b.x + NODE_W / 2} ${b.y + NODE_H / 2}`, pForce);
}

// 13. 大图降级阈值
{
  ok('大图阈值 = 200', DENSE_THRESHOLD === 200, String(DENSE_THRESHOLD));
  ok('阈值内不降级（200 个节点仍画文字）', isDense(200) === false);
  ok('超过阈值降级（201 个节点精简文字）', isDense(201) === true);
  ok('空图不降级', isDense(0) === false);
}

// 14. 阶段（进度报表的分类）：单独的列、计划按阶段分组、阶段聚焦、需求按所属阶段排序、链路带阶段
{
  // 在基础数据上挂两个阶段：ST1 = P1/P2（需求 R1）、ST2 = P3（需求 R2）
  const stageNodes = [
    { id: 'stage:ST1', kind: 'stage', ref: 'ST1', label: '核心战斗系统', status: 'in_progress', percent: 50, plan_total: 2, plan_done: 1, requirement_total: 1, requirement_done: 0 },
    { id: 'stage:ST2', kind: 'stage', ref: 'ST2', label: '界面与交互', status: 'done', percent: 100, plan_total: 1, plan_done: 1, requirement_total: 1, requirement_done: 1 },
    ...nodes.map((n) => (n.id === 'req:R1' ? { ...n, stage_ref: 'ST1' } : n.id === 'req:R2' ? { ...n, stage_ref: 'ST2' } : n)),
  ];
  const stageEdges = [
    ...edges,
    { from: 'stage:ST1', to: 'plan:P1', kind: 'stage_plan' },
    { from: 'stage:ST1', to: 'plan:P2', kind: 'stage_plan' },
    { from: 'stage:ST2', to: 'plan:P3', kind: 'stage_plan' },
  ];

  const v = buildGraphView({ nodes: stageNodes, edges: stageEdges });
  ok('有阶段时第一列是阶段列', v.columns.length === 5 && v.columns[0].map((n) => n.id).join(',') === 'stage:ST1,stage:ST2', v.columns[0].map((n) => n.id).join(','));
  ok('有阶段时需求/计划列往后挪一位', v.columns[1].every((n) => n.kind === 'requirement') && v.columns[2].every((n) => n.kind === 'plan'));
  const slo = layoutColumns(v.columns);
  ok('五列布局宽度', slo.width === PAD_X * 2 + 5 * COL_W - (COL_W - NODE_W), String(slo.width));
  ok('没有阶段时仍保持四列', buildGraphView({ nodes, edges }).columns.length === 4);

  // 计划按阶段分组（先阶段、同阶段内按需求；没阶段的排最后）
  const mix = [
    { id: 'stage:S1', kind: 'stage', ref: 'S1', status: 'in_progress' },
    { id: 'stage:S2', kind: 'stage', ref: 'S2', status: 'in_progress' },
    { id: 'plan:Q3', kind: 'plan', ref: 'Q3', status: 'planning' },
    { id: 'plan:Q1', kind: 'plan', ref: 'Q1', status: 'planning' },
    { id: 'plan:Q2', kind: 'plan', ref: 'Q2', status: 'planning' },
    { id: 'plan:Q4', kind: 'plan', ref: 'Q4', status: 'planning' },
  ];
  const mixEdges = [
    { from: 'stage:S2', to: 'plan:Q3', kind: 'stage_plan' },
    { from: 'stage:S2', to: 'plan:Q1', kind: 'stage_plan' },
    { from: 'stage:S1', to: 'plan:Q2', kind: 'stage_plan' },
  ];
  const mcols = orderColumns(mix, mixEdges);
  ok('计划按阶段分组（S1 的 Q2 → S2 的 Q3/Q1 → 无阶段 Q4）',
    mcols[2].map((n) => n.id).join(',') === 'plan:Q2,plan:Q3,plan:Q1,plan:Q4', mcols[2].map((n) => n.id).join(','));

  // 需求列按所属阶段排序（stage_ref → 阶段列位置），没阶段的排最后
  const rcols = orderColumns([
    { id: 'stage:S1', kind: 'stage', ref: 'S1', status: 'in_progress' },
    { id: 'stage:S2', kind: 'stage', ref: 'S2', status: 'in_progress' },
    { id: 'req:B', kind: 'requirement', ref: 'B', stage_ref: 'S2', status: 'in_progress' },
    { id: 'req:A', kind: 'requirement', ref: 'A', stage_ref: 'S1', status: 'in_progress' },
    { id: 'req:C', kind: 'requirement', ref: 'C', status: 'in_progress' },
  ], []);
  ok('需求列按所属阶段排序', rcols[1].map((n) => n.id).join(',') === 'req:A,req:B,req:C', rcols[1].map((n) => n.id).join(','));

  // 阶段聚焦：阶段 + 它的计划 + 计划归属的需求 + 脚本；别的阶段不进来
  const fs = buildGraphView({ nodes: stageNodes, edges: stageEdges, focusStage: 'ST1' });
  const fsIds = fs.visible.map((n) => n.id).sort().join(',');
  ok('阶段聚焦：只留该阶段子树', fsIds === 'plan:P1,plan:P2,req:R1,script:S1,stage:ST1', fsIds);
  ok('阶段聚焦：别的阶段/需求/计划/脚本都不在', !fs.visible.some((n) => ['stage:ST2', 'req:R2', 'plan:P3', 'script:S2', 'bug:B6'].includes(n.id)));
  ok('阶段聚焦：Bug 仍折叠在计划下（P1 的 3 个）', fs.foldedBugCount === 3, String(fs.foldedBugCount));
  const fs2 = buildGraphView({ nodes: stageNodes, edges: stageEdges, focusStage: 'ST1', expandedPlans: new Set(['plan:P1']) });
  ok('阶段聚焦 + 展开 P1：出现 R1 的 3 个 Bug', ['bug:B1', 'bug:B2', 'bug:B3'].every((b) => fs2.visible.some((n) => n.id === b)));
  ok('阶段聚焦不存在的阶段 → 退化为全部', buildGraphView({ nodes: stageNodes, edges: stageEdges, focusStage: 'NOPE' }).visible.length === v.visible.length);

  // 需求聚焦时把所属阶段一并带上
  const fr = buildGraphView({ nodes: stageNodes, edges: stageEdges, focusReq: 'R1' });
  ok('需求聚焦带上所属阶段', fr.visible.some((n) => n.id === 'stage:ST1') && !fr.visible.some((n) => n.id === 'stage:ST2'), fr.visible.map((n) => n.id).join(','));

  // 阶段也参与「只看未完成」：done 的阶段不画
  const op = buildGraphView({ nodes: stageNodes, edges: stageEdges, scope: 'open' });
  ok('只看未完成：done 的阶段不在', !op.visible.some((n) => n.id === 'stage:ST2') && op.visible.some((n) => n.id === 'stage:ST1'));
  ok('isOpenNode：阶段 done 算完成、in_progress 算未完成', isOpenNode({ kind: 'stage', status: 'done' }) === false && isOpenNode({ kind: 'stage', status: 'in_progress' }) === true);

  // 链路：选中阶段 → 下游覆盖它的计划 / Bug / 脚本，不含别的阶段
  const c = traceChain(stageEdges, 'stage:ST1');
  ok('链路：阶段下游含计划与脚本', ['plan:P1', 'plan:P2', 'bug:B1', 'script:S1'].every((id) => c.down.has(id)) && !c.down.has('plan:P3') && !c.down.has('stage:ST2'), [...c.down].join(','));
  ok('链路：阶段上游为空', c.up.size === 0, String(c.up.size));
  const cp = traceChain(stageEdges, 'plan:P1');
  ok('链路：计划上游含阶段与需求', ['stage:ST1', 'req:R1'].every((id) => cp.up.has(id)), [...cp.up].join(','));
}

if (fails.length) {
  console.error(`\ngraph view unit FAILED: ${fails.length}`);
  process.exitCode = 1;
} else {
  console.log('\ngraph view unit ALL PASS');
}
