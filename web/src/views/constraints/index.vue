<!-- index.vue — 约束管理（独立一级模块，需求 REQ-CONSMGR-002 / REQ-CONSMGR-003）
     以「项目」为中心：
     左栏：权威约束源（版本/源文件/节标题可点开原文）+ 项目托管块状态列表 + 同步历史
     右栏：选中项目的详情（通用托管块状态 + 变更预览/确认写入 + 自定义约束编辑器）
     预览走 dry-run 并展示真实 diff，确认后才写入；所有动作枚举在前端映射为中文 -->
<template>
  <div v-loading="loading" class="page-view cons-page">
    <div class="cons-grid">
      <!-- 左栏：权威约束 + 项目列表 -->
      <div class="page-section cons-left">
        <div class="section-header">
          <span class="section-title">{{ $t('constraints.commonTitle') }}</span>
          <div class="cons-head__ops">
            <el-button size="small" @click="fetchStatus()">{{ $t('common.refresh') }}</el-button>
            <el-button size="small" type="primary" :loading="syncing === true" :disabled="!statusData || statusData.outdated === 0 || syncing !== false" @click="prepareSync(null)">
              {{ $t('constraints.syncAll') }}
            </el-button>
          </div>
        </div>

        <!-- 权威源信息 -->
        <div class="cons-source">
          <div class="cons-source__row">
            <div class="cons-ver">
              <span class="cons-ver__label">{{ $t('constraints.authorityVersion') }}</span>
              <el-tag size="small" effect="dark" type="primary" class="mono">{{ authorityVersion || '—' }}</el-tag>
            </div>
            <div class="cons-counts" v-if="statusData">
              <span class="cons-count cons-count--ok">{{ $t('constraints.countLatest', { n: statusData.latest }) }}</span>
              <span class="cons-count cons-count--bad" v-if="statusData.outdated > 0">{{ $t('constraints.countOutdated', { n: statusData.outdated }) }}</span>
            </div>
          </div>
          <div class="cons-source__meta" v-if="statusData?.source">
            <span class="mono cons-source__path">{{ statusData.source.path }}</span>
            <span v-if="statusData.source.mtime">{{ $t('constraints.sourceUpdatedAt', { time: fmtTime(statusData.source.mtime) }) }}</span>
            <el-button size="small" link type="primary" @click="openSourceDialog">{{ $t('constraints.viewSource') }}</el-button>
          </div>
        </div>

        <!-- 权威节标题（点击查看该节原文） -->
        <div class="cons-sections" v-if="statusData?.sections?.length">
          <span class="cons-sections__label">{{ $t('constraints.sectionsLabel') }}</span>
          <el-tag
            v-for="(s, i) in statusData.sections"
            :key="s.title"
            size="small"
            type="info"
            effect="plain"
            class="cons-section-tag cons-section-tag--clickable"
            @click="openSectionDialog(i)"
          >
{{ shortTitle(s.title) }}
</el-tag>
        </div>

        <!-- 项目托管块状态列表：点击行选中，右侧显示该项目详情 -->
        <el-table :data="rows" size="small" class="cons-table" row-key="project_id" :row-class-name="rowClassName" @row-click="onRowClick">
          <el-table-column :label="$t('common.name')" min-width="150">
            <template #default="{ row }">
              <span>{{ row.name }}</span>
              <el-tag v-if="row.kind === 'self'" size="small" type="warning" effect="plain" class="cons-kind-tag">{{ $t('constraints.kindSelf') }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('constraints.blockVersion')" width="112">
            <template #default="{ row }"><span class="mono">{{ row.block_version || '—' }}</span></template>
          </el-table-column>
          <el-table-column :label="$t('common.status')" width="118">
            <template #default="{ row }">
              <el-tag size="small" :type="statusTagType(row)" effect="light">{{ statusText(row) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="104" align="right">
            <template #default="{ row }">
              <el-button
                v-if="row.kind !== 'self' && row.status !== 'latest' && row.status !== 'no_dir'"
                size="small" link type="primary" :disabled="syncing !== false"
                @click.stop="prepareSync([row.project_id])"
              >
{{ $t('constraints.previewChange') }}
</el-button>
              <span v-else class="cons-dash">—</span>
            </template>
          </el-table-column>
        </el-table>

        <p class="cons-hint">{{ $t('constraints.hint') }}</p>

        <!-- 最近同步记录 -->
        <div class="cons-history" v-if="statusData?.history?.length">
          <div class="cons-history__title">{{ $t('constraints.historyTitle') }}</div>
          <ul class="cons-history__list">
            <li v-for="(h, i) in statusData.history" :key="`${h.at}-${h.project_id}-${i}`">
              <span class="mono">{{ fmtTime(h.at) }}</span>
              <span class="cons-history__name">{{ h.name }}</span>
              <span class="mono">{{ h.from_version || '—' }} → {{ h.to_version }}</span>
              <el-tag size="small" type="success" effect="plain">{{ actionLabel(h.action) }}</el-tag>
            </li>
          </ul>
        </div>
      </div>

      <!-- 右栏：选中项目详情 -->
      <div class="page-section cons-right">
        <div class="section-header">
          <span class="section-title">{{ $t('constraints.projectTitle') }}</span>
          <span v-if="selectedRow" class="cons-right__name">{{ selectedRow.name }}</span>
        </div>

        <el-empty v-if="!selectedRow" :description="$t('constraints.selectProjectHint')" :image-size="64" />

        <template v-else>
          <!-- 通用托管块状态卡片 -->
          <div class="cons-block-card">
            <div class="cons-block-card__head">
              <span class="cons-block-card__title">{{ $t('constraints.commonBlockTitle') }}</span>
              <el-tag size="small" :type="statusTagType(selectedRow)" effect="light">{{ statusText(selectedRow) }}</el-tag>
            </div>
            <div class="cons-block-card__meta">
              <span>{{ $t('constraints.blockVersion') }}：<span class="mono">{{ selectedRow.block_version || '—' }}</span></span>
              <span>{{ $t('constraints.authorityVersion') }}：<span class="mono">{{ authorityVersion || '—' }}</span></span>
              <span v-if="selectedRow.agents_mtime">{{ $t('constraints.agentsUpdatedAt', { time: fmtTime(selectedRow.agents_mtime) }) }}</span>
            </div>
            <p class="cons-block-card__desc">{{ blockStatusDesc }}</p>
            <div class="cons-block-card__ops">
              <el-button
                size="small" type="primary"
                :loading="syncing === selectedRow.project_id"
                :disabled="!canSyncSelected || syncing !== false"
                @click="prepareSync([selectedRow.project_id])"
              >
{{ $t('constraints.previewChange') }}
</el-button>
            </div>
          </div>

          <!-- 自定义约束编辑器 -->
          <div class="cons-custom">
            <div class="cons-custom__head">
              <span class="cons-custom__title">{{ $t('constraints.customTitle') }}</span>
              <el-tag v-if="customDirty" size="small" type="warning" effect="light">{{ $t('constraints.unsaved') }}</el-tag>
            </div>

            <el-alert v-if="customInfo" :title="customInfo" :type="customInfoType" :closable="false" show-icon class="cons-alert" />

            <el-input
              v-model="customContent"
              type="textarea"
              :rows="14"
              :placeholder="$t('constraints.customPlaceholder')"
              :disabled="!selectedRow || customDirMissing"
              class="cons-editor"
              @keydown="onEditorKeydown"
            />

            <div class="cons-custom__path" v-if="customPath">
              <span class="mono">{{ customPath }}</span>
              <span v-if="customMtime">· {{ fmtTime(customMtime) }}</span>
            </div>

            <div class="cons-editor__ops">
              <el-button size="small" :disabled="!selectedRow || customDirMissing || customLoading" @click="reloadCustom">{{ $t('constraints.reloadFromDisk') }}</el-button>
              <el-button size="small" type="primary" :loading="savingCustom" :disabled="!selectedRow || customDirMissing || !customDirty || savingCustom" @click="saveCustom">{{ $t('constraints.save') }}</el-button>
            </div>
            <p class="cons-hint">{{ $t('constraints.customHint') }}</p>
          </div>
        </template>
      </div>
    </div>

    <!-- 变更预览弹窗：dry-run 结果 + 真实 diff，确认后才写入 -->
    <el-dialog v-model="syncDialog.visible" :title="$t('constraints.previewTitle')" width="760px" top="6vh" destroy-on-close>
      <div v-loading="syncDialog.loading" class="cons-dialog">
        <el-alert v-if="syncDialog.error" :title="syncDialog.error" type="error" :closable="false" show-icon class="cons-alert" />
        <template v-else>
          <div class="cons-dialog__summary" v-if="syncDialog.results.length">
            <div v-for="r in syncDialog.results" :key="r.project_id" class="cons-dialog__item">
              <span class="cons-dialog__name">{{ r.name || r.project_id }}</span>
              <el-tag size="small" :type="actionTagType(r.action)" effect="light">{{ actionLabel(r.action) }}</el-tag>
              <span v-if="r.action !== 'unchanged' && r.action !== 'skipped'" class="mono cons-dialog__ver">
                {{ r.from_version || '—' }} → {{ r.version || authorityVersion }}
              </span>
              <span v-if="r.reason" class="cons-dialog__reason">{{ r.reason }}</span>
            </div>
          </div>

          <div v-for="r in changedResults" :key="`diff-${r.project_id}`" class="cons-diff">
            <div class="cons-diff__title" v-if="changedResults.length > 1">{{ r.name }} · {{ actionLabel(r.action) }}</div>
            <div class="cons-diff__body">
              <div v-for="(l, i) in diffLines(r)" :key="i" :class="['cons-diff__line', `cons-diff__line--${l.type}`]">
                <span class="cons-diff__sign">{{ l.type === 'add' ? '+' : (l.type === 'del' ? '-' : ' ') }}</span><span>{{ l.text }}</span>
              </div>
            </div>
          </div>

          <p class="cons-hint">{{ $t('constraints.previewHint') }}</p>
        </template>
      </div>
      <template #footer>
        <el-button size="small" @click="syncDialog.visible = false">{{ $t('common.close') }}</el-button>
        <el-button
          size="small" type="primary"
          :loading="syncDialog.applying"
          :disabled="syncDialog.loading || !!syncDialog.error || !hasPendingChange || syncDialog.applying"
          @click="applySyncDialog"
        >
{{ $t('constraints.confirmWrite') }}
</el-button>
      </template>
    </el-dialog>

    <!-- 权威约束原文弹窗 -->
    <el-dialog v-model="sourceDialog.visible" :title="sourceDialog.title" width="760px" top="6vh" destroy-on-close>
      <!-- sourceDialog.html 经 renderMarkdown -> sanitizeHtml 消毒 -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="cons-md" v-html="sourceDialog.html"></div>
      <template #footer>
        <div class="detail-actions">
          <el-button @click="sourceDialog.visible = false">{{ $t('common.close') }}</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { getConstraintsStatus, syncProjectConstraints, getCustomConstraints, saveCustomConstraints } from '@/api/constraints';
import { renderMarkdown } from '@/components/file/utils';

const { t } = useI18n({ useScope: 'global' });

// ─── 左栏：权威约束状态与同步 ───
const loading = ref(false);
const syncing = ref(false); // false=空闲；true=全部同步中；字符串=正在处理的项目 id
const authorityVersion = ref('');
const statusData = ref(null);

const rows = computed(() => statusData.value?.projects || []);

const STATUS_KEYS = {
  latest: 'constraints.statusLatest',
  outdated: 'constraints.statusOutdated',
  modified: 'constraints.statusModified',
  no_block: 'constraints.statusNoBlock',
  no_file: 'constraints.statusNoFile',
  no_dir: 'constraints.statusNoDir',
};

const statusText = (row) => {
  if (row.kind === 'self') return t('constraints.statusSource');
  return t(STATUS_KEYS[row.status] || 'constraints.statusNoDir');
};

const statusTagType = (row) => {
  if (row.kind === 'self') return 'warning';
  return { latest: 'success', outdated: 'danger', modified: 'warning', no_block: 'danger', no_file: 'danger', no_dir: 'info' }[row.status] || 'info';
};

const BLOCK_DESC_KEYS = {
  latest: 'constraints.blockDescLatest',
  outdated: 'constraints.blockDescOutdated',
  modified: 'constraints.blockDescModified',
  no_block: 'constraints.blockDescNoBlock',
  no_file: 'constraints.blockDescNoFile',
  no_dir: 'constraints.blockDescNoDir',
};

// 后端动作枚举 → 中文文案（不再把 unchanged 等内部值直接展示给用户）
const ACTION_KEYS = {
  unchanged: 'constraints.actionUnchanged',
  would_updated: 'constraints.actionWouldUpdated',
  updated: 'constraints.actionUpdated',
  would_appended: 'constraints.actionWouldAppended',
  appended: 'constraints.actionAppended',
  would_created: 'constraints.actionWouldCreated',
  created: 'constraints.actionCreated',
  skipped: 'constraints.actionSkipped',
};
const actionLabel = (action) => (ACTION_KEYS[action] ? t(ACTION_KEYS[action]) : (action || '—'));
const actionTagType = (action) => {
  if (action === 'unchanged') return 'info';
  if (action === 'skipped') return 'warning';
  return 'success';
};

// 「一、门禁互斥：先查……」→「一 门禁互斥」
const shortTitle = (s) => {
  const m = /^([一二三四五六七八九十]+)、([^：（]+?)(?:[（:].*)?$/.exec(s);
  return m ? `${m[1]} ${m[2]}` : s;
};

const fmtTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// ─── 右栏：选中项目 ───
const selectedId = ref('');
const selectedRow = computed(() => rows.value.find((r) => r.project_id === selectedId.value) || null);
const canSyncSelected = computed(() => {
  const r = selectedRow.value;
  return !!r && r.kind !== 'self' && r.status !== 'latest' && r.status !== 'no_dir';
});
const blockStatusDesc = computed(() => {
  const r = selectedRow.value;
  if (!r) return '';
  if (r.kind === 'self') return t('constraints.blockDescSelf');
  return t(BLOCK_DESC_KEYS[r.status] || 'constraints.blockDescNoDir');
});
const rowClassName = ({ row }) => (row.project_id === selectedId.value ? 'cons-row--active' : '');

const fetchStatus = async () => {
  loading.value = true;
  try {
    const data = await getConstraintsStatus();
    statusData.value = data;
    authorityVersion.value = data?.version || '';
    const list = data?.projects || [];
    if (!selectedId.value || !list.some((p) => p.project_id === selectedId.value)) {
      const first = list.find((p) => p.kind !== 'test' && p.kind !== 'self') || list[0];
      if (first) applySelection(first.project_id);
      else clearSelection();
    }
  } finally {
    loading.value = false;
  }
};

const applySelection = (id) => {
  selectedId.value = id;
  loadCustom(id);
};

const clearSelection = () => {
  selectedId.value = '';
  customContent.value = '';
  customOriginal.value = '';
  customStatus.value = '';
  customDirMissing.value = false;
  customPath.value = '';
  customMtime.value = '';
};

const onRowClick = async (row) => {
  const id = row.project_id;
  if (id === selectedId.value) return;
  if (customDirty.value) {
    try {
      await ElMessageBox.confirm(t('constraints.discardConfirm'), t('constraints.unsaved'), {
        type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel'),
      });
    } catch { return; }
  }
  applySelection(id);
};

// ─── 变更预览 / 确认写入 ───
const syncDialog = reactive({ visible: false, loading: false, applying: false, projectIds: null, results: [], error: '' });

const changedResults = computed(() => syncDialog.results.filter((r) => r.before !== undefined || r.after !== undefined));
const hasPendingChange = computed(() => syncDialog.results.some((r) => r.action !== 'unchanged' && r.action !== 'skipped'));

// 行级 LCS diff：before/after 为托管块原文
const computeDiff = (before, after) => {
  const a = before ? String(before).split('\n') : [];
  const b = after ? String(after).split('\n') : [];
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i] }); i++; }
    else { out.push({ type: 'add', text: b[j] }); j++; }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] });
  while (j < m) out.push({ type: 'add', text: b[j++] });
  return out;
};
const diffLines = (r) => computeDiff(r.before || '', r.after || '');

const prepareSync = async (projectIds) => {
  syncDialog.projectIds = projectIds;
  syncDialog.results = [];
  syncDialog.error = '';
  syncDialog.visible = true;
  syncDialog.loading = true;
  syncing.value = Array.isArray(projectIds) && projectIds.length === 1 ? projectIds[0] : true;
  try {
    const data = await syncProjectConstraints({ projectIds, dryRun: true });
    syncDialog.results = data?.results || [];
  } catch (e) {
    syncDialog.error = e?.message || t('constraints.previewFailed');
  } finally {
    syncDialog.loading = false;
    syncing.value = false;
  }
};

const applySyncDialog = async () => {
  if (!hasPendingChange.value) return;
  syncDialog.applying = true;
  syncing.value = true;
  try {
    const data = await syncProjectConstraints({ projectIds: syncDialog.projectIds, dryRun: false });
    ElMessage.success(t('constraints.syncDone', { n: data?.changed || 0, total: data?.total || 0 }));
    syncDialog.visible = false;
    await fetchStatus();
  } finally {
    syncDialog.applying = false;
    syncing.value = false;
  }
};

// ─── 权威原文弹窗 ───
const sourceDialog = reactive({ visible: false, title: '', html: '' });
const openSourceDialog = () => {
  sourceDialog.title = t('constraints.sourceDialogTitle');
  sourceDialog.html = renderMarkdown(statusData.value?.source?.markdown || '');
  sourceDialog.visible = true;
};
const openSectionDialog = (i) => {
  const s = statusData.value?.sections?.[i];
  if (!s) return;
  sourceDialog.title = t('constraints.sectionDialogTitle', { title: shortTitle(s.title) });
  sourceDialog.html = renderMarkdown(`## ${s.title}\n\n${s.body || ''}`);
  sourceDialog.visible = true;
};

// ─── 右栏：项目自定义约束编辑器 ───
const customContent = ref('');
const customOriginal = ref('');
const customStatus = ref(''); // '' | ok | no_block | no_file
const customDirMissing = ref(false);
const customPath = ref('');
const customMtime = ref('');
const customLoading = ref(false);
const savingCustom = ref(false);

const customDirty = computed(() => customContent.value !== customOriginal.value);

const customInfo = computed(() => {
  if (customDirMissing.value) return t('constraints.customNoDir');
  if (customStatus.value === 'no_block') return t('constraints.customNoBlock');
  if (customStatus.value === 'no_file') return t('constraints.customNoFile');
  return '';
});
const customInfoType = computed(() => {
  if (customDirMissing.value) return 'error';
  return customStatus.value === 'no_file' ? 'warning' : 'info';
});

const loadCustom = async (id, explicit = false) => {
  customLoading.value = true;
  try {
    const data = await getCustomConstraints(id);
    if (selectedId.value !== id) return; // 已切换到其他项目：丢弃过期响应
    customContent.value = data?.content ?? '';
    customOriginal.value = customContent.value;
    customStatus.value = data?.status || '';
    customDirMissing.value = data?.dir_exists === false;
    customPath.value = data?.path || '';
    customMtime.value = data?.mtime || '';
    if (explicit) ElMessage.success(t('constraints.reloadDone'));
  } catch {
    if (selectedId.value === id) {
      customStatus.value = 'no_file';
      customDirMissing.value = true;
    }
  } finally {
    if (selectedId.value === id) customLoading.value = false;
  }
};

const reloadCustom = async () => {
  if (!selectedId.value) return;
  if (customDirty.value) {
    try {
      await ElMessageBox.confirm(t('constraints.reloadConfirm'), t('constraints.unsaved'), {
        type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel'),
      });
    } catch { return; }
  }
  await loadCustom(selectedId.value, true);
};

const saveCustom = async () => {
  const row = selectedRow.value;
  if (!row || customDirMissing.value || !customDirty.value || savingCustom.value) return;
  savingCustom.value = true;
  try {
    const data = await saveCustomConstraints(row.project_id, customContent.value);
    customOriginal.value = customContent.value;
    customStatus.value = 'ok';
    if (data?.mtime) customMtime.value = data.mtime;
    if (data?.path) customPath.value = data.path;
    ElMessage.success(t('constraints.saveDone'));
    await fetchStatus();
  } finally {
    savingCustom.value = false;
  }
};

const onEditorKeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 's') {
    e.preventDefault();
    saveCustom();
  }
};

// 离开页面时若有未保存修改则拦截确认
onBeforeRouteLeave(async () => {
  if (!customDirty.value) return true;
  try {
    await ElMessageBox.confirm(t('constraints.discardConfirm'), t('constraints.unsaved'), {
      type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel'),
    });
    return true;
  } catch { return false; }
});

const beforeUnloadHandler = (e) => {
  if (!customDirty.value) return;
  e.preventDefault();
  e.returnValue = '';
};

onMounted(() => {
  fetchStatus();
  window.addEventListener('beforeunload', beforeUnloadHandler);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnloadHandler));
</script>

<style scoped>
.cons-grid { display: grid; grid-template-columns: minmax(400px, 1.05fr) minmax(360px, 1fr); gap: 12px; align-items: start; }
@media (max-width: 1100px) { .cons-grid { grid-template-columns: 1fr; } }

.cons-head__ops { margin-left: auto; display: inline-flex; gap: 8px; }

.cons-source { padding: 8px 10px; margin-bottom: 10px; border: 1px solid var(--border-color, #e4e7ed); border-radius: 6px; background: var(--fill-light, #fafafa); }
.cons-source__row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.cons-source__meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; color: var(--text-tertiary); }
.cons-source__path { color: var(--text-secondary); }

.cons-ver { display: inline-flex; align-items: center; gap: 8px; }
.cons-ver__label { font-size: 13px; color: var(--text-secondary); }
.cons-counts { display: inline-flex; gap: 10px; font-size: 12px; margin-left: auto; }
.cons-count--ok { color: var(--success); }
.cons-count--bad { color: var(--danger); }
.mono { font-family: ui-monospace, Consolas, monospace; }

.cons-sections { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
.cons-sections__label { font-size: 12px; color: var(--text-tertiary); flex: none; margin-right: 4px; }
.cons-section-tag { font-size: 11px; }
.cons-section-tag--clickable { cursor: pointer; }
.cons-section-tag--clickable:hover { color: var(--el-color-primary); border-color: var(--el-color-primary); }
.cons-kind-tag { margin-left: 6px; }

.cons-table { width: 100%; }
.cons-table :deep(.el-table__row) { cursor: pointer; }
.cons-table :deep(.el-table__row.cons-row--active) { background: var(--el-color-primary-light-9, #ecf5ff); }
.cons-table :deep(.el-table__row.cons-row--active td.el-table__cell) { background: transparent; }
.cons-dash { color: var(--text-tertiary); }
.cons-hint { margin: 10px 0 0; font-size: 12px; color: var(--text-tertiary); line-height: 1.6; }

.cons-history { margin-top: 14px; }
.cons-history__title { font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 6px; }
.cons-history__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.cons-history__list li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--text-secondary); }
.cons-history__name { color: var(--text-primary); }

.cons-right__name { margin-left: 8px; font-size: 13px; color: var(--text-secondary); }

.cons-block-card { padding: 10px 12px; margin-bottom: 12px; border: 1px solid var(--border-color, #e4e7ed); border-radius: 6px; }
.cons-block-card__head { display: flex; align-items: center; gap: 8px; }
.cons-block-card__title { font-size: 13px; font-weight: 600; }
.cons-block-card__meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: var(--text-secondary); }
.cons-block-card__desc { margin: 8px 0 10px; font-size: 12px; color: var(--text-tertiary); line-height: 1.6; }

.cons-custom__head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.cons-custom__title { font-size: 13px; font-weight: 600; }
.cons-custom__path { margin-top: 6px; font-size: 12px; color: var(--text-tertiary); word-break: break-all; }

.cons-alert { margin-bottom: 8px; }
.cons-editor__ops { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }

/* 预览弹窗 */
.cons-dialog__summary { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.cons-dialog__item { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.cons-dialog__name { font-weight: 600; }
.cons-dialog__ver { font-size: 12px; color: var(--text-secondary); }
.cons-dialog__reason { font-size: 12px; color: var(--text-tertiary); }

.cons-diff { border: 1px solid var(--border-color, #e4e7ed); border-radius: 6px; overflow: hidden; margin-bottom: 10px; }
.cons-diff__title { padding: 6px 10px; font-size: 12px; font-weight: 600; background: var(--fill-light, #f5f7fa); border-bottom: 1px solid var(--border-color, #e4e7ed); }
.cons-diff__body { max-height: 46vh; overflow: auto; padding: 6px 0; font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.55; }
.cons-diff__line { display: flex; padding: 0 10px; white-space: pre-wrap; word-break: break-all; }
.cons-diff__sign { flex: none; width: 14px; user-select: none; }
.cons-diff__line--add { background: rgba(103, 194, 58, 0.12); color: #2f7a1f; }
.cons-diff__line--del { background: rgba(245, 108, 108, 0.12); color: #b03a3a; }
.cons-diff__line--same { color: var(--text-secondary); }

.cons-md { max-height: 64vh; overflow: auto; font-size: 13px; line-height: 1.7; }
.cons-md :deep(h1), .cons-md :deep(h2), .cons-md :deep(h3) { margin: 12px 0 6px; }
.cons-md :deep(table) { border-collapse: collapse; width: 100%; margin: 8px 0; }
.cons-md :deep(th), .cons-md :deep(td) { border: 1px solid var(--border-color, #e4e7ed); padding: 4px 8px; text-align: left; }
.cons-md :deep(code) { font-family: ui-monospace, Consolas, monospace; background: var(--fill-light, #f5f7fa); padding: 1px 4px; border-radius: 3px; }
</style>
