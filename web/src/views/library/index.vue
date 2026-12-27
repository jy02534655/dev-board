<!-- index.vue — 资料库（文档库 / 验收清单；需求台账已独立为 /requirements） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('lib.title') }}</span>
        <div class="lib-header-actions">
          <el-button size="small" :loading="syncing" @click="onSyncLibrary">{{ $t('lib.syncNow') }}</el-button>
          <el-button size="small" type="primary" @click="openAdd">{{ $t('lib.addEntry', { name: $t('lib.tabs.' + tab) }) }}</el-button>
        </div>
      </div>
      <div class="lib-hint">{{ $t('lib.syncHint') }}</div>
      <div class="lib-hint">
        {{ $t('lib.requirementMoved') }}
        <router-link :to="{ name: 'requirements' }">{{ $t('nav.requirements') }}</router-link>
      </div>

      <el-tabs v-model="tab" class="lib-tabs" @tab-change="onTabChange">
        <!-- ── 文档库 ── -->
        <el-tab-pane :label="tabLabel('docs')" name="docs">
          <div class="filter-bar">
            <el-input
              v-model="docState.q"
              clearable
              class="filter-bar__search"
              :placeholder="$t('lib.filter.docSearch')"
              @keyup.enter="searchDocs"
              @clear="searchDocs"
            >
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select v-model="docState.category" clearable class="filter-bar__select" :placeholder="$t('lib.filter.allCategories')" @change="searchDocs">
              <el-option v-for="c in categories" :key="c.category" :label="`${c.category}（${c.count}）`" :value="c.category" />
            </el-select>
            <ListSort v-model:field="docState.sortBy" v-model:order="docState.sortOrder" :fields="docSortFields" @change="searchDocs" />
            <el-button type="primary" @click="searchDocs">{{ $t('common.search') }}</el-button>
            <el-button @click="resetDocs">{{ $t('common.reset') }}</el-button>
          </div>

          <div v-loading="docState.loading">
            <BrandEmpty v-if="!docState.list.length && !docState.loading" :text="$t('lib.title')" :hint="$t('lib.emptyDoc')" />
            <div v-else class="card-grid">
              <el-card
                v-for="d in docState.list"
                :key="d.id"
                shadow="hover"
                class="lib-card"
              >
                <div class="lib-card__header">
                  <span class="lib-card__id mono">{{ d.id }}</span>
                  <CopyActions :id="d.id" type="doc" />
                </div>
                <div class="lib-card__title-row">
                  <div class="lib-card__title" :title="d.title">{{ d.title }}</div>
                  <div class="lib-card__badges">
                    <el-tag size="small" type="primary" effect="plain">{{ d.category }}</el-tag>
                    <span class="lib-card__size">{{ formatSize(d.size) }}</span>
                  </div>
                </div>
                <div class="lib-card__path mono">{{ d.path }}</div>
                <div class="lib-card__footer">
                  <div class="lib-card__time">{{ timeText(d.created_at, d.mtime || d.updated_at) }}</div>
                  <div class="lib-card__actions card-actions-row">
                    <el-button size="small" link type="primary" @click.stop="openDoc(d)">{{ $t('lib.detail') }}</el-button>
                    <el-button size="small" link type="primary" @click.stop="openDocEdit(d)">{{ $t('common.edit') }}</el-button>
                    <el-button size="small" link type="danger" @click.stop="onDocRemove(d)">{{ $t('common.delete') }}</el-button>
                  </div>
                </div>
              </el-card>
            </div>
          </div>
          <div v-if="docState.total > 0" class="pager">
            <el-pagination
              v-model:current-page="docState.page"
              v-model:page-size="docState.limit"
              :total="docState.total"
              :page-sizes="[10, 20, 40, 60]"
              layout="total, sizes, prev, pager, next"
              background
              @current-change="loadDocs"
              @size-change="onDocSize"
            />
          </div>
        </el-tab-pane>

        <!-- ── 验收清单 ── -->
        <el-tab-pane :label="tabLabel('acceptance')" name="acceptance">
          <div class="filter-bar">
            <el-input
              v-model="accState.q"
              clearable
              class="filter-bar__search"
              :placeholder="$t('lib.filter.accSearch')"
              @keyup.enter="searchAcc"
              @clear="searchAcc"
            >
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select v-model="accState.series" clearable filterable class="filter-bar__select" :placeholder="$t('lib.filter.allSeries')" @change="searchAcc">
              <el-option v-for="s in series" :key="s.series" :label="`${s.series}（${s.count}）`" :value="s.series" />
            </el-select>
            <el-select v-model="accState.coverage" clearable class="filter-bar__select" :placeholder="$t('lib.filter.allCoverage')" @change="searchAcc">
              <el-option v-for="c in coverageKeys" :key="c" :label="$t('lib.coverage.' + c)" :value="c" />
            </el-select>
            <ListSort v-model:field="accState.sortBy" v-model:order="accState.sortOrder" :fields="accSortFields" @change="searchAcc" />
            <el-button type="primary" @click="searchAcc">{{ $t('common.search') }}</el-button>
            <el-button @click="resetAcc">{{ $t('common.reset') }}</el-button>
          </div>

          <div class="coverage-strip">
            <span v-for="c in coverageKeys" :key="c" class="coverage-chip" :class="{ active: accState.coverage === c }" @click="filterCoverage(c)">
              {{ $t('lib.coverage.' + c) }}<b>{{ accState.counts[c] || 0 }}</b>
            </span>
          </div>

          <div v-loading="accState.loading">
            <BrandEmpty v-if="!accState.list.length && !accState.loading" :text="$t('lib.tabs.acceptance')" :hint="$t('lib.emptyAcc')" />
            <div v-else class="card-grid">
              <el-card
                v-for="a in accState.list"
                :key="a.key"
                shadow="hover"
                class="lib-card lib-card--col"
              >
                <div class="lib-card__top">
                  <span class="lib-card__id mono">{{ a.id }}</span>
                  <CopyActions :id="a.id" type="doc" />
                </div>
                <div class="lib-card__title-row">
                  <div class="lib-card__must" :title="a.must || a.forbid">{{ a.must || a.forbid }}</div>
                  <div class="lib-card__badges">
                    <el-tag size="small" type="info" effect="plain">{{ a.series }}</el-tag>
                    <span class="lib-card__section">{{ a.section }}</span>
                    <el-tag size="small" :type="coverageType(a.coverage)" effect="dark">{{ $t('lib.coverage.' + a.coverage) }}</el-tag>
                    <el-tag v-if="a.test_file" size="small" type="success" effect="plain">{{ $t('lib.hasTest') }}</el-tag>
                  </div>
                </div>
                <div v-if="a.forbid && a.must" class="lib-card__sub">{{ $t('lib.forbid') }}：{{ a.forbid }}</div>
                <div class="lib-card__footer">
                  <div class="lib-card__time">{{ timeText(a.created_at, a.updated_at) }}</div>
                  <div class="lib-card__actions card-actions-row">
                    <el-button size="small" link type="primary" @click.stop="detailRef.show('acceptance', a)">{{ $t('lib.detail') }}</el-button>
                    <el-button size="small" link type="primary" @click.stop="editRef.show('acceptance', a)">{{ $t('common.edit') }}</el-button>
                    <el-button size="small" link type="danger" @click.stop="onAccRemove(a)">{{ $t('common.delete') }}</el-button>
                  </div>
                </div>
              </el-card>
            </div>
          </div>
          <div v-if="accState.total > 0" class="pager">
            <el-pagination
              v-model:current-page="accState.page"
              v-model:page-size="accState.limit"
              :total="accState.total"
              :page-sizes="[10, 20, 40, 60]"
              layout="total, sizes, prev, pager, next"
              background
              @current-change="loadAcc"
              @size-change="onAccSize"
            />
          </div>
        </el-tab-pane>

      </el-tabs>
    </div>

    <LibraryDetail ref="detailRef" @goPlan="goPlan" @goBug="goBug" @goRequirement="goRequirement" @openAcceptance="openAcceptanceKey" @editReq="onDetailEditReq" @refresh="loadReq" />
    <LibraryEdit ref="editRef" @submitSuccess="onEditSuccess" />
  </div>
</template>

<script setup>
import { ref, reactive, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Search } from '@element-plus/icons-vue';
import { useProjectStore } from '@/composition/projectStore';
import { syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import {
  getDocList, getDoc, getDocCategories,
  getAcceptanceList, getAcceptance, getAcceptanceSeries,
  getRequirementList, syncLibrary, createRequirement, checkRequirement, removeRequirement,
  removeDoc, removeAcceptance,
} from '@/api/library';
import { ElMessage, ElMessageBox } from 'element-plus';
import LibraryDetail from './detail.vue';
import LibraryEdit from './edit.vue';import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyActions from '@/components/CopyActions.vue';
import ListSort from '@/components/ListSort.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const { currentProjectId } = useProjectStore();

const tabs = ['docs', 'acceptance'];
const tab = ref(tabs.includes(route.query.tab) ? route.query.tab : 'docs');
const kinds = ['requirement', 'pending', 'decision', 'anomaly'];

const categories = ref([]);
const series = ref([]);

const docState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', category: '', sortBy: 'updated_at', sortOrder: 'desc' });
const accState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', series: '', coverage: '', counts: {}, sortBy: 'updated_at', sortOrder: 'desc' });
const docSortFields = ['updated_at', 'created_at', 'title', 'category', 'path', 'size', 'id'];
const accSortFields = ['updated_at', 'created_at', 'id', 'series', 'section', 'status', 'test_status', 'coverage'];
const coverageKeys = ['covered', 'in_progress', 'failed', 'unlinked'];
const coverageType = (c) => ({ covered: 'success', in_progress: 'warning', failed: 'danger', unlinked: 'info' }[c] || 'info');
const reqState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', kind: '' });

// 从 URL 恢复当前 tab 的筛选（刷新 / 分享链接后不丢）；放在 currentProjectId 的 immediate watch 之前，避免首屏重复加载
const restoreQueryFilters = () => {
  const st = { docs: docState, acceptance: accState }[tab.value] || docState;
  if (route.query.q !== undefined) st.q = String(route.query.q || '');
  if (tab.value === 'docs' && route.query.category !== undefined) st.category = String(route.query.category || '');
  if (tab.value === 'acceptance') {
    if (route.query.series !== undefined) st.series = String(route.query.series || '');
    if (route.query.coverage !== undefined) st.coverage = String(route.query.coverage || '');
  }
  if (route.query.sortBy !== undefined) st.sortBy = String(route.query.sortBy || 'updated_at') || 'updated_at';
  if (route.query.sortOrder !== undefined) st.sortOrder = String(route.query.sortOrder) === 'asc' ? 'asc' : 'desc';
};
restoreQueryFilters();

// 把当前 tab 的筛选写回地址栏（router.replace，不产生历史记录；goPlan/goBug 等跳转参数由对应页面自己管理）
const queryDefaults = { tab: 'docs', q: '', category: '', series: '', coverage: '', sortBy: 'updated_at', sortOrder: 'desc' };
const syncQuery = () => {
  const st = { docs: docState, acceptance: accState }[tab.value] || docState;
  syncFiltersToQuery(router, route, {
    tab: tab.value,
    q: st.q,
    category: tab.value === 'docs' ? st.category : '',
    series: tab.value === 'acceptance' ? st.series : '',
    coverage: tab.value === 'acceptance' ? st.coverage : '',
    sortBy: st.sortBy,
    sortOrder: st.sortOrder,
  }, queryDefaults);
};

const detailRef = ref(null);
const editRef = ref(null);const syncing = ref(false);

const tabLabel = (name) => {
  const base = t(`lib.tabs.${name}`);
  const total = { docs: docState.total, acceptance: accState.total }[name];
  return total === null ? base : `${base}（${total}）`;
};

const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const timeText = (created, updated) => `${t('lib.time.created')} ${formatDateTime(created) || '—'} · ${t('lib.time.updated')} ${formatDateTime(updated) || '—'}`;

const formatSize = (size) => {
  const kb = (size || 0) / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)}MB` : `${kb.toFixed(1)}KB`;
};

const loadDocs = async () => {
  if (!currentProjectId.value) return;
  docState.loading = true;
  try {
    const res = await getDocList({
      project_id: currentProjectId.value,
      q: docState.q.trim() || undefined,
      category: docState.category || undefined,
      sort_by: docState.sortBy || undefined,
      sort_order: docState.sortOrder || undefined,
      page: docState.page,
      limit: docState.limit,
    });
    docState.list = res?.data || [];
    docState.total = res?.total ?? 0;
  } finally { docState.loading = false; }
};
const loadDocMeta = async () => {
  if (!currentProjectId.value) return;
  try { categories.value = (await getDocCategories(currentProjectId.value)) || []; } catch { categories.value = []; }
};
const searchDocs = () => { docState.page = 1; loadDocs(); syncQuery(); };
const resetDocs = () => { docState.q = ''; docState.category = ''; docState.sortBy = 'updated_at'; docState.sortOrder = 'desc'; searchDocs(); };
const onDocSize = (size) => { docState.limit = size; docState.page = 1; loadDocs(); };

const loadAcc = async () => {
  if (!currentProjectId.value) return;
  accState.loading = true;
  try {
    const res = await getAcceptanceList({
      project_id: currentProjectId.value,
      q: accState.q.trim() || undefined,
      series: accState.series || undefined,
      coverage: accState.coverage || undefined,
      sort_by: accState.sortBy || undefined,
      sort_order: accState.sortOrder || undefined,
      page: accState.page,
      limit: accState.limit,
    });
    accState.list = res?.data || [];
    accState.total = res?.total ?? 0;
    accState.counts = res?.coverage_counts || {};
  } finally { accState.loading = false; }
};
const loadAccMeta = async () => {
  if (!currentProjectId.value) return;
  try { series.value = (await getAcceptanceSeries(currentProjectId.value)) || []; } catch { series.value = []; }
};
const searchAcc = () => { accState.page = 1; loadAcc(); syncQuery(); };
const resetAcc = () => { accState.q = ''; accState.series = ''; accState.coverage = ''; accState.sortBy = 'updated_at'; accState.sortOrder = 'desc'; searchAcc(); };
const filterCoverage = (c) => { accState.coverage = accState.coverage === c ? '' : c; searchAcc(); };
const onAccSize = (size) => { accState.limit = size; accState.page = 1; loadAcc(); };

const loadReq = async () => {
  if (!currentProjectId.value) return;
  reqState.loading = true;
  try {
    const res = await getRequirementList({
      project_id: currentProjectId.value,
      q: reqState.q.trim() || undefined,
      kind: reqState.kind || undefined,
      page: reqState.page,
      limit: reqState.limit,
    });
    reqState.list = res?.data || [];
    reqState.total = res?.total ?? 0;
  } finally { reqState.loading = false; }
};
const searchReq = () => { reqState.page = 1; loadReq(); };
const resetReq = () => { reqState.q = ''; reqState.kind = ''; searchReq(); };
const onReqSize = (size) => { reqState.limit = size; reqState.page = 1; loadReq(); };

const loaders = { docs: loadDocs, acceptance: loadAcc };

// 浮动刷新按钮（App.vue）：重查当前 tab 数据 + 两个 tab 的元信息
registerPageRefresher(async () => {
  await Promise.all([loaders[tab.value]?.(), loadDocMeta(), loadAccMeta()]);
});

const onTabChange = (name) => { syncQuery(); loaders[name]?.(); };

const statusTagType = (r) => {
  if (r.kind === 'pending') return r.title.includes('已定') || (r.impl_status || '').includes('已定') ? 'success' : 'warning';
  return r.status.startsWith('有效') ? 'success' : 'info';
};

const openDoc = async (row) => {
  const full = await getDoc(row.id, currentProjectId.value);
  detailRef.value?.show('doc', full || row);
};

const openDocEdit = async (row) => {
  const full = await getDoc(row.id, currentProjectId.value);
  editRef.value?.show('doc', full || row);
};

const openAdd = () => { editRef.value?.show(tab.value, null); };

// 需求详情里的「编辑」：打开编辑弹窗（修改数据 / 调整状态）
const onDetailEditReq = (req) => {
  detailRef.value?.hideDialog();
  editRef.value?.show('requirement', req);
};

const onReqCheck = async (r) => {
  await checkRequirement(r.key, currentProjectId.value);
  ElMessage.success(t('lib.reqVerifiedDone'));
  loadReq();
};
const onReqRemove = (r) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + r.title + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeRequirement(r.key, currentProjectId.value);
      ElMessage.success(t('message.deleteSuccess'));
      loadReq();
    }).catch(() => {});
};

const onEditSuccess = () => {
  loaders[tab.value]?.();
  loadDocMeta();
  loadAccMeta();
};

// 删除文档：源 Markdown 移入项目 .dev-board/trash 回收目录（可恢复）
const onDocRemove = (d) => {
  ElMessageBox.confirm(t('lib.deleteDocConfirm', { title: d.title, path: d.path }), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeDoc(d.id, currentProjectId.value);
      ElMessage.success(t('message.deleteSuccess'));
      if (docState.list.length === 1 && docState.page > 1) docState.page -= 1;
      await loadDocs();
      loadDocMeta();
    }).catch(() => {});
};

// 删除验收条目：回写 docs/验收清单.md 并同步派生表
const onAccRemove = (a) => {
  ElMessageBox.confirm(t('lib.deleteAccConfirm', { id: a.id }), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeAcceptance(a.key, currentProjectId.value);
      ElMessage.success(t('message.deleteSuccess'));
      if (accState.list.length === 1 && accState.page > 1) accState.page -= 1;
      await loadAcc();
      loadAccMeta();
    }).catch(() => {});
};

const onSyncLibrary = async () => {
  if (!currentProjectId.value) return;
  syncing.value = true;
  try {
    const res = await syncLibrary(currentProjectId.value);
    const r = res?.results?.find((x) => x.project_id === currentProjectId.value);
    if (r?.success) {
      ElMessage.success(t('lib.syncDone', { docs: r.doc_count, acc: r.acceptance_count, req: r.requirement_count }));
    } else {
      ElMessage.error(t('lib.syncFailed'));
    }
    loaders[tab.value]?.();
    loadDocMeta();
    loadAccMeta();
  } finally { syncing.value = false; }
};

const openAcceptanceKey = async (key) => {
  const item = await getAcceptance(key, currentProjectId.value);
  if (item) detailRef.value?.show('acceptance', item);
};

const goPlan = (planId) => { detailRef.value?.hideDialog(); router.push({ name: 'plans', query: { focusPlan: planId } }); };
const goBug = (bugId) => { detailRef.value?.hideDialog(); router.push({ name: 'bugs', query: { q: bugId } }); };
const goRequirement = (reqId) => { detailRef.value?.hideDialog(); router.push({ name: 'requirements', query: { q: reqId } }); };

// 支持从其他页面带 ?tab=acceptance&q=A1 跳入（syncQuery 写回触发的变化不重复加载）
watch(() => route.query, (q) => {
  if (!q) return;
  if (q.tab && tabs.includes(q.tab)) {
    const st = { docs: docState, acceptance: accState }[q.tab];
    const changed = q.tab !== tab.value
      || (q.q !== undefined && String(q.q || '') !== String(st.q || ''))
      || (q.tab === 'docs' && q.category !== undefined && String(q.category || '') !== String(st.category || ''))
      || (q.tab === 'acceptance' && ((q.series !== undefined && String(q.series || '') !== String(st.series || ''))
        || (q.coverage !== undefined && String(q.coverage || '') !== String(st.coverage || ''))))
      || (q.sortBy !== undefined && String(q.sortBy || 'updated_at') !== String(st.sortBy || 'updated_at'))
      || (q.sortOrder !== undefined && (String(q.sortOrder) === 'asc' ? 'asc' : 'desc') !== String(st.sortOrder || 'desc'));
    tab.value = q.tab;
    if (q.q !== undefined) st.q = String(q.q || '');
    if (q.tab === 'docs' && q.category !== undefined) st.category = String(q.category || '');
    if (q.tab === 'acceptance') {
      if (q.series !== undefined) st.series = String(q.series || '');
      if (q.coverage !== undefined) st.coverage = String(q.coverage || '');
    }
    if (q.sortBy !== undefined) st.sortBy = String(q.sortBy || 'updated_at') || 'updated_at';
    if (q.sortOrder !== undefined) st.sortOrder = String(q.sortOrder) === 'asc' ? 'asc' : 'desc';
    if (changed) { st.page = 1; loaders[q.tab]?.(); }
  }
});

watch(currentProjectId, (pid) => {
  if (!pid) return;
  loadDocMeta();
  loadAccMeta();
  loaders[tab.value]?.();
}, { immediate: true });
</script>

<style scoped>
.lib-hint { font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
.lib-header-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.lib-card__footer { display: flex; flex-direction: column; align-items: stretch; gap: 6px; margin-top: 8px; }
.lib-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.lib-card__top { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.lib-card__title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.lib-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; flex: none; }
.lib-card__id { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.lib-card__size { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
.lib-card__time { font-size: 12px; color: var(--text-tertiary); }
.lib-card__actions { display: flex; gap: 4px; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
.coverage-strip { display: flex; flex-wrap: wrap; gap: 6px; margin: -4px 0 12px; }
.coverage-chip {
  font-size: 12px; padding: 2px 8px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--border); background: var(--bg-card, #fff); color: var(--text-secondary);
}
.coverage-chip b { margin-left: 4px; color: var(--text-primary); }
.coverage-chip:hover { border-color: var(--el-color-primary); }
.coverage-chip.active { border-color: var(--el-color-primary); color: var(--el-color-primary); background: var(--el-color-primary-light-9, #ecf5ff); }
.lib-list { display: flex; flex-direction: column; gap: 8px; }
.lib-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-card, #fff); cursor: pointer; transition: box-shadow 0.15s;
}
.lib-row:hover { box-shadow: var(--shadow-md); }
.lib-row--col { flex-direction: column; align-items: stretch; gap: 6px; }
.lib-row__main { min-width: 0; }
.lib-row__title-row { display: flex; align-items: flex-start; gap: 2px; margin-bottom: 4px; }
.lib-row__title { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lib-row__meta { font-size: 12px; color: var(--text-secondary); }
.lib-row__time { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
.lib-row__side { display: flex; align-items: center; gap: 8px; flex: none; }
.lib-row__size { font-size: 12px; color: var(--text-tertiary); }
.lib-row__top { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.lib-id { font-size: 13px; font-weight: 700; color: var(--accent); }
.lib-card__section { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.lib-card__title { font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.lib-card__title-row .lib-card__title { flex: 1; }
.lib-card__must { flex: 1; min-width: 0; font-size: 13px; color: var(--text-primary); line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.lib-card__sub { margin-top: 4px; font-size: 12px; color: var(--text-secondary); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.pager { display: flex; justify-content: flex-end; margin-top: 14px; }
</style>
