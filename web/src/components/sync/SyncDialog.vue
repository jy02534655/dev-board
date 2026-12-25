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

      <el-form-item :label="$t('sync.help')">
        <div class="sync-help">
          <p v-if="form.provider === 'turso'">{{ $t('sync.helpTurso') }}</p>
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
const lastResult = ref(null);
const tokenConfigured = ref(false);

const form = ref({ provider: '', config: { endpoint: '', token: '', tursoUrl: '' } });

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
    // 回填表单（token 已脱敏：留空表示不修改已保存密钥）
    if (s?.provider) form.value.provider = s.provider;
    const cfg = typeof s?.config === 'string' ? (() => { try { return JSON.parse(s.config); } catch { return {}; } })() : (s?.config || {});
    if (form.value.provider === 'http') {
      form.value.config.endpoint = cfg.endpoint || '';
      tokenConfigured.value = !!cfg.token;
      form.value.config.token = '';
    } else if (form.value.provider === 'turso') {
      form.value.config.tursoUrl = cfg.tursoUrl || '';
      tokenConfigured.value = !!cfg.token;
      form.value.config.token = '';
    }
  } catch { /* 错误已由 request 层提示 */ } finally { stateLoading.value = false; }
};

const onOpen = async () => {
  lastResult.value = null;
  await loadProviders();
  await loadState();
};
const onSave = async () => {
  if (!form.value.provider) return ElMessage.warning(t('sync.selectProviderFirst'));
  saving.value = true;
  try {
    const config = {};
    if (form.value.provider === 'http') {
      config.endpoint = form.value.config.endpoint.trim();
      if (form.value.config.token) config.token = form.value.config.token;
    } else {
      config.tursoUrl = form.value.config.tursoUrl.trim();
      if (form.value.config.token) config.token = form.value.config.token;
    }
    await saveSyncConfig(projectId.value, form.value.provider, config);
    ElMessage.success(t('message.saveSuccess'));
    tokenConfigured.value = Object.prototype.hasOwnProperty.call(config, 'token');
    await loadState();
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};
const onSyncNow = async () => {
  if (!form.value.provider) return;
  syncing.value = true;
  try {
    const r = await syncNow(projectId.value, form.value.provider);
    lastResult.value = r;
    ElMessage.success(t('sync.syncDone'));
    await loadState();
  } catch { /* 错误已由 request 层提示 */ } finally { syncing.value = false; }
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
</style>
