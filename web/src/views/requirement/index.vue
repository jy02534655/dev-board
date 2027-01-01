<!-- index.vue — 需求台账（卡片式 + 模糊搜索 / 类型 / 派生状态 / 闭环缺口） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('requirement.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="openAdd">
          <el-icon><Plus /></el-icon>{{ $t('requirement.addTitle') }}
        </el-button>
        <el-button v-if="summary.stale_link_count" :loading="cleaning" @click="cleanupLinks">
          {{ $t('requirement.cleanupLinks', { n: summary.stale_link_count }) }}
        </el-button>
      </div>
      <div class="req-subtitle">{{ $t('requirement.subtitle') }}</div>

      <div class="closure-strip">
        <div
          v-for="s in derivedKeys"
          :key="s"
          class="closure-cell"
          :class="[{ active: filters.derived === s }, 'closure-cell--' + s]"
          @click="setDerived(s)"
        >
          <span class="closure-cell__count">{{ summaryCounts[s] || 0 }}</span>
          <span class="closure-cell__label">{{ $t('requirement.derived.' + s) }}</span>
        </div>
      </div>

      <div class="gap-strip">
        <span class="gap-strip__label">{{ $t('requirement.gaps') }}</span>
        <span
          v-for="g in gapChips"
          :key="g"
          class="gap-chip"
          :class="{ active: filters.gap === g, zero: !(gapCounts[g] || 0) }"
          @click="setGap(g)"
        >
          {{ $t('requirement.gap.' + g) }}<b>{{ gapCounts[g] || 0 }}</b>
        </span>
      </div>

      <div v-if="filters.derived === 'pending_test'" class="pending-test-hint">
        <el-icon><Warning /></el-icon>
        <span>{{ $t('requirement.pendingTestHint') }}</span>
      </div>

      <div class="filter-bar">
        <el-input
          v-model="filters.q"
          clearable
          class="filter-bar__search"
          :placeholder="$t('requirement.searchPlaceholder')"
          @keyup.enter="search"
          @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="filters.kind" class="filter-bar__select filter-bar__select--sm" @change="onKindChange">
          <el-option v-for="k in kinds" :key="k" :label="$t('requirement.kind.' + k)" :value="k" />
        </el-select>
        <el-select v-model="filters.gap" clearable class="filter-bar__select filter-bar__select--sm" :placeholder="$t('requirement.allGaps')" @change="search">
          <el-option v-for="g in gapKeys" :key="g" :label="$t('requirement.gap.' + g)" :value="g" />
        </el-select>
        <ListSort
          v-model:field="filters.sortBy"
          v-model:order="filters.sortOrder"
          :fields="sortFields"
          :disabled="filters.sortClosure"
          @change="search"
        />
        <el-checkbox v-model="filters.sortClosure" @change="search">{{ $t('requirement.sortClosure') }}</el-checkbox>
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
        <SavedViews page="requirements" :query="filterQuery" @apply="applyView" />
      </div>

      <div v-if="selected.length" class="batch-bar">
        <span class="batch-bar__text">{{ $t('requirement.selected', { n: selected.length }) }}</span>
        <el-button size="small" type="primary" plain :loading="batchBusy" @click="batchArchive(true)">{{ $t('requirement.archive') }}</el-button>
        <el-button size="small" plain :loading="batchBusy" @click="batchArchive(false)">{{ $t('requirement.unarchive') }}</el-button>
        <el-button size="small" type="success" plain :loading="promptBusy" @click="generatePrompt('mergePlan')">{{ $t('requirement.promptMergePlan') }}</el-button>
        <el-button size="small" type="success" plain :loading="promptBusy" @click="generatePrompt('archiveMeta')">{{ $t('requirement.promptArchiveMeta') }}</el-button>
        <el-button size="small" link @click="clearSelection">{{ $t('requirement.clearSelection') }}</el-button>
      </div>

      <div v-loading="dataStore.isLoading">
        <BrandEmpty v-if="!dataStore.data.length && !dataStore.isLoading" :text="$t('requirement.title')" :hint="$t('requirement.emptyHint')" />
        <div v-else class="card-grid">
          <el-card
            v-for="r in dataStore.data"
            :key="r.key"
            class="req-card"
          >
            <div class="req-card__header">
              <div class="req-card__lead">
                <el-checkbox
                  v-if="r.kind === 'requirement'"
                  :model-value="selected.includes(r.key)"
                  class="req-card__check"
                  @click.stop
                  @change="toggleSelect(r.key)"
                />
                <span class="req-card__id mono">{{ r.id }}</span>
                <CopyActions :id="r.id" type="requirement" />
              </div>
            </div>
            <div class="req-card__title-row">
              <div class="req-card__title" :title="r.title">{{ r.title }}</div>
              <div class="req-card__badges">
                <el-tag v-if="r.kind !== 'requirement'" size="small" type="info" effect="plain">{{ $t('requirement.kind.' + r.kind) }}</el-tag>
                <el-tag v-if="r.status" size="small" effect="plain">{{ r.status }}</el-tag>
                <el-tag
                  v-if="r.kind === 'requirement'"
                  size="small"
                  :type="derivedType(r.derived_status)"
                  effect="dark"
                >
{{ $t('requirement.derived.' + r.derived_status) }}
</el-tag>
              </div>
            </div>

            <div v-if="r.kind === 'requirement'" class="req-card__meta">
              <span class="req-card__meta-link" @click.stop="openClosure(r, 'plans')">
                <el-icon><Document /></el-icon>{{ $t('requirement.meta.plans') }} {{ r.plan_count }}
              </span>
              <span class="req-card__meta-link" @click.stop="openClosure(r, 'testGroups')">
                <el-icon><Document /></el-icon>{{ $t('requirement.meta.testGroups') }} {{ r.test_group_total }}
              </span>
              <span class="req-card__meta-link" @click.stop="openClosure(r, 'testRuns')">
                <el-icon><VideoPlay /></el-icon>{{ $t('requirement.meta.testRuns') }} {{ r.test_passed_total }}/{{ r.test_run_total }}
              </span>
              <span><el-icon><CircleCheck /></el-icon>{{ $t('requirement.meta.acceptance') }} {{ r.acceptance_total }}</span>
              <el-tag v-for="g in r.gaps" :key="g" size="small" type="danger" effect="plain">{{ $t('requirement.gap.' + g) }}</el-tag>
            </div>
            <div v-else-if="r.impl_status" class="req-card__meta">{{ r.impl_status }}</div>

            <div class="req-card__footer">
              <div class="req-card__time">
                <span v-if="r.created_at">{{ $t('requirement.created') }} {{ formatDateTime(r.created_at) }}</span>
                <span v-if="r.updated_at && r.updated_at !== r.created_at"> · {{ $t('requirement.updated') }} {{ formatDateTime(r.updated_at) }}</span>
              </div>
              <div class="req-card__actions card-actions-row" @click.stop>
                <el-button size="small" link type="primary" @click="openDetail(r)">{{ $t('requirement.detail') }}</el-button>
                <el-button v-if="canCreatePlan(r)" size="small" link type="primary" @click="createPlan(r)">{{ $t('requirement.createPlan') }}</el-button>
                <el-button size="small" link type="primary" @click="openEdit(r)">{{ $t('common.edit') }}</el-button>
                <el-button v-if="canDelete(r)" size="small" link type="danger" @click="onRemove(r)">{{ $t('common.delete') }}</el-button>
                <el-button
                  v-else
                  size="small"
                  link
                  type="warning"
                  :title="$t('requirement.deleteBlocked')"
                  @click="onArchive(r)"
                >
{{ r.archived ? $t('requirement.unarchive') : $t('requirement.archive') }}
</el-button>
              </div>
            </div>
          </el-card>
        </div>
      </div>

      <div v-if="dataStore.proxy.total > 0" class="pager">
        <el-pagination
          v-model:current-page="dataStore.proxy.page"
          v-model:page-size="dataStore.proxy.pageSize"
          :total="dataStore.proxy.total"
          :page-sizes="dataStore.pageSizes"
          layout="total, sizes, prev, pager, next, jumper"
          background
          @current-change="dataStore.loadPage"
          @size-change="dataStore.loadPageSize"
        />
      </div>
    </div>

    <RequirementDetail
      ref="detailRef"
      @open-plan="openPlanDialog"
      @open-case="openCaseDialog"
      @open-run="openRunDrawer"
      @go-bug="goBug"
      @open-acceptance="openAcceptance"
      @edit="openEdit"
      @create-plan="createPlan"
      @refresh="refreshAfterAction"
    />
    <ClosureDialog ref="closureRef" @open-plan="openPlanDialog" @open-case="openCaseDialog" @open-run="openRunDrawer" />
    <PlanDetail
      ref="planDetailRef"
      @updated="refreshAfterAction"
      @deleted="refreshAfterAction"
      @edit="onPlanEditFromDetail"
    />
    <PlanEdit ref="planEditRef" @submit-success="refreshAfterAction" />
    <TestCaseDialog ref="caseRef" />
    <ExecutionDrawer :run-id="activeRunId" :project-id="currentProjectId" @closed="activeRunId = ''" />
    <LibraryEdit ref="editRef" @submit-success="onEdited" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted, onDeactivated, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Search, Document, VideoPlay, CircleCheck, Warning } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import {
  getRequirementList, getRequirementSummary, batchArchiveRequirements,
  cleanupRequirementLinks, addRequirement, editRequirement, removeRequirement, archiveRequirement,
} from '@/api/requirement';
import { getPlan } from '@/api/plan';
import { useProjectStore } from '@/composition/projectStore';
import RequirementDetail from './detail.vue';
import ClosureDialog from './closure.vue';
import PlanDetail from '@/views/plan/detail.vue';
import PlanEdit from '@/views/plan/edit.vue';
import LibraryEdit from '@/views/library/edit.vue';
import TestCaseDialog from '@/components/TestCaseDialog.vue';
import ExecutionDrawer from '@/components/execution/Drawer.vue';import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import SavedViews from '@/components/SavedViews.vue';
import CopyActions from '@/components/CopyActions.vue';
import ListSort from '@/components/ListSort.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const { currentProjectId } = useProjectStore();

const kinds = ['requirement', 'pending', 'decision', 'anomaly'];
const derivedKeys = ['unplanned', 'planned', 'in_progress', 'partial', 'pending_test', 'test_failed', 'implemented', 'archived'];
const gapKeys = ['no_plan', 'no_test_case', 'no_test_record', 'no_pass', 'no_acceptance', 'done_without_pass'];
// 顶部缺口 chip 只放「状态看不出来」的缺口：未承接 / 测试未通过已由左侧状态格表达，避免重复
const gapChips = ['no_test_case', 'no_test_record', 'no_acceptance', 'done_without_pass'];

// 筛选条件与 URL query 双向同步：刷新 / 分享链接后筛选状态不丢
const queryDefaults = { q: '', kind: 'requirement', derived: 'all', gap: '', sortClosure: 'false', sortBy: 'updated_at', sortOrder: 'desc' };
const qf = filtersFromQuery(route, queryDefaults);
const filters = reactive({
  q: qf.q,
  kind: qf.kind,
  derived: qf.derived,
  gap: qf.gap,
  sortClosure: qf.sortClosure === 'true',
  sortBy: qf.sortBy || 'updated_at',
  sortOrder: qf.sortOrder === 'asc' ? 'asc' : 'desc',
});
const sortFields = ['updated_at', 'created_at', 'id', 'title', 'status', 'category', 'derived_status'];

// 把当前筛选写回地址栏（router.replace，不产生历史记录）
const filterQuery = computed(() => ({
  q: filters.q,
  kind: filters.kind,
  derived: filters.derived,
  gap: filters.gap,
  sortClosure: filters.sortClosure,
  sortBy: filters.sortBy,
  sortOrder: filters.sortOrder,
}));
const syncQuery = () => { syncFiltersToQuery(router, route, filterQuery.value, queryDefaults); };

// 应用「保存的筛选视图」：把视图里的筛选条件写回 filters 后重查
const applyView = (q) => {
  filters.q = String(q.q || '');
  filters.kind = kinds.includes(q.kind) ? String(q.kind) : 'requirement';
  filters.derived = String(q.derived || 'all');
  filters.gap = String(q.gap || '');
  filters.sortClosure = q.sortClosure === true || q.sortClosure === 'true';
  filters.sortBy = String(q.sortBy || 'updated_at');
  filters.sortOrder = q.sortOrder === 'asc' ? 'asc' : 'desc';
  search();
};
const summary = ref({ total: 0, derived: {}, gaps: {}, stale_link_count: 0 });
const selected = ref([]);
const batchBusy = ref(false);
const promptBusy = ref(false);
const cleaning = ref(false);

const dataStore = compositionTableData({
  requestFun: getRequirementList,
  defaultParams: {},
  transformParams: (p) => ({
    ...(p || {}),
    project_id: currentProjectId.value || undefined,
    kind: filters.kind || undefined,
    derived: filters.kind === 'requirement' && filters.derived !== 'all' ? filters.derived : undefined,
    gap: filters.gap || undefined,
    sort: filters.sortClosure ? 'closure' : undefined,
    sort_by: filters.sortClosure ? undefined : filters.sortBy,
    sort_order: filters.sortClosure ? undefined : filters.sortOrder,
  }),
  pageSize: 24,
  pageSizes: [12, 24, 36, 48, 60, 96],
  pageSizeKey: 'requirements',
});

// 统计走后端聚合，不再为了计数把全量需求拉一遍
const summaryCounts = computed(() => summary.value.derived || {});
const gapCounts = computed(() => summary.value.gaps || {});

const loadSummary = async () => {
  if (!currentProjectId.value) {
    summary.value = { total: 0, derived: {}, gaps: {}, stale_link_count: 0 };
    return;
  }
  try {
    const res = await getRequirementSummary(currentProjectId.value);
    summary.value = res || { total: 0, derived: {}, gaps: {}, stale_link_count: 0 };
  } catch {
    summary.value = { total: 0, derived: {}, gaps: {}, stale_link_count: 0 };
  }
};

const search = () => {
  if (!currentProjectId.value) return;
  syncQuery();
  return Promise.all([dataStore.loadByParams({ q: filters.q.trim() || undefined }), loadSummary()]);
};

const onKindChange = () => {
  filters.derived = 'all';
  filters.gap = '';
  search();
};

// 批量选择与批量归档
const toggleSelect = (key) => {
  selected.value = selected.value.includes(key)
    ? selected.value.filter((k) => k !== key)
    : [...selected.value, key];
};

// 复制能力增强：勾选多条需求 → 一键生成标准 Prompt 并复制
const generatePrompt = async (type) => {
  if (!selected.value.length) return;
  promptBusy.value = true;
  const items = dataStore.data.filter((r) => selected.value.includes(r.key));
  let text = '';
  if (type === 'mergePlan') {
    text = `请为以下 ${items.length} 条需求合并建立一个开发计划：\n${items.map((r) => `- [${r.id}] ${r.title}${r.category ? '（' + r.category + '）' : ''}`).join('\n')}`;
  } else if (type === 'archiveMeta') {
    text = `请将以下 ${items.length} 条元需求/决策/异常归档处理：\n${items.map((r) => `- [${r.id}] ${r.title}`).join('\n')}`;
  }
  try { await navigator.clipboard.writeText(text); ElMessage.success(t('requirement.promptCopied')); }
  catch { ElMessage.error(t('requirement.promptCopyFailed')); }
  finally { promptBusy.value = false; }
};
const clearSelection = () => { selected.value = []; };
const batchArchive = async (archived) => {
  if (!selected.value.length) return;
  batchBusy.value = true;
  try {
    const res = await batchArchiveRequirements(selected.value, archived, currentProjectId.value);
    ElMessage.success(t('requirement.batchDone', { ok: (res?.updated || []).length, bad: (res?.failed || []).length }));
    clearSelection();
    search();
  } catch { /* 错误已由 request 层提示 */ } finally {
    batchBusy.value = false;
  }
};
// 清理台账里指向已删除计划/Bug 的失效编号
const cleanupLinks = async () => {
  try {
    await ElMessageBox.confirm(t('requirement.cleanupConfirm', { n: summary.value.stale_link_count }), t('common.confirm'), { type: 'warning' });
  } catch { return; }
  cleaning.value = true;
  try {
    const res = await cleanupRequirementLinks(currentProjectId.value);
    ElMessage.success(t('requirement.cleanupDone', { n: res?.count || 0 }));
    search();
  } catch { /* 错误已由 request 层提示 */ } finally {
    cleaning.value = false;
  }
};

const setDerived = (s) => {
  filters.derived = filters.derived === s ? 'all' : s;
  filters.gap = '';
  search();
};
const setGap = (g) => {
  filters.gap = filters.gap === g ? '' : g;
  search();
};
const resetFilters = () => {
  filters.q = '';
  filters.kind = 'requirement';
  filters.derived = 'all';
  filters.gap = '';
  filters.sortClosure = false;
  filters.sortBy = 'updated_at';
  filters.sortOrder = 'desc';
  search();
};

const derivedType = (s) => ({
  implemented: 'success',
  in_progress: 'primary',
  planned: 'info',
  pending_test: 'warning',
  test_failed: 'danger',
  partial: 'warning',
  archived: 'info',
  unplanned: 'danger',
}[s] || 'info');

const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const detailRef = ref(null);
const editRef = ref(null);const closureRef = ref(null);
const planDetailRef = ref(null);
const planEditRef = ref(null);
const caseRef = ref(null);
const activeRunId = ref('');
const openDetail = (row) => detailRef.value?.show(row);
const openAdd = () => editRef.value?.show('requirement', null);
const openEdit = (row) => { detailRef.value?.hideDialog(); editRef.value?.show('requirement', row); };
const onEdited = () => { refreshAfterAction(); };

const refreshAfterAction = () => { dataStore.refresh({ state: 1 }); loadSummary(); };

const createPlan = (r) => {
  detailRef.value?.hideDialog();
  router.push({ name: 'plans', query: { requirement: r.id, new: '1' } });
};

// 已实现 / 已归档的需求不再提供「制定计划」：要追加工作应重新打开计划，避免把已闭环需求拉回未完成
const canCreatePlan = (r) => r.kind === 'requirement' && !['implemented', 'archived'].includes(r.derived_status);
// 已承接计划或关联 Bug 的需求不能删除：删除会让计划、测试记录与 Bug 失去上游关联，只能归档
const canDelete = (r) => !(Number(r.plan_count) > 0) && !(r.plan_ids || []).length && !(r.bug_ids || []).length;

const openClosure = (r, tab) => { closureRef.value?.show(r, tab); };

const openPlanDialog = async (id) => {
  if (!id) return;
  try {
    const full = await getPlan(id, currentProjectId.value || undefined);
    planDetailRef.value?.showDialogByData(0, full || { id });
  } catch { /* request 层已提示 */ }
};
const onPlanEditFromDetail = (row) => {
  planDetailRef.value?.hideDialog();
  planEditRef.value?.showDialogByData(1, row);
};
const openCaseDialog = (payload) => { caseRef.value?.show(payload); };
const openRunDrawer = async (id) => {
  if (!id) return;
  activeRunId.value = '';
  await nextTick();
  activeRunId.value = id;
};

const onArchive = async (r) => {
  await archiveRequirement(r.key, !r.archived, currentProjectId.value);
  ElMessage.success(t('message.saveSuccess'));
  refreshAfterAction();
};

// 页面被 keep-alive 缓存：离开时关掉挂在 body 上的弹窗/抽屉，避免它们盖在新页面上
onDeactivated(() => {
  detailRef.value?.hideDialog();
  closureRef.value?.hide();
  caseRef.value?.hide();
  planDetailRef.value?.hideDialog();
  activeRunId.value = '';
});

const goBug = (id) => router.push({ name: 'bugs', query: { q: id } });
const openAcceptance = (key) => router.push({ name: 'library', query: { tab: 'acceptance', q: key } });

const onRemove = (r) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + r.title + '?"', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeRequirement(r.key, currentProjectId.value);
      ElMessage.success(t('message.deleteSuccess'));
      dataStore.refresh({ state: 2 });
      loadSummary();
    }).catch(() => {});
};

watch(currentProjectId, (pid) => {
  if (!pid) return;
  selected.value = [];
  filters.kind = 'requirement';
  filters.derived = 'all';
  filters.gap = '';
  // 项目加载完成时补上路由里的 q（首屏 ?q= 可能早于项目就绪）
  if (route.query.q !== undefined) filters.q = String(route.query.q || '');
  search();
}, { immediate: true });

// 从计划详情跳转过来：按 ?q=需求编号 过滤（自己写入地址栏触发的变化不回查）
const applyQuery = () => {
  if (route.query.q === undefined || String(route.query.q || '') === String(filters.q || '')) return;
  filters.q = String(route.query.q || '');
  search();
};
watch(() => route.query.q, applyQuery);
onMounted(applyQuery);

// 浮动刷新按钮（App.vue）：重查列表 + 闭环统计
registerPageRefresher(search);
</script>

<style scoped>
.req-subtitle { font-size: 12px; color: var(--text-secondary); margin: -2px 0 10px; }
.closure-strip { display: flex; flex-wrap: nowrap; gap: 8px; margin-bottom: 10px; overflow-x: auto; padding-bottom: 2px; }
.closure-strip::-webkit-scrollbar { height: 4px; }
.closure-cell {
  min-width: 96px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-card, #fff); cursor: pointer; display: flex; flex-direction: column; gap: 2px;
  border-left-width: 3px; transition: box-shadow 0.15s, background 0.15s;
}
.closure-cell:hover { box-shadow: var(--shadow-md); }
.closure-cell.active { background: color-mix(in srgb, var(--accent) 8%, var(--bg-card)); }
.closure-cell__count { font-size: 18px; font-weight: 700; color: var(--text-primary); }
.closure-cell__label { font-size: 12px; color: var(--text-secondary); }
/* 每个派生状态用不同颜色标识 */
.closure-cell--unplanned { border-left-color: var(--text-secondary); }
.closure-cell--unplanned .closure-cell__count { color: var(--text-secondary); }
.closure-cell--planned { border-left-color: var(--accent); }
.closure-cell--planned .closure-cell__count { color: var(--accent); }
.closure-cell--in_progress { border-left-color: var(--warning); }
.closure-cell--in_progress .closure-cell__count { color: var(--warning); }
.closure-cell--partial { border-left-color: color-mix(in srgb, var(--warning) 55%, var(--success) 45%); }
.closure-cell--partial .closure-cell__count { color: color-mix(in srgb, var(--warning) 55%, var(--success) 45%); }
.closure-cell--pending_test { border-left-color: color-mix(in srgb, var(--accent) 45%, var(--success) 55%); }
.closure-cell--pending_test .closure-cell__count { color: color-mix(in srgb, var(--accent) 45%, var(--success) 55%); }
.closure-cell--test_failed { border-left-color: var(--danger); }
.closure-cell--test_failed .closure-cell__count { color: var(--danger); }
.closure-cell--implemented { border-left-color: var(--success); }
.closure-cell--implemented .closure-cell__count { color: var(--success); }
.closure-cell--archived { border-left-color: color-mix(in srgb, var(--text-secondary) 40%, var(--text-tertiary) 60%); }
.closure-cell--archived .closure-cell__count { color: color-mix(in srgb, var(--text-secondary) 40%, var(--text-tertiary) 60%); }
.card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
.req-card { transition: box-shadow 0.15s; }
.req-card:hover { box-shadow: var(--shadow-md); }
.req-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.req-card__title-row { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.req-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.req-card__title { font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.req-card__lead { display: flex; align-items: center; gap: 2px; flex: none; }
.req-card__id { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.req-card__meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--text-tertiary); margin-bottom: 8px; }
.req-card__meta span { display: flex; align-items: center; gap: 4px; }
.req-card__meta-link { cursor: pointer; text-decoration: underline dotted; text-underline-offset: 3px; }
.req-card__meta-link:hover { color: var(--el-color-primary); text-decoration: underline; }
.req-card__footer { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
.req-card__time { font-size: 12px; color: var(--text-tertiary); }
.req-card__actions { display: flex; gap: 4px; }
.pending-test-hint {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 14px; margin-bottom: 12px;
  background: color-mix(in srgb, var(--warning) 8%, var(--bg-card));
  border: 1px solid color-mix(in srgb, var(--warning) 30%, var(--border));
  border-radius: var(--radius);
  font-size: 13px; color: var(--text-primary);
}
.pending-test-hint .el-icon { color: var(--warning); flex: none; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
.gap-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: -2px 0 12px; }
.gap-strip__label { font-size: 12px; color: var(--text-secondary); margin-right: 2px; }
.gap-chip {
  font-size: 12px; padding: 2px 8px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--border); background: var(--bg-card, #fff); color: var(--text-secondary);
}
.gap-chip b { margin-left: 4px; color: var(--el-color-danger); }
.gap-chip.zero b { color: var(--text-tertiary); font-weight: 500; }
.gap-chip:hover { border-color: var(--el-color-danger); }
.gap-chip.active { border-color: var(--el-color-danger); color: var(--el-color-danger); background: var(--el-color-danger-light-9, #fef0f0); }
.batch-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 8px 12px; margin-bottom: 10px;
  border: 1px solid var(--el-color-primary-light-7, #c6e2ff); background: var(--el-color-primary-light-9, #ecf5ff);
  border-radius: var(--radius);
}
.batch-bar__text { font-size: 13px; color: var(--text-primary); }
.req-card__check { margin-right: 4px; }
</style>
