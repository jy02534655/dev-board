<!-- index.vue — 关系图：需求 → 计划 → Bug → 脚本 的关联一览（分层布局，SVG 绘制） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <div class="section-header__left">
          <span class="section-title">{{ $t('graph.title') }}</span>
          <span class="section-subtitle">{{ $t('graph.subtitle') }}</span>
        </div>
        <div class="section-header__right">
          <el-select v-model="scope" size="small" class="graph-scope">
            <el-option value="all" :label="$t('graph.scopeAll')" />
            <el-option value="open" :label="$t('graph.scopeOpen')" />
          </el-select>
          <el-button size="small" link @click="load">{{ $t('graph.refresh') }}</el-button>
        </div>
      </div>

      <div class="graph-legend">
        <span v-for="k in KINDS" :key="k" class="graph-legend__item">
          <i class="graph-legend__dot" :class="`dot--${k}`" />{{ $t(`graph.kind.${k}`) }}
          <b>{{ countOf(k) }}</b>
        </span>
        <span class="graph-legend__edges">{{ $t('graph.edgesCount', { n: renderedEdges.length }) }}</span>
      </div>

      <div v-loading="loading" class="graph-wrap">
        <BrandEmpty v-if="!loading && !graph.nodes.length" :text="$t('graph.empty')" />
        <template v-else-if="graph.nodes.length">
          <div class="graph-canvas">
            <svg :width="layout.width" :height="layout.height" :viewBox="`0 0 ${layout.width} ${layout.height}`" @click="selectedId = ''">
              <g class="graph-edges">
                <path v-for="e in renderedEdges" :key="e.key" :d="e.d"
                  class="graph-edge" :class="[`edge--${e.kind}`, { 'graph-edge--active': isEdgeActive(e) }]" />
              </g>
              <g class="graph-nodes">
                <g v-for="n in renderedNodes" :key="n.id" :transform="`translate(${n.x},${n.y})`"
                  class="graph-node" :class="[`node--${n.kind}`, { 'graph-node--dim': isDim(n), 'graph-node--active': n.id === selectedId }]"
                  @click.stop="select(n)">
                  <title>{{ n.label }}</title>
                  <rect :width="NODE_W" :height="NODE_H" rx="8" />
                  <rect class="graph-node__bar" :width="4" :height="NODE_H" rx="2" />
                  <text :x="14" :y="18" class="graph-node__label">{{ clip(n.label) }}</text>
                  <text :x="14" :y="34" class="graph-node__code">{{ clip(n.code || n.status || '', 26) }}</text>
                </g>
              </g>
            </svg>
          </div>

          <div v-if="selected" class="graph-detail">
            <div class="graph-detail__main">
              <el-tag size="small" :type="tagType(selected.kind)">{{ $t(`graph.kind.${selected.kind}`) }}</el-tag>
              <span class="graph-detail__label">{{ selected.label }}</span>
              <span class="graph-detail__code mono">{{ selected.code }}</span>
              <span v-if="selected.status" class="graph-detail__status">{{ statusText(selected) }}</span>
            </div>
            <el-button size="small" type="primary" link @click="openPage(selected)">{{ $t('graph.openPage') }}</el-button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { getRelationGraph } from '@/api/graph';
import { useProjectStore } from '@/composition/projectStore';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const { currentProjectId } = useProjectStore();

const KINDS = ['requirement', 'plan', 'bug', 'script'];
const NODE_W = 200;
const NODE_H = 44;
const ROW_H = 58;
const COL_W = 270;
const PAD_X = 24;
const PAD_Y = 16;

const graph = ref({ nodes: [], edges: [] });
const loading = ref(false);
const scope = ref('all');
const selectedId = ref('');

const countOf = (kind) => graph.value.nodes.filter((n) => n.kind === kind).length;

// 「只看未完成」：需求剔除已实现/已归档，计划剔除 done，Bug 剔除 closed/wont_fix/duplicate
const OPEN_REQ = new Set(['implemented', 'archived']);
const CLOSED_BUG = new Set(['closed', 'wont_fix', 'duplicate', 'verified']);
const isOpenNode = (n) => {
  if (n.kind === 'requirement') return !OPEN_REQ.has(n.status);
  if (n.kind === 'plan') return n.status !== 'done';
  if (n.kind === 'bug') return !CLOSED_BUG.has(n.status);
  return true;
};

const visibleNodes = computed(() => (scope.value === 'open' ? graph.value.nodes.filter(isOpenNode) : graph.value.nodes));

// 分层布局：按 kind 分 4 列，列内均分；列高按最多的一列居中。位置算在 pos Map 里，不改节点对象
const layout = computed(() => {
  const columns = KINDS.map((k) => visibleNodes.value.filter((n) => n.kind === k));
  const maxLen = Math.max(1, ...columns.map((c) => c.length));
  const width = PAD_X * 2 + KINDS.length * COL_W - (COL_W - NODE_W);
  const height = PAD_Y * 2 + maxLen * ROW_H;
  const pos = new Map();
  columns.forEach((col, ci) => {
    const x = PAD_X + ci * COL_W;
    const startY = PAD_Y + ((maxLen - col.length) * ROW_H) / 2;
    col.forEach((n, ni) => pos.set(n.id, { x, y: startY + ni * ROW_H }));
  });
  return { width, height, pos };
});

const renderedEdges = computed(() => {
  const pos = layout.value.pos;
  const byId = new Map(visibleNodes.value.map((n) => [n.id, n]));
  return graph.value.edges
    .filter((e) => byId.has(e.from) && byId.has(e.to))
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      const x1 = a.x + NODE_W;
      const y1 = a.y + NODE_H / 2;
      const x2 = b.x;
      const y2 = b.y + NODE_H / 2;
      const dx = Math.max(24, (x2 - x1) / 2);
      return { ...e, key: `${e.from}->${e.to}#${e.kind}`, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}` };
    });
});

const renderedNodes = computed(() => {
  const pos = layout.value.pos;
  const out = [];
  for (const k of KINDS) {
    for (const n of visibleNodes.value.filter((x) => x.kind === k)) {
      const p = pos.get(n.id) || { x: 0, y: 0 };
      out.push({ ...n, x: p.x, y: p.y });
    }
  }
  return out;
});

const selected = computed(() => graph.value.nodes.find((n) => n.id === selectedId.value) || null);

// 选中节点后：相邻节点与边高亮，其余变淡
const neighborIds = computed(() => {
  if (!selectedId.value) return null;
  const set = new Set([selectedId.value]);
  for (const e of renderedEdges.value) {
    if (e.from === selectedId.value) set.add(e.to);
    if (e.to === selectedId.value) set.add(e.from);
  }
  return set;
});
const isDim = (n) => !!neighborIds.value && !neighborIds.value.has(n.id);
const isEdgeActive = (e) => !!selectedId.value && (e.from === selectedId.value || e.to === selectedId.value);
const select = (n) => { selectedId.value = selectedId.value === n.id ? '' : n.id; };

const clip = (s, max = 16) => {
  const str = String(s || '');
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
};

const tagType = (kind) => ({ requirement: '', plan: 'success', bug: 'danger', script: 'warning' }[kind] || 'info');
const statusText = (n) => {
  if (n.kind === 'script') return n.status || '';
  return n.status || '';
};

const openPage = (n) => {
  const map = { requirement: '/requirements', plan: '/plans', bug: '/bugs', script: '/scripts' };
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
  } catch {
    graph.value = { nodes: [], edges: [] };
  } finally { loading.value = false; }
};

watch(currentProjectId, load);
watch(scope, () => { selectedId.value = ''; });
onMounted(load);
</script>

<style scoped>
.graph-scope { width: 150px; }
.graph-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-bottom: 10px; font-size: 12px; color: var(--text-secondary); }
.graph-legend__item { display: inline-flex; align-items: center; gap: 6px; }
.graph-legend__dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
.graph-legend__edges { color: var(--text-tertiary); margin-left: auto; }
.dot--requirement { background: #409eff; }
.dot--plan { background: #67c23a; }
.dot--bug { background: #f56c6c; }
.dot--script { background: #e6a23c; }

.graph-wrap { min-height: 240px; }
.graph-canvas { overflow: auto; max-height: calc(100vh - 240px); border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-secondary); }
.graph-canvas svg { display: block; }

.graph-edge { fill: none; stroke: var(--border); stroke-width: 1.4; opacity: 0.9; }
.graph-edge--active { stroke: var(--accent, #409eff); stroke-width: 2; opacity: 1; }
.edge--requirement_bug { stroke-dasharray: 4 3; }
.edge--script_link { stroke-dasharray: 2 3; }

.graph-node { cursor: pointer; }
.graph-node rect { fill: var(--bg-primary, #fff); stroke: var(--border); stroke-width: 1; }
.graph-node__bar { fill: #909399; }
.node--requirement .graph-node__bar { fill: #409eff; }
.node--plan .graph-node__bar { fill: #67c23a; }
.node--bug .graph-node__bar { fill: #f56c6c; }
.node--script .graph-node__bar { fill: #e6a23c; }
.graph-node__label { font-size: 12px; fill: var(--text-primary); }
.graph-node__code { font-size: 10px; fill: var(--text-tertiary); }
.graph-node--active rect { stroke: var(--accent, #409eff); stroke-width: 2; }
.graph-node--dim { opacity: 0.25; }
.graph-node:hover rect { stroke: var(--accent, #409eff); }

.graph-detail { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-secondary); font-size: 13px; }
.graph-detail__main { display: flex; align-items: center; gap: 8px; min-width: 0; }
.graph-detail__label { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.graph-detail__code { font-size: 12px; color: var(--text-tertiary); }
.graph-detail__status { font-size: 12px; color: var(--text-secondary); }
.mono { font-family: monospace; }
</style>
