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
      </div>

      <div class="filter-bar">
        <el-select v-model="filters.status" clearable class="filter-bar__select" :placeholder="$t('testrun.filter.allStatuses')" @change="search">
          <el-option v-for="s in statuses" :key="s" :label="$t('testrun.status.' + s)" :value="s" />
        </el-select>
        <el-select v-model="filters.kind" clearable class="filter-bar__select" :placeholder="$t('testrun.filter.allKinds')" @change="search">
          <el-option :label="$t('testrun.kindScript')" value="script" />
          <el-option :label="$t('testrun.kindManual')" value="manual" />
        </el-select>
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <el-card shadow="never" class="table-panel">
        <el-table :data="dataStore.data" v-loading="dataStore.isLoading" stripe>
          <el-table-column :label="$t('testrun.script')" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">
              <el-tag v-if="row.kind === 'manual'" size="small" type="info" effect="plain">{{ $t('testrun.kindManual') }}</el-tag>
              <template v-else>
                <span>{{ row.script_name || row.script_id }}</span>
                <span v-if="row.script_name" class="sub-id mono">{{ row.script_id }}</span>
              </template>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.bug')" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.bug_id">{{ row.bug_title || row.bug_id }}</span>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('testrun.plan')" min-width="140" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.plan_id">{{ row.plan_title ? `${row.plan_id} ${row.plan_title}` : row.plan_id }}</span>
              <span v-else class="muted">-</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('common.status')" width="110">
            <template #default="{ row }">
              <el-tag size="small" :type="runStatusType(row.status)" effect="plain">{{ $t('testrun.status.' + row.status) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="exit_code" :label="$t('testrun.exitCode')" width="100">
            <template #default="{ row }">
              <span :class="{ 'status-closed': row.exit_code === 0, 'status-open': row.exit_code !== 0 && row.exit_code != null }">{{ row.exit_code ?? '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="started_at" :label="$t('testrun.started')" width="160">
            <template #default="{ row }">{{ formatTime(row.started_at) }}</template>
          </el-table-column>
          <el-table-column prop="finished_at" :label="$t('testrun.finished')" width="160">
            <template #default="{ row }">{{ formatTime(row.finished_at) }}</template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="110" fixed="right">
            <template #default="{ row }">
              <el-button size="small" link type="primary" @click="openOutput(row)">{{ $t('testrun.output') }}</el-button>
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

    <el-dialog v-model="outputVisible" :title="outputTitleText" width="820px">
      <div v-if="snapshot" class="snapshot-block">
        <div class="snapshot-block__label">{{ $t('testrun.snapshotLabel') }}</div>
        <div class="snapshot-block__cmd mono">{{ snapshot.command }}</div>
        <div class="snapshot-block__meta">{{ snapshot.name }} · {{ $t('testrun.snapshotType') }} {{ snapshot.type }} · {{ $t('testrun.snapshotTimeout') }} {{ snapshot.timeout }}s</div>
      </div>
      <div class="log-filter-bar">
        <el-input v-model="outputFilter" clearable size="small" :placeholder="$t('testrun.filterOutputPlaceholder')" />
      </div>
      <div class="log-content-dialog" v-html="outputHtml"></div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { Refresh } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { getTestRunList } from '@/api/testrun';
import { useProjectStore } from '@/composition/projectStore';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const statuses = ['running', 'queued', 'passed', 'failed', 'skipped', 'error'];
const filters = reactive({ status: '', kind: '' });

const dataStore = compositionTableData({
  requestFun: getTestRunList,
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
});

const search = () => {
  if (!currentProjectId.value) return;
  dataStore.loadByParams({ status: filters.status || undefined, kind: filters.kind || undefined });
};
const resetFilters = () => { filters.status = ''; filters.kind = ''; search(); };

watch(currentProjectId, (id) => {
  if (!id) return;
  search();
}, { immediate: true });

// 有运行中的记录时轮询刷新（本机使用，3 秒一次；离开页面/无运行中记录时自动停止）
let pollTimer = null;
const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
const ensurePoll = () => {
  const hasRunning = dataStore.data.some((r) => r.status === 'running' || r.status === 'queued');
  if (hasRunning && !pollTimer) {
    pollTimer = setInterval(() => dataStore.refresh({ state: 1 }), 3000);
  } else if (!hasRunning) {
    stopPoll();
  }
};
watch(() => dataStore.data, ensurePoll, { deep: false });
onUnmounted(stopPoll);

const outputVisible = ref(false);
const output = ref('');
const outputFilter = ref('');
const activeKind = ref('script');

const outputTitleText = computed(() => (activeKind.value === 'manual' ? t('bug.verify.title') : t('testrun.outputTitle')));

// 脚本快照：本次执行所基于的脚本定义（可追溯「这次跑的是哪份脚本」）
const snapshot = computed(() => {
  if (activeKind.value !== 'script') return null;
  try { return JSON.parse(output.value?.match(/^\[script-snapshot\]\s*(\{[\s\S]*\})$/)?.[1] || '{}') || null; }
  catch { return null; }
});

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// 输出里的 URL 转成可点击链接（dev server 地址等），其余按纯文本展示
const outputHtml = computed(() => {
  const kw = outputFilter.value.trim().toLowerCase();
  let text = output.value || '';
  if (snapshot.value) text = text.replace(/^\[script-snapshot\]\s*\{[\s\S]*\}\n?/, '');
  if (!text) return '<span class="muted">-</span>';
  const lines = kw ? text.split('\n').filter((l) => {
    const low = l.toLowerCase();
    return kw.split(/\s+/).filter(Boolean).every((term) => low.includes(term));
  }) : text.split('\n');
  const urlRe = /https?:\/\/[^\s<>"')]+/gi;
  return lines.map((line) => {
    let html = escapeHtml(line);
    html = html.replace(urlRe, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
    return html || '&nbsp;';
  }).join('\n');
});

const openOutput = (row) => {
  output.value = row.output || '';
  activeKind.value = row.kind || 'script';
  outputFilter.value = '';
  outputVisible.value = true;
};

const runStatusType = (s) => ({
  running: 'warning', queued: 'info', passed: 'success', failed: 'danger', skipped: 'info', error: 'danger',
}[s] || 'info');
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
.log-filter-bar { margin-bottom: 8px; }
.snapshot-block { margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-secondary); }
.snapshot-block__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.snapshot-block__cmd { font-size: 12px; color: var(--text-primary); word-break: break-all; line-height: 1.6; }
.snapshot-block__meta { font-size: 11px; color: var(--text-tertiary); margin-top: 4px; }
.log-content-dialog {
  max-height: 60vh; overflow: auto; white-space: pre-wrap; word-break: break-all;
  font-size: 12px; line-height: 1.6; color: var(--text-primary);
}
.log-content-dialog a { color: var(--el-color-primary); text-decoration: none; }
.log-content-dialog a:hover { text-decoration: underline; }
</style>
