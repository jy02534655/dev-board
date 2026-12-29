<!-- DirPicker.vue — 目录选择器：输入框 + 浏览按钮，弹窗内盘符/面包屑/目录列表（参照 codewhale-tool picker 的目录选择交互） -->
<template>
  <el-input
    :model-value="modelValue"
    :placeholder="placeholder || $t('file.dirPicker.placeholder')"
    readonly
    class="dir-picker-input"
    @click="openDialog"
  >
    <template #append>
      <el-button :icon="Folder" @click="openDialog">{{ $t('file.dirPicker.browse') }}</el-button>
    </template>
  </el-input>

  <el-dialog
    v-model="dialogVisible"
    :title="$t('file.dirPicker.dialogTitle')"
    width="700px"
    destroy-on-close
    append-to-body
  >
    <div class="dir-picker-body">
      <!-- 盘符选择 + 路径跳转 -->
      <div v-if="drives.length > 0" class="dir-picker-path-bar">
        <el-select
          v-model="currentDrive"
          :placeholder="$t('file.dirPicker.drivePlaceholder')"
          class="dir-picker-drive-select"
          @change="handleDriveChange"
        >
          <el-option v-for="drive in drives" :key="drive" :label="drive" :value="drive" />
        </el-select>
        <el-input v-model="pathInput" @keyup.enter="handlePathJump">
          <template #append>
            <el-button @click="handlePathJump">{{ $t('file.dirPicker.jump') }}</el-button>
          </template>
        </el-input>
      </div>

      <!-- 面包屑导航 -->
      <div class="dir-picker-nav">
        <el-breadcrumb separator="/">
          <el-breadcrumb-item
            v-for="(crumb, index) in breadcrumbs"
            :key="index"
            @click="navigateTo(index)"
          >
            {{ crumb }}
          </el-breadcrumb-item>
        </el-breadcrumb>
      </div>

      <!-- 目录列表 -->
      <el-table
        v-loading="loading"
        :data="items"
        style="width: 100%; flex: 1;"
        :empty-text="$t('file.dirPicker.empty')"
        @row-click="handleRowClick"
      >
        <el-table-column :label="$t('file.dirPicker.nameColumn')" min-width="280">
          <template #default="{ row }">
            <span class="item-name">
              <el-icon color="#409eff"><Folder /></el-icon>
              {{ row.name }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="path" :label="$t('file.dirPicker.pathColumn')" show-overflow-tooltip />
      </el-table>
    </div>

    <template #footer>
      <div style="display:flex;gap:12px">
        <el-button @click="dialogVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :disabled="!currentPath" @click="handleConfirm">
          {{ $t('file.dirPicker.confirm') }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, watch } from 'vue';
import { Folder } from '@element-plus/icons-vue';
import { ajaxBack } from '@/utils/request';

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '' },
});

const emit = defineEmits(['update:modelValue']);

const dialogVisible = ref(false);
const currentPath = ref('');
const items = ref([]);
const breadcrumbs = ref([]);
const loading = ref(false);
const pathInput = ref('');
const drives = ref([]);
const currentDrive = ref('');
const lastPath = ref(''); // 持久化上次浏览路径，下次打开时恢复

const updateDriveFromPath = (dirPath) => {
  const match = dirPath.match(/^([A-Za-z]:\\|\\\\)/);
  currentDrive.value = match ? match[1].toUpperCase() : '';
};

const loadDir = async (dirPath) => {
  loading.value = true;
  try {
    items.value = await ajaxBack('/files/browse', { path: dirPath });
    currentPath.value = dirPath;
    pathInput.value = dirPath;
    updateDriveFromPath(dirPath);
    updateBreadcrumbs(dirPath);
  } catch {
    items.value = [];
  } finally {
    loading.value = false;
  }
};

const loadDrives = async () => {
  try {
    const list = await ajaxBack('/files/drives');
    drives.value = Array.isArray(list) ? list : [];
  } catch {
    drives.value = [];
  }
};

const openDialog = () => {
  dialogVisible.value = true;
  // 编辑场景从当前路径开始，新增场景恢复上次浏览位置，再退到首个盘符
  const startPath = props.modelValue || lastPath.value || drives.value[0] || 'C:\\';
  loadDir(startPath);
};

const handleDriveChange = (drive) => {
  if (drive) loadDir(drive);
};

const handlePathJump = () => {
  const target = pathInput.value.trim();
  if (target) loadDir(target);
};

const updateBreadcrumbs = (dirPath) => {
  breadcrumbs.value = dirPath.split(/[\\/]/).filter(Boolean);
};

const navigateTo = (index) => {
  const parts = currentPath.value.split(/[\\/]/).filter(Boolean);
  const target = parts.slice(0, index + 1).join('\\') + '\\';
  loadDir(target);
};

const handleRowClick = (row) => {
  if (row.isDirectory) loadDir(row.path);
};

const handleConfirm = () => {
  if (!currentPath.value) return;
  emit('update:modelValue', currentPath.value);
  lastPath.value = currentPath.value;
  dialogVisible.value = false;
};

watch(dialogVisible, (val) => {
  if (val && drives.value.length === 0) loadDrives();
});
</script>

<style scoped>
.dir-picker-input {
  width: 100%;
  cursor: pointer;
}
.dir-picker-input :deep(.el-input__wrapper) {
  width: 100%;
  cursor: pointer;
}
.dir-picker-body {
  height: 400px;
  display: flex;
  flex-direction: column;
}
.dir-picker-path-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.dir-picker-drive-select {
  width: 120px;
  flex-shrink: 0;
}
.dir-picker-nav {
  margin-bottom: 12px;
  padding: 8px 12px;
  background: var(--el-fill-color-light, #f5f7fa);
  border-radius: 4px;
}
.dir-picker-nav :deep(.el-breadcrumb__item) {
  cursor: pointer;
}
.item-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>
