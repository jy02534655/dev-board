<!-- SavedViews.vue — 列表页「保存的筛选视图」下拉：应用 / 保存当前筛选 / 删除 -->
<template>
  <el-dropdown trigger="click" :disabled="!currentProjectId" @command="onCommand">
    <el-button size="small" link class="saved-views__btn">
      <el-icon><Collection /></el-icon>{{ $t('savedView.title') }}
    </el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item v-for="v in list" :key="v.id" :command="v">
          <span class="sv-item">
            <span class="sv-name" :title="v.name">{{ v.name }}</span>
            <el-icon class="sv-del" :title="$t('common.delete')" @click.stop="onDelete(v)"><Close /></el-icon>
          </span>
        </el-dropdown-item>
        <el-dropdown-item v-if="!list.length" disabled>{{ $t('savedView.empty') }}</el-dropdown-item>
        <el-dropdown-item divided command="__save__">{{ $t('savedView.saveCurrent') }}</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup>
import { ref, watch, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Collection, Close } from '@element-plus/icons-vue';
import { listSavedViews, createSavedView, deleteSavedView } from '@/api/savedView';
import { useProjectStore } from '@/composition/projectStore';

const props = defineProps({
  page: { type: String, required: true },
  query: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['apply']);

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();
const list = ref([]);

const load = async () => {
  if (!currentProjectId.value) { list.value = []; return; }
  try {
    const r = await listSavedViews(currentProjectId.value, props.page);
    list.value = Array.isArray(r) ? r : [];
  } catch { list.value = []; }
};

const onCommand = async (cmd) => {
  if (cmd === '__save__') { await onSave(); return; }
  emit('apply', cmd?.query || {});
};

const onSave = async () => {
  if (!currentProjectId.value) return;
  let name = '';
  try {
    const res = await ElMessageBox.prompt(t('savedView.namePrompt'), t('savedView.saveCurrent'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      inputValidator: (v) => (String(v || '').trim() ? true : t('savedView.nameRequired')),
    });
    name = String(res.value || '').trim();
  } catch { return; }
  try {
    await createSavedView({ project_id: currentProjectId.value, page: props.page, name, query: props.query || {} });
    ElMessage.success(t('savedView.saved'));
    await load();
  } catch { /* 错误已由 request 层提示 */ }
};

const onDelete = async (v) => {
  try {
    await ElMessageBox.confirm(t('savedView.deleteConfirm', { name: v.name }), t('savedView.title'), {
      type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel'),
    });
  } catch { return; }
  try {
    await deleteSavedView(v.id, currentProjectId.value);
    await load();
    ElMessage.success(t('message.deleteSuccess'));
  } catch { /* 忽略 */ }
};

watch(currentProjectId, load);
onMounted(load);
defineExpose({ reload: load });
</script>

<style scoped>
.saved-views__btn { padding: 0 4px; }
.sv-item { display: inline-flex; align-items: center; justify-content: space-between; gap: 16px; min-width: 140px; }
.sv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
.sv-del { color: var(--text-tertiary); }
.sv-del:hover { color: var(--danger); }
</style>
