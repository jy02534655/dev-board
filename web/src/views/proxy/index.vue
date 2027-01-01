<!-- views/proxy/index.vue — 代理管理（HTTP / SOCKS5 代理卡片 + 新增/编辑弹窗） -->
<template>
  <div v-loading="loading" class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('proxy.title') }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" size="small" @click="openAdd">
          <el-icon><Plus /></el-icon>
          {{ $t('proxy.add') }}
        </el-button>
      </div>
      <el-card shadow="never">
        <BrandEmpty v-if="list.length === 0 && !loading" :text="$t('proxy.empty')" :hint="$t('proxy.emptyHint')" />
        <div v-else class="card-grid">
          <el-card v-for="p in list" :key="p.id" :class="['proxy-card', { 'card-active': p.default }]" shadow="hover">
            <template #header>
              <div class="card-header">
                <div class="card-title">
                  <span class="card-alias">{{ p.alias }}</span>
                  <el-tag v-if="p.default" size="small" type="success" effect="dark">{{ $t('proxy.default') }}</el-tag>
                </div>
                <div class="card-actions">
                  <el-button v-if="!p.default" size="small" type="primary" @click="onSetDefault(p)">
                    <el-icon><Top /></el-icon>
                    {{ $t('proxy.setDefault') }}
                  </el-button>
                  <el-button size="small" type="primary" plain @click="openEdit(p)">
                    <el-icon><Edit /></el-icon>
                    {{ $t('common.edit') }}
                  </el-button>
                  <el-button size="small" type="danger" @click="onRemove(p)">
                    <el-icon><Delete /></el-icon>
                    {{ $t('common.delete') }}
                  </el-button>
                </div>
              </div>
            </template>
            <div class="card-fields">
              <div class="field-row">
                <span class="field-label">{{ $t('proxy.type') }}</span>
                <el-tag size="small" type="info" effect="plain">{{ p.type }}</el-tag>
              </div>
              <div class="field-row">
                <span class="field-label">{{ $t('proxy.host') }}</span>
                <span class="field-value mono">{{ p.host }}:{{ p.port }}</span>
              </div>
              <div v-if="p.auth && p.auth.username" class="field-row">
                <span class="field-label">{{ $t('proxy.authUsername') }}</span>
                <span class="field-value">{{ p.auth.username }}:******</span>
              </div>
            </div>
          </el-card>
        </div>
      </el-card>
    </div>

    <!-- 新增/编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="isEdit ? $t('proxy.editTitle') : $t('proxy.addTitle')"
      width="480px"
      :close-on-click-modal="false"
      @close="resetForm"
    >
      <el-form ref="formRef" :model="formData" :rules="rules" label-position="top">
        <el-form-item :label="$t('proxy.alias')" prop="alias">
          <el-input v-model="formData.alias" :placeholder="$t('proxy.aliasPlaceholder')" maxlength="64" />
        </el-form-item>
        <el-form-item :label="$t('proxy.type')" prop="type">
          <el-select v-model="formData.type" style="width:100%">
            <el-option label="HTTP" value="http" />
            <el-option label="SOCKS5" value="socks5" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('proxy.host')" prop="host">
          <el-input v-model="formData.host" :placeholder="$t('proxy.hostPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('proxy.port')" prop="port">
          <el-input v-model.number="formData.port" type="number" :placeholder="$t('proxy.portPlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('proxy.authUsername')">
          <el-input v-model="formData.username" :placeholder="$t('proxy.authUsernamePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('proxy.authPassword')">
          <el-input v-model="formData.password" type="password" show-password :placeholder="$t('proxy.authPasswordPlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="submitting" @click="onSubmit">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Top, Edit, Delete } from '@element-plus/icons-vue';
import { listProxies, addProxy, updateProxy, removeProxy, setDefaultProxy } from '@/api/proxy';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });

const list = ref([]);
const loading = ref(false);
const submitting = ref(false);
const dialogVisible = ref(false);
const isEdit = ref(false);
const formRef = ref(null);

const formData = reactive({
  id: undefined,
  alias: '',
  type: 'http',
  host: '',
  port: 1080,
  username: '',
  password: '',
});

const validateHost = (_rule, value, callback) => {
  if (!value) return callback(new Error(t('proxy.required')));
  const v = String(value).trim();
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  if (ipv4.test(v)) {
    const parts = v.split('.').map(Number);
    if (parts.every((n) => n >= 0 && n <= 255)) return callback();
    return callback(new Error(t('proxy.invalidHost')));
  }
  if (v.includes(':')) {
    const bare = v.replace(/^\[|\]$/g, '');
    if (/^[0-9a-fA-F:.]+$/.test(bare) && bare.includes(':')) return callback();
    return callback(new Error(t('proxy.invalidHost')));
  }
  if (/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(v)) return callback();
  return callback(new Error(t('proxy.invalidHost')));
};

const validatePort = (_rule, value, callback) => {
  const n = Number(value);
  if (value === '' || value === undefined || value === null) return callback(new Error(t('proxy.required')));
  if (!Number.isInteger(n) || n < 1 || n > 65535) return callback(new Error(t('proxy.invalidPort')));
  return callback();
};

const rules = {
  alias: [{ required: true, message: () => t('proxy.required'), trigger: 'blur' }],
  type: [{ required: true, message: () => t('proxy.required'), trigger: 'change' }],
  host: [{ validator: validateHost, trigger: 'blur' }],
  port: [{ validator: validatePort, trigger: 'blur' }],
};

const loadList = async () => {
  loading.value = true;
  try {
    const data = await listProxies();
    list.value = Array.isArray(data) ? data : [];
  } catch { /* 请求层已提示 */ } finally {
    loading.value = false;
  }
};

const resetForm = () => {
  Object.assign(formData, { id: undefined, alias: '', type: 'http', host: '', port: 1080, username: '', password: '' });
  formRef.value?.clearValidate?.();
};

const openAdd = () => {
  resetForm();
  isEdit.value = false;
  dialogVisible.value = true;
};

const openEdit = (row) => {
  resetForm();
  isEdit.value = true;
  Object.assign(formData, {
    id: row.id,
    alias: row.alias,
    type: row.type || 'http',
    host: row.host,
    port: row.port,
    username: (row.auth && row.auth.username) || '',
    password: (row.auth && row.auth.password) || '',
  });
  dialogVisible.value = true;
};

const onSubmit = async () => {
  try {
    await formRef.value?.validate();
  } catch { return; }
  submitting.value = true;
  const payload = {
    alias: formData.alias.trim(),
    type: formData.type,
    host: String(formData.host).trim(),
    port: Number(formData.port),
    auth: (formData.username || formData.password)
      ? { username: formData.username || '', password: formData.password || '' }
      : null,
  };
  try {
    if (isEdit.value) {
      await updateProxy(formData.id, payload);
      ElMessage.success(t('proxy.saveSuccess'));
    } else {
      await addProxy(payload);
      ElMessage.success(t('proxy.addSuccess'));
    }
    dialogVisible.value = false;
    await loadList();
  } catch { /* 请求层已提示 */ } finally {
    submitting.value = false;
  }
};

const onRemove = async (row) => {
  try {
    await ElMessageBox.confirm(t('proxy.confirmDelete', { name: row.alias }), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeProxy(row.id);
    ElMessage.success(t('message.deleteSuccess'));
    await loadList();
  } catch { /* 请求层已提示 */ }
};

const onSetDefault = async (row) => {
  try {
    await setDefaultProxy(row.id);
    await loadList();
  } catch { /* 请求层已提示 */ }
};

onMounted(loadList);
</script>

<style scoped>
.proxy-card.card-active {
  border-color: var(--el-color-success);
}
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.card-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.card-alias {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.card-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.field-label {
  color: var(--text-secondary);
  min-width: 72px;
}
.field-value {
  color: var(--text-primary);
  word-break: break-all;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
</style>
