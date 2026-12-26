<!-- link.vue — 脚本 ↔ Bug/计划 关联 -->
<template>
  <el-dialog v-model="isShow" :title="$t('script.linkTitle')" width="680px" @close="onClose">
    <el-form label-width="90px" class="link-form">
      <el-form-item :label="$t('script.linkSource')">
        <el-radio-group v-model="linkForm.source_type">
          <el-radio value="bug">{{ $t('bug.title') }}</el-radio>
          <el-radio value="plan">{{ $t('plan.title') }}</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item :label="$t('script.linkTarget')">
        <el-select v-model="linkForm.source_id" filterable clearable style="width:100%" :placeholder="$t('script.linkTargetPlaceholder')">
          <el-option v-for="o in targets" :key="o.id" :label="o.label" :value="o.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="$t('script.linkRelation')">
        <el-select v-model="linkForm.relation_type" style="width:100%">
          <el-option v-for="r in relations" :key="r" :label="$t('script.relation.' + r)" :value="r" />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" :loading="saving" :disabled="!linkForm.source_id" @click="onAddLink">
          <el-icon><Plus /></el-icon>{{ $t('script.addLink') }}
        </el-button>
      </el-form-item>
    </el-form>

    <el-divider content-position="left">{{ $t('script.existingLinks') }}</el-divider>
    <el-table :data="existing" size="small" v-loading="loading">
      <el-table-column :label="$t('script.linkSource')" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">
          <el-tag size="small" effect="plain" style="margin-right:6px">{{ row.source_type === 'bug' ? $t('bug.title') : $t('plan.title') }}</el-tag>
          <span>{{ row.source_title || row.source_id }}</span>
        </template>
      </el-table-column>
      <el-table-column :label="$t('script.linkRelation')" width="120">
        <template #default="{ row }">{{ $t('script.relation.' + row.relation_type) }}</template>
      </el-table-column>
      <el-table-column :label="$t('common.actions')" width="90">
        <template #default="{ row }">
          <el-button size="small" link type="danger" @click="onRemoveLink(row)">{{ $t('common.delete') }}</el-button>
        </template>
      </el-table-column>
    </el-table>
    <template #footer>
      <div class="detail-actions">
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import { ajaxBack, ajaxBackAll, ajaxPostBack } from '@/utils/request';
import { removeLink } from '@/api/link';
import { compositionDialogBase } from '@/composition/dialog/Base';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['changed']);

const relations = ['regression', 'verify', 'feature', 'other'];
const script = ref(null);
const bugs = ref([]);
const plans = ref([]);
const existing = ref([]);
const loading = ref(false);
const saving = ref(false);
const linkForm = ref({ source_type: 'bug', source_id: null, relation_type: 'regression' });

const { isShow, showDialogByData, hideDialog } = compositionDialogBase();

const targets = computed(() => {
  if (linkForm.value.source_type === 'bug') {
    return bugs.value.map((b) => ({ id: b.id, label: `${b.id} · ${b.title}` }));
  }
  return plans.value.map((p) => ({ id: p.id, label: `${p.id} · ${p.title}` }));
});

// 切换关联对象类型时清空已选目标
watch(() => linkForm.value.source_type, () => { linkForm.value.source_id = null; });

const loadTargets = async () => {
  if (!script.value) return;
  const pid = script.value.project_id;
  loading.value = true;
  try {
    const [bugList, planList, links] = await Promise.all([
      ajaxBackAll('/bugs', { project_id: pid }),
      ajaxBackAll('/plans', { project_id: pid }),
      ajaxBackAll('/links', { project_id: pid, script_id: script.value.id }),
    ]);
    bugs.value = Array.isArray(bugList) ? bugList : [];
    plans.value = Array.isArray(planList) ? planList : [];
    existing.value = Array.isArray(links) ? links : [];
  } catch {
    bugs.value = []; plans.value = []; existing.value = [];
  } finally { loading.value = false; }
};

const onAddLink = async () => {
  if (!script.value || !linkForm.value.source_id) return;
  saving.value = true;
  try {
    await ajaxPostBack('/links', {
      project_id: script.value.project_id,
      script_id: script.value.id,
      source_type: linkForm.value.source_type,
      source_id: linkForm.value.source_id,
      relation_type: linkForm.value.relation_type,
    });
    ElMessage.success(t('message.saveSuccess'));
    linkForm.value.source_id = null;
    await loadTargets();
    emit('changed');
  } catch { /* 错误已由 request 层提示 */ } finally { saving.value = false; }
};

const onRemoveLink = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete'), t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeLink(row.id, script.value?.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      await loadTargets();
      emit('changed');
    }).catch(() => {});
};

const onClose = () => { script.value = null; existing.value = []; bugs.value = []; plans.value = []; };

const showDialogByDataExternal = async (v, data) => {
  showDialogByData(v, data);
  script.value = data;
  linkForm.value = { source_type: 'bug', source_id: null, relation_type: 'regression' };
  await loadTargets();
};

defineExpose({ showDialogByData: showDialogByDataExternal });
</script>

<style scoped>
.link-form { margin-bottom: 4px; }
</style>
