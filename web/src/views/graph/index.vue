<!-- index.vue — 关系图：阶段（进度报表的分类）→ 需求 → 计划 → Bug → 脚本 的关联一览（分层布局，SVG 绘制，可缩放平移；Bug 默认折叠在计划下） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <div class="section-header__left">
          <span class="section-title">{{ $t('graph.title') }}</span>
          <span class="section-subtitle">{{ $t('graph.subtitle') }}</span>
        </div>
        <div class="section-header__right">
          <el-select v-if="stageOptions.length" v-model="focusStage" size="small" clearable class="graph-stage" :placeholder="$t('graph.focusStageAll')">
            <el-option value="" :label="$t('graph.focusStageAll')" />
            <el-option v-for="s in stageOptions" :key="s.value" :value="s.value" :label="s.label" />
          </el-select>
          <el-select v-model="focusReq" size="small" filterable clearable class="graph-req" :placeholder="$t('graph.focusAll')">
            <el-option value="" :label="$t('graph.focusAll')" />
            <el-option v-for="r in requirementOptions" :key="r.value" :value="r.value" :label="r.label" />
          </el-select>
          <el-select v-model="scope" size="small" class="graph-scope">
            <el-option value="all" :label="$t('graph.scopeAll')" />
            <el-option value="open" :label="$t('graph.scopeOpen')" />
          </el-select>
          <el-button size="small" link @click="load">{{ $t('graph.refresh') }}</el-button>
        </div>
      </div>

      <div class="graph-legend">
        <span v-for="k in legendKinds" :key="k" class="graph-legend__item">
          <i class="graph-legend__dot" :class="`dot--${k}`" />{{ $t(`graph.kind.${k}`) }}
          <b>{{ countLabel(k) }}</b>
        </span>
        <span v-if="foldedBugCount" class="graph-legend__folded">{{ $t('graph.foldedHint', { n: foldedBugCount }) }}</span>
        <span v-if="orphanBugCount" class="graph-legend__folded">{{ $t('graph.orphanHint', { n: orphanBugCount }) }}</span>
        <span class="graph-legend__edges">{{ $t('graph.edgesCount', { n: renderedEdges.length }) }}</span>
      </div>

      <div v-loading="loading" class="graph-wrap">
        <BrandEmpty v-if="!loading && !graph.nodes.length" :text="$t('graph.empty')" />
        <template v-else-if="graph.nodes.length">
          <div class="graph-toolbar">
            <el-button-group>
              <el-button size="small" :disabled="scale <= MIN_SCALE" :title="$t('graph.zoomOut')" @click="zoomBy(1 / 1.2)">−</el-button>
              <el-button size="small" :disabled="scale >= MAX_SCALE" :title="$t('graph.zoomIn')" @click="zoomBy(1.2)">+</el-button>
            </el-button-group>
            <span class="graph-toolbar__pct">{{ Math.round(scale * 100) }}%</span>
            <el-select v-model="layoutKind" size="small" class="graph-layout" :title="$t('graph.layoutLabel')">
              <el-option value="columns" :label="$t('graph.layoutColumns')" />
              <el-option value="force" :label="$t('graph.layoutForce')" />
            </el-select>
            <el-button size="small" link @click="fitView">{{ $t('graph.fit') }}</el-button>
            <el-button size="small" link @click="resetView">{{ $t('graph.reset') }}</el-button>
            <span v-if="dense" class="graph-toolbar__dense">{{ $t('graph.denseHint', { n: renderedNodes.length }) }}</span>
            <span class="graph-toolbar__hint">{{ $t('graph.zoomHint') }}</span>
          </div>

          <div
ref="viewport" class="graph-canvas" :class="{ 'graph-canvas--dragging': dragging }"
            @wheel.prevent="onWheel" @pointerdown="onPanStart" @click="onCanvasClick"
>
            <svg class="graph-svg" width="100%" height="100%">
              <g :transform="`translate(${tx},${ty}) scale(${scale})`">
                <g class="graph-edges">
                  <path
v-for="e in renderedEdges" :key="e.key" :d="e.d"
                    class="graph-edge" :class="[`edge--${e.kind}`, { 'graph-edge--active': isEdgeActive(e) }]"
/>
                </g>
                <g class="graph-nodes">
                  <g
v-for="n in renderedNodes" :key="n.id" :transform="`translate(${n.x},${n.y})`"
                    class="graph-node" :class="[`node--${n.kind}`, { 'graph-node--dim': isDim(n), 'graph-node--active': n.id === selectedId }]"
                    @click.stop="select(n)" @dblclick.stop="onNodeDblClick(n)"
                    @pointerenter="onNodeHover(n, $event)" @pointermove="onNodeHoverMove($event)" @pointerleave="onNodeHoverLeave"
>
                    <title>{{ n.label }}</title>
                    <rect :width="NODE_W" :height="NODE_H" rx="8" />
                    <rect class="graph-node__bar" :width="4" :height="NODE_H" rx="2" />
                    <template v-if="showNodeText(n)">
                      <text :x="14" :y="18" class="graph-node__label">{{ clip(n.label) }}</text>
                      <text :x="14" :y="34" class="graph-node__code">{{ nodeSub(n) }}</text>
                      <rect
v-if="n.kind === 'stage'" class="graph-node__progress" x="14" :y="NODE_H - 6"
                        :width="Math.max(0, ((NODE_W - 24) * (n.percent || 0)) / 100)" height="2" rx="1"
/>
                      <text
v-if="n.bug_total" :x="NODE_W - 10" :y="34" text-anchor="end"
                        class="graph-node__badge" :class="{ 'graph-node__badge--open': n.bug_open > 0 }"
>
                        {{ n.expanded ? '▾' : '▸' }} Bug {{ n.bug_total }}{{ n.bug_open ? ` · ${n.bug_open}` : '' }}
                      </text>
                    </template>
                  </g>
                </g>
              </g>
            </svg>
            <div v-if="hoverNode" class="graph-hover" :style="{ left: `${hover.x}px`, top: `${hover.y}px` }">
              <div class="graph-hover__title">
                <i class="graph-legend__dot" :class="`dot--${hoverNode.kind}`" />{{ hoverNode.label }}
              </div>
              <div class="graph-hover__meta">
                {{ $t(`graph.kind.${hoverNode.kind}`) }}<template v-if="hoverNode.code"> · <span class="mono">{{ hoverNode.code }}</span></template>
              </div>
              <div v-for="row in hoverFacts" :key="row.k" class="graph-hover__row">
                <span>{{ row.k }}</span><b>{{ row.v }}</b>
              </div>
              <div class="graph-hover__tip">{{ $t('graph.hoverTip') }}</div>
            </div>
          </div>

          <div v-if="selected" class="graph-detail">
            <div class="graph-detail__main">
              <el-tag size="small" :type="tagType(selected.kind)">{{ $t(`graph.kind.${selected.kind}`) }}</el-tag>
              <span class="graph-detail__label">{{ selected.label }}</span>
              <span v-if="selected.code" class="graph-detail__code mono">{{ selected.code }}</span>
              <span v-if="selected.status" class="graph-detail__status">{{ statusText(selected) }}</span>
              <span v-if="selected.kind === 'stage'" class="graph-detail__status">
                {{ $t('graph.factPlans') }} {{ selected.plan_done }}/{{ selected.plan_total }} · {{ selected.percent }}%
              </span>
              <span v-if="selected.kind === 'stage' && selected.requirement_total" class="graph-detail__status">
                {{ $t('graph.factReqCover') }} {{ selected.requirement_done }}/{{ selected.requirement_total }}
              </span>
              <span v-if="selected.kind === 'plan' && selected.test_state" class="graph-detail__status">
                {{ $t('graph.factTest') }}：{{ $t(`graph.testState.${selected.test_state}`) }}
              </span>
              <span v-if="selectedPlanBugs" class="graph-detail__status">
                {{ $t('graph.bugStat', { total: selectedPlanBugs.total, open: selectedPlanBugs.open }) }}
              </span>
              <span v-if="chain" class="graph-detail__status">{{ $t('graph.chainStat', { up: chain.up.size, down: chain.down.size }) }}</span>
            </div>
            <div class="graph-detail__actions">
              <el-button v-if="selected.kind === 'stage'" size="small" type="primary" link @click="toggleFocusStage(selected)">
                {{ focusStage === selected.ref ? $t('graph.focusAllStage') : $t('graph.focusThisStage') }}
              </el-button>
              <el-button v-if="selected.kind === 'requirement'" size="small" type="primary" link @click="toggleFocusReq(selected)">
                {{ focusReq === selected.ref ? $t('graph.focusAllReq') : $t('graph.focusThisReq') }}
              </el-button>
              <el-button v-if="selectedPlanBugs" size="small" type="primary" link @click="togglePlan(selected.id)">
                {{ expandedPlans.has(selected.id) ? $t('graph.collapseBugs') : $t('graph.expandBugs', { n: selectedPlanBugs.total }) }}
              </el-button>
              <el-button size="small" type="primary" link @click="openPage(selected)">{{ $t('graph.openPage') }}</el-button>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { getRelationGraph } from '@/api/graph';
import { useProjectStore } from '@/composition/projectStore';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import { KINDS, NODE_W, NODE_H, layoutColumns, layoutForce, edgePath, buildGraphView, traceChain, edgeKey, isDense } from '@/utils/graphView';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const { currentProjectId } = useProjectStore();

const graph = ref({ nodes: [], edges: [] });
const loading = ref(false);
const scope = ref('all');
const layoutKind = ref('columns'); // 'columns' 分层四列 / 'force' 力导向
const selectedId = ref('');
const focusStage = ref(''); // '' = 全部阶段；否则阶段 id（进度报表里的分类）
const focusReq = ref(''); // '' = 全部需求；否则需求 key
const expandedPlans = ref(new Set()); // 已展开 Bug 的计划节点 id（plan:xxx）

// ─── 缩放 / 平移 ───
// 鼠标滚轮以光标为中心缩放，按住拖动平移，工具条提供 ± / 适应窗口 / 重置。
const viewport = ref(null);
const scale = ref(1);
const tx = ref(0);
const ty = ref(0);
const viewW = ref(800);
const viewH = ref(600);
const dragging = ref(false);
const MIN_SCALE = 0.15;
const MAX_SCALE = 2.5;
let pan = null;
let moved = false;
let resizeObs = null;

// ─── 视图计算（纯逻辑在 utils/graphView.js）───
const view = computed(() => buildGraphView({
  nodes: graph.value.nodes,
  edges: graph.value.edges,
  scope: scope.value,
  focusReq: focusReq.value,
  focusStage: focusStage.value,
  expandedPlans: expandedPlans.value,
}));
const visibleNodes = computed(() => view.value.visible);
const planBugStats = computed(() => view.value.planBugStats);
const foldedBugCount = computed(() => view.value.foldedBugCount);
const orphanBugCount = computed(() => view.value.orphanBugCount);
const visibleEdgeList = computed(() => {
  const ids = new Set(visibleNodes.value.map((n) => n.id));
  return graph.value.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
});
const layout = computed(() => (layoutKind.value === 'force'
  ? layoutForce(view.value.columns, visibleEdgeList.value)
  : layoutColumns(view.value.columns)));

const requirementOptions = computed(() => graph.value.nodes
  .filter((n) => n.kind === 'requirement')
  .map((n) => ({ value: n.ref, label: `${n.code || n.ref} ${n.label}` })));

// 阶段下拉（进度报表里的「分类」）：项目没建阶段时整个下拉不出现，图也回到四列
const stageOptions = computed(() => graph.value.nodes
  .filter((n) => n.kind === 'stage')
  .map((n) => ({ value: n.ref, label: `${n.label}（${n.plan_done}/${n.plan_total}）` })));
// 图例：没有阶段节点的项目不显示「阶段 0」
const legendKinds = computed(() => KINDS.filter((k) => k !== 'stage' || stageOptions.value.length > 0));

const countLabel = (kind) => {
  const vis = visibleNodes.value.filter((n) => n.kind === kind).length;
  const total = graph.value.nodes.filter((n) => n.kind === kind).length;
  return vis === total ? `${vis}` : `${vis}/${total}`;
};

const renderedEdges = computed(() => {
  const pos = layout.value.pos;
  return visibleEdgeList.value.map((e) => ({
    ...e,
    key: edgeKey(e),
    d: edgePath(pos.get(e.from), pos.get(e.to), layoutKind.value),
  }));
});

const renderedNodes = computed(() => {
  const pos = layout.value.pos;
  const out = [];
  for (const k of KINDS) {
    for (const n of visibleNodes.value.filter((x) => x.kind === k)) {
      const p = pos.get(n.id) || { x: 0, y: 0 };
      const stats = n.kind === 'plan' ? planBugStats.value.get(n.id) : null;
      out.push({
        ...n, x: p.x, y: p.y,
        bug_total: stats?.total || 0,
        bug_open: stats?.open || 0,
        expanded: expandedPlans.value.has(n.id),
      });
    }
  }
  return out;
});

// 大图降级：节点数超过阈值时只画色块（文字/徽标只在选中或悬停的那个节点上显示）
const dense = computed(() => isDense(renderedNodes.value.length));
const showNodeText = (n) => !dense.value || n.id === selectedId.value || n.id === hover.value.id;

// 把视图限制在内容边界内：内容比视窗小时居中，否则不得拖出单边
const clampPan = () => {
  const w = layout.value.width * scale.value;
  const h = layout.value.height * scale.value;
  const vw = viewW.value;
  const vh = viewH.value;
  tx.value = w <= vw ? Math.round((vw - w) / 2) : Math.min(0, Math.max(vw - w, tx.value));
  ty.value = h <= vh ? Math.round((vh - h) / 2) : Math.min(0, Math.max(vh - h, ty.value));
};

// 以视窗内坐标 (cx, cy) 为不动点缩放
const zoomAt = (factor, cx, cy) => {
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale.value * factor));
  const r = next / scale.value;
  tx.value = cx - (cx - tx.value) * r;
  ty.value = cy - (cy - ty.value) * r;
  scale.value = next;
  clampPan();
};

const zoomBy = (factor) => zoomAt(factor, viewW.value / 2, viewH.value / 2);

const onWheel = (e) => {
  const el = viewport.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const factor = Math.exp(-e.deltaY * 0.0015);
  zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
};

const onPanStart = (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  hover.value = { id: '', x: 0, y: 0 };
  const el = viewport.value;
  if (!el) return;
  pan = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value, id: e.pointerId };
  moved = false;
  dragging.value = true;
  try { el.setPointerCapture(e.pointerId); } catch { /* 部分环境不支持捕获，忽略 */ }
};

const onPanMove = (e) => {
  if (!pan || e.pointerId !== pan.id) return;
  const dx = e.clientX - pan.x;
  const dy = e.clientY - pan.y;
  if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return; // 未达阈值视为点击
  moved = true;
  tx.value = pan.tx + dx;
  ty.value = pan.ty + dy;
  clampPan();
};

const onPanEnd = (e) => {
  if (!pan || e.pointerId !== pan.id) return;
  const el = viewport.value;
  try { el?.releasePointerCapture(pan.id); } catch { /* 同上 */ }
  pan = null;
  dragging.value = false;
};

const resetView = () => {
  scale.value = 1;
  tx.value = 0;
  ty.value = 0;
  clampPan();
};

// 适应窗口：整图缩到视窗内（不小于 MIN_SCALE），并居中
const fitView = () => {
  const w = layout.value.width;
  const h = layout.value.height;
  scale.value = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(viewW.value / w, viewH.value / h)));
  tx.value = (viewW.value - w * scale.value) / 2;
  ty.value = (viewH.value - h * scale.value) / 2;
  clampPan();
};

const measureView = () => {
  const el = viewport.value;
  if (!el) return;
  viewW.value = el.clientWidth || viewW.value;
  viewH.value = el.clientHeight || viewH.value;
  clampPan();
};

const onCanvasClick = () => {
  if (moved) { moved = false; return; }
  selectedId.value = '';
};

const selected = computed(() => graph.value.nodes.find((n) => n.id === selectedId.value) || null);
const selectedPlanBugs = computed(() => (selected.value && selected.value.kind === 'plan'
  ? planBugStats.value.get(selected.value.id) || null : null));

// 选中节点后：高亮它的上下游整条链路（祖先 + 后代 + 之间的边），其余变淡
const chain = computed(() => (selectedId.value ? traceChain(renderedEdges.value, selectedId.value) : null));
const isDim = (n) => !!chain.value && !chain.value.nodes.has(n.id);
const isEdgeActive = (e) => !!chain.value && chain.value.edgeKeys.has(e.key);
// 选中的节点被折叠 / 过滤掉后清空选择，避免整图变淡却没有详情条
watch(visibleNodes, (list) => {
  if (selectedId.value && !list.some((n) => n.id === selectedId.value)) selectedId.value = '';
});
const select = (n) => { if (moved) { moved = false; return; } selectedId.value = selectedId.value === n.id ? '' : n.id; };

// ─── 悬停详情浮层 ───
// 原生 <title> 只在浏览器默认延迟后才出现，且看不到派生状态 / 测试状态 / 严重度，
// 这里在光标旁跟一块轻量浮层（pointer-events: none，不挡点击与拖拽）。
const hover = ref({ id: '', x: 0, y: 0 });
const hoverNode = computed(() => (hover.value.id
  ? renderedNodes.value.find((n) => n.id === hover.value.id) || null : null));

const placeHover = (e) => {
  const el = viewport.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.left + 14;
  const y = e.clientY - rect.top + 14;
  hover.value = {
    ...hover.value,
    x: Math.max(8, Math.min(x, viewW.value - 236)),
    y: Math.max(8, Math.min(y, viewH.value - 130)),
  };
};
const onNodeHover = (n, e) => { hover.value = { id: n.id, x: 0, y: 0 }; placeHover(e); };
const onNodeHoverMove = (e) => { if (hover.value.id) placeHover(e); };
const onNodeHoverLeave = () => { hover.value = { id: '', x: 0, y: 0 }; };

// 悬停浮层里的属性行（计划看测试状态 / 优先级，Bug 看严重度，计划带 Bug 统计，阶段看计划数 / 需求覆盖）
const hoverFacts = computed(() => {
  const n = hoverNode.value;
  if (!n) return [];
  const out = [];
  if (n.status) out.push({ k: t('graph.factStatus'), v: n.kind === 'stage' ? t(`progress.milestone.${n.status}`) : n.status });
  if (n.kind === 'stage') out.push({ k: t('graph.factPlans'), v: `${n.plan_done}/${n.plan_total} · ${n.percent}%` });
  if (n.kind === 'stage' && n.requirement_total) out.push({ k: t('graph.factReqCover'), v: `${n.requirement_done}/${n.requirement_total}` });
  if (n.kind === 'plan' && n.test_state) out.push({ k: t('graph.factTest'), v: t(`graph.testState.${n.test_state}`) });
  if (n.kind === 'plan' && n.priority) out.push({ k: t('graph.factPriority'), v: n.priority });
  if (n.kind === 'bug' && n.severity) out.push({ k: t('graph.factSeverity'), v: n.severity });
  if (n.bug_total) out.push({ k: t('graph.factBugs'), v: t('graph.bugStat', { total: n.bug_total, open: n.bug_open }) });
  return out;
});

// 展开 / 收起某计划的 Bug（双击计划节点或详情条按钮）
const togglePlan = (id) => {
  const next = new Set(expandedPlans.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedPlans.value = next;
};
const onNodeDblClick = (n) => { if (n.kind === 'plan' && planBugStats.value.has(n.id)) togglePlan(n.id); };

// 只看此需求 / 看全部需求
const toggleFocusReq = (n) => { focusReq.value = focusReq.value === n.ref ? '' : n.ref; };
// 只看此阶段 / 看全部阶段
const toggleFocusStage = (n) => { focusStage.value = focusStage.value === n.ref ? '' : n.ref; };

// 节点第二行文字：阶段看「完成/计划 · 完成度」，其他看编码或状态
const nodeSub = (n) => {
  if (n.kind === 'stage') return `${n.plan_done}/${n.plan_total} · ${n.percent}%`;
  return clip(n.code || n.status || '', 12);
};

const clip = (s, max = 16) => {
  const str = String(s || '');
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
};

const tagType = (kind) => ({ stage: 'info', requirement: '', plan: 'success', bug: 'danger', script: 'warning' }[kind] || 'info');
const statusText = (n) => {
  if (n.kind === 'stage') return n.status ? t(`progress.milestone.${n.status}`) : '';
  if (n.kind === 'script') return n.status || '';
  return n.status || '';
};

const openPage = (n) => {
  const map = { stage: '/progress', requirement: '/requirements', plan: '/plans', bug: '/bugs', script: '/scripts' };
  const path = map[n.kind];
  if (path) router.push(n.kind === 'requirement' ? { path, query: { q: n.code || n.ref } } : { path });
};

const load = async () => {
  if (!currentProjectId.value) { graph.value = { nodes: [], edges: [] }; return; }
  loading.value = true;
  try {
    const r = await getRelationGraph(currentProjectId.value);
    graph.value = { nodes: r?.nodes || [], edges: r?.edges || [] };
    if (!graph.value.nodes.some((n) => n.id === selectedId.value)) selectedId.value = '';
    if (focusReq.value && !graph.value.nodes.some((n) => n.id === `req:${focusReq.value}`)) focusReq.value = '';
    if (focusStage.value && !graph.value.nodes.some((n) => n.id === `stage:${focusStage.value}`)) focusStage.value = '';
  } catch {
    graph.value = { nodes: [], edges: [] };
  } finally { loading.value = false; }
};

watch(currentProjectId, load);
watch(scope, () => { selectedId.value = ''; });
// 切换需求聚焦：清掉选中，并把视图回到 100% 顶部（子图通常小得多）
watch(focusReq, (v) => {
  if (v === undefined || v === null) { focusReq.value = ''; return; }
  selectedId.value = '';
  resetView();
});
// 切换阶段聚焦（分类）：同样清掉选中并回到 100% 顶部
watch(focusStage, (v) => {
  if (v === undefined || v === null) { focusStage.value = ''; return; }
  selectedId.value = '';
  resetView();
});
// 切布局：图的范围/长宽比例都变了，清掉选中并缩放到刚好装下
watch(layoutKind, () => { selectedId.value = ''; fitView(); });
// 节点集合 / 布局变化（切换范围、聚焦、展开 Bug、刷新、换项目）后重新把视图夹回边界
watch(() => [layout.value.width, layout.value.height], () => clampPan());

// 画布元素在 v-if 里（有数据才渲染），出现/消失时重新绑定指针事件与尺寸监听
const bindViewport = (el) => {
  if (!el) return;
  el.addEventListener('pointermove', onPanMove);
  el.addEventListener('pointerup', onPanEnd);
  el.addEventListener('pointercancel', onPanEnd);
  measureView();
  if (typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver(measureView);
    resizeObs.observe(el);
  }
};
const unbindViewport = (el) => {
  resizeObs?.disconnect();
  resizeObs = null;
  if (!el) return;
  el.removeEventListener('pointermove', onPanMove);
  el.removeEventListener('pointerup', onPanEnd);
  el.removeEventListener('pointercancel', onPanEnd);
  pan = null;
  dragging.value = false;
};

watch(viewport, (el, old) => {
  unbindViewport(old);
  bindViewport(el);
});

onMounted(() => {
  window.addEventListener('resize', measureView);
  bindViewport(viewport.value);
  load();
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', measureView);
  unbindViewport(viewport.value);
});
</script>

<style scoped>
.graph-stage { width: 170px; }
.graph-req { width: 210px; }
.graph-scope { width: 130px; }
.graph-layout { width: 118px; }
.graph-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-bottom: 10px; font-size: 12px; color: var(--text-secondary); }
.graph-legend__item { display: inline-flex; align-items: center; gap: 6px; }
.graph-legend__dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
.graph-legend__folded { color: var(--text-tertiary); }
.graph-legend__edges { color: var(--text-tertiary); margin-left: auto; }
.dot--stage { background: #9b59b6; }
.dot--requirement { background: #409eff; }
.dot--plan { background: #67c23a; }
.dot--bug { background: #f56c6c; }
.dot--script { background: #e6a23c; }

.graph-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-bottom: 8px; }
.graph-toolbar__pct { font-size: 12px; color: var(--text-secondary); min-width: 40px; font-variant-numeric: tabular-nums; }
.graph-toolbar__hint { margin-left: auto; font-size: 12px; color: var(--text-tertiary); }
.graph-toolbar__dense { font-size: 12px; color: #e6a23c; }
.graph-wrap { min-height: 240px; }
.graph-canvas { position: relative; height: calc(100vh - 300px); min-height: 300px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-secondary); cursor: grab; user-select: none; touch-action: none; }
.graph-canvas--dragging { cursor: grabbing; }
.graph-svg { display: block; }

.graph-edge { fill: none; stroke: var(--border); stroke-width: 1.4; opacity: 0.9; }
.graph-edge--active { stroke: var(--accent, #409eff); stroke-width: 2; opacity: 1; }
.edge--stage_plan { stroke: #9b59b6; opacity: 0.45; }
.graph-edge--active.edge--stage_plan { stroke: #9b59b6; stroke-width: 2; opacity: 1; }
.edge--requirement_bug { stroke-dasharray: 4 3; }
.edge--script_link { stroke-dasharray: 2 3; }

.graph-node { cursor: pointer; }
.graph-node rect { fill: var(--bg-primary, #fff); stroke: var(--border); stroke-width: 1; }
.graph-node__bar { fill: #909399; }
.node--stage .graph-node__bar { fill: #9b59b6; }
.node--requirement .graph-node__bar { fill: #409eff; }
.node--plan .graph-node__bar { fill: #67c23a; }
.node--bug .graph-node__bar { fill: #f56c6c; }
.node--script .graph-node__bar { fill: #e6a23c; }
.graph-node__label { font-size: 12px; fill: var(--text-primary); }
.graph-node__code { font-size: 10px; fill: var(--text-tertiary); }
.graph-node__badge { font-size: 10px; fill: var(--text-tertiary); }
.graph-node__progress { fill: #9b59b6; opacity: 0.55; pointer-events: none; }
.graph-node__badge--open { fill: #f56c6c; }
.graph-node--active rect { stroke: var(--accent, #409eff); stroke-width: 2; }
.graph-node--dim { opacity: 0.25; }
.graph-node:hover rect { stroke: var(--accent, #409eff); }

.graph-hover { position: absolute; z-index: 3; width: 224px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-primary, #fff); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12); font-size: 12px; pointer-events: none; }
.graph-hover__title { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.graph-hover__meta { margin-top: 2px; color: var(--text-tertiary); }
.graph-hover__row { display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; color: var(--text-secondary); }
.graph-hover__row b { font-weight: 500; color: var(--text-primary); text-align: right; }
.graph-hover__tip { margin-top: 6px; padding-top: 4px; border-top: 1px dashed var(--border); color: var(--text-tertiary); font-size: 11px; }

.graph-detail { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-secondary); font-size: 13px; }
.graph-detail__main { display: flex; align-items: center; gap: 8px; min-width: 0; }
.graph-detail__label { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.graph-detail__code { font-size: 12px; color: var(--text-tertiary); }
.graph-detail__status { font-size: 12px; color: var(--text-secondary); }
.graph-detail__actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.mono { font-family: monospace; }
</style>
