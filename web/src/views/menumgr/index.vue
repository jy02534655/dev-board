<!-- index.vue — 菜单管理：拖拽调整左侧导航排序 -->
<template>
  <div class="menumgr-page">
    <div class="menumgr-header">
      <h2 class="section-title">{{ $t('menuManage.title') }}</h2>
      <p class="section-desc">{{ $t('menuManage.desc') }}</p>
    </div>

    <div class="menumgr-toolbar">
      <el-button size="small" @click="resetOrder">{{ $t('menuManage.reset') }}</el-button>
    </div>

    <div class="menumgr-table" :class="{ 'is-dragging': isDragging }">
      <div class="menumgr-thead">
        <div class="col-order">{{ $t('menuManage.currentOrder') }}</div>
        <div class="col-drag">{{ $t('menuManage.dragHint') }}</div>
        <div class="col-name">{{ $t('common.name') }}</div>
        <div class="col-actions">{{ $t('common.actions') }}</div>
      </div>
      <div
        v-for="(item, idx) in menuList"
        :key="item._key"
        class="menumgr-row"
        :class="{ 'is-drag-over': dragOverIndex === idx && dragOverDir !== null, 'is-drag-over-bottom': dragOverIndex === idx && dragOverDir === 'bottom', 'is-dragging-row': dragIndex === idx }"
        :draggable="true"
        @dragstart="onDragStart($event, idx)"
        @dragover.prevent="onDragOver($event, idx)"
        @dragleave="onDragLeave"
        @drop.prevent="onDrop(idx)"
        @dragend="onDragEnd"
      >
        <div class="col-order">{{ idx + 1 }}</div>
        <div class="col-drag">
          <span class="drag-handle"><el-icon><Rank /></el-icon></span>
        </div>
        <div class="col-name">
          <el-icon class="row-icon"><component :is="item.icon" /></el-icon>
          <span class="row-label" :class="{ 'is-customized': item._customName }">{{ displayName(item) }}</span>
          <el-tag v-if="item._customName" size="small" type="success" effect="plain">{{ $t('menuManage.customized') }}</el-tag>
        </div>
        <div class="col-actions">
          <el-button size="small" :disabled="idx === 0" @click="moveUp(idx)">↑</el-button>
          <el-button size="small" :disabled="idx === menuList.length - 1" @click="moveDown(idx)">↓</el-button>
          <el-button size="small" @click="openEditName(idx)">{{ $t('menuManage.editName') }}</el-button>
        </div>
      </div>
    </div>

    <el-dialog v-model="editDialogVisible" :title="$t('menuManage.editNameTitle')" width="420px" :close-on-click-modal="false">
      <el-form label-width="80px">
        <el-form-item :label="$t('menuManage.nameLabel')">
          <el-input v-model="editName" :placeholder="$t('menuManage.namePlaceholder')" maxlength="20" show-word-limit clearable @keyup.enter="confirmEditName" />
        </el-form-item>
        <el-form-item>
          <el-button @click="editDialogVisible = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" @click="confirmEditName">{{ $t('common.confirm') }}</el-button>
          <el-button v-if="editOriginalName" link type="info" @click="resetEditName">{{ $t('menuManage.resetName') }}</el-button>
        </el-form-item>
      </el-form>
    </el-dialog>

    <p class="menumgr-hint">{{ $t('menuManage.desc') }}</p>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { Rank } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useI18n } from 'vue-i18n';
import { ALL_NAV_ITEMS, resolveNavOrder } from '@/navigation';
import { useNavConfig } from '@/composition/navStore';

const { t } = useI18n();
const { navConfig, loadNavConfig, saveNavNameApi, saveNavOrderApi, resetNavConfigApi } = useNavConfig();

const menuList = ref([]);
const loading = ref(false);
const dragIndex = ref(-1);
const dragOverIndex = ref(-1);
const dragOverDir = ref(null); // 'top' | 'bottom'
const isDragging = ref(false);

const editDialogVisible = ref(false);
const editIndex = ref(-1);
const editName = ref('');
const editOriginalName = ref('');

const displayName = (item) => {
  return item._customName || t(item.i18nKey);
};

const loadOrder = async () => {
  loading.value = true;
  try {
    await loadNavConfig(true); // force reload
    const { names, order } = navConfig.value;
    // resolveNavOrder 合并默认顺序并过滤配置中已不存在的残留 key（避免幽灵条目）
    const keys = resolveNavOrder(JSON.stringify(order));
    menuList.value = keys.map(key => {
      const custom = names[key] || null;
      return { ...ALL_NAV_ITEMS[key], _key: key, _customName: custom };
    });
  } catch (e) {
    ElMessage.error(t('menuManage.loadFailed'));
  } finally {
    loading.value = false;
  }
};

const saveOrder = async () => {
  try {
    const order = menuList.value.map(item => item._key);
    await saveNavOrderApi(order);
    ElMessage.success(t('menuManage.saved'));
  } catch (e) {
    ElMessage.error(t('menuManage.saveFailed'));
  }
};

const moveUp = async (index) => {
  if (index === 0) return;
  const list = menuList.value;
  [list[index - 1], list[index]] = [list[index], list[index - 1]];
  await saveOrder();
};

const moveDown = async (index) => {
  if (index === menuList.value.length - 1) return;
  const list = menuList.value;
  [list[index], list[index + 1]] = [list[index + 1], list[index]];
  await saveOrder();
};

// --- HTML5 Drag & Drop ---
const onDragStart = (e, idx) => {
  dragIndex.value = idx;
  isDragging.value = true;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(idx));
  // Slight delay so the drag image doesn't show the row as selected
  requestAnimationFrame(() => {
    e.target.classList.add('is-drag-source');
  });
};

const onDragOver = (e, idx) => {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const rect = e.currentTarget.getBoundingClientRect();
  const midY = rect.top + rect.height / 2;
  dragOverIndex.value = idx;
  dragOverDir.value = e.clientY < midY ? 'top' : 'bottom';
};

const onDragLeave = () => {
  dragOverIndex.value = -1;
  dragOverDir.value = null;
};

const onDrop = async (targetIdx) => {
  const from = dragIndex.value;
  if (from === -1 || from === targetIdx) {
    onDragEnd();
    return;
  }
  const list = menuList.value;
  const [moved] = list.splice(from, 1);
  // Adjust target if removing shifted indices
  let insertAt = targetIdx;
  if (from < targetIdx) insertAt--;
  // 拖到目标行下半部分：插到目标后面（实现交换）；上半部分：插到目标前面
  if (dragOverDir.value === 'bottom') insertAt++;
  list.splice(insertAt, 0, moved);
  await saveOrder();
  onDragEnd();
};

const onDragEnd = () => {
  dragIndex.value = -1;
  dragOverIndex.value = -1;
  dragOverDir.value = null;
  isDragging.value = false;
};

// --- 修改菜单名称 ---
const openEditName = (idx) => {
  const item = menuList.value[idx];
  editIndex.value = idx;
  editOriginalName.value = item._customName || t(item.i18nKey);
  editName.value = editOriginalName.value;
  editDialogVisible.value = true;
};

const confirmEditName = async () => {
  const trimmed = editName.value.trim();
  if (!trimmed) {
    ElMessage.warning(t('menuManage.nameRequired'));
    return;
  }
  const item = menuList.value[editIndex.value];
  const key = item._key;
  if (trimmed === (item._customName || t(item.i18nKey))) {
    // 与当前显示一致，无需保存
    editDialogVisible.value = false;
    return;
  }
  try {
    await saveNavNameApi(key, trimmed);
    item._customName = trimmed;
    editDialogVisible.value = false;
    ElMessage.success(t('menuManage.nameSaved'));
  } catch (e) {
    ElMessage.error(t('menuManage.saveFailed'));
  }
};

const resetEditName = async () => {
  const item = menuList.value[editIndex.value];
  const key = item._key;
  try {
    await saveNavNameApi(key, '');
    item._customName = null;
    editName.value = t(item.i18nKey);
    editOriginalName.value = t(item.i18nKey);
    ElMessage.success(t('menuManage.nameReset'));
  } catch (e) {
    ElMessage.error(t('menuManage.saveFailed'));
  }
};

const resetOrder = async () => {
  try {
    await ElMessageBox.confirm(t('menuManage.resetConfirm'), t('common.confirm'), { type: 'warning' });
  } catch { return; }
  try {
    await resetNavConfigApi();
    await loadOrder();
    ElMessage.success(t('menuManage.resetDone'));
  } catch (e) {
    ElMessage.error(t('menuManage.saveFailed'));
  }
};

onMounted(loadOrder);
</script>

<style scoped>
.menumgr-page {
  padding: 20px;
}

.menumgr-header {
  margin-bottom: 16px;
}

.section-title {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 6px;
}

.section-desc {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  margin: 0;
}

.menumgr-toolbar {
  margin-bottom: 12px;
}

/* --- Custom Table --- */
.menumgr-table {
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  overflow: hidden;
  background: var(--el-bg-color);
}

.menumgr-thead {
  display: grid;
  grid-template-columns: 80px 100px 1fr 150px;
  background: var(--el-fill-color-light);
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-regular);
  white-space: nowrap;
}

.menumgr-thead > div {
  padding: 10px 12px;
  text-align: left;
}

.menumgr-thead .col-order,
.menumgr-thead .col-drag {
  text-align: center;
}

.menumgr-thead .col-actions {
  text-align: center;
}

.menumgr-row {
  display: grid;
  grid-template-columns: 80px 100px 1fr 150px;
  align-items: center;
  border-top: 1px solid var(--el-border-color-lighter);
  transition: background-color 0.15s, box-shadow 0.15s;
  cursor: default;
}

.menumgr-row:hover {
  background: var(--el-fill-color-light);
}

.menumgr-row > div {
  padding: 10px 12px;
}

.menumgr-row .col-order {
  text-align: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.menumgr-row .col-drag {
  text-align: center;
}

.drag-handle {
  cursor: grab;
  font-size: 18px;
  color: var(--el-text-color-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border-radius: 4px;
  transition: background-color 0.15s, color 0.15s;
}

.drag-handle:hover {
  color: var(--el-color-primary);
  background: var(--el-fill-color);
}

.menumgr-row .col-name {
  display: flex;
  align-items: center;
  gap: 8px;
}

.row-icon {
  font-size: 16px;
  color: var(--el-text-color-regular);
}

.row-label {
  font-size: 14px;
}

.row-label.is-customized {
  font-weight: 600;
  color: var(--el-color-primary);
}

.col-name .el-tag {
  margin-left: 6px;
}

.menumgr-row .col-actions {
  text-align: center;
  display: flex;
  justify-content: center;
  gap: 4px;
}

/* --- Drag States --- */
.menumgr-row.is-dragging-row {
  opacity: 0.4;
}

.menumgr-row.is-drag-over {
  box-shadow: inset 0 2px 0 0 var(--el-color-primary);
}

.menumgr-row.is-drag-over.is-drag-over-bottom {
  box-shadow: inset 0 -2px 0 0 var(--el-color-primary);
}

.menumgr-table.is-dragging .menumgr-row:not(.is-dragging-row) {
  cursor: grab;
}

/* --- Hint --- */
.menumgr-hint {
  margin-top: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
