<!-- SyncDialog.vue — 云端同步设置：Provider 选择（http/turso）+ 配置保存 + 一键同步 -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.title')" width="640px" @open="onOpen">
    <el-form label-width="140px" class="sync-form">
      <el-form-item :label="$t('sync.provider')">
        <el-select v-model="form.provider" style="width:100%" @change="onProviderChange">
          <el-option v-for="p in providers" :key="p.name" :label="providerLabel(p.name)" :value="p.name" />
        </el-select>
      </el-form-item>

      <el-form-item v-if="form.provider === 'http'" :label="$t('sync.endpoint')">
        <el-input v-model="form.config.endpoint" :placeholder="$t('sync.endpointPlaceholder')" />
      </el-form-item>
      <el-form-item v-if="form.provider === 'http'" :label="$t('sync.token')">
        <el-input v-model="form.config.token" :placeholder="tokenPlaceholder" show-password />
      </el-form-item>

      <el-form-item v-if="form.provider === 'turso'" :label="$t('sync.tursoUrl')">
        <el-input v-model="form.config.tursoUrl" :placeholder="$t('sync.tursoUrlPlaceholder')" />
      </el-form-item>
      <el-form-item v-if="form.provider === 'turso'" :label="$t('sync.token')">
        <el-input v-model="form.config.token" :placeholder="tokenPlaceholder" show-password />
      </el-form-item>

      <template v-if="form.provider === 'cloudflare'">
        <el-form-item :label="$t('sync.accountId')">
          <el-input v-model="form.config.accountId" :placeholder="$t('sync.accountIdPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('sync.databaseId')">
          <el-input v-model="form.config.databaseId" :placeholder="$t('sync.databaseIdPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('sync.apiToken')">
          <el-input v-model="form.config.apiToken" :placeholder="$t('sync.apiTokenPlaceholder')" show-password />
        </el-form-item>
      </template>

      <template v-if="form.provider === 'supabase'">
        <el-form-item :label="$t('sync.supabaseUrl')">
          <el-input v-model="form.config.supabaseUrl" :placeholder="$t('sync.supabaseUrlPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('sync.anonKey')">
          <el-input v-model="form.config.anonKey" :placeholder="$t('sync.anonKeyPlaceholder')" show-password />
        </el-form-item>
        <el-form-item :label="$t('sync.createTableSql')">
          <el-input :model-value="createTableSql" type="textarea" :rows="8" readonly class="sync-sql" />
          <el-button size="small" @click="copyCreateTableSql">{{ $t('sync.copySql') }}</el-button>
        </el-form-item>
      </template>

      <el-form-item :label="$t('sync.syncInterval')">
        <el-input-number v-model="form.syncIntervalMin" :min="0" :max="4320" :step="5" style="width:100%" />
        <div class="sync-help">{{ $t('sync.syncIntervalHint') }}</div>
      </el-form-item>

      <el-form-item :label="$t('sync.help')">
        <div class="sync-help">
          <p v-if="form.provider === 'turso'">{{ $t('sync.helpTurso') }}</p>
          <p v-else-if="form.provider === 'cloudflare'">{{ $t('sync.helpCloudflare') }}</p>
          <p v-else-if="form.provider === 'supabase'">{{ $t('sync.helpSupabase') }}</p>
          <p v-else-if="form.provider === 'http'">{{ $t('sync.helpHttp') }}<br><span class="sync-warn">{{ $t('sync.untestedWarn') }}</span></p>
        </div>
      </el-form-item>

    </el-form>

    <div v-if="lastResult" class="sync-result">
      <el-tag size="small" :type="lastResult.restored ? 'warning' : lastResult.pushedLocal ? 'danger' : 'success'">
        {{ lastResult.restored ? $t('sync.resultRestored') : lastResult.pushedLocal ? $t('sync.resultPushLocal') : $t('sync.resultOk') }}
      </el-tag>
      <span>{{ lastResult.restored
        ? $t('sync.resultRestoreText', { pulled: lastResult.pulled ?? '-' })
        : lastResult.pushedLocal
          ? $t('sync.resultPushLocalText', { pushed: lastResult.pushed ?? '-' })
          : $t('sync.resultText', { pushed: lastResult.pushed ?? '-', pulled: lastResult.pulled ?? '-' }) }}</span>
    </div>

    <template #footer>
      <div class="sync-actions">
        <el-button type="primary" :loading="saving" @click="onSave">{{ $t('common.save') }}</el-button>
        <el-button type="success" :loading="syncing" :disabled="!form.provider" @click="onSyncNow">
          <el-icon><Refresh /></el-icon>{{ $t('sync.syncNow') }}
        </el-button>
        <el-button type="warning" :loading="restoring" :disabled="!form.provider" @click="onRestore">
          <el-icon><Download /></el-icon>{{ $t('sync.restore') }}
        </el-button>
        <el-button type="danger" plain :loading="pushingLocal" :disabled="!form.provider" @click="onPushLocal">
          <el-icon><Upload /></el-icon>{{ $t('sync.pushLocal') }}
        </el-button>
        <el-button @click="isShow = false">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Download, Upload } from '@element-plus/icons-vue';
import { getSyncProviders, getSyncState, saveSyncConfig, syncNow, restoreFromCloud, pushLocalToCloud } from '@/api/sync';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['synced']);

const isShow = ref(false);
const projectId = ref('');
const providers = ref([]);
const saving = ref(false);
const syncing = ref(false);
const restoring = ref(false);
const pushingLocal = ref(false);
const stateLoading = ref(false);
const state = ref({ provider: '', last_sync_at: null, last_status: '', last_error: '' });
const savedSummary = ref(null);
const lastResult = ref(null);
const tokenConfigured = ref(false);

const form = ref({ provider: '', config: { endpoint: '', token: '', tursoUrl: '', accountId: '', databaseId: '', apiToken: '', supabaseUrl: '', anonKey: '' }, syncIntervalMin: null });

const createTableSql = `create table if not exists sync_blob (
  project_id text primary key,
  payload text not null,
  updated_at text not null
);
alter table sync_blob enable row level security;
create policy "anon read" on sync_blob for select using (true);
create policy "anon write" on sync_blob for insert with check (true);
create policy "anon update" on sync_blob for update using (true);
create policy "anon delete" on sync_blob for delete using (true);`;
const copyCreateTableSql = async () => {
  try { await navigator.clipboard.writeText(createTableSql); ElMessage.success(t('sync.sqlCopied')); } catch { ElMessage.error(t('sync.sqlCopyFailed')); }
};

const providerLabel = (name) => {
  const cap = providers.value.find((p) => p.name === name)?.capabilities || {};
  const extra = cap.auto ? ` · ${t('sync.capAuto')}` : ` · ${t('sync.capManual')}`;
  const warn = name === 'http' ? ` · ${t('sync.untestedWarn')}` : '';
  return `${name}${extra}${warn}`;
};
const onProviderChange = () => { lastResult.value = null; };
const tokenPlaceholder = computed(() => (tokenConfigured.value ? t('sync.tokenConfigured') : t('sync.tokenPlaceholder')));
const stateTagType = computed(() => ({ ok: 'success', error: 'danger', configured: 'info' }[state.value.last_status] || 'info'));
const stateTagText = computed(() => ({ ok: t('sync.tagOk'), error: t('sync.tagError'), configured: t('sync.tagConfigured') }[state.value.last_status] || state.value.last_status));

const formatTime = (iso) => {
  try { return new Date(iso).toLocaleString('zh-CN', { hour12: false }); } catch { return iso; }
};

const loadProviders = async () => {
  try { providers.value = await getSyncProviders() || []; } catch { providers.value = []; }
};
const loadState = async () => {
  if (!projectId.value) return;
  stateLoading.value = true;
  try {
    const s = await getSyncState(projectId.value);
    state.value = s || {};
    // 已保存配置回显（含脱敏 token 状态）
    const cfg = typeof s?.config === 'string' ? (() => { try { return JSON.parse(s.config); } catch { return {}; } })() : (s?.config || {});
    savedSummary.value = {
      provider: s?.provider || '',
      endpoint: cfg.endpoint || '',
      tursoUrl: cfg.tursoUrl || '',
      accountId: cfg.accountId || '',
      databaseId: cfg.databaseId || '',
      supabaseUrl: cfg.supabaseUrl || '',
      token: !!cfg.token || !!cfg.apiToken || !!cfg.anonKey,
    };
    form.value.syncIntervalMin = s?.sync_interval_min ?? null;
    // 回填表单（token 已脱敏：留空表示不修改已保存密钥）
    if (s?.provider) form.value.provider = s.provider;
    if (form.value.provider === 'http') {
      form.value.config.endpoint = cfg.endpoint || '';
      tokenConfigured.value = !!cfg.token;
      form.value.config.token = '';
    } else if (form.value.provider === 'turso') {
      form.value.config.tursoUrl = cfg.tursoUrl || '';
      tokenConfigured.value = !!cfg.token;
      form.value.config.token = '';
    } else if (form.value.provider === 'cloudflare') {
      form.value.config.accountId = cfg.accountId || '';
      form.value.config.databaseId = cfg.databaseId || '';
      tokenConfigured.value = !!cfg.apiToken;
      form.value.config.apiToken = '';
    } else if (form.value.provider === 'supabase') {
      form.value.config.supabaseUrl = cfg.supabaseUrl || '';
      tokenConfigured.value = !!cfg.anonKey;
      form.value.config.anonKey = '';
    }
  } catch { /* 错误已由 request 层提示 */ } finally { stateLoading.value = false; }
};

const onOpen = async () => {
  lastResult.value = null;
  await loadProviders();
  await loadState();
};
// loading 至少保持 minMs 毫秒：请求太快时避免按钮 spinner 一闪而过导致撑大/缩小跳动
const runWithMinLoading = async (loadingRef, fn, minMs = 400) => {
  loadingRef.value = true;
  const start = Date.now();
  try {
    await fn();
  } finally {
    const elapsed = Date.now() - start;
    if (elapsed < minMs) await new Promise((r) => setTimeout(r, minMs - elapsed));
    loadingRef.value = false;
  }
};
const onSave = async () => {
  if (!form.value.provider) return ElMessage.warning(t('sync.selectProviderFirst'));
  await runWithMinLoading(saving, async () => {
    try {
      const config = {};
    if (form.value.provider === 'http') {
      config.endpoint = form.value.config.endpoint.trim();
      if (form.value.config.token) config.token = form.value.config.token;
    } else if (form.value.provider === 'cloudflare') {
      config.accountId = form.value.config.accountId.trim();
      config.databaseId = form.value.config.databaseId.trim();
      if (form.value.config.apiToken) config.apiToken = form.value.config.apiToken;
    } else if (form.value.provider === 'supabase') {
      config.supabaseUrl = form.value.config.supabaseUrl.trim();
      if (form.value.config.anonKey) config.anonKey = form.value.config.anonKey;
    } else {
      config.tursoUrl = form.value.config.tursoUrl.trim();
      if (form.value.config.token) config.token = form.value.config.token;
    }
    await saveSyncConfig(projectId.value, form.value.provider, config, form.value.syncIntervalMin || null);
    ElMessage.success(t('message.saveSuccess'));
      tokenConfigured.value = Object.prototype.hasOwnProperty.call(config, 'token') || Object.prototype.hasOwnProperty.call(config, 'apiToken');
      await loadState();
    } catch { /* 错误已由 request 层提示 */ }
  });
};
const onSyncNow = async () => {
  if (!form.value.provider) return;
  await runWithMinLoading(syncing, async () => {
    try {
      const r = await syncNow(projectId.value, form.value.provider);
      lastResult.value = r;
      ElMessage.success(t('sync.syncDone'));
      emit('synced');
      await loadState();
    } catch { /* 错误已由 request 层提示 */ }
  });
};
const onRestore = async () => {
  if (!form.value.provider) return;
  try {
    await ElMessageBox.confirm(
      t('sync.restoreConfirm'),
      t('sync.restore'),
      { type: 'warning', confirmButtonText: t('sync.restore'), cancelButtonText: t('common.cancel') },
    );
  } catch { return; /* 用户取消 */ }
  await runWithMinLoading(restoring, async () => {
    try {
      const r = await restoreFromCloud(projectId.value, form.value.provider);
      lastResult.value = { ...r, restored: true };
      ElMessage.success(t('sync.restoreDone'));
      emit('synced');
      await loadState();
    } catch { /* 错误已由 request 层提示 */ }
  });
};

// 以本地覆盖云端：本地大改/清理后重建云端基线，避免下次同步把云端旧行合回本地
const onPushLocal = async () => {
  if (!form.value.provider) return;
  try {
    await ElMessageBox.confirm(
      t('sync.pushLocalConfirm'),
      t('sync.pushLocal'),
      { type: 'warning', confirmButtonText: t('sync.pushLocal'), cancelButtonText: t('common.cancel') },
    );
  } catch { return; /* 用户取消 */ }
  await runWithMinLoading(pushingLocal, async () => {
    try {
      const r = await pushLocalToCloud(projectId.value, form.value.provider);
      lastResult.value = { ...r, pushedLocal: true };
      ElMessage.success(t('sync.pushLocalDone'));
      emit('synced');
      await loadState();
    } catch { /* 错误已由 request 层提示 */ }
  });
};

defineExpose({
  showDialog: (pid) => {
    projectId.value = pid || '';
    isShow.value = true;
  },
});
</script>

<style scoped>
.sync-form { margin-bottom: 4px; }
.sync-help { font-size: 12px; line-height: 1.7; color: var(--text-secondary); white-space: pre-line; }
.sync-sql { margin-bottom: 8px; }
.sync-error { margin-left: 8px; font-size: 12px; color: var(--el-color-danger); }
.sync-result { margin-top: 12px; display: flex; align-items: center; gap: 8px; font-size: 13px; }
.muted { color: var(--text-tertiary); font-size: 12px; }
.sync-warn { color: var(--el-color-danger); font-weight: 600; }
.sync-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
/* 按钮固定最小宽度：loading spinner 出现/消失时不改变按钮宽度，避免跳动 */
.sync-actions .el-button { min-width: 96px; }
</style>
