<!-- index.vue — 用例组管理：组卡片网格 + 组详情（组内用例增删改） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <div class="section-header__left">
          <span class="section-title">{{ $t('testGroup.pageTitle') }}</span>
          <span class="section-count">{{ $t('testGroup.totalCount', { n: groups.length }) }}</span>
        </div>
        <div class="section-header__right">
          <el-input v-model="keyword" clearable class="tg-search" :placeholder="$t('testGroup.searchPlaceholder')" :prefix-icon="Search" />
          <el-button size="small" link @click="load">{{ $t('common.refresh') }}</el-button>
          <el-button size="small" type="primary" @click="openGroupDialog()">{{ $t('testGroup.addGroup') }}</el-button>
        </div>
      </div>

      <div v-loading="loading" class="tg-body">
        <BrandEmpty v-if="!groups.length && !loading" :text="$t('testGroup.pageTitle')" :hint="$t('testGroup.emptyHint')" />
        <div v-else class="tg-grid">
          <div v-for="g in filteredGroups" :key="g.id" class="tg-card">
            <div class="tg-card__top">
              <span class="tg-card__name" :title="g.name">{{ g.name }}</span>
              <el-tag size="small" effect="light" class="tg-card__count">{{ $t('testGroup.caseCount', { n: g.case_count ?? 0 }) }}</el-tag>
            </div>
            <div class="tg-card__desc">{{ g.description || '—' }}</div>
            <div class="tg-card__actions">
              <el-button size="small" link type="primary" @click="openGroupDetail(g)">{{ $t('common.detail') }}</el-button>
              <el-button size="small" link type="primary" @click="openGroupDialog(g)">{{ $t('common.edit') }}</el-button>
              <el-button size="small" link type="danger" @click="confirmDeleteGroup(g)">{{ $t('common.delete') }}</el-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 组详情：组内用例（固定标题 + 底部操作栏，中间滚动） -->
    <el-dialog v-model="detailVisible" class="detail-dialog" :fullscreen="true" :show-close="false" :title="detailGroup?.name || $t('testGroup.casesTitle')" @close="detailCases = []">
      <div class="tg-cases">
        <div class="tg-cases__head">
          <span>{{ $t('testGroup.casesTitle') }}</span>
          <el-button size="small" type="primary" @click="openCaseDialog()">{{ $t('testGroup.addCase') }}</el-button>
        </div>
        <div class="detail-scroll">
        <el-table :data="detailCases" size="small" empty-text=" ">
          <el-table-column prop="title" :label="$t('testGroup.caseTitle')" min-width="160" />
          <el-table-column prop="module" :label="$t('testGroup.caseModule')" width="120" />
          <el-table-column prop="detail" :label="$t('testGroup.caseDetail')" min-width="240" show-overflow-tooltip />
          <el-table-column :label="$t('common.actions')" width="120" fixed="right">
            <template #default="{ row }">
              <el-button size="small" link type="primary" @click="openCaseDialog(row)">{{ $t('common.edit') }}</el-button>
              <el-button size="small" link type="danger" @click="confirmDeleteCase(row)">{{ $t('common.delete') }}</el-button>
            </template>
          </el-table-column>
        </el-table>
        </div>
      </div>
      <template #footer>
        <div class="detail-actions">
          <el-button @click="detailVisible = false">{{ $t('common.close') }}</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 用例组 新增/编辑 -->
    <el-dialog v-model="groupDialogVisible" :title="groupForm.id ? $t('testGroup.editGroup') : $t('testGroup.newGroup')" width="480px" @close="resetGroup">
      <el-form label-width="80px">
        <el-form-item :label="$t('testGroup.groupName')" required>
          <el-input v-model="groupForm.name" :placeholder="$t('testGroup.groupNamePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('testGroup.groupDesc')">
          <el-input v-model="groupForm.description" type="textarea" :rows="3" :placeholder="$t('testGroup.groupDescPlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="groupDialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="savingGroup" @click="saveGroup">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>

    <!-- 用例 新增/编辑 -->
    <el-dialog v-model="caseDialogVisible" :title="caseForm.id ? $t('testGroup.editCase') : $t('testGroup.newCase')" width="520px" @close="resetCase">
      <el-form label-width="80px">
        <el-form-item :label="$t('testGroup.caseTitle')" required>
          <el-input v-model="caseForm.title" :placeholder="$t('testGroup.caseTitlePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('testGroup.caseModule')">
          <el-input v-model="caseForm.module" :placeholder="$t('testGroup.caseModulePlaceholder')" />
        </el-form-item>
        <el-form-item :label="$t('testGroup.caseDetail')">
          <el-input v-model="caseForm.detail" type="textarea" :rows="4" :placeholder="$t('testGroup.caseDetailPlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="caseDialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="savingCase" @click="saveCase">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import {
  getTestGroupList, getTestGroup, addTestGroup, editTestGroup, removeTestGroup,
  addTestCase, editTestCase, removeTestCase,
} from '@/api/testgroup';
import { useProjectStore } from '@/composition/projectStore';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const groups = ref([]);
const loading = ref(false);
const keyword = ref('');

const filteredGroups = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return groups.value;
  return groups.value.filter((g) => g.name.toLowerCase().includes(kw) || (g.description || '').toLowerCase().includes(kw));
});

const load = async () => {
  if (!currentProjectId.value) { groups.value = []; return; }
  loading.value = true;
  try {
    const r = await getTestGroupList({ project_id: currentProjectId.value });
    groups.value = Array.isArray(r?.data) ? r.data : [];
  } finally { loading.value = false; }
};

// 组详情
const detailVisible = ref(false);
const detailGroup = ref(null);
const detailCases = ref([]);
const openGroupDetail = async (g) => {
  detailGroup.value = g;
  detailCases.value = [];
  detailVisible.value = true;
  try {
    const data = await getTestGroup(g.id, currentProjectId.value);
    detailCases.value = data?.cases || [];
  } catch { /* 错误已由 request 层提示 */ }
};

// 组 新增/编辑
const groupDialogVisible = ref(false);
const savingGroup = ref(false);
const groupForm = ref({ id: '', name: '', description: '' });
const openGroupDialog = (g) => {
  groupForm.value = g ? { id: g.id, name: g.name, description: g.description || '' } : { id: '', name: '', description: '' };
  groupDialogVisible.value = true;
};
const resetGroup = () => { groupForm.value = { id: '', name: '', description: '' }; };
const saveGroup = async () => {
  if (!groupForm.value.name.trim()) return;
  savingGroup.value = true;
  try {
    if (groupForm.value.id) {
      await editTestGroup(groupForm.value.id, { project_id: currentProjectId.value, name: groupForm.value.name, description: groupForm.value.description });
      ElMessage.success(t('testGroup.groupUpdated'));
    } else {
      await addTestGroup({ project_id: currentProjectId.value, name: groupForm.value.name, description: groupForm.value.description });
      ElMessage.success(t('testGroup.groupCreated'));
    }
    groupDialogVisible.value = false;
    await load();
  } catch { /* 错误已由 request 层提示 */ } finally { savingGroup.value = false; }
};
const confirmDeleteGroup = async (g) => {
  try {
    await ElMessageBox.confirm(t('testGroup.deleteGroupConfirm', { n: g.case_count ?? 0 }), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeTestGroup(g.id, currentProjectId.value);
    ElMessage.success(t('testGroup.groupDeleted'));
    await load();
  } catch { /* 错误已由 request 层提示 */ }
};

// 用例 新增/编辑
const caseDialogVisible = ref(false);
const savingCase = ref(false);
const caseForm = ref({ id: '', title: '', detail: '', module: '', group_id: '' });
const openCaseDialog = (c) => {
  caseForm.value = c
    ? { id: c.id, title: c.title, detail: c.detail || '', module: c.module || '', group_id: detailGroup.value?.id || '' }
    : { id: '', title: '', detail: '', module: '', group_id: detailGroup.value?.id || '' };
  caseDialogVisible.value = true;
};
const resetCase = () => { caseForm.value = { id: '', title: '', detail: '', module: '', group_id: '' }; };
const saveCase = async () => {
  if (!caseForm.value.title.trim()) return;
  savingCase.value = true;
  try {
    const payload = { project_id: currentProjectId.value, title: caseForm.value.title, detail: caseForm.value.detail, module: caseForm.value.module, group_id: caseForm.value.group_id || null };
    if (caseForm.value.id) {
      await editTestCase(caseForm.value.id, payload);
      ElMessage.success(t('testGroup.caseUpdated'));
    } else {
      await addTestCase(payload);
      ElMessage.success(t('testGroup.caseCreated'));
    }
    caseDialogVisible.value = false;
    if (detailGroup.value) await openGroupDetail(detailGroup.value);
  } catch { /* 错误已由 request 层提示 */ } finally { savingCase.value = false; }
};
const confirmDeleteCase = async (c) => {
  try {
    await ElMessageBox.confirm(t('testGroup.deleteCaseConfirm'), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeTestCase(c.id, currentProjectId.value);
    ElMessage.success(t('testGroup.caseDeleted'));
    if (detailGroup.value) await openGroupDetail(detailGroup.value);
  } catch { /* 错误已由 request 层提示 */ }
};

watch(currentProjectId, load, { immediate: true });
</script>

<style scoped>
.section-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.section-header__left { display: flex; align-items: baseline; gap: 10px; }
.section-header__right { display: flex; align-items: center; gap: 10px; }
.tg-search { width: 220px; }
.tg-body { margin-top: 4px; }
.tg-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
  margin-top: 8px;
}
.tg-card {
  display: flex; flex-direction: column; gap: 10px;
  padding: 14px 16px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}
.tg-card__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.tg-card__name { font-size: 14px; font-weight: 600; color: var(--text-primary); line-height: 1.4; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.tg-card__count { flex: none; margin-top: 2px; }
.tg-card__desc { font-size: 12px; color: var(--text-secondary); line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.tg-card__actions { display: flex; align-items: center; justify-content: flex-end; gap: 0; }
.tg-card__actions :deep(.el-button) { padding: 0; }
.tg-cases__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-size: 13px; color: var(--text-secondary); }
.detail-actions { display: flex; gap: 8px; justify-content: center; }
.detail-scroll { flex: 1; min-height: 0; overflow-y: auto; }
</style>
