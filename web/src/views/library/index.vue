<!-- index.vue — 资料库（文档库 / 验收清单 / 需求台账） -->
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
            <el-button type="primary" @click="searchDocs">{{ $t('common.search') }}</el-button>
            <el-button @click="resetDocs">{{ $t('common.reset') }}</el-button>
          </div>

          <div v-loading="docState.loading">
            <BrandEmpty v-if="!docState.list.length && !docState.loading" :text="$t('lib.title')" :hint="$t('lib.emptyDoc')" />
            <div v-else class="lib-list">
              <div v-for="d in docState.list" :key="d.id" class="lib-row" @click="openDoc(d)">
                <div class="lib-row__main">
                  <div class="lib-row__title-row">
                    <span class="lib-row__title">{{ d.title }}</span>
                    <CopyId :text="d.path" :label="$t('common.copyPath')" />
                  </div>
                  <div class="lib-row__meta mono">{{ d.path }}</div>
                  <div class="lib-row__time">{{ timeText(d.created_at, d.mtime || d.updated_at) }}</div>
                </div>
                <div class="lib-row__side">
                  <el-tag size="small" type="primary" effect="plain">{{ d.category }}</el-tag>
                  <span class="lib-row__size">{{ formatSize(d.size) }}</span>
                  <el-button size="small" link type="primary" @click.stop="openDocEdit(d)">{{ $t('common.edit') }}</el-button>
                </div>
              </div>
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
            <el-button type="primary" @click="searchAcc">{{ $t('common.search') }}</el-button>
            <el-button @click="resetAcc">{{ $t('common.reset') }}</el-button>
          </div>

          <div v-loading="accState.loading">
            <BrandEmpty v-if="!accState.list.length && !accState.loading" :text="$t('lib.tabs.acceptance')" :hint="$t('lib.emptyAcc')" />
            <div v-else class="lib-list">
              <div v-for="a in accState.list" :key="a.key" class="lib-row lib-row--col" @click="detailRef.show('acceptance', a)">
                <div class="lib-row__top">
                  <span class="lib-id mono">{{ a.id }}<CopyId :text="a.id" /></span>
                  <el-tag size="small" type="info" effect="plain">{{ a.series }}</el-tag>
                  <span class="lib-section">{{ a.section }}</span>
                  <el-tag v-if="a.test_file" size="small" type="success" effect="plain">{{ $t('lib.hasTest') }}</el-tag>
                </div>
                <div class="lib-must">{{ a.must || a.forbid }}</div>
                <div v-if="a.forbid && a.must" class="lib-sub">{{ $t('lib.forbid') }}：{{ a.forbid }}</div>
                <div class="lib-row__time">{{ timeText(a.created_at, a.updated_at) }}</div>
                <div class="lib-row__actions">
                  <el-button size="small" link type="primary" @click.stop="editRef.show('acceptance', a)">{{ $t('common.edit') }}</el-button>
                </div>
              </div>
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

        <!-- ── 需求台账 ── -->
        <el-tab-pane :label="tabLabel('requirement')" name="requirement">
          <div class="filter-bar">
            <el-input
              v-model="reqState.q"
              clearable
              class="filter-bar__search"
              :placeholder="$t('lib.filter.reqSearch')"
              @keyup.enter="searchReq"
              @clear="searchReq"
            >
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select v-model="reqState.kind" clearable class="filter-bar__select filter-bar__select--sm" :placeholder="$t('lib.filter.allKinds')" @change="searchReq">
              <el-option v-for="k in kinds" :key="k" :label="$t('lib.kind.' + k)" :value="k" />
            </el-select>
            <el-button type="primary" @click="searchReq">{{ $t('common.search') }}</el-button>
            <el-button @click="resetReq">{{ $t('common.reset') }}</el-button>
            <el-button @click="aiIntakeRef?.show()">
              <el-icon><MagicStick /></el-icon>{{ $t('ai.intake') }}
            </el-button>
          </div>

          <div v-loading="reqState.loading">
            <BrandEmpty v-if="!reqState.list.length && !reqState.loading" :text="$t('lib.tabs.requirement')" :hint="$t('lib.emptyReq')" />
            <div v-else class="lib-list">
              <div v-for="r in reqState.list" :key="r.key" class="lib-row lib-row--col" @click="detailRef.show('requirement', r)">
                <div class="lib-row__top">
                  <span class="lib-id mono">{{ r.id }}<CopyId :text="r.id" /></span>
                  <el-tag size="small" type="primary" effect="plain">{{ $t('lib.kind.' + r.kind) }}</el-tag>
                  <el-tag v-if="r.status" size="small" :type="statusTagType(r)" effect="plain">{{ r.status }}</el-tag>
                  <span class="lib-section">{{ r.category }}</span>
                </div>
                <div class="lib-must">{{ r.title }}</div>
                <div v-if="r.impl_status" class="lib-sub">{{ r.impl_status }}</div>
                <div class="lib-row__time">{{ timeText(r.created_at, r.updated_at) }}</div>
                <div class="lib-row__actions">
                  <el-button size="small" link type="primary" @click.stop="editRef.show('requirement', r)">{{ $t('common.edit') }}</el-button>
                  <el-tag
                    v-if="(r.status === '已完成' || r.status === '已归档' || r.archived) && r.verified_at"
                    size="small"
                    type="success"
                    effect="dark"
                  >{{ $t('lib.reqVerified') }}</el-tag>
                  <el-button
                    v-if="(r.status === '已完成' || r.status === '已归档' || r.archived) && !r.verified_at"
                    size="small"
                    link
                    type="success"
                    @click.stop="onReqCheck(r)"
                  >{{ $t('lib.reqCheckAction') }}</el-button>
                  <el-button
                    size="small"
                    link
                    :type="r.archived ? 'warning' : 'info'"
                    @click.stop="onReqArchive(r)"
                  >{{ r.archived ? $t('lib.reqUnarchive') : $t('lib.reqArchive') }}</el-button>
                  <el-button size="small" link type="danger" @click.stop="onReqRemove(r)">{{ $t('common.delete') }}</el-button>
                </div>
              </div>
            </div>
          </div>
          <div v-if="reqState.total > 0" class="pager">
            <el-pagination
              v-model:current-page="reqState.page"
              v-model:page-size="reqState.limit"
              :total="reqState.total"
              :page-sizes="[10, 20, 40, 60]"
              layout="total, sizes, prev, pager, next"
              background
              @current-change="loadReq"
              @size-change="onReqSize"
            />
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <LibraryDetail ref="detailRef" @goPlan="goPlan" @goBug="goBug" @openAcceptance="openAcceptanceKey" @editReq="onDetailEditReq" />
    <LibraryEdit ref="editRef" @submitSuccess="onEditSuccess" />
    <AiIntake ref="aiIntakeRef" entity="requirement" :project-id="currentProjectId" @extracted="onReqAiExtracted" />
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Search, MagicStick } from '@element-plus/icons-vue';
import { useProjectStore } from '@/composition/projectStore';
import {
  getDocList, getDoc, getDocCategories,
  getAcceptanceList, getAcceptance, getAcceptanceSeries,
  getRequirementList, syncLibrary, createRequirement, setRequirementArchived, checkRequirement, removeRequirement,
} from '@/api/library';
import { ElMessage, ElMessageBox } from 'element-plus';
import LibraryDetail from './detail.vue';
import LibraryEdit from './edit.vue';
import AiIntake from '@/components/AiIntake.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const { currentProjectId } = useProjectStore();

const tabs = ['docs', 'acceptance', 'requirement'];
const tab = ref(tabs.includes(route.query.tab) ? route.query.tab : 'docs');
const kinds = ['requirement', 'pending', 'decision', 'anomaly'];

const categories = ref([]);
const series = ref([]);

const docState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', category: '' });
const accState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', series: '' });
const reqState = reactive({ list: [], total: null, loading: false, page: 1, limit: 20, q: '', kind: '' });

const detailRef = ref(null);
const editRef = ref(null);
const aiIntakeRef = ref(null);
const syncing = ref(false);

const tabLabel = (name) => {
  const base = t(`lib.tabs.${name}`);
  const total = { docs: docState.total, acceptance: accState.total, requirement: reqState.total }[name];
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
const searchDocs = () => { docState.page = 1; loadDocs(); };
const resetDocs = () => { docState.q = ''; docState.category = ''; searchDocs(); };
const onDocSize = (size) => { docState.limit = size; docState.page = 1; loadDocs(); };

const loadAcc = async () => {
  if (!currentProjectId.value) return;
  accState.loading = true;
  try {
    const res = await getAcceptanceList({
      project_id: currentProjectId.value,
      q: accState.q.trim() || undefined,
      series: accState.series || undefined,
      page: accState.page,
      limit: accState.limit,
    });
    accState.list = res?.data || [];
    accState.total = res?.total ?? 0;
  } finally { accState.loading = false; }
};
const loadAccMeta = async () => {
  if (!currentProjectId.value) return;
  try { series.value = (await getAcceptanceSeries(currentProjectId.value)) || []; } catch { series.value = []; }
};
const searchAcc = () => { accState.page = 1; loadAcc(); };
const resetAcc = () => { accState.q = ''; accState.series = ''; searchAcc(); };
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

const loaders = { docs: loadDocs, acceptance: loadAcc, requirement: loadReq };

const onTabChange = (name) => { loaders[name]?.(); };

const statusTagType = (r) => {
  if (r.kind === 'pending') return r.title.includes('已定') || r.impl_status.includes('已定') ? 'success' : 'warning';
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

// AI 快速录入需求
const onReqAiExtracted = async ({ data }) => {
  if (!data) return;
  await createRequirement({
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
  loadReq();
};

const onReqCheck = async (r) => {
  await checkRequirement(r.key, currentProjectId.value);
  ElMessage.success(t('lib.reqVerifiedDone'));
  loadReq();
};
const onReqArchive = async (r) => {
  await setRequirementArchived(r.key, !r.archived, currentProjectId.value);
  ElMessage.success(t('message.saveSuccess'));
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

// 支持从其他页面带 ?tab=acceptance&q=A1 跳入
watch(() => route.query, (q) => {
  if (!q) return;
  if (q.tab && tabs.includes(q.tab)) {
    tab.value = q.tab;
    const st = { docs: docState, acceptance: accState, requirement: reqState }[q.tab];
    if (q.q !== undefined) st.q = String(q.q || '');
    st.page = 1;
    loaders[q.tab]?.();
  }
});

watch(currentProjectId, (pid) => {
  if (!pid) return;
  loadDocMeta();
  loadAccMeta();
  loaders[tab.value]?.();
}, { immediate: true });

onMounted(() => {
  if (route.query.q !== undefined) {
    const st = { docs: docState, acceptance: accState, requirement: reqState }[tab.value];
    st.q = String(route.query.q || '');
    loaders[tab.value]?.();
  }
});
</script>

<style scoped>
.lib-hint { font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
.lib-header-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.lib-row__actions { display: flex; justify-content: flex-end; margin-top: 2px; }
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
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
.lib-section { font-size: 12px; color: var(--text-secondary); }
.lib-must { font-size: 13px; color: var(--text-primary); line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.lib-sub { font-size: 12px; color: var(--text-secondary); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.pager { display: flex; justify-content: flex-end; margin-top: 14px; }
</style>
