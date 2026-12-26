<!-- index.vue — 分类管理：Tabs 切换分组 + 卡片网格 + 搜索 + 收敛操作 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <div class="section-header__left">
          <span class="section-title">{{ $t('category.pageTitle') }}</span>
          <span class="section-count">{{ $t('category.totalCount', { n: totalCount }) }}</span>
        </div>
        <div class="section-header__right">
          <el-input
            v-model="keyword"
            clearable
            class="cat-search"
            :placeholder="$t('category.searchPlaceholder')"
            :prefix-icon="Search"
          />
          <el-button size="small" link @click="load">{{ $t('common.refresh') }}</el-button>
        </div>
      </div>

      <div v-loading="loading" class="cat-body">
        <BrandEmpty v-if="!groups.length && !loading" :text="$t('category.pageTitle')" :hint="$t('category.emptyHint')" />
        <template v-else>
          <el-tabs v-model="activeTab" class="cat-tabs">
            <el-tab-pane
              v-for="g in groups"
              :key="g.entity"
              :name="g.entity"
              :label="entityLabel(g.entity)"
            >
              <div class="cat-grid">
                <div
                  v-for="item in filteredItems(g)"
                  :key="item.name"
                  class="cat-card"
                >
                  <div class="cat-card__top">
                    <span class="cat-card__name" :title="item.name">{{ item.name }}</span>
                    <el-tag size="small" effect="light" class="cat-card__count">{{ $t('category.count', { n: item.count }) }}</el-tag>
                  </div>
                  <div class="cat-card__actions">
                    <el-button size="small" link type="primary" @click="openRename(g, item)">{{ $t('common.edit') }}</el-button>
                    <el-button size="small" link type="danger" @click="confirmDelete(g, item)">{{ $t('common.delete') }}</el-button>
                  </div>
                </div>
                <div v-if="filteredItems(g).length === 0" class="cat-grid__empty">{{ $t('category.noMatch') }}</div>
              </div>
            </el-tab-pane>
          </el-tabs>
        </template>
      </div>
    </div>

    <!-- 重命名弹窗 -->
    <el-dialog v-model="renameVisible" :title="$t('category.renameTitle')" width="440px" @close="resetRename">
      <el-form label-width="92px">
        <el-form-item :label="$t('category.oldName')">
          <el-input :model-value="renameForm.oldName" disabled />
        </el-form-item>
        <el-form-item :label="$t('category.newName')" required>
          <el-input v-model="renameForm.newName" :placeholder="$t('category.newNamePlaceholder')" @keyup.enter="doRename" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="renameVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="renaming" @click="doRename">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import { getCategoryGroups, renameCategory, deleteCategory } from '@/api/category';
import { useProjectStore } from '@/composition/projectStore';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });
const { currentProjectId } = useProjectStore();

const groups = ref([]);
const loading = ref(false);
const activeTab = ref('plan');
const keyword = ref('');

const groupMap = computed(() => Object.fromEntries(groups.value.map((g) => [g.entity, g])));
const totalCount = computed(() => groups.value.reduce((s, g) => s + g.items.length, 0));

const entityLabel = (entity) => ({ plan: t('category.entityPlan'), bug: t('category.entityBug'), doc: t('category.entityDoc') }[entity] || entity);

const filteredItems = (g) => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return g.items;
  return g.items.filter((i) => i.name.toLowerCase().includes(kw));
};

const load = async () => {
  if (!currentProjectId.value) { groups.value = []; return; }
  loading.value = true;
  try {
    groups.value = await getCategoryGroups(currentProjectId.value) || [];
    const exists = groups.value.some((g) => g.entity === activeTab.value);
    if (!exists && groups.value.length) activeTab.value = groups.value[0].entity;
  } finally { loading.value = false; }
};

// 重命名
const renameVisible = ref(false);
const renaming = ref(false);
const renameForm = ref({ entity: '', oldName: '', newName: '' });

const openRename = (group, item) => {
  renameForm.value = { entity: group.entity, oldName: item.name, newName: item.name };
  renameVisible.value = true;
};
const resetRename = () => { renameForm.value = { entity: '', oldName: '', newName: '' }; };

const doRename = async () => {
  const { entity, oldName, newName } = renameForm.value;
  if (!newName || !newName.trim()) return;
  const name = newName.trim();
  if (name === oldName) { renameVisible.value = false; return; }
  renaming.value = true;
  try {
    const r = await renameCategory({ project_id: currentProjectId.value, entity, old_name: oldName, new_name: name });
    ElMessage.success(t('category.renameDone', { count: r?.updated ?? 0 }));
    renameVisible.value = false;
    await load();
  } catch { /* 错误已由 request 层提示 */ } finally { renaming.value = false; }
};

// 删除（清空该分类下实体的分类字段）
const confirmDelete = async (group, item) => {
  try {
    await ElMessageBox.confirm(
      t('category.deleteConfirm', { name: item.name, entity: entityLabel(group.entity) }),
      t('common.confirm_delete'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') },
    );
  } catch { return; }
  try {
    const r = await deleteCategory(currentProjectId.value, group.entity, item.name);
    ElMessage.success(t('category.deleteDone', { count: r?.cleared ?? 0 }));
    await load();
  } catch { /* 错误已由 request 层提示 */ }
};

watch(currentProjectId, load, { immediate: true });
</script>

<style scoped>
.section-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.section-header__left { display: flex; align-items: baseline; gap: 10px; }
.section-header__right { display: flex; align-items: center; gap: 10px; }
.cat-search { width: 220px; }
.cat-body { margin-top: 4px; }
.cat-tabs :deep(.el-tabs__header) { margin-bottom: 16px; }
.cat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  margin-top: 8px;
}
.cat-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
  transition: box-shadow 0.15s ease, border-color 0.15s ease;
}
.cat-card:hover { box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08); border-color: var(--el-color-primary-light-5); }
.cat-card__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.cat-card__name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.cat-card__count { flex: none; margin-top: 2px; }
.cat-card__actions { display: flex; align-items: center; justify-content: flex-end; gap: 0; }
.cat-card__actions :deep(.el-button) { padding: 0; }
.cat-grid__empty { grid-column: 1 / -1; font-size: 13px; color: var(--text-tertiary); padding: 16px 0; }
</style>
