<!-- index.vue — AI 接入配置（多模型配置与切换） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('ai.configTitle') }}</span>
        <el-tag v-if="status.configured" type="success" size="small">{{ $t('ai.statusReady', { name: status.activeName }) }}</el-tag>
        <el-tag v-else type="info" size="small">{{ $t('ai.statusNotConfigured') }}</el-tag>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="openAdd">
          <el-icon><Plus /></el-icon>{{ $t('ai.addModel') }}
        </el-button>
        <el-button @click="loadAll">{{ $t('common.refresh') }}</el-button>
      </div>
      <div class="ai-hint">{{ $t('ai.configHint') }}</div>

      <div v-loading="loading" class="card-grid">
        <BrandEmpty v-if="!models.length && !loading" :text="$t('ai.configTitle')" :hint="$t('ai.noModels')" />
        <el-card
          v-for="m in models"
          :key="m.id"
          shadow="hover"
          class="model-card"
          :class="{ 'card-active': m.id === active }"
        >
          <div class="model-card__header">
            <span class="model-card__name">
              {{ m.name }}
              <el-tag v-if="m.id === active" size="small" type="success" effect="dark">{{ $t('ai.current') }}</el-tag>
            </span>
          </div>
          <div class="model-card__meta mono">{{ m.model || '—' }} · {{ m.base_url || '—' }}</div>
          <div class="model-card__key">{{ m.api_key ? $t('ai.hasKey') : $t('ai.noKey') }}</div>
          <div class="model-card__actions">
            <el-button size="small" :type="m.id === active ? 'success' : 'primary'" plain @click="onSwitch(m)">
              {{ m.id === active ? $t('ai.inUse') : $t('ai.switch') }}
            </el-button>
            <el-button size="small" link type="primary" @click="openEdit(m)">{{ $t('common.edit') }}</el-button>
            <el-button size="small" link type="danger" @click="onRemove(m)">{{ $t('common.delete') }}</el-button>
          </div>
        </el-card>
      </div>
    </div>

    <el-dialog v-model="editVisible" :title="isEdit ? $t('ai.editModel') : $t('ai.addModel')" width="520px" @close="resetForm">
      <el-form ref="formRef" :model="form" label-width="90px">
        <el-form-item :label="$t('ai.modelName')" prop="name" :rules="[{ required: true, message: $t('ai.nameRequired'), trigger: 'blur' }]">
          <el-input v-model="form.name" />
        </el-form-item>
        <el-form-item :label="$t('ai.baseUrl')" prop="base_url">
          <el-input v-model="form.base_url" class="mono" :placeholder="$t('ai.baseUrlPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('ai.apiKey')" prop="api_key">
          <el-input v-model="form.api_key" type="password" show-password :placeholder="$t('ai.apiKeyPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('ai.modelName2')" prop="model" :rules="[{ required: true, message: $t('ai.modelRequired'), trigger: 'blur' }]">
          <el-input v-model="form.model" class="mono" :placeholder="$t('ai.modelPlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="saving" @click="onSave">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import { getAiConfig, saveAiConfig, setActiveModel, getAiStatus } from '@/api/ai';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });

const loading = ref(false);
const saving = ref(false);
const models = ref([]);
const active = ref('');
const status = reactive({ configured: false, activeName: '' });

const editVisible = ref(false);
const isEdit = ref(false);
const form = reactive({ id: '', name: '', base_url: '', api_key: '', model: '' });

const loadAll = async () => {
  loading.value = true;
  try {
    const cfg = await getAiConfig();
    models.value = cfg?.models || [];
    active.value = cfg?.active || '';
    const st = await getAiStatus();
    status.configured = !!st?.configured;
    status.activeName = st?.activeName || '';
  } catch { /* 错误已由 request 层提示 */ } finally { loading.value = false; }
};

const openAdd = () => {
  isEdit.value = false;
  Object.assign(form, { id: '', name: '', base_url: '', api_key: '', model: '' });
  editVisible.value = true;
};
const openEdit = (m) => {
  isEdit.value = true;
  Object.assign(form, { id: m.id, name: m.name, base_url: m.base_url, api_key: '', model: m.model });
  editVisible.value = true;
};
const resetForm = () => { Object.assign(form, { id: '', name: '', base_url: '', api_key: '', model: '' }); };

const onSave = async () => {
  if (!form.name.trim() || !form.model.trim()) return ElMessage.warning(t('ai.formRequired'));
  saving.value = true;
  try {
    const payload = {
      active: active.value,
      models: models.value.map((m) => ({
        ...m,
        name: m.id === form.id ? form.name : m.name,
        base_url: m.id === form.id ? form.base_url : m.base_url,
        api_key: m.id === form.id ? (form.api_key || '***') : m.api_key,
        model: m.id === form.id ? form.model : m.model,
      })),
    };
    if (!isEdit.value) {
      payload.models.push({ id: `m${Date.now()}`, name: form.name, base_url: form.base_url, api_key: form.api_key, model: form.model });
    }
    await saveAiConfig(payload);
    ElMessage.success(t('message.saveSuccess'));
    editVisible.value = false;
    await loadAll();
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

const onSwitch = async (m) => {
  if (m.id === active.value) return;
  await setActiveModel(m.id);
  ElMessage.success(t('ai.switched', { name: m.name }));
  await loadAll();
};

const onRemove = (m) => {
  ElMessageBox.confirm(t('ai.removeConfirm', { name: m.name }), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      const payload = { active: active.value, models: models.value.filter((x) => x.id !== m.id) };
      await saveAiConfig(payload);
      ElMessage.success(t('message.deleteSuccess'));
      await loadAll();
    }).catch(() => {});
};

onMounted(loadAll);
</script>

<style scoped>
.ai-hint { font-size: 12px; color: var(--text-secondary); margin-bottom: 12px; line-height: 1.6; }
.model-card { transition: box-shadow 0.15s, border-color 0.15s; }
.model-card:hover { box-shadow: var(--shadow-md); }
.card-active { box-shadow: 0 0 0 2px var(--el-color-success); }
.model-card__header { margin-bottom: 8px; }
.model-card__name { font-size: 15px; font-weight: 600; color: var(--text-primary); display: flex; align-items: center; gap: 6px; }
.model-card__meta { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.model-card__key { font-size: 11px; color: var(--text-tertiary); margin-bottom: 12px; }
.model-card__actions { display: flex; align-items: center; gap: 6px; padding-top: 10px; border-top: 1px solid var(--border); }
</style>
