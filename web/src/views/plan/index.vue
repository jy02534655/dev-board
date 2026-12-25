<!-- index.vue — 计划管理（卡片式 + 模糊搜索 / 分类 / 状态 / 优先级筛选） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('plan.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="dialogCtrl.showAddDialog(null)">
          <el-icon><Plus /></el-icon>{{ $t('common.add') }}
        </el-button>
        <el-button @click="aiIntakeRef?.show()">
          <el-icon><MagicStick /></el-icon>{{ $t('ai.intake') }}
        </el-button>
      </div>

      <el-tabs v-model="activeTab" class="status-tabs" @tab-change="onTabChange">
        <el-tab-pane v-for="s in tabNames" :key="s" :name="s" :label="tabLabel(s)" />
      </el-tabs>

      <div class="filter-bar">
        <el-input
          v-model="filters.q"
          clearable
          class="filter-bar__search"
          :placeholder="$t('plan.filter.searchPlaceholder')"
          @keyup.enter="search"
          @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="filters.category" clearable class="filter-bar__select" :placeholder="$t('plan.filter.allCategories')" @change="search">
          <el-option v-for="c in categories" :key="c" :label="c" :value="c" />
        </el-select>
        <el-select v-model="filters.priority" clearable class="filter-bar__select filter-bar__select--sm" :placeholder="$t('plan.filter.allPriorities')" @change="search">
          <el-option v-for="p in priorities" :key="p" :label="p" :value="p" />
        </el-select>
        <el-select v-model="filters.gap" clearable class="filter-bar__select filter-bar__select--sm" :placeholder="$t('plan.filter.allGaps')" @change="search">
          <el-option v-for="g in gapOptions" :key="g" :label="$t('plan.gap.' + g)" :value="g" />
        </el-select>
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <div v-loading="dataStore.isLoading">
        <BrandEmpty v-if="dataStore.data.length === 0 && !dataStore.isLoading" :text="$t('plan.title')" :hint="$t('plan.card.noSummary')" />

        <div v-else class="card-grid">
          <el-card
            v-for="row in dataStore.data"
            :key="row.id"
            shadow="hover"
            class="plan-card"
            :class="{ 'plan-card--highlight': highlightId && row.id === highlightId }"
          >
            <div class="plan-card__header">
              <span class="plan-card__id mono">{{ row.id }}</span>
              <CopyActions :id="row.id" type="plan" />
            </div>
            <div class="plan-card__title-row">
              <span class="plan-card__title" :title="row.title">{{ row.title }}</span>
              <div class="plan-card__badges">
                <el-tag v-if="row.priority" size="small" :type="priorityType(row.priority)" effect="dark">{{ row.priority }}</el-tag>
                <el-tag size="small" :type="planStatusType(row.status)" effect="plain">{{ $t('plan.status.' + row.status) }}</el-tag>
                <el-tag v-if="row.category" size="small" type="info" effect="plain">{{ row.category }}</el-tag>
                <el-tag v-if="row.requirement_count" size="small" type="success" effect="plain">
                  {{ $t('plan.card.fromRequirement') }} {{ row.requirement_count }}
                </el-tag>
                <el-tag v-else size="small" type="danger" effect="plain">{{ $t('plan.card.noRequirement') }}</el-tag>
                <el-tag
                  v-if="transferredBugCount(row) > 0"
                  size="small"
                  type="warning"
                  effect="dark"
                  class="plan-card__transferred"
                >{{ $t('plan.card.fromBug') }}{{ transferredBugCount(row) > 1 ? 'ￗ' + transferredBugCount(row) : '' }}</el-tag>
              </div>
            </div>

            <div v-if="summaryOf(row)" class="plan-card__summary">{{ summaryOf(row) }}</div>

            <div v-if="(row.requirement_ids || []).length" class="plan-card__reqs">
              <span class="plan-card__reqs-label">{{ $t('plan.card.linkedRequirements') }}</span>
              <el-tag
                v-for="rid in row.requirement_ids"
                :key="rid"
                size="small"
                type="success"
                effect="plain"
                class="plan-card__req-tag"
                @click.stop="goRequirement(rid)"
              >{{ rid }}</el-tag>
            </div>

            <div class="plan-card__meta">
              <span v-if="checklistOf(row)">
                <el-icon><Document /></el-icon>{{ $t('plan.card.checklistCount') }} {{ checklistOf(row) }}
              </span>
              <span v-if="testCasesOf(row)">
                <el-icon><List /></el-icon>{{ $t('plan.card.testCasesCount') }} {{ testCasesOf(row) }}
              </span>
              <span v-if="configsOf(row)">
                <el-icon><Setting /></el-icon>{{ $t('plan.configTab') }} {{ configsOf(row) }}
              </span>
              <span v-if="docsOf(row)">
                <el-icon><Files /></el-icon>{{ $t('plan.docsTab') }} {{ docsOf(row) }}
              </span>
              <span v-if="linkedBugsOf(row)">
                <el-icon><Warning /></el-icon>{{ $t('plan.card.linkedBugs') }} {{ linkedBugsOf(row) }}
              </span>
              <span v-if="row.test_run_total">
                <el-icon><VideoPlay /></el-icon>{{ $t('plan.card.testRuns') }} {{ row.test_passed_total }}/{{ row.test_run_total }}
              </span>
              <span v-else class="plan-card__gap">{{ $t('plan.card.noTestRecord') }}</span>
            </div>

            <div class="plan-card__footer">
              <div class="plan-card__time">
                <span v-if="row.created_at">{{ $t('plan.created') }} {{ formatDateTime(row.created_at) }}</span>
                <span v-if="row.updated_at && row.updated_at !== row.created_at"> · {{ $t('plan.updated') }} {{ formatDateTime(row.updated_at) }}</span>
              </div>
              <el-tag v-if="(row.closure_gaps || []).includes('last_run_failed')" size="small" type="danger" effect="dark">
                {{ $t('plan.gap.last_run_failed') }}
              </el-tag>
              <div class="plan-card__actions card-actions-row" @click.stop>
                <el-button size="small" link type="primary" @click="openDetail(row)">{{ $t('plan.detail') }}</el-button>
                <el-button size="small" link type="primary" @click="dialogCtrl.showEditDialog(row)">{{ $t('common.edit') }}</el-button>
                <el-button size="small" link type="primary" @click="openAiAdjust(row)">
                  <el-icon><MagicStick /></el-icon>{{ $t('ai.adjust') }}
                </el-button>
                <el-button
                  v-if="row.status !== 'done' && row.status !== 'archived'"
                  size="small"
                  link
                  type="success"
                  @click="onMarkDone(row)"
                >{{ $t('plan.markDone') }}</el-button>
                <el-button size="small" link :type="row.status === 'archived' ? 'warning' : 'info'" @click="onArchivePlan(row)">
                  {{ row.status === 'archived' ? $t('plan.unarchive') : $t('plan.archive') }}
                </el-button>
                <el-button size="small" link type="danger" @click="onRemove(row)">{{ $t('common.delete') }}</el-button>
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

    <PlanEdit ref="dialogRef" @submitSuccess="onDataChanged" />
    <PlanDetail ref="detailRef" @closed="onDetailClosed" @edit="onEditFromDetail" @updated="onDataChanged" @deleted="onDeleted" />
    <AiIntake ref="aiIntakeRef" entity="plan" :project-id="currentProjectId" :apply-fn="applyAiPlan" />
    <AiUpdate ref="aiUpdateRef" entity="plan" :id="aiTarget?.id || ''" :project-id="aiTarget?.project_id || ''" @updated="onAiAdjusted" />
  </div>
</template>

<script setup>
import { ref, reactive, watch, onMounted, onDeactivated, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessageBox, ElMessage } from 'element-plus';
import { Plus, Search, MagicStick, Document, List, Warning, Setting, Files, VideoPlay } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import { getPlanList, getPlan, getPlanCategories, getPlanStatusCounts, removePlan, addPlan, editPlan, verifyPlan } from '@/api/plan';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import PlanEdit from './edit.vue';
import PlanDetail from './detail.vue';
import AiIntake from '@/components/AiIntake.vue';
import AiUpdate from '@/components/AiUpdate.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyActions from '@/components/CopyActions.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const dialogCtrl = compositionDialogContainer();
const { currentProjectId } = useProjectStore();

const statuses = ['planning', 'in_progress', 'done', 'archived'];
const tabNames = ['all', ...statuses];
const priorities = ['P0', 'P1', 'P2', 'P3'];
const gapOptions = ['no_requirement', 'no_test_case', 'no_test_record', 'no_pass'];

// 筛选条件与 URL query 双向同步：刷新 / 分享链接后筛选状态不丢
const queryDefaults = { q: '', category: '', priority: '', gap: '', status: 'all' };
const qf = filtersFromQuery(route, queryDefaults);

const categories = ref([]);
const activeTab = ref(tabNames.includes(qf.status) ? qf.status : 'all');
const statusCounts = reactive({ total: 0, counts: {} });
const filters = reactive({
  q: qf.q,
  category: qf.category,
  status: activeTab.value === 'all' ? '' : activeTab.value,
  priority: qf.priority,
  gap: qf.gap,
});

// 把当前筛选写回地址栏（router.replace，不产生历史记录；focusPlan 等跳转参数原样保留）
const syncQuery = () => {
  syncFiltersToQuery(router, route, {
    q: filters.q,
    category: filters.category,
    priority: filters.priority,
    gap: filters.gap,
    status: activeTab.value,
  }, queryDefaults);
};

// 每次加载自动带上当前项目 id（分页/刷新/查询都不会丢项目过滤）
const dataStore = compositionTableData({
  requestFun: getPlanList,
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
  // 卡片网格每行 2~4 张，每页条数取 12 的倍数避免最后一行空位
  pageSize: 24,
  pageSizes: [12, 24, 36, 48, 60, 96],
  pageSizeKey: 'plans',
});

const buildParams = () => ({
  q: filters.q ? filters.q.trim() : undefined,
  category: filters.category || undefined,
  status: filters.status || undefined,
  priority: filters.priority || undefined,
  gap: filters.gap || undefined,
});

const loadStatusCounts = async () => {
  if (!currentProjectId.value) return;
  try {
    const res = await getPlanStatusCounts({
      project_id: currentProjectId.value,
      q: filters.q.trim() || undefined,
      category: filters.category || undefined,
      priority: filters.priority || undefined,
    });
    statusCounts.total = res?.total ?? 0;
    statusCounts.counts = res?.counts || {};
  } catch { statusCounts.total = 0; statusCounts.counts = {}; }
};

const tabLabel = (name) => {
  const base = name === 'all' ? t('plan.filter.allStatuses') : t('plan.status.' + name);
  const count = name === 'all' ? statusCounts.total : (statusCounts.counts[name] || 0);
  return `${base}（${count}）`;
};

const onTabChange = (name) => {
  filters.status = name === 'all' ? '' : name;
  search();
};

const search = () => {
  if (!currentProjectId.value) return;
  syncQuery();
  return Promise.all([dataStore.loadByParams(buildParams()), loadStatusCounts()]);
};
const resetFilters = () => {
  filters.q = ''; filters.category = ''; filters.priority = ''; filters.gap = '';
  activeTab.value = 'all';
  filters.status = '';
  search();
};

// 浮动刷新按钮（App.vue）：重查列表 + 状态计数
registerPageRefresher(search);

const loadCategories = async (pid) => {
  if (!pid) { categories.value = []; return; }
  try { categories.value = await getPlanCategories(pid); } catch { categories.value = []; }
};

watch(currentProjectId, (id) => {
  if (!id) return;
  loadCategories(id);
  search();
}, { immediate: true });

// 从项目卡牌状态统计跳转过来：直接定位对应状态 tab（自己写入地址栏触发的变化不回查）
watch(() => route.query.status, (s) => {
  if (!s || String(s) === activeTab.value || !statuses.includes(String(s))) return;
  activeTab.value = String(s);
  filters.status = String(s);
  search();
});

const dialogRef = ref(null);
const detailRef = ref(null);
const aiIntakeRef = ref(null);
const highlightId = ref('');
const aiUpdateRef = ref(null);
const aiTarget = ref(null);

const openDetail = async (row) => {
  try {
    // 列表只返回精简 config，详情用完整数据
    const full = await getPlan(row.id, row.project_id);
    detailRef.value?.showDialogByData(0, full || row);
  } catch { /* 错误已由 request 层提示 */ }
};

// 关联需求直接展示编号，点击回到需求台账按编号定位
const goRequirement = (rid) => {
  if (!rid) return;
  router.push({ name: 'requirements', query: { q: rid } });
};

// 列表直接对单条计划做 AI 调整；概述/验收在 config 里，提交时按 config 结构合并
const openAiAdjust = async (row) => {
  aiTarget.value = row;
  await nextTick();
  aiUpdateRef.value?.show();
};
const onAiAdjusted = async ({ data }) => {
  if (!aiTarget.value) return;
  const { summary, acceptance, ...rest } = data || {};
  const config = {};
  if (summary !== undefined) config.summary = summary;
  if (acceptance !== undefined) config.acceptance = acceptance;
  await editPlan({
    ...rest,
    id: aiTarget.value.id,
    project_id: aiTarget.value.project_id,
    ...(Object.keys(config).length ? { config } : {}),
  });
  ElMessage.success(t('message.saveSuccess'));
  onDataChanged();
};

// 归档 / 取消归档：归档时记住原状态，取消归档时恢复，避免 done 计划被降级成 planning
const onArchivePlan = async (row) => {
  const archived = row.status === 'archived';
  try {
    if (archived) {
      const full = await getPlan(row.id, row.project_id);
      const from = full?.config?.archived_from || 'planning';
      await editPlan({ id: row.id, project_id: row.project_id, status: from, config: { archived_from: '' } });
    } else {
      await editPlan({
        id: row.id,
        project_id: row.project_id,
        status: 'archived',
        config: { archived_from: row.status || 'planning' },
      });
    }
    ElMessage.success(t('message.saveSuccess'));
    onDataChanged();
  } catch { /* 错误已由 request 层提示 */ }
};

// 标记完成：先写人工验证记录，再置 status=done（服务端完成门槛校验）；缺口多条时弹窗全列出
const onMarkDone = async (row) => {
  try {
    await verifyPlan(row.id, {
      project_id: row.project_id,
      result: 'passed',
      note: t('plan.markDoneNote'),
    });
  } catch (err) {
    const gaps = (err?.errors || []).map((e) => e.message).filter(Boolean);
    if (gaps.length) {
      ElMessageBox.alert(gaps.join('；'), t('plan.markDoneGaps'), { type: 'warning', confirmButtonText: t('common.confirm') });
    }
    return;
  }
  try {
    await editPlan({ id: row.id, project_id: row.project_id, status: 'done' });
    ElMessage.success(t('plan.markDonePassed'));
    onDataChanged();
  } catch (err) {
    const gaps = (err?.errors || []).map((e) => e.message).filter(Boolean);
    if (gaps.length > 1) {
      ElMessageBox.alert(gaps.join('；'), t('plan.markDoneGaps'), { type: 'warning', confirmButtonText: t('common.confirm') });
    }
    /* 单条缺口已由 request 层提示 */
  }
};

// AI 快速录入计划：AI 已从项目需求候选中选出 requirement_ids（缺失时前端已拦截），失败时弹窗保留草稿
const applyAiPlan = async (data) => {
  if (!Array.isArray(data.requirement_ids) || !data.requirement_ids.length) {
    ElMessage.warning(t('plan.fields.requirementsRequired'));
    throw { field: 'requirement_ids', errors: [{ field: 'requirement_ids', message: t('plan.fields.requirementsRequired') }] };
  }
  await addPlan({
    project_id: currentProjectId.value,
    title: data.title || '(未命名计划)',
    category: data.category || '',
    priority: data.priority || '',
    status: data.status || 'planning',
    requirement_ids: data.requirement_ids,
    config: {
      summary: data.summary || '',
      acceptance: data.acceptance || '',
    },
  });
  ElMessage.success(t('message.saveSuccess'));
  search();
};

// 从 Bug 详情/卡片跳转过来：定位并打开指定计划
const openPlanById = async (planId) => {
  try {
    const plan = await getPlan(planId, currentProjectId.value || undefined);
    if (plan) detailRef.value?.showDialogByData(0, plan);
  } catch { /* 错误已由 request 层提示 */ }
};

watch(() => route.query.focusPlan, (val) => {
  if (!val) { highlightId.value = ''; return; }
  highlightId.value = String(val);
  openPlanById(highlightId.value);
}, { immediate: true });

// 从需求页「制定计划」跳转过来：打开新增弹窗并预选该需求
onMounted(() => {
  const reqId = route.query.requirement;
  if (!reqId) return;
  dialogRef.value?.showAddWithRequirement(String(reqId));
  router.replace({ name: 'plans', query: {} });
});

// 关闭详情后清掉 focusPlan，便于再次从 Bug 跳到同一计划时仍能触发打开
const clearFocusQuery = () => {
  if (route.query.focusPlan) {
    router.replace({ name: 'plans', query: {} });
  }
};

const onDetailClosed = () => { highlightId.value = ''; };

// 页面被 keep-alive 缓存：离开时关掉全屏详情，避免再次进入时还停在旧弹窗
onDeactivated(() => { detailRef.value?.hideDialog(); });

const onDataChanged = () => {
  dataStore.refresh({ state: 1 });
  loadStatusCounts();
};

const onDeleted = () => {
  dataStore.refresh({ state: 2 });
  loadStatusCounts();
};

const onEditFromDetail = (row) => {
  detailRef.value?.hideDialog();
  dialogRef.value?.showEditDialog(row);
};

const onRemove = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + row.title + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removePlan(row.id, row.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      dataStore.refresh({ state: 2 });
    }).catch(() => {});
};

const planStatusType = (s) => ({
  planning: 'info', in_progress: 'warning', done: 'success', archived: 'info'
}[s] || 'info');

const priorityType = (p) => ({
  P0: 'danger', P1: 'warning', P2: 'primary', P3: 'info'
}[p] || 'info');

const configOf = (row) => {
  const c = row?.config;
  if (!c) return {};
  if (typeof c === 'object') return c;
  try { return JSON.parse(c); } catch { return {}; }
};

const cleanText = (s) => String(s || '').replace(/[#>*`]/g, '').replace(/\s+/g, ' ').trim();
const summaryOf = (row) => {
  const s = cleanText(configOf(row).summary);
  return s.length > 140 ? s.slice(0, 140) + '…' : s;
};
const checklistOf = (row) => row.checklist_count ?? (configOf(row).checklist?.length || 0);
const testCasesOf = (row) => row.test_case_count ?? (configOf(row).test_cases?.length || 0);
const configsOf = (row) => row.config_count ?? (configOf(row).configs?.tables?.length || 0);
const docsOf = (row) => row.doc_count ?? (Object.keys(configOf(row).docs || {}).length || 0);
const linkedBugsOf = (row) => configOf(row).linked_bugs?.length || 0;
const transferredBugCount = (row) => row.transferred_bug_count ?? 0;

const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
</script>

<style scoped>
.status-tabs { margin-bottom: 2px; }
.status-tabs :deep(.el-tabs__item) { font-size: 13px; padding: 0 16px; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
.plan-card { transition: box-shadow 0.15s, border-color 0.15s; }
.plan-card:hover { box-shadow: var(--shadow-md); }
.plan-card--highlight { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-light, rgba(64, 158, 255, 0.25)); }
.plan-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.plan-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.plan-card__transferred { cursor: default; }
.plan-card__id { flex: none; white-space: nowrap; font-size: 12px; color: var(--text-secondary); }
.plan-card__title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.plan-card__title { flex: 1; min-width: 0; font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.plan-card__summary { font-size: 13px; color: var(--text-secondary); line-height: 1.5; margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.plan-card__reqs { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.plan-card__reqs-label { font-size: 12px; color: var(--text-secondary); }
.plan-card__req-tag { cursor: pointer; }
.plan-card__meta { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--text-tertiary); margin-bottom: 8px; }
.plan-card__meta span { display: flex; align-items: center; gap: 4px; }
.plan-card__footer { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
.plan-card__time { font-size: 12px; color: var(--text-tertiary); }
.plan-card__actions { display: flex; gap: 4px; }
</style>
