<!-- index.vue — 项目总体进度报表（KPI + 状态分布环形图 + 优先级条形图 + 阶段里程碑 + 甘特时间线） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <div class="section-header__left">
          <span class="section-title">{{ $t('progress.title') }}</span>
          <span class="section-subtitle">{{ $t('progress.subtitle') }}</span>
        </div>
        <div class="section-header__right">
          <el-button size="small" link @click="loadAll">{{ $t('progress.refresh') }}</el-button>
          <el-button size="small" :loading="exporting" @click="exportReport">{{ $t('progress.exportReport') }}</el-button>
          <el-button size="small" type="primary" @click="openStageDialog()">{{ $t('progress.addStage') }}</el-button>
        </div>
      </div>

      <div v-loading="loading" class="progress-body">
        <!-- KPI 指标行 -->
        <div class="kpi-row">
          <div class="kpi-card">
            <div class="kpi-card__num">{{ report?.total_plans ?? 0 }}</div>
            <div class="kpi-card__label">{{ $t('progress.totalPlans') }}</div>
          </div>
          <div class="kpi-card kpi-card--done">
            <div class="kpi-card__num">{{ report?.done_plans ?? 0 }}</div>
            <div class="kpi-card__label">{{ $t('progress.donePlans') }}</div>
          </div>
          <div class="kpi-card kpi-card--progress">
            <div class="kpi-card__num">{{ report?.status_dist?.in_progress ?? 0 }}</div>
            <div class="kpi-card__label">{{ $t('plan.status.in_progress') }}</div>
          </div>
          <div class="kpi-card kpi-card--test">
            <div class="kpi-card__num">{{ report?.test_pass_rate ?? 0 }}<span class="kpi-card__sign">%</span></div>
            <div class="kpi-card__label">{{ $t('progress.testPassRate') }}</div>
          </div>
          <div class="kpi-card kpi-card--bug">
            <div class="kpi-card__num">{{ report?.open_bugs ?? 0 }}</div>
            <div class="kpi-card__label">{{ $t('progress.openBugs') }}</div>
          </div>
          <div class="kpi-card kpi-card--req">
            <div class="kpi-card__num">{{ report?.done_reqs ?? 0 }}<span class="kpi-card__sign">/{{ report?.total_reqs ?? 0 }}</span></div>
            <div class="kpi-card__label">{{ $t('progress.reqImplemented') }}</div>
          </div>
        </div>

        <!-- 图表行：状态分布环形图 + 优先级条形图 -->
        <div class="charts-row">
          <!-- 状态分布环形图 -->
          <div class="chart-card">
            <div class="chart-card__title">{{ $t('progress.statusDist') }}</div>
            <div class="donut-wrap">
              <svg class="donut" viewBox="0 0 120 120" width="120" height="120">
                <circle cx="60" cy="60" r="50" fill="none" stroke="var(--bg-secondary)" stroke-width="16" />
                <circle v-for="(seg, i) in donutSegments" :key="i"
                  cx="60" cy="60" r="50" fill="none"
                  :stroke="seg.color" stroke-width="16"
                  :stroke-dasharray="seg.dash" :stroke-dashoffset="seg.offset"
                  transform="rotate(-90 60 60)" stroke-linecap="butt" />
                <text x="60" y="56" text-anchor="middle" class="donut__center-num">{{ report?.overall_percent ?? 0 }}%</text>
                <text x="60" y="72" text-anchor="middle" class="donut__center-label">{{ $t('progress.done') }}</text>
              </svg>
              <div class="donut-legend">
                <div v-for="s in statusLegend" :key="s.key" class="donut-legend__item">
                  <span class="donut-legend__dot" :style="{ background: s.color }"></span>
                  <span class="donut-legend__label">{{ $t('plan.status.' + s.key) }}</span>
                  <span class="donut-legend__val">{{ report?.status_dist?.[s.key] ?? 0 }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- 优先级条形图 -->
          <div class="chart-card">
            <div class="chart-card__title">{{ $t('progress.priorityDist') }}</div>
            <div class="bar-chart">
              <div v-for="p in priorityBarList" :key="p.key" class="bar-chart__row">
                <span class="bar-chart__label">{{ p.label }}</span>
                <div class="bar-chart__track">
                  <div class="bar-chart__fill" :style="{ width: p.percent + '%', background: p.color }"></div>
                </div>
                <span class="bar-chart__val">{{ p.count }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 总体进度条 -->
        <div class="overall-card">
          <div class="overall-card__main">
            <div class="overall-percent">{{ report?.overall_percent ?? 0 }}<span class="overall-percent__sign">%</span></div>
            <div class="overall-meta">
              <span>{{ $t('progress.weighted') }} {{ report?.overall_weighted_percent ?? 0 }}%</span>
              <span v-if="report?.archived_plans">{{ $t('plan.status.archived') }} {{ report.archived_plans }}</span>
            </div>
          </div>
          <div class="overall-bar">
            <div class="overall-bar__track">
              <div class="overall-bar__fill" :style="{ width: (report?.overall_percent ?? 0) + '%' }"></div>
            </div>
          </div>
        </div>

        <!-- 阶段区 -->
        <BrandEmpty v-if="!reportStages.length && !loading" :text="$t('progress.empty')" :hint="$t('progress.emptyHint')" />

        <!-- 全部展开/折叠 -->
        <div v-if="reportStages.length" class="stage-toolbar">
          <el-button size="small" link type="primary" @click="toggleAll">{{ allExpanded ? $t('progress.collapseAll') : $t('progress.expandAll') }}</el-button>
        </div>

        <!-- 甘特式时间线 -->
        <div v-if="reportStages.length" class="gantt">
          <div class="gantt__head">
            <span class="gantt__label">{{ $t('progress.timeline') }}</span>
            <span class="gantt__range">{{ ganttRange }}</span>
          </div>
          <div class="gantt__body">
            <div v-for="s in ganttStages" :key="s.id" class="gantt__row">
              <span class="gantt__name" :title="s.name">{{ s.name }}</span>
              <div class="gantt__track">
                <div class="gantt__bar" :class="'gantt__bar--' + s.milestone"
                  :style="{ left: s._left + '%', width: s._width + '%' }"
                  :title="`${s.name}：${$t('progress.milestone.' + s.milestone)}`">
                  <span class="gantt__bar-label">{{ s.percent }}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 阶段卡片 -->
        <div v-if="reportStages.length" class="stage-list">
          <div v-for="s in reportStages" :key="s.id" class="stage-card">
            <div class="stage-card__head">
              <div class="stage-card__title">
                <span class="stage-card__name">{{ s.name }}</span>
                <el-tag size="small" :type="milestoneType(s.milestone)" effect="light" class="stage-card__count">
                  {{ $t('progress.milestone.' + s.milestone) }}
                </el-tag>
                <el-tag v-if="s.plan_total" size="small" effect="plain" class="stage-card__count">
                  {{ $t('progress.stagePlans') }} {{ s.plan_done }}/{{ s.plan_total }}
                </el-tag>
                <el-tag v-if="s.requirement_total" size="small" type="success" effect="plain" class="stage-card__count">
                  {{ $t('progress.requirementCoverage') }} {{ s.requirement_done }}/{{ s.requirement_total }}
                </el-tag>
              </div>
              <div class="stage-card__actions">
                <el-button size="small" link type="primary" @click="togglePlans(s)">{{ expandedIds.has(s.id) ? $t('common.close') : $t('progress.plansInStage') }}</el-button>
                <el-button size="small" link type="primary" @click="openStageDialog(s)">{{ $t('common.edit') }}</el-button>
                <el-button size="small" link type="danger" @click="confirmDeleteStage(s)">{{ $t('common.delete') }}</el-button>
              </div>
            </div>
            <div v-if="s.description" class="stage-card__desc">{{ s.description }}</div>
            <div class="stage-card__bar">
              <div class="stage-card__track">
                <div class="stage-card__fill" :style="{ width: s.percent + '%' }"></div>
              </div>
              <span class="stage-card__percent">{{ s.percent }}%</span>
              <span v-if="s.weighted_percent !== s.percent" class="stage-card__weighted" :title="$t('progress.weightedHint')">
                {{ $t('progress.weighted') }} {{ s.weighted_percent }}%
              </span>
            </div>

            <!-- 阶段内计划（按需展开）：多列自适应表格，点击标题打开计划详情，行内可快速复制提示词 -->
            <div v-if="expandedIds.has(s.id)" class="stage-plans">
              <div v-if="stagePlans(s).length" class="stage-plans__table">
                <div class="stage-plan-grid">
                  <div class="stage-plan-grid__head">
                    <span class="spg-cell spg-cell--status">{{ $t('common.status') }}</span>
                    <span class="spg-cell spg-cell--title">{{ $t('common.name') }}</span>
                    <span class="spg-cell spg-cell--priority">{{ $t('progress.colPriority') }}</span>
                    <span class="spg-cell spg-cell--category">{{ $t('progress.colCategory') }}</span>
                    <span class="spg-cell spg-cell--created">{{ $t('progress.colCreated') }}</span>
                    <span class="spg-cell spg-cell--actions">{{ $t('common.actions') }}</span>
                  </div>
                  <div v-for="p in stagePlans(s)" :key="p.id" class="stage-plan-grid__row">
                    <span class="spg-cell spg-cell--status">
                      <el-tag size="small" :type="statusType(p.status)" effect="light">{{ $t('plan.status.' + p.status) }}</el-tag>
                    </span>
                    <span class="spg-cell spg-cell--title">
                      <span class="stage-plan-title" :title="p.title" @click="openPlanDetail(p)">{{ p.title }}</span>
                    </span>
                    <span class="spg-cell spg-cell--priority">
                      <el-tag v-if="p.priority" size="small" :type="priorityType(p.priority)" effect="dark">{{ p.priority }}</el-tag>
                    </span>
                    <span class="spg-cell spg-cell--category">
                      <span v-if="p.category" class="stage-plan-text">{{ p.category }}</span>
                    </span>
                    <span class="spg-cell spg-cell--created">
                      <span class="stage-plan-text">{{ formatDateTime(p.created_at) }}</span>
                    </span>
                    <span class="spg-cell spg-cell--actions">
                      <CopyActions :id="p.id" type="plan" />
                    </span>
                  </div>
                </div>
              </div>
              <div v-else class="stage-plans__empty">{{ $t('progress.noPlans') }}</div>
            </div>
          </div>

          <!-- 未分阶段 -->
          <div v-if="report?.unassigned?.total" class="stage-card stage-card--unassigned">
            <div class="stage-card__head">
              <div class="stage-card__title">
                <span class="stage-card__name">{{ $t('progress.unassigned') }}</span>
                <el-tag size="small" effect="light" class="stage-card__count">
                  {{ report.unassigned.done }}/{{ report.unassigned.total }}
                </el-tag>
              </div>
            </div>
            <div class="stage-card__desc">{{ $t('progress.unassignedHint') }}</div>
            <div class="stage-card__bar">
              <div class="stage-card__track">
                <div class="stage-card__fill" :style="{ width: report.unassigned.percent + '%' }"></div>
              </div>
              <span class="stage-card__percent">{{ report.unassigned.percent }}%</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 阶段 新增/编辑 -->
    <el-dialog v-model="stageDialogVisible" :title="stageForm.id ? $t('progress.editStage') : $t('progress.addStage')" width="480px" @close="resetStage">
      <el-form label-width="70px">
        <el-form-item :label="$t('progress.stageName')" required>
          <el-input v-model="stageForm.name" :placeholder="$t('progress.stageNamePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('progress.stageDesc')">
          <el-input v-model="stageForm.description" type="textarea" :rows="3" :placeholder="$t('progress.stageDescPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('progress.stageSort')">
          <el-input-number v-model="stageForm.sort" :min="0" :step="1" style="width:100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="stageDialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="savingStage" @click="saveStage">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>

    <!-- 计划详情 / 编辑（从阶段卡计划行打开） -->
    <PlanDetail ref="detailRef" @closed="onDetailClosed" @edit="onEditFromDetail" @updated="loadAll" @deleted="loadAll" />
    <PlanEdit ref="dialogRef" @submitSuccess="loadAll" />
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { getProgressReport, exportProgressReport, getStage, addStage, editStage, removeStage } from '@/api/stage';
import { getPlan } from '@/api/plan';
import { useProjectStore } from '@/composition/projectStore';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyActions from '@/components/CopyActions.vue';
import PlanDetail from '@/views/plan/detail.vue';
import PlanEdit from '@/views/plan/edit.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const report = ref(null);
const loading = ref(false);
const expandedIds = ref(new Set());

const reportStages = computed(() => report.value?.stages || []);
const allExpanded = computed(() => reportStages.value.length > 0 && reportStages.value.every(s => expandedIds.value.has(s.id)));

const statusType = (s) => ({ planning: 'info', in_progress: 'warning', done: 'success', archived: 'info' }[s] || 'info');
const milestoneType = (m) => ({ not_started: 'info', in_progress: 'warning', done: 'success' }[m] || 'info');
const priorityType = (p) => ({ P0: 'danger', P1: 'warning', P2: 'primary', P3: 'info' }[p] || 'info');
const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// 状态分布环形图
const STATUS_COLORS = { planning: '#909399', in_progress: '#e6a23c', done: '#67c23a' };
const statusLegend = [
  { key: 'planning', color: '#909399' },
  { key: 'in_progress', color: '#e6a23c' },
  { key: 'done', color: '#67c23a' },
];
const donutSegments = computed(() => {
  const dist = report.value?.status_dist || { planning: 0, in_progress: 0, done: 0 };
  const total = dist.planning + dist.in_progress + dist.done;
  if (!total) return [];
  const circ = 2 * Math.PI * 50;
  let offset = 0;
  return statusLegend.map((s) => {
    const frac = dist[s.key] / total;
    const len = frac * circ;
    const seg = { color: s.color, dash: `${len} ${circ - len}`, offset: -offset };
    offset += len;
    return seg;
  });
});

// 优先级条形图
const priorityBars = [
  { key: 'P0', label: 'P0', color: '#f56c6c' },
  { key: 'P1', label: 'P1', color: '#e6a23c' },
  { key: 'P2', label: 'P2', color: '#409eff' },
  { key: 'P3', label: 'P3', color: '#909399' },
  { key: '', label: '—', color: '#c0c4cc' },
];
const priorityMax = computed(() => {
  const d = report.value?.priority_dist || {};
  return Math.max(1, ...priorityBars.map((p) => d[p.key] || 0));
});
// 重新计算 priorityBars 百分比
const priorityBarList = computed(() => {
  const d = report.value?.priority_dist || {};
  const max = priorityMax.value;
  return priorityBars.map((p) => ({
    ...p,
    count: d[p.key] || 0,
    percent: max ? Math.round(((d[p.key] || 0) / max) * 100) : 0,
  }));
});

// 甘特式时间线
const ganttStages = computed(() => {
  const rows = reportStages.value.map((s) => ({ ...s }));
  if (!rows.length) return [];
  let min = Infinity; let max = -Infinity;
  const toMs = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? null : t; };
  for (const r of rows) {
    const a = toMs(r.start_at); const b = toMs(r.end_at) || a;
    if (a !== null) min = Math.min(min, a);
    if (b !== null) max = Math.max(max, b);
  }
  if (!isFinite(min) || !isFinite(max) || max <= min) {
    const span = 100 / rows.length;
    return rows.map((r, i) => ({ ...r, _left: i * span, _width: span }));
  }
  const span = max - min;
  return rows.map((r) => {
    const a = toMs(r.start_at) ?? min;
    const b = toMs(r.end_at) ?? a;
    const left = ((a - min) / span) * 100;
    const right = ((b - min) / span) * 100;
    return { ...r, _left: Math.max(0, left), _width: Math.max(2, right - left) };
  });
});
const ganttRange = computed(() => {
  const rows = ganttStages.value;
  if (!rows.length) return '';
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
  return `${fmt(Date.parse(rows[0].start_at) || Date.now())} ~ ${fmt(Date.parse(rows[rows.length - 1].end_at) || Date.now())}`;
});

const loadReport = async () => {
  if (!currentProjectId.value) { report.value = null; return; }
  try {
    report.value = await getProgressReport(currentProjectId.value);
  } catch { /* 错误已由 request 层提示 */ }
};

const loadAll = async () => {
  loading.value = true;
  try { await loadReport(); } finally { loading.value = false; }
};

// 一键导出进度报告（Markdown 文件下载）
const exporting = ref(false);
const exportReport = async () => {
  if (!currentProjectId.value) return;
  exporting.value = true;
  try {
    const r = await exportProgressReport(currentProjectId.value);
    const blob = new Blob([r.markdown || ''], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = r.filename || 'progress-report.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch { /* 错误已由 request 层提示 */ } finally { exporting.value = false; }
};

// 阶段内计划明细（按需加载）
const stagePlans = (s) => s._plans || [];
const togglePlans = async (s) => {
  const next = new Set(expandedIds.value);
  if (next.has(s.id)) { next.delete(s.id); }
  else {
    next.add(s.id);
    if (!s._plans) {
      try {
        const detail = await getStage(s.id, currentProjectId.value);
        s._plans = detail?.plans || [];
      } catch { s._plans = []; }
    }
  }
  expandedIds.value = next;
};

// 点击计划标题：拉完整数据后打开计划详情弹窗
const detailRef = ref(null);
const editCtrl = compositionDialogContainer();
const openPlanDetail = async (row) => {
  if (!row?.id) return;
  try {
    const full = await getPlan(row.id, currentProjectId.value);
    detailRef.value?.showDialogByData(0, full || row);
  } catch { /* 错误已由 request 层提示 */ }
};
const onEditFromDetail = (row) => {
  detailRef.value?.hideDialog();
  editCtrl.showEditDialog(row);
};
const onDetailClosed = () => { /* 无需额外处理 */ };
const toggleAll = () => {
  if (allExpanded.value) {
    expandedIds.value = new Set();
  } else {
    // 全部展开，预加载所有阶段计划
    const next = new Set(reportStages.value.map(s => s.id));
    reportStages.value.forEach(async s => {
      if (!s._plans) {
        try {
          const detail = await getStage(s.id, currentProjectId.value);
          s._plans = detail?.plans || [];
        } catch { s._plans = []; }
      }
    });
    expandedIds.value = next;
  }
};

// 阶段 新增/编辑
const stageDialogVisible = ref(false);
const savingStage = ref(false);
const stageForm = ref({ id: '', name: '', description: '', sort: 0 });
const openStageDialog = (s) => {
  stageForm.value = s ? { id: s.id, name: s.name, description: s.description || '', sort: s.sort ?? 0 } : { id: '', name: '', description: '', sort: 0 };
  stageDialogVisible.value = true;
};
const resetStage = () => { stageForm.value = { id: '', name: '', description: '', sort: 0 }; };
const saveStage = async () => {
  if (!stageForm.value.name.trim()) return;
  savingStage.value = true;
  try {
    if (stageForm.value.id) {
      await editStage(stageForm.value.id, { project_id: currentProjectId.value, name: stageForm.value.name, description: stageForm.value.description, sort: stageForm.value.sort });
      ElMessage.success(t('progress.stageUpdated'));
    } else {
      await addStage({ project_id: currentProjectId.value, name: stageForm.value.name, description: stageForm.value.description, sort: stageForm.value.sort });
      ElMessage.success(t('progress.stageCreated'));
    }
    stageDialogVisible.value = false;
    await loadAll();
  } catch { /* 错误已由 request 层提示 */ } finally { savingStage.value = false; }
};
const confirmDeleteStage = async (s) => {
  try {
    await ElMessageBox.confirm(t('progress.deleteStageConfirm', { name: s.name }), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeStage(s.id, currentProjectId.value);
    ElMessage.success(t('progress.stageDeleted'));
    await loadAll();
  } catch { /* 错误已由 request 层提示 */ }
};

watch(currentProjectId, loadAll, { immediate: true });
</script>

<style scoped>
.section-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.section-header__left { display: flex; align-items: baseline; gap: 10px; }
.section-header__right { display: flex; align-items: center; gap: 10px; }
.section-subtitle { font-size: 12px; color: var(--text-tertiary); }
.progress-body { margin-top: 4px; }

/* KPI 指标行 */
.kpi-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; margin-bottom: 16px; }
.kpi-card {
  padding: 14px 16px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius);
  display: flex; flex-direction: column; gap: 4px;
}
.kpi-card__num { font-size: 28px; font-weight: 700; line-height: 1.1; color: var(--text-primary); font-variant-numeric: tabular-nums; }
.kpi-card__sign { font-size: 14px; font-weight: 500; color: var(--text-tertiary); }
.kpi-card__label { font-size: 11px; color: var(--text-secondary); }
.kpi-card--done .kpi-card__num { color: var(--success); }
.kpi-card--progress .kpi-card__num { color: var(--warning); }
.kpi-card--test .kpi-card__num { color: var(--accent); }
.kpi-card--bug .kpi-card__num { color: var(--danger); }
.kpi-card--req .kpi-card__num { color: var(--accent); }

/* 图表行 */
.charts-row { display: grid; grid-template-columns: 280px 1fr; gap: 12px; margin-bottom: 16px; }
.chart-card { padding: 16px 18px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); }
.chart-card__title { font-size: 13px; font-weight: 600; color: var(--text-primary); margin-bottom: 14px; }

/* 环形图 */
.donut-wrap { display: flex; align-items: center; gap: 20px; }
.donut { flex: none; }
.donut__center-num { font-size: 20px; font-weight: 700; fill: var(--text-primary); font-variant-numeric: tabular-nums; }
.donut__center-label { font-size: 9px; fill: var(--text-tertiary); }
.donut-legend { display: flex; flex-direction: column; gap: 8px; }
.donut-legend__item { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.donut-legend__dot { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.donut-legend__label { color: var(--text-secondary); flex: 1; }
.donut-legend__val { font-weight: 600; color: var(--text-primary); font-variant-numeric: tabular-nums; }

/* 条形图 */
.bar-chart { display: flex; flex-direction: column; gap: 10px; }
.bar-chart__row { display: flex; align-items: center; gap: 10px; }
.bar-chart__label { flex: none; width: 30px; font-size: 12px; font-weight: 600; color: var(--text-secondary); }
.bar-chart__track { flex: 1; height: 20px; background: var(--bg-secondary); border-radius: 6px; overflow: hidden; }
.bar-chart__fill { height: 100%; border-radius: 6px; transition: width 0.3s; }
.bar-chart__val { flex: none; width: 32px; text-align: right; font-size: 12px; font-weight: 600; color: var(--text-primary); font-variant-numeric: tabular-nums; }

/* 总体进度 */
.overall-card {
  display: flex; align-items: center; gap: 24px;
  padding: 18px 20px; margin-bottom: 16px;
  background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius);
}
.overall-card__main { flex: none; min-width: 150px; }
.overall-percent { font-size: 34px; font-weight: 700; line-height: 1.1; color: var(--accent); font-variant-numeric: tabular-nums; }
.overall-percent__sign { font-size: 18px; font-weight: 500; }
.overall-meta { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; font-size: 12px; color: var(--text-secondary); }
.overall-bar { flex: 1; }
.overall-bar__track { height: 12px; border-radius: 999px; background: var(--bg-secondary); overflow: hidden; }
.overall-bar__fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 0.3s; }

/* 甘特 */
.gantt { margin-bottom: 16px; padding: 14px 18px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); }
.gantt__head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 10px; flex-wrap: nowrap; }
.gantt__label { font-size: 13px; font-weight: 600; color: var(--text-primary); white-space: nowrap; }
.gantt__range { font-size: 11px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gantt__body { display: flex; flex-direction: column; gap: 8px; }
.gantt__row { display: flex; align-items: center; gap: 10px; min-width: 0; }
.gantt__name { flex: none; width: 140px; font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gantt__track { position: relative; flex: 1; height: 18px; background: var(--bg-secondary); border-radius: 6px; }
.gantt__bar { position: absolute; top: 2px; height: 14px; border-radius: 5px; display: flex; align-items: center; justify-content: center; background: var(--accent); color: var(--bg-card); font-size: 10px; font-weight: 600; min-width: 18px; }
.gantt__bar--not_started { background: var(--text-tertiary); }
.gantt__bar--in_progress { background: var(--warning); }
.gantt__bar--done { background: var(--success); }
.gantt__bar-label { font-variant-numeric: tabular-nums; }

/* 阶段卡 */
.stage-toolbar { margin-bottom: 8px; }
.stage-list { display: flex; flex-direction: column; gap: 12px; }
.stage-card { padding: 14px 18px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); }
.stage-card--unassigned { background: var(--bg-secondary); }
.stage-card__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.stage-card__title { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.stage-card__name { font-size: 15px; font-weight: 600; color: var(--text-primary); }
.stage-card__count { flex: none; }
.stage-card__actions { display: flex; gap: 4px; }
.stage-card__desc { margin-top: 8px; font-size: 12px; color: var(--text-secondary); line-height: 1.6; }
.stage-card__bar { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.stage-card__track { flex: 1; height: 8px; border-radius: 999px; background: var(--bg-secondary); overflow: hidden; }
.stage-card__fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 0.3s; }
.stage-card__percent { flex: none; font-size: 12px; font-weight: 600; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.stage-card__weighted { flex: none; font-size: 11px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; }

.stage-plans { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border); }
.stage-plans__table { margin-top: 4px; overflow-x: auto; }
.stage-plan-grid { display: flex; flex-direction: column; min-width: 480px; }
.stage-plan-grid__head,
.stage-plan-grid__row { display: grid; grid-template-columns: 64px minmax(90px, 1fr) 48px 84px 108px 76px; align-items: center; gap: 6px; }
.stage-plan-grid__head { border-bottom: 1px solid var(--border); }
.stage-plan-grid__head .spg-cell { font-size: 12px; font-weight: 600; color: var(--text-secondary); padding: 6px 8px; }
.stage-plan-grid__row { border-bottom: 1px solid var(--border); }
.stage-plan-grid__row:last-child { border-bottom: none; }
.spg-cell { padding: 7px 8px; font-size: 13px; min-width: 0; }
.spg-cell--title { overflow: hidden; }
.spg-cell--actions { text-align: center; }
.stage-plan-title { color: var(--accent); cursor: pointer; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stage-plan-title:hover { text-decoration: underline; }
.stage-plan-text { color: var(--text-secondary); font-size: 12px; white-space: nowrap; }
.stage-plans__empty { font-size: 12px; color: var(--text-tertiary); }

/* 窄屏：隐藏次要列，保证状态/名称/优先级/操作同屏 */
@media (max-width: 900px) {
  .stage-plan-grid__head,
  .stage-plan-grid__row { grid-template-columns: 64px minmax(90px, 1fr) 48px 76px; }
  .spg-cell--category,
  .spg-cell--created { display: none; }
}

@media (max-width: 900px) {
  .kpi-row { grid-template-columns: repeat(3, 1fr); }
  .charts-row { grid-template-columns: 1fr; }
}
</style>