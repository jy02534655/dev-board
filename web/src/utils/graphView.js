// graphView.js — 关系图纯逻辑（无 DOM、可单测）：范围/需求聚焦过滤、Bug 折叠、列内排序
// 关系图在「需求/计划多、Bug 几百条」时全图铺开没有参考价值：
// - 按需求聚焦（focusReq）只看一个需求的子树，按阶段聚焦（focusStage）只看进度报表里的一个分类；
// - Bug 默认折叠在所属计划下（计划节点上用计数徽标表示），展开后才进图；
// - 列内按父节点位置排序，让同一阶段/同一需求的计划、同一计划的 Bug 挨在一起，减少连线交叉。

export const KINDS = ['stage', 'requirement', 'plan', 'bug', 'script'];
// 没有阶段（项目没建阶段）时不出空的阶段列，保持原来的四列
const BASE_KINDS = ['requirement', 'plan', 'bug', 'script'];
export const NODE_W = 200;
export const NODE_H = 44;
export const ROW_H = 58;
export const COL_W = 270;
export const PAD_X = 24;
export const PAD_Y = 16;

// 「已完成」口径：「只看未完成」时剔除
const OPEN_REQ_DONE = new Set(['implemented', 'archived']);
export const CLOSED_BUG = new Set(['verified', 'closed', 'transferred', 'wont_fix', 'duplicate']);
// 注意：fixed =「AI说修了」不算完成（未实际验证），只看未完成时仍显示
// 无（可见）计划归属的 Bug 只在以下状态显示，其余（fixed/closed/...）视为噪声不画
const ORPHAN_SHOW = new Set(['open', 'in_progress']);

export const edgeKey = (e) => `${e.from}->${e.to}#${e.kind}`;

// 大图降级阈值：可见节点超过这个数就精简节点文字（只画色块，选中/悬停时再显示），
// 每个节点少渲染 2~3 个 <text>，滚动/缩放时 SVG 重绘轻很多。
export const DENSE_THRESHOLD = 200;
export function isDense(nodeCount, threshold = DENSE_THRESHOLD) {
  return Number(nodeCount) > threshold;
}

export function isOpenNode(n) {
  if (n.kind === 'stage') return n.status !== 'done';
  if (n.kind === 'requirement') return !OPEN_REQ_DONE.has(n.status);
  if (n.kind === 'plan') return n.status !== 'done';
  if (n.kind === 'bug') return !CLOSED_BUG.has(n.status);
  return true;
}

function groupParents(edges) {
  const parents = new Map();
  for (const e of edges) {
    if (e.kind !== 'requirement_plan' && e.kind !== 'plan_bug' && e.kind !== 'stage_plan') continue;
    if (!parents.has(e.to)) parents.set(e.to, []);
    parents.get(e.to).push(e.from);
  }
  return parents;
}

// 按「父节点在上游列里的位置」排序（稳定：同排名保持原顺序）
function sortByParents(nodes, parents, order) {
  const pos = new Map(order.map((id, i) => [id, i]));
  const rank = new Map();
  for (const n of nodes) {
    let r = Number.MAX_SAFE_INTEGER;
    for (const p of parents.get(n.id) || []) {
      const i = pos.get(p);
      if (i !== undefined && i < r) r = i;
    }
    rank.set(n.id, r);
  }
  return nodes.slice().sort((a, b) => rank.get(a.id) - rank.get(b.id));
}

// 计划列排序：先按所属阶段（阶段列位置），同一阶段内再按所属需求（需求列位置）；
// 没挂阶段的计划排在所有阶段之后，按需求分组。
function sortPlans(plans, parents, stageIdx, reqIdx) {
  const MAX = Number.MAX_SAFE_INTEGER;
  const keyOf = (n) => {
    let s = MAX;
    let r = MAX;
    for (const p of parents.get(n.id) || []) {
      if (stageIdx.has(p)) { if (stageIdx.get(p) < s) s = stageIdx.get(p); continue; }
      if (reqIdx.has(p) && reqIdx.get(p) < r) r = reqIdx.get(p);
    }
    return [s, r];
  };
  const keys = new Map(plans.map((n) => [n.id, keyOf(n)]));
  return plans.slice().sort((a, b) => {
    const ka = keys.get(a.id);
    const kb = keys.get(b.id);
    return ka[0] - kb[0] || ka[1] - kb[1];
  });
}

// 需求列：有阶段的按阶段顺序排（stage_ref → 阶段列位置），同一阶段内保持原顺序；没阶段的排后面
function sortByStageRef(reqs, stages) {
  const idx = new Map(stages.map((n, i) => [n.ref, i]));
  const rank = (n) => (n.stage_ref !== undefined && idx.has(n.stage_ref) ? idx.get(n.stage_ref) : Number.MAX_SAFE_INTEGER);
  return reqs.slice().sort((a, b) => rank(a) - rank(b));
}

// 列排序：阶段（若有）/ 需求 / 计划（按所属阶段、需求在各自列的位置）/ Bug（按所属计划在计划列的位置）/ 脚本
export function orderColumns(visible, edges) {
  const parents = groupParents(edges);
  const pick = (k) => visible.filter((n) => n.kind === k);
  const stages = pick('stage');
  const reqsAll = pick('requirement');
  const reqs = stages.length ? sortByStageRef(reqsAll, stages) : reqsAll;
  const stageIdx = new Map(stages.map((n, i) => [n.id, i]));
  const reqIdx = new Map(reqs.map((n, i) => [n.id, i]));
  const plans = sortPlans(pick('plan'), parents, stageIdx, reqIdx);
  const bugs = sortByParents(pick('bug'), parents, plans.map((n) => n.id));
  const cols = [];
  if (stages.length) cols.push(stages);
  for (const k of BASE_KINDS) cols.push(k === 'requirement' ? reqs : k === 'plan' ? plans : k === 'bug' ? bugs : pick(k));
  return cols;
}

// 选中节点的上下游链路：沿边方向做可达性遍历（只走传进来的可见边）。
// 下游 = 从该节点顺着边能到达的所有节点（如 需求 → 它的计划 / 计划下的 Bug / 相关脚本）；
// 上游 = 能顺着边到达该节点的所有节点。用来回答「这条 Bug 是从哪个需求来的、会影响哪些脚本」。
export function traceChain(edges, startId) {
  const out = new Map();
  const inc = new Map();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e.to);
    if (!inc.has(e.to)) inc.set(e.to, []);
    inc.get(e.to).push(e.from);
  }
  const walk = (adj) => {
    const seen = new Set();
    const stack = [startId];
    while (stack.length) {
      const cur = stack.pop();
      for (const nxt of adj.get(cur) || []) {
        if (nxt === startId || seen.has(nxt)) continue;
        seen.add(nxt);
        stack.push(nxt);
      }
    }
    return seen;
  };
  const up = walk(inc);
  const down = walk(out);
  const nodes = new Set([startId, ...up, ...down]);
  const edgeKeys = new Set();
  for (const e of edges) {
    if (nodes.has(e.from) && nodes.has(e.to)) edgeKeys.add(edgeKey(e));
  }
  return { up, down, nodes, edgeKeys };
}

// 分层布局：列 x 固定，列内按顺序从顶部排。列高对齐到顶（不居中）：
// 各列长度差异很大时（如 15 需求 / 95 计划），居中会让「重置视图」后的顶部一片空白，
// 顶部对齐时同一行就是同一组（需求 ↔ 它的计划）。
export function layoutColumns(columns) {
  const maxLen = Math.max(1, ...columns.map((c) => c.length));
  const width = PAD_X * 2 + columns.length * COL_W - (COL_W - NODE_W);
  const height = PAD_Y * 2 + maxLen * ROW_H;
  const pos = new Map();
  columns.forEach((col, ci) => {
    const x = PAD_X + ci * COL_W;
    col.forEach((n, ni) => pos.set(n.id, { x, y: PAD_Y + ni * ROW_H }));
  });
  return { width, height, pos };
}

// ─── 布局：分层（四列） / 力导向 ───
// 布局函数统一返回 { kind, width, height, pos: Map<id,{x,y}> }，切换布局只换函数，渲染层只按 kind 选连线路由。
export const LAYOUT_KINDS = ['columns', 'force'];

// 力导向布局（确定性：无随机数，纯函数可单测）：
// 初始位置铺成方阵（按列顺序，先需求后计划…）；再跑「节点两两斥力 + 边弹簧 + 向心弱引力」迭代把相关节点拉近、无关节点推开。
// 位移按 1/(k·√n) 归一化后受温度上限约束，迭代次数随节点数收缩，避免 O(n²·iter) 在大图上拖住主线程。
export function layoutForce(columns, edges, opts = {}) {
  const base = layoutColumns(columns);
  const list = columns.flat();
  const n = list.length;
  if (n <= 1) return { ...base, kind: 'force' };
  const idx = new Map(list.map((node, i) => [node.id, i]));
  const gridCols = Math.ceil(Math.sqrt(n));
  const spacing = 96;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = (i % gridCols) * spacing;
    ys[i] = Math.floor(i / gridCols) * spacing;
  }
  const links = [];
  for (const e of edges) {
    const a = idx.get(e.from);
    const b = idx.get(e.to);
    if (a !== undefined && b !== undefined && a !== b) links.push([a, b]);
  }
  const k = opts.ideal || 160; // 理想边长
  const k2 = k * k;
  const norm = 2 / (k * Math.sqrt(n));
  const iters = opts.iterations || Math.max(30, Math.min(180, Math.round(14000 / n)));
  const temp0 = 60;
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = xs[i] - xs[j];
        let dy = ys[i] - ys[j];
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = 0.1 + ((i * 7 + j * 13) % 5) * 0.1; dy = 0.7; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2);
        const f = k2 / d; // 斥力：k² / d
        fx[i] += (dx / d) * f; fy[i] += (dy / d) * f;
        fx[j] -= (dx / d) * f; fy[j] -= (dy / d) * f;
      }
    }
    for (const [a, b] of links) {
      const dx = xs[b] - xs[a];
      const dy = ys[b] - ys[a];
      const d = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
      const f = (d * d) / k; // 边弹簧：d² / k
      fx[a] += (dx / d) * f; fy[a] += (dy / d) * f;
      fx[b] -= (dx / d) * f; fy[b] -= (dy / d) * f;
    }
    for (let i = 0; i < n; i++) { // 向心弱引力，避免互不相连的子图一直往外飘
      fx[i] -= xs[i] * 0.02;
      fy[i] -= ys[i] * 0.02;
    }
    const temp = temp0 * (1 - it / iters);
    for (let i = 0; i < n; i++) {
      const len = Math.sqrt(fx[i] * fx[i] + fy[i] * fy[i]);
      if (!len) continue;
      const step = Math.min(Math.max(0.05, temp), len * norm);
      xs[i] += (fx[i] / len) * step;
      ys[i] += (fy[i] / len) * step;
    }
  }
  // 归一化到左上角（留 PAD），保证返回的宽高能包住所有节点
  let minX = Infinity;
  let minY = Infinity;
  for (let i = 0; i < n; i++) { minX = Math.min(minX, xs[i]); minY = Math.min(minY, ys[i]); }
  const pos = new Map();
  let maxX = 0;
  let maxY = 0;
  list.forEach((node, i) => {
    const x = Math.round(xs[i] - minX) + PAD_X;
    const y = Math.round(ys[i] - minY) + PAD_Y;
    pos.set(node.id, { x, y });
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  });
  return { kind: 'force', width: maxX + NODE_W + PAD_X, height: maxY + NODE_H + PAD_Y, pos };
}

// 连线路由：分层走「右缘 → 左缘」横向贝塞尔；力导向节点不在列上，走中心到中心的直线
export function edgePath(a, b, layoutKind = 'columns') {
  if (layoutKind === 'force') {
    return `M ${a.x + NODE_W / 2} ${a.y + NODE_H / 2} L ${b.x + NODE_W / 2} ${b.y + NODE_H / 2}`;
  }
  const x1 = a.x + NODE_W;
  const y1 = a.y + NODE_H / 2;
  const x2 = b.x;
  const y2 = b.y + NODE_H / 2;
  const dx = Math.max(24, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/**
 * 关系图视图计算
 * @param {object} p
 * @param {Array} p.nodes 后端 /api/relations/graph 的节点
 * @param {Array} p.edges 后端边
 * @param {'all'|'open'} p.scope 范围：全部 / 只看未完成
 * @param {string} p.focusReq 需求 key（空 = 全部需求）
 * @param {string} p.focusStage 阶段 id（空 = 全部阶段；对应进度报表里的「分类」）
 * @param {Set<string>} p.expandedPlans 已展开 Bug 的计划节点 id（plan:xxx）
 * @returns {{visible: Array, columns: Array[Array], planBugStats: Map, foldedBugCount: number}}
 */
export function buildGraphView({ nodes = [], edges = [], scope = 'all', focusReq = '', focusStage = '', expandedPlans = new Set() } = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // 计划下 Bug 统计（不受范围/聚焦影响，用于计划节点徽标与详情）
  const planBugStats = new Map();
  for (const e of edges) {
    if (e.kind !== 'plan_bug') continue;
    const s = planBugStats.get(e.from) || { total: 0, open: 0 };
    s.total += 1;
    const b = byId.get(e.to);
    if (b && !CLOSED_BUG.has(b.status)) s.open += 1;
    planBugStats.set(e.from, s);
  }

  // 需求聚焦：需求本身 + 它的计划 / 直挂 Bug + 这些计划下的 Bug + 相关脚本
  let focusKeep = null;
  if (focusReq) {
    const reqId = `req:${focusReq}`;
    if (byId.has(reqId)) {
      focusKeep = new Set([reqId]);
      const plans = new Set();
      for (const e of edges) {
        if (e.from !== reqId) continue;
        if (e.kind === 'requirement_plan') { focusKeep.add(e.to); plans.add(e.to); }
        else if (e.kind === 'requirement_bug') focusKeep.add(e.to);
      }
      for (const e of edges) if (e.kind === 'stage_plan' && plans.has(e.to)) focusKeep.add(e.from); // 所属阶段一并带上
      for (const e of edges) if (e.kind === 'plan_bug' && plans.has(e.from)) focusKeep.add(e.to);
      for (const e of edges) if (e.kind === 'script_link' && focusKeep.has(e.from)) focusKeep.add(e.to);
    }
  }

  // 阶段聚焦（进度报表的分类）：阶段本身 + 它的计划 + 这些计划归属的需求 + 它们的 Bug + 相关脚本
  if (focusStage) {
    const stageId = `stage:${focusStage}`;
    if (byId.has(stageId)) {
      const keep = new Set([stageId]);
      const plans = new Set();
      const reqs = new Set();
      const bugs = new Set();
      for (const e of edges) if (e.kind === 'stage_plan' && e.from === stageId) { keep.add(e.to); plans.add(e.to); }
      for (const e of edges) if (e.kind === 'requirement_plan' && plans.has(e.to)) { keep.add(e.from); reqs.add(e.from); }
      for (const e of edges) if (e.kind === 'plan_bug' && plans.has(e.from)) { keep.add(e.to); bugs.add(e.to); }
      for (const e of edges) if (e.kind === 'requirement_bug' && reqs.has(e.from)) { keep.add(e.to); bugs.add(e.to); }
      for (const e of edges) if (e.kind === 'script_link' && (plans.has(e.from) || bugs.has(e.from))) keep.add(e.to);
      focusKeep = focusKeep ? new Set([...focusKeep].filter((id) => keep.has(id))) : keep;
    }
  }

  // 范围 + 聚焦
  const base = nodes.filter((n) => {
    if (scope === 'open' && !isOpenNode(n)) return false;
    if (focusKeep && !focusKeep.has(n.id)) return false;
    return true;
  });

  // Bug 折叠：有归属计划、且计划未展开的 Bug 不画（由计划节点徽标代替）
  const basePlanIds = new Set(base.filter((n) => n.kind === 'plan').map((n) => n.id));
  const attached = new Set(); // 有可见计划归属的 Bug
  const shown = new Set();
  const hidden = new Set();
  for (const e of edges) {
    if (e.kind !== 'plan_bug' || !basePlanIds.has(e.from)) continue;
    attached.add(e.to);
    (expandedPlans.has(e.from) ? shown : hidden).add(e.to);
  }
  for (const id of shown) hidden.delete(id);
  // 没有（可见）计划归属的 Bug（计划已归档 / 未挂计划）：只留还没结束的（open / in_progress），其余属于噪声
  const orphanHidden = new Set(base
    .filter((n) => n.kind === 'bug' && !attached.has(n.id) && !ORPHAN_SHOW.has(n.status))
    .map((n) => n.id));

  const visible = base.filter((n) => !(n.kind === 'bug' && (hidden.has(n.id) || orphanHidden.has(n.id))));
  const folded = base.filter((n) => n.kind === 'bug' && hidden.has(n.id)).length;

  return {
    visible,
    columns: orderColumns(visible, edges),
    planBugStats,
    foldedBugCount: folded,
    orphanBugCount: orphanHidden.size,
  };
}
