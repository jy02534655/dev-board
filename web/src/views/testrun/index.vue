<!-- index.vue — 测试记录 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('testrun.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button size="small" @click="dataStore.refresh({ state: 1 })">
          <el-icon><Refresh /></el-icon>{{ $t('common.refresh') }}
        </el-button>
        <el-button size="small" type="danger" :loading="clearing" @click="onClear">
          {{ $t('testrun.clearData') }}
        </el-button>
      </div>

      <div class="filter-bar">
        <el-select v-model="filters.status" clearable class="filter-bar__select" :placeholder="$t('testrun.filter.allStatuses')" @change="search">
          <el-option v-for="s in statuses" :key="s" :label="$t('testrun.status.' + s)" :value="s" />
        </el-select>
        <el-select v-model="filters.kind" clearable class="filter-bar__select" :placeholder="$t('testrun.filter.allKinds')" @change="search">
          <el-option :label="$t('testrun.kindScript')" value="script" />
          <el-option :label="$t('testrun.kindManual')" value="manual" />
        </el-select>
        <ListSort v-model:field="filters.sortBy" v-model:order="filters.sortOrder" :fields="sortFields" @change="search" />
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <el-card shadow="never" class="table-panel">
        <el-table :data="dataStore.data" v-loading="dataStore.isLoading" stripe @row-click="openDrawer">
          <el-table-column :label="$t('testrun.script')" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">
              <el-tag v-if="row.kind === 'manual'" size="small" type="info" effect="plain">{{ $t('testrun.kindManual') }}</el-tag>
              <template v-else>
                <span>{{ row.script_name || row.script_id }}</span>
                <span v-if="row.script_name" class="sub-id mono">{{ row.script_id }}</span>
              </template>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.bug')" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.bug_id" class="link-text" :title="row.bug_id" @click.stop="goBug(row.bug_id)">{{ row.bug_title || row.bug_id }}</span>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.plan')" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.plan_id" class="link-text" :title="row.plan_id" @click.stop="goPlan(row.plan_id)">
                {{ row.plan_title || row.plan_id }}
              </span>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.requirement')" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">
              <template v-if="(row.requirement_ids || []).length">
                <span
                  v-for="rid in row.requirement_ids"
                  :key="rid"
                  class="link-text link-text--req"
                  @click.stop="goRequirement(rid)"
                >{{ rid }}</span>
              </template>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.statusLabel')" width="100">
            <template #default="{ row }">
              <el-tag size="small" :type="runStatusType(row.status)" effect="plain">{{ $t('testrun.status.' + row.status) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.exitCode')" width="90">
            <template #default="{ row }">
              <span :class="{ 'status-closed': row.exit_code === 0, 'status-open': row.exit_code !== 0 && row.exit_code != null }">{{ row.exit_code ?? '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.duration')" width="90">
            <template #default="{ row }">
              <span v-if="row.duration_ms">{{ (row.duration_ms / 1000).toFixed(1) }}s</span>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.started')" width="160">
            <template #default="{ row }">{{ formatTime(row.started_at) }}</template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="100" fixed="right">
            <template #default="{ row }">
              <el-button size="small" link type="primary" @click.stop="openDrawer(row)">{{ $t('testrun.output') }}</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="pager">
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
      </el-card>
    </div>

    <ExecutionDrawer :run-id="activeRunId" :project-id="currentProjectId" @closed="onDrawerClosed" />
  </div>
</template>

<script setup>
import { ref, reactive, watch, onMounted, onDeactivated } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import { getTestRunList, clearTestRuns } from '@/api/testrun';
import { useProjectStore } from '@/composition/projectStore';
import ExecutionDrawer from '@/components/execution/Drawer.vue';
import ListSort from '@/components/ListSort.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();
const route = useRoute();
const router = useRouter();

const statuses = ['running', 'queued', 'retrying', 'passed', 'failed', 'skipped', 'error'];
// 筛选条件与 URL query 双向同步：刷新 / 分享链接后筛选状态不丢
const queryDefaults = { status: '', kind: '', sortBy: 'started_at', sortOrder: 'desc' };
const qf = filtersFromQuery(route, queryDefaults);
const sortFields = ['started_at', 'finished_at', 'duration_ms', 'status', 'kind', 'id'];
const filters = reactive({
  status: qf.status,
  kind: qf.kind,
  sortBy: qf.sortBy || 'started_at',
  sortOrder: qf.sortOrder === 'asc' ? 'asc' : 'desc',
});

// 把当前筛选写回地址栏（router.replace，不产生历史记录；run 等跳转参数原样保留）
const syncQuery = () => syncFiltersToQuery(router, route, filters, queryDefaults);

const dataStore = compositionTableData({
  requestFun: getTestRunList,
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
});

const search = () => {
  if (!currentProjectId.value) return;
  syncQuery();
  return dataStore.loadByParams({
    status: filters.status || undefined,
    kind: filters.kind || undefined,
    sort_by: filters.sortBy || undefined,
    sort_order: filters.sortOrder || undefined,
  });
};
const resetFilters = () => { filters.status = ''; filters.kind = ''; filters.sortBy = 'started_at'; filters.sortOrder = 'desc'; search(); };

// 浮动刷新按钮（App.vue）：重查当前记录列表
registerPageRefresher(search);

watch(currentProjectId, (id) => {
  if (!id) return;
  search();
}, { immediate: true });

// 有运行中的记录时轮询刷新（本机使用，3 秒一次；离开页面/无运行中记录时自动停止）
let pollTimer = null;
const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
const ensurePoll = () => {
  const hasRunning = dataStore.data.some((r) => ['running', 'queued', 'retrying'].includes(r.status));
  if (hasRunning && !pollTimer) {
    pollTimer = setInterval(() => dataStore.refresh({ state: 1 }), 3000);
  } else if (!hasRunning) {
    stopPoll();
  }
};
watch(() => dataStore.data, ensurePoll, { deep: false });
onMounted(() => { stopPoll(); ensurePoll(); });

// 执行抽屉：行点击或深链 /test-runs?run=<id> 打开
const activeRunId = ref('');
const openDrawer = (row) => { activeRunId.value = row.id; };
const onDrawerClosed = () => { activeRunId.value = ''; };
// 页面被 keep-alive 缓存：离开时关掉挂在 body 上的执行抽屉
onDeactivated(() => { activeRunId.value = ''; });

// 关联 Bug / 计划 / 需求都可在列表里直接跳到对应页面定位
const goBug = (id) => router.push({ name: 'bugs', query: { q: id } });
const goPlan = (id) => router.push({ name: 'plans', query: { focusPlan: id } });
const goRequirement = (id) => router.push({ name: 'requirements', query: { q: id } });

// 本页被 keep-alive 缓存，onMounted 只执行一次；深链 ?run= 必须监听 query 才能每次都打开
watch(() => route.query.run, (run) => {
  if (run) activeRunId.value = String(run);
}, { immediate: true });

const runStatusType = (s) => ({
  running: 'warning', queued: 'info', retrying: 'warning', passed: 'success', failed: 'danger', skipped: 'info', error: 'danger',
}[s] || 'info');

// 一键清空数据：二次确认后调 POST /api/test-runs/clear，成功后重查列表
const clearing = ref(false);
const onClear = async () => {
  if (!currentProjectId.value) return;
  try {
    await ElMessageBox.confirm(t('testrun.clearDataConfirm'), t('common.confirm'), { type: 'warning' });
  } catch { return; }
  clearing.value = true;
  try {
    const r = await clearTestRuns(currentProjectId.value);
    ElMessage.success(t('message.clearSuccess', { n: r?.deleted ?? 0 }));
    await dataStore.refresh({ state: 1 });
  } catch { /* 错误已由 request 层提示 */ } finally {
    clearing.value = false;
  }
};
const formatTime = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
};
</script>

<style scoped>
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__select { width: 170px; }
.sub-id { font-size: 11px; color: var(--text-tertiary); margin-left: 6px; }
.muted { color: var(--text-tertiary); }
.link-text { color: var(--el-color-primary); cursor: pointer; }
.link-text:hover { text-decoration: underline; }
.link-text--req { margin-right: 6px; }
.status-closed { color: var(--el-color-success); }
.status-open { color: var(--el-color-danger); }
:deep(.el-table__row) { cursor: pointer; }
</style>
