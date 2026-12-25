<!-- SyncDialog.vue — 云端同步设置：Provider 选择（http/turso）+ 配置保存 + 一键同步 -->
<template>
  <el-dialog v-model="isShow" :title="$t('sync.title')" width="640px" @open="onOpen">
    <el-form label-width="110px" class="sync-form">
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

      <el-form-item :label="$t('sync.syncInterval')">
        <el-input-number v-model="form.syncIntervalMin" :min="0" :max="4320" :step="5" style="width:100%" />
        <div class="sync-help">{{ $t('sync.syncIntervalHint') }}</div>
      </el-form-item>

      <el-form-item :label="$t('sync.help')">
        <div class="sync-help">
          <p v-if="form.provider === 'turso'">{{ $t('sync.helpTurso') }}</p>
          <p v-else-if="form.provider === 'cloudflare'">{{ $t('sync.helpCloudflare') }}</p>
          <p v-else-if="form.provider === 'http'">{{ $t('sync.helpHttp') }}</p>
        </div>
      </el-form-item>

      <el-form-item>
        <el-button type="primary" :loading="saving" @click="onSave">{{ $t('common.save') }}</el-button>
        <el-button type="success" :loading="syncing" :disabled="!form.provider" @click="onSyncNow">
          <el-icon><Refresh /></el-icon>{{ $t('sync.syncNow') }}
        </el-button>
      </el-form-item>
    </el-form>

    <el-divider content-position="left">{{ $t('sync.savedConfig') }}</el-divider>
    <el-descriptions :column="1" border size="small" v-if="savedSummary">
      <el-descriptions-item :label="$t('sync.provider')">
        <el-tag v-if="savedSummary.provider" size="small" effect="plain">{{ savedSummary.provider }}</el-tag>
        <span v-else class="muted">{{ $t('sync.notConfigured') }}</span>
      </el-descriptions-item>
      <el-descriptions-item :label="$t('sync.endpoint')">
        <span v-if="savedSummary.endpoint || savedSummary.tursoUrl" class="mono">{{ savedSummary.endpoint || savedSummary.tursoUrl }}</span>
        <span v-else-if="savedSummary.accountId" class="mono">{{ savedSummary.accountId }} / {{ savedSummary.databaseId }}</span>
        <span v-else class="muted">—</span>
      </el-descriptions-item>
      <el-descriptions-item :label="$t('sync.token')">
        <span v-if="savedSummary.token">{{ $t('sync.tokenConfigured') }}</span>
        <span v-else class="muted">{{ $t('sync.tokenPlaceholder') }}</span>
      </el-descriptions-item>
    </el-descriptions>

    <el-divider content-position="left">{{ $t('sync.state') }}</el-divider>
    <el-descriptions :column="1" border size="small" v-loading="stateLoading">
      <el-descriptions-item :label="$t('sync.provider')">
        {{ state.provider || $t('sync.notConfigured') }}
      </el-descriptions-item>
      <el-descriptions-item :label="$t('sync.lastSync')">
        {{ state.last_sync_at ? formatTime(state.last_sync_at) : $t('sync.never') }}
      </el-descriptions-item>
      <el-descriptions-item :label="$t('sync.lastStatus')">
        <el-tag v-if="state.last_status" size="small" :type="stateTagType">{{ stateTagText }}</el-tag>
        <span v-else>—</span>
        <span v-if="state.last_error" class="sync-error">{{ state.last_error }}</span>
      </el-descriptions-item>
    </el-descriptions>

    <div v-if="lastResult" class="sync-result">
      <el-tag size="small" type="success">{{ $t('sync.resultOk') }}</el-tag>
      <span>{{ $t('sync.resultText', { pushed: lastResult.pushed ?? '-', pulled: lastResult.pulled ?? '-' }) }}</span>
    </div>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import { getSyncProviders, getSyncState, saveSyncConfig, syncNow } from '@/api/sync';

const { t } = useI18n({ useScope: 'global' });

const isShow = ref(false);
const projectId = ref('');
const providers = ref([]);
const saving = ref(false);
const syncing = ref(false);
const stateLoading = ref(false);
const state = ref({ provider: '', last_sync_at: null, last_status: '', last_error: '' });
const savedSummary = ref(null);
const lastResult = ref(null);
const tokenConfigured = ref(false);

const form = ref({ provider: '', config: { endpoint: '', token: '', tursoUrl: '', accountId: '', databaseId: '', apiToken: '' }, syncIntervalMin: null });

const providerLabel = (name) => {
  const cap = providers.value.find((p) => p.name === name)?.capabilities || {};
  const extra = cap.auto ? ` · ${t('sync.capAuto')}` : ` · ${t('sync.capManual')}`;
  return `${name}${extra}`;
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
      token: !!cfg.token || !!cfg.apiToken,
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
.sync-error { margin-left: 8px; font-size: 12px; color: var(--el-color-danger); }
.sync-result { margin-top: 12px; display: flex; align-items: center; gap: 8px; font-size: 13px; }
.muted { color: var(--text-tertiary); font-size: 12px; }
/* 按钮固定最小宽度：loading spinner 出现/消失时不改变按钮宽度，避免跳动 */
.sync-form .el-button { min-width: 96px; }
</style>
