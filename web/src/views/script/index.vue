<!-- index.vue — 测试脚本注册与关联（卡片式 + 模糊搜索 / 类型筛选） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('script.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="dialogCtrl.showAddDialog(null)">
          <el-icon><Plus /></el-icon>{{ $t('common.add') }}
        </el-button>
      </div>

      <el-tabs v-model="activeTab" class="type-tabs" @tab-change="onTabChange">
        <el-tab-pane v-for="tp in tabNames" :key="tp" :name="tp" :label="tabLabel(tp)" />
      </el-tabs>

      <div class="filter-bar">
        <el-input
          v-model="filters.q"
          clearable
          class="filter-bar__search"
          :placeholder="$t('script.filter.searchPlaceholder')"
          @keyup.enter="search"
          @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-input
          v-model="filters.regex"
          clearable
          class="filter-bar__regex"
          :placeholder="$t('script.filter.regexPlaceholder')"
          @keyup.enter="search"
          @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <ListSort v-model:field="filters.sortBy" v-model:order="filters.sortOrder" :fields="sortFields" @change="search" />
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <!-- MCP 高风险写操作人工确认队列 -->
      <el-card v-if="approvals.length" shadow="never" class="approval-card">
        <template #header>
          <div class="approval-card__head">
            <span>{{ $t('script.approvalTitle') }}</span>
            <el-button size="small" link @click="loadApprovals">{{ $t('common.refresh') }}</el-button>
          </div>
        </template>
        <div v-for="a in approvals" :key="a.id" class="approval-item">
          <div class="approval-item__main">
            <el-tag size="small" :type="a.action === 'delete' ? 'danger' : 'warning'" effect="plain">
              {{ a.action === 'delete' ? $t('script.approvalDelete') : a.action === 'run' ? $t('script.approvalRun') : $t('script.approvalUpdate') }}
            </el-tag>
            <span class="mono">{{ a.target_id }}</span>
            <span class="approval-item__reason">{{ a.reason }}</span>
            <el-tag v-if="a.status !== 'pending'" size="small" :type="a.status === 'approved' ? 'success' : 'info'" effect="plain">
              {{ a.status === 'approved' ? $t('script.approvalApproved') : $t('script.approvalRejected') }}
            </el-tag>
          </div>
          <div v-if="a.status === 'pending'" class="approval-item__actions">
            <el-button size="small" type="success" @click="onDecide(a, true)">{{ $t('script.approvalApprove') }}</el-button>
            <el-button size="small" type="danger" plain @click="onDecide(a, false)">{{ $t('script.approvalReject') }}</el-button>
          </div>
        </div>
      </el-card>

      <div v-loading="dataStore.isLoading">
        <BrandEmpty v-if="dataStore.data.length === 0 && !dataStore.isLoading" :text="$t('script.title')" :hint="$t('script.emptyHint')" />

        <div v-else class="card-grid">
          <el-card v-for="row in dataStore.data" :key="row.id" shadow="hover" class="script-card">
            <div class="script-card__header">
              <span class="script-card__id mono">{{ row.id }}</span>
              <CopyActions :id="row.id" type="script" />
            </div>
            <div class="script-card__title-row">
              <span class="script-card__title" :title="row.name">{{ row.name }}</span>
              <div class="script-card__tags">
                <el-tag v-for="tag in allTags(row)" :key="tag" size="small" :type="typeTag(tag)" effect="plain">{{ $t('script.type.' + tag) }}</el-tag>
              </div>
            </div>
            <div class="script-card__desc">
              <div class="script-card__desc-label">{{ $t('script.description') }}</div>
              <div class="script-card__desc-text">{{ row.description || $t('script.noDescription') }}</div>
            </div>
            <div class="script-card__command mono" :title="row.command">{{ row.command }}</div>
            <div class="script-card__meta">
              <span>{{ $t('script.timeout') }}: {{ row.timeout }}s</span>
              <span v-if="hasParams(row)" class="script-card__params mono" :title="paramsText(row)">{{ paramsText(row) }}</span>
              <span v-if="row.latest_run" class="script-card__latest">
                <el-tag size="small" :type="latestRunTag(row.latest_run.status)" effect="plain">{{ row.latest_run.status }}</el-tag>
                <span>{{ latestRunText(row.latest_run) }}</span>
              </span>
              <span v-else class="script-card__latest script-card__latest--none">{{ $t('script.latestRunNone') }}</span>
            </div>
            <div class="script-card__footer">
              <div class="script-card__actions card-actions-row" @click.stop>
                <el-button size="small" link type="success" @click="onRun(row)">
                  <el-icon><VideoPlay /></el-icon>{{ $t('script.run') }}
                </el-button>
                <el-button size="small" link type="primary" @click="openLink(row)">{{ $t('script.link') }}</el-button>
                <el-button size="small" link type="primary" @click="openQuickTags(row)">{{ $t('script.quickTag') }}</el-button>
                <el-button size="small" link type="primary" @click="dialogCtrl.showEditDialog(row)">{{ $t('common.edit') }}</el-button>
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

    <ScriptEdit ref="dialogRef" @submit-success="() => dataStore.refreshTable({ state: 0 })" />
    <ScriptLink ref="linkRef" @changed="() => dataStore.refresh({ state: 1 })" />
    <ScriptRun ref="runRef" @started="onRunStarted" />

    <el-dialog v-model="quickTagDialog" :title="$t('script.tags')" width="420px" :close-on-click-modal="false">
      <div class="quick-tag-list">
        <el-checkbox v-for="s in types" :key="s" :model-value="quickTagState.tags.includes(s)" @change="toggleQuickTag(s)">
          {{ $t('script.type.' + s) }}
        </el-checkbox>
      </div>
      <template #footer>
        <el-button @click="quickTagDialog = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="quickTagSaving" @click="saveQuickTags">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Search, VideoPlay } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import { getScriptList, removeScript, editScript } from '@/api/script';
import { getApprovals, decideApproval } from '@/api/approval';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import ScriptEdit from './edit.vue';
import ScriptLink from './link.vue';
import ScriptRun from './run.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyActions from '@/components/CopyActions.vue';
import ListSort from '@/components/ListSort.vue';

const { t } = useI18n({ useScope: 'global' });
const dialogCtrl = compositionDialogContainer();
const { currentProjectId } = useProjectStore();
const route = useRoute();
const router = useRouter();

const types = ['unit', 'e2e', 'human-sim', 'audit', 'resident', 'integration', 'other'];
const tabNames = ['all', ...types];
// 筛选条件与 URL query 双向同步：刷新 / 分享链接后筛选状态不丢
const queryDefaults = { q: '', type: '', regex: '', sortBy: 'created_at', sortOrder: 'desc' };
const qf = filtersFromQuery(route, queryDefaults);
const sortFields = ['created_at', 'updated_at', 'name', 'type', 'id'];
const filters = reactive({
  q: qf.q,
  regex: qf.regex,
  sortBy: qf.sortBy || 'created_at',
  sortOrder: qf.sortOrder === 'asc' ? 'asc' : 'desc',
});
const activeTab = ref(tabNames.includes(qf.type) ? (qf.type === '' ? 'all' : qf.type) : 'all');

// 把当前筛选写回地址栏（router.replace，不产生历史记录）
const syncQuery = () => syncFiltersToQuery(router, route, {
  q: filters.q,
  regex: filters.regex,
  type: activeTab.value === 'all' ? '' : activeTab.value,
  sortBy: filters.sortBy,
  sortOrder: filters.sortOrder,
}, queryDefaults);

const dataStore = compositionTableData({
  requestFun: getScriptList,
  delItemFun: (id) => removeScript(id, currentProjectId.value),
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
  // 卡片网格每行 2~4 张，每页条数取 12 的倍数避免最后一行空位
  pageSize: 24,
  pageSizes: [12, 24, 36, 48, 60, 96],
  pageSizeKey: 'scripts',
});

const buildParams = () => ({
  q: filters.q.trim() || undefined,
  type: activeTab.value === 'all' ? undefined : activeTab.value,
  regex: filters.regex.trim() || undefined,
  include_latest_run: true,
  sort_by: filters.sortBy || undefined,
  sort_order: filters.sortOrder || undefined,
});

const search = () => {
  if (!currentProjectId.value) return;
  syncQuery();
  return dataStore.loadByParams(buildParams());
};
const resetFilters = () => { filters.q = ''; filters.regex = ''; filters.sortBy = 'created_at'; filters.sortOrder = 'desc'; activeTab.value = 'all'; search(); };
const onTabChange = () => { search(); };
const tabLabel = (tp) => tp === 'all' ? t('script.filter.allTypes') : t('script.type.' + tp);

// 浮动刷新按钮（App.vue）：重查列表 + 待审操作
registerPageRefresher(async () => { await Promise.all([search(), loadApprovals()]); });

const dialogRef = ref(null);
const linkRef = ref(null);
const runRef = ref(null);
// MCP 高风险写操作人工确认队列（必须在 watch immediate 之前初始化）
const approvals = ref([]);

watch(currentProjectId, (id) => {
  if (!id) return;
  loadApprovals();
  search();
}, { immediate: true });

const openLink = (row) => { linkRef.value?.showDialogByData(0, row); };

const typeTag = (tp) => ({
  unit: 'primary', e2e: 'success', 'human-sim': 'warning', audit: 'info', resident: 'danger', integration: '', other: 'info',
}[tp] || 'info');

const allTags = (row) => {
  const tags = Array.isArray(row.tags) ? row.tags : [];
  return tags.includes(row.type) ? tags : [row.type, ...tags];
};

// 快速标签编辑
const quickTagState = reactive({ id: '', tags: [] });
const quickTagDialog = ref(false);
const quickTagSaving = ref(false);
const openQuickTags = (row) => {
  quickTagState.id = row.id;
  quickTagState.tags = Array.isArray(row.tags) ? [...row.tags] : [];
  quickTagDialog.value = true;
};
const toggleQuickTag = (tag) => {
  const idx = quickTagState.tags.indexOf(tag);
  if (idx >= 0) quickTagState.tags.splice(idx, 1);
  else quickTagState.tags.push(tag);
};
const saveQuickTags = async () => {
  quickTagSaving.value = true;
  try {
    await editScript({ id: quickTagState.id, project_id: currentProjectId.value, tags: quickTagState.tags });
    ElMessage.success(t('message.saveSuccess'));
    quickTagDialog.value = false;
    dataStore.refresh({ state: 1 });
  } catch { ElMessage.error(t('message.saveFail')); }
  finally { quickTagSaving.value = false; }
};

const hasParams = (row) => row.params && typeof row.params === 'object' && Object.keys(row.params).length > 0;
const paramsText = (row) => {
  try { return JSON.stringify(row.params || {}); } catch { return ''; }
};
const latestRunTag = (status) => ({
  passed: 'success', failed: 'danger', running: 'warning', queued: 'warning', skipped: 'info', error: 'danger', retrying: 'warning',
}[status] || 'info');
const latestRunText = (run) => {
  const dur = run.duration_ms != null ? ` · ${(run.duration_ms / 1000).toFixed(1)}s` : '';
  const at = run.started_at ? ` · ${run.started_at.slice(0, 16).replace('T', ' ')}` : '';
  return `${dur}${at}`;
};

const onRun = (row) => { runRef.value?.showDialogByData(0, row); };
const onRunStarted = (run) => {
  if (run?.status === 'queued') return ElMessage.info(t('script.runQueued', { pos: run.queue_position || '-' }));
  if (run?.status === 'skipped') return ElMessage.warning(t('script.runSkipped'));
  return ElMessage.success(t('script.runStarted'));
};

async function loadApprovals() {
  if (!currentProjectId.value) { approvals.value = []; return; }
  try { approvals.value = await getApprovals({ project_id: currentProjectId.value }) || []; } catch { approvals.value = []; }
}
const onDecide = async (a, approved) => {
  await decideApproval(a.id, approved, currentProjectId.value);
  ElMessage.success(t('message.saveSuccess'));
  loadApprovals();
};

const onRemove = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + row.name + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeScript(row.id, row.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      dataStore.refresh({ state: 2 });
    }).catch(() => {});
};
</script>

<style scoped>
.type-tabs :deep(.el-tabs__item) { font-size: 13px; padding: 0 16px; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 340px; }
.filter-bar__regex { width: 220px; }
.script-card { display: flex; flex-direction: column; }
.script-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.script-card__title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.script-card__id { flex: none; white-space: nowrap; font-size: 12px; color: var(--text-secondary); }
.script-card__title { font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.script-card__title-row .script-card__title { flex: 1; }
.script-card__tags { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; align-items: center; flex: none; }
.quick-tag-list { display: flex; flex-direction: column; gap: 12px; padding: 4px 0; }
.script-card__desc {
  background: var(--bg-secondary); border: 1px solid var(--border); border-left: 3px solid var(--el-color-primary);
  border-radius: 4px; padding: 8px 10px; margin-bottom: 10px;
}
.script-card__desc-label { font-size: 12px; font-weight: 600; color: var(--text-primary); margin-bottom: 4px; }
.script-card__desc-text { font-size: 12px; line-height: 1.65; color: var(--text-secondary); white-space: pre-line; word-break: break-word; }
.script-card__command {
  font-size: 12px; color: var(--text-secondary); background: var(--bg-secondary);
  border: 1px solid var(--border); border-radius: 4px; padding: 6px 8px; margin-bottom: 8px;
  word-break: break-all; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.script-card__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: var(--text-tertiary); margin-bottom: 10px; }
.script-card__params { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.script-card__latest { display: inline-flex; align-items: center; gap: 6px; }
.script-card__latest--none { color: var(--text-tertiary); }
.script-card__footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: auto; }
.script-card__actions { display: flex; gap: 4px; }
</style>
