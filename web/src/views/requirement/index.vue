<!-- index.vue — 需求台账（卡片式 + 模糊搜索 / 类型 / 派生状态 / 闭环缺口） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('requirement.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
        <div class="section-actions">
          <el-button type="primary" @click="openAdd">
            <el-icon><Plus /></el-icon>{{ $t('requirement.addTitle') }}
          </el-button>
          <el-button @click="aiIntakeRef?.show()">
            <el-icon><MagicStick /></el-icon>{{ $t('requirement.aiIntake') }}
          </el-button>
        </div>
      </div>
      <div class="req-subtitle">{{ $t('requirement.subtitle') }}</div>

      <div class="closure-strip">
        <div
          v-for="s in derivedKeys"
          :key="s"
          class="closure-cell"
          :class="{ active: filters.derived === s }"
          @click="setDerived(s)"
        >
          <span class="closure-cell__count">{{ summaryCounts[s] || 0 }}</span>
          <span class="closure-cell__label">{{ $t('requirement.derived.' + s) }}</span>
        </div>
        <div class="closure-cell closure-cell--gap" :class="{ active: filters.gap === 'no_plan' }" @click="setGap('no_plan')">
          <span class="closure-cell__count">{{ gapCounts.no_plan || 0 }}</span>
          <span class="closure-cell__label">{{ $t('requirement.gap.no_plan') }}</span>
        </div>
        <div class="closure-cell closure-cell--gap" :class="{ active: filters.gap === 'no_test_record' }" @click="setGap('no_test_record')">
          <span class="closure-cell__count">{{ gapCounts.no_test_record || 0 }}</span>
          <span class="closure-cell__label">{{ $t('requirement.gap.no_test_record') }}</span>
        </div>
        <div class="closure-cell closure-cell--gap" :class="{ active: filters.gap === 'no_test_case' }" @click="setGap('no_test_case')">
          <span class="closure-cell__count">{{ gapCounts.no_test_case || 0 }}</span>
          <span class="closure-cell__label">{{ $t('requirement.gap.no_test_case') }}</span>
        </div>
      </div>

      <el-tabs v-if="filters.kind === 'requirement'" v-model="filters.derived" class="status-tabs" @tab-change="search">
        <el-tab-pane v-for="s in ['all', ...derivedKeys]" :key="s" :name="s" :label="`${$t('requirement.derived.' + s)}（${s === 'all' ? total : (summaryCounts[s] || 0)}）`" />
      </el-tabs>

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
        <el-checkbox v-model="filters.sortClosure" @change="search">{{ $t('requirement.sortClosure') }}</el-checkbox>
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <div v-loading="dataStore.isLoading">
        <BrandEmpty v-if="!dataStore.data.length && !dataStore.isLoading" :text="$t('requirement.title')" :hint="$t('requirement.emptyHint')" />
        <div v-else class="card-grid">
          <el-card
            v-for="r in dataStore.data"
            :key="r.key"
            shadow="hover"
            class="req-card"
          >
            <div class="req-card__header">
              <span class="req-card__id mono">{{ r.id }}</span>
              <div class="req-card__badges">
                <el-tag v-if="r.kind !== 'requirement'" size="small" type="info" effect="plain">{{ $t('requirement.kind.' + r.kind) }}</el-tag>
                <el-tag v-if="r.status" size="small" effect="plain">{{ r.status }}</el-tag>
                <el-tag
                  v-if="r.kind === 'requirement'"
                  size="small"
                  :type="derivedType(r.derived_status)"
                  effect="dark"
                >{{ $t('requirement.derived.' + r.derived_status) }}</el-tag>
                <span v-if="r.category" class="req-card__cat">{{ r.category }}</span>
              </div>
            </div>
            <div class="req-card__title" :title="r.title">{{ r.title }}</div>

            <div v-if="r.kind === 'requirement'" class="req-card__meta">
              <span><el-icon><Document /></el-icon>{{ $t('requirement.meta.plans') }} {{ r.plan_count }}</span>
              <span><el-icon><Document /></el-icon>{{ $t('requirement.meta.testCases') }} {{ r.test_case_total }}</span>
              <span><el-icon><VideoPlay /></el-icon>{{ $t('requirement.meta.testRuns') }} {{ r.test_passed_total }}/{{ r.test_run_total }}</span>
              <span><el-icon><CircleCheck /></el-icon>{{ $t('requirement.meta.acceptance') }} {{ r.acceptance_total }}</span>
              <el-tag v-for="g in r.gaps" :key="g" size="small" type="danger" effect="plain">{{ $t('requirement.gap.' + g) }}</el-tag>
            </div>
            <div v-else-if="r.impl_status" class="req-card__meta">{{ r.impl_status }}</div>

            <div class="req-card__footer">
              <div class="req-card__time">
                <span v-if="r.created_at">{{ $t('requirement.created') }} {{ formatDateTime(r.created_at) }}</span>
                <span v-if="r.updated_at && r.updated_at !== r.created_at"> · {{ $t('requirement.updated') }} {{ formatDateTime(r.updated_at) }}</span>
              </div>
              <div class="req-card__actions" @click.stop>
                <el-button size="small" link type="primary" @click="openDetail(r)">{{ $t('requirement.detail') }}</el-button>
                <el-button v-if="r.kind === 'requirement'" size="small" link type="primary" @click="createPlan(r)">{{ $t('requirement.createPlan') }}</el-button>
                <el-button size="small" link type="primary" @click="openEdit(r)">{{ $t('common.edit') }}</el-button>
                <el-button size="small" link type="danger" @click="onRemove(r)">{{ $t('common.delete') }}</el-button>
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
      @goPlan="goPlan"
      @goBug="goBug"
      @openAcceptance="openAcceptance"
      @edit="openEdit"
      @createPlan="createPlan"
    />
    <LibraryEdit ref="editRef" @submitSuccess="onEdited" />
    <AiIntake ref="aiIntakeRef" entity="requirement" :project-id="currentProjectId" @extracted="onAiExtracted" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Search, MagicStick, Document, VideoPlay, CircleCheck } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { getRequirementList, addRequirement, removeRequirement } from '@/api/requirement';
import { useProjectStore } from '@/composition/projectStore';
import RequirementDetail from './detail.vue';
import LibraryEdit from '@/views/library/edit.vue';
import AiIntake from '@/components/AiIntake.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const { currentProjectId } = useProjectStore();

const kinds = ['requirement', 'pending', 'decision', 'anomaly'];
const derivedKeys = ['unplanned', 'planned', 'in_progress', 'partial', 'pending_test', 'test_failed', 'implemented', 'archived'];
const gapKeys = ['no_plan', 'no_test_case', 'no_test_record', 'no_pass', 'no_acceptance', 'done_without_pass'];

const filters = reactive({ q: '', kind: 'requirement', derived: 'all', gap: '', sortClosure: true });
const summaryRows = ref([]);
const total = ref(0);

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
  }),
  pageSize: 24,
  pageSizes: [12, 24, 36, 48, 60, 96],
  pageSizeKey: 'requirements',
});

const summaryCounts = computed(() => {
  const out = {};
  for (const r of summaryRows.value) out[r.derived_status] = (out[r.derived_status] || 0) + 1;
  return out;
});
const gapCounts = computed(() => {
  const out = {};
  for (const r of summaryRows.value) for (const g of (r.gaps || [])) out[g] = (out[g] || 0) + 1;
  return out;
});

const loadSummary = async () => {
  if (!currentProjectId.value) { summaryRows.value = []; total.value = 0; return; }
  try {
    const res = await getRequirementList({ project_id: currentProjectId.value, kind: 'requirement' });
    summaryRows.value = res?.data || [];
    total.value = res?.total ?? summaryRows.value.length;
  } catch { summaryRows.value = []; total.value = 0; }
};

const search = () => {
  if (!currentProjectId.value) return;
  dataStore.loadByParams({ q: filters.q.trim() || undefined });
  loadSummary();
};

const onKindChange = () => {
  filters.derived = 'all';
  filters.gap = '';
  search();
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
  filters.sortClosure = true;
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
const editRef = ref(null);
const aiIntakeRef = ref(null);

const openDetail = (row) => detailRef.value?.show(row);
const openAdd = () => editRef.value?.show('requirement', null);
const openEdit = (row) => { detailRef.value?.hideDialog(); editRef.value?.show('requirement', row); };
const onEdited = () => { refreshAfterAction(); };

const refreshAfterAction = () => { dataStore.refresh({ state: 1 }); loadSummary(); };

const createPlan = (r) => {
  detailRef.value?.hideDialog();
  router.push({ name: 'plans', query: { requirement: r.id, new: '1' } });
};

const goPlan = (id) => router.push({ name: 'plans', query: { focusPlan: id } });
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

const onAiExtracted = async ({ data }) => {
  if (!data) return;
  await addRequirement({
    project_id: currentProjectId.value,
    id: data.id || undefined,
    kind: data.kind || 'requirement',
    title: data.title || '(未命名需求)',
    category: data.category || '',
    basis: data.basis || '',
    impl_status: data.impl_status || '',
    related: data.related || '',
  });
  ElMessage.success(t('message.saveSuccess'));
  search();
};

watch(currentProjectId, (pid) => {
  if (!pid) return;
  filters.kind = 'requirement';
  filters.derived = 'all';
  filters.gap = '';
  // 项目加载完成时补上路由里的 q（首屏 ?q= 可能早于项目就绪）
  if (route.query.q !== undefined) filters.q = String(route.query.q || '');
  search();
}, { immediate: true });

// 从计划详情跳转过来：按 ?q=需求编号 过滤
const applyQuery = () => {
  if (route.query.q === undefined) return;
  filters.q = String(route.query.q || '');
  search();
};
watch(() => route.query.q, applyQuery);
onMounted(applyQuery);
</script>

<style scoped>
.req-subtitle { font-size: 12px; color: var(--text-secondary); margin: -2px 0 10px; }
.closure-strip { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.closure-cell {
  min-width: 96px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-card, #fff); cursor: pointer; display: flex; flex-direction: column; gap: 2px;
}
.closure-cell:hover { box-shadow: var(--shadow-md); }
.closure-cell.active { border-color: var(--el-color-primary); }
.closure-cell__count { font-size: 18px; font-weight: 700; color: var(--text-primary); }
.closure-cell__label { font-size: 12px; color: var(--text-secondary); }
.closure-cell--gap .closure-cell__count { color: var(--el-color-danger); }
.card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
.req-card { transition: box-shadow 0.15s; }
.req-card:hover { box-shadow: var(--shadow-md); }
.req-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.req-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.req-card__id { font-size: 12px; color: var(--text-secondary); }
.req-card__cat { font-size: 12px; color: var(--text-tertiary); }
.req-card__title { font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.req-card__meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--text-tertiary); margin-bottom: 8px; }
.req-card__meta span { display: flex; align-items: center; gap: 4px; }
.req-card__footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.req-card__time { font-size: 11px; color: var(--text-tertiary); }
.req-card__actions { display: flex; gap: 4px; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
.status-tabs { margin-bottom: 2px; }
.status-tabs :deep(.el-tabs__item) { font-size: 13px; padding: 0 16px; }
</style>
