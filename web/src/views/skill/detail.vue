<!-- views/skill/detail.vue — Skill 详情面板：元信息 + 操作 + 文件树浏览/预览/编辑 -->
<template>
  <div class="detail-panel">
    <BrandEmpty v-if="!skill" :text="$t('skill.selectHint')" />
    <template v-else>
      <div class="detail-header">
        <h3 class="detail-title">{{ displayTitle }}</h3>
        <div class="detail-tags">
          <el-tag v-for="tag in skill.tags || []" :key="tag" size="small" type="warning" effect="plain">{{ tag }}</el-tag>
          <el-tag size="small" :type="isLocal ? 'success' : 'primary'" effect="light">{{ sourceLabel }}</el-tag>
        </div>
      </div>

      <p class="detail-remark" :class="{ 'detail-remark--empty': !skill.remark }">{{ skill.remark || $t('skill.noRemark') }}</p>

      <div class="detail-actions">
        <el-button size="small" type="success" :icon="Setting" :disabled="isLocal" @click="openInfo">{{ $t('skill.editInfo') }}</el-button>
        <el-button size="small" :icon="Sort" :disabled="isLocal" @click="openSort">{{ sortOrderDisplay }}</el-button>
        <el-button size="small" type="danger" :icon="Delete" @click="onRemove">{{ $t('common.delete') }}</el-button>
        <el-button size="small" type="primary" :icon="Refresh" :disabled="isLocal" @click="onUpdate">{{ $t('skill.update') }}</el-button>
      </div>

      <div class="detail-meta">
        <span>{{ $t('skill.sourceLabel') }}：{{ sourceLabel }}</span>
        <span>{{ $t('skill.scope') }}：{{ scopeLabel }}</span>
        <span>{{ $t('skill.version') }}：{{ skill.version || '-' }}</span>
      </div>
      <div class="detail-meta">
        <span class="detail-path mono" :title="skill.path">{{ $t('skill.path') }}：{{ skill.path }}</span>
      </div>
      <div v-if="skill.description" class="detail-desc">{{ skill.description }}</div>

      <div class="file-section">
        <div class="file-tree-col">
          <div class="file-section-title">{{ $t('skill.files') }}（{{ fileList.length }}）</div>
          <div class="file-tree-scroll">
            <el-tree
              v-if="treeData.length"
              ref="treeRef"
              node-key="path"
              :data="treeData"
              :props="{ children: 'children', label: 'label' }"
              highlight-current
              default-expand-all
              @node-click="onNodeClick"
            >
              <template #default="{ data }">
                <div class="tree-node" :class="{ 'tree-node--file': !data.isDir }">
                  <span>{{ data.isDir ? '📁' : '📄' }}</span>
                  <span class="tree-node-label">{{ data.label }}</span>
                </div>
              </template>
            </el-tree>
            <BrandEmpty v-else :text="$t('skill.noFiles')" />
          </div>
        </div>

        <div class="file-viewer-col">
          <template v-if="activeFile">
            <div class="file-viewer-head">
              <span class="mono file-path" :title="activeFile">{{ activeFile }}</span>
              <div class="file-viewer-actions">
                <el-button v-if="editable && !isLocal" size="small" :icon="EditPen" @click="openEditFile">{{ $t('skill.editFile') }}</el-button>
                <el-button v-if="activeFile !== 'SKILL.md' && !isLocal" size="small" type="danger" plain :icon="Delete" @click="onRemoveFile">{{ $t('common.delete') }}</el-button>
              </div>
            </div>
            <div v-loading="contentLoading" class="file-viewer-body">
              <FilePreview :path="activeFile" :content="fileContent" />
            </div>
          </template>
          <BrandEmpty v-else :text="$t('skill.selectFileHint')" />
        </div>
      </div>

      <!-- 编辑信息 -->
      <el-dialog v-model="infoVisible" :title="$t('skill.editInfoTitle')" width="520px" :close-on-click-modal="false">
        <el-form label-position="top">
          <el-form-item :label="$t('skill.name')">
            <el-input v-model="infoForm.name" maxlength="200" />
          </el-form-item>
          <el-form-item :label="$t('skill.description')">
            <el-input v-model="infoForm.description" type="textarea" :rows="2" maxlength="2000" />
          </el-form-item>
          <el-form-item :label="$t('skill.alias')">
            <el-input v-model="infoForm.alias" :placeholder="$t('skill.aliasPlaceholder')" maxlength="64" />
          </el-form-item>
          <el-form-item :label="$t('skill.remark')">
            <el-input v-model="infoForm.remark" type="textarea" :rows="3" :placeholder="$t('skill.remarkPlaceholder')" maxlength="2000" />
          </el-form-item>
          <el-form-item :label="$t('skill.tags')">
            <el-input v-model="infoForm.tags" :placeholder="$t('skill.tagsPlaceholder')" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="infoVisible = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="onSaveInfo">{{ $t('common.confirm') }}</el-button>
        </template>
      </el-dialog>

      <!-- 排序值 -->
      <el-dialog v-model="sortVisible" :title="$t('skill.sortOrderTitle')" width="380px" :close-on-click-modal="false">
        <el-form label-position="top">
          <el-form-item :label="$t('skill.sortOrder')">
            <el-input-number v-model="sortValue" :min="0" :max="99999" :step="1" style="width:100%" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="sortVisible = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="onSaveSort">{{ $t('common.confirm') }}</el-button>
        </template>
      </el-dialog>

      <!-- 编辑文件 -->
      <el-dialog v-model="editFileVisible" :title="$t('skill.editFileTitle')" width="760px" top="6vh" :close-on-click-modal="false">
        <div class="mono edit-file-path">{{ activeFile }}</div>
        <el-input v-model="editContent" type="textarea" :rows="18" resize="vertical" class="edit-file-textarea" />
        <template #footer>
          <el-button @click="editFileVisible = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="saving" @click="onSaveFile">{{ $t('common.save') }}</el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Setting, Sort, Delete, Refresh, EditPen } from '@element-plus/icons-vue';
import { getSkillFiles, readSkillFile, saveSkillFile, removeSkillFile, removeSkill, updateSkillMeta, updateSkillSort } from '@/api/skill';
import { getPreviewMode } from '@/components/file/utils';
import FilePreview from '@/components/file/preview.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const props = defineProps({
  skill: { type: Object, default: null },
});
const emit = defineEmits(['refresh', 'openUpdate']);
const { t } = useI18n({ useScope: 'global' });

const saving = ref(false);
const fileList = ref([]);
const activeFile = ref('');
const fileContent = ref('');
const contentLoading = ref(false);
const treeRef = ref(null);

const isLocal = computed(() => !!props.skill && String(props.skill.id).startsWith('local-'));
const displayTitle = computed(() => (props.skill ? (props.skill.alias || props.skill.name || props.skill.slug || '-') : ''));
const sourceLabel = computed(() => {
  if (!props.skill) return '-';
  const src = props.skill.source || 'local';
  const key = `skill.source.${src}`;
  const label = t(key);
  return label === key ? src : label;
});
const scopeLabel = computed(() => {
  if (!props.skill) return '-';
  return props.skill.project || props.skill.projectId || '-';
});
const sortOrderDisplay = computed(() => {
  const v = typeof props.skill?.sort_order === 'number' ? props.skill.sort_order : 0;
  return v === 0 ? t('skill.sortOrderDefault') : t('skill.sortOrder', { value: v });
});
const editable = computed(() => {
  const ext = activeFile.value.split('.').pop()?.toLowerCase() || '';
  const textExts = ['md', 'markdown', 'txt', 'json', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'py', 'sh', 'ps1', 'yml', 'yaml', 'toml', 'ini', 'html', 'css', 'xml', 'sql'];
  return textExts.includes(ext) || getPreviewMode(activeFile.value) !== 'text';
});

const treeData = computed(() => {
  const root = [];
  const dirMap = new Map();
  fileList.value.forEach((item) => {
    const p = typeof item === 'string' ? item : (item.path || '');
    const segments = p.split('/').filter(Boolean);
    let currentChildren = root;
    let currentPath = '';
    segments.forEach((segment, index) => {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      const isDir = index < segments.length - 1;
      let node = dirMap.get(currentPath);
      if (!node) {
        node = { path: currentPath, label: segment, isDir, children: [] };
        dirMap.set(currentPath, node);
        currentChildren.push(node);
      }
      if (isDir) currentChildren = node.children;
    });
  });
  const sortNodes = (nodes) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    nodes.forEach((n) => { if (n.children?.length) sortNodes(n.children); });
  };
  sortNodes(root);
  return root;
});

const loadFiles = async () => {
  if (!props.skill) return;
  try {
    const files = await getSkillFiles(props.skill.id);
    fileList.value = Array.isArray(files) ? files : [];
  } catch { fileList.value = []; }
  if (!activeFile.value || !fileList.value.includes(activeFile.value)) {
    activeFile.value = '';
    fileContent.value = '';
    if (fileList.value.includes('SKILL.md')) loadContent('SKILL.md');
  }
};

const loadContent = async (filePath) => {
  if (!props.skill || !filePath) return;
  contentLoading.value = true;
  activeFile.value = filePath;
  try {
    const content = await readSkillFile(props.skill.id, filePath);
    fileContent.value = typeof content === 'string' ? content : '';
  } catch { fileContent.value = ''; } finally { contentLoading.value = false; }
};

const onNodeClick = (data) => {
  if (!data || data.isDir) return;
  loadContent(data.path);
};

watch(() => props.skill && props.skill.id, () => {
  fileList.value = [];
  activeFile.value = '';
  fileContent.value = '';
  if (props.skill) loadFiles();
}, { immediate: true });

// ─── 编辑信息 ───
const infoVisible = ref(false);
const infoForm = reactive({ name: '', description: '', alias: '', remark: '', tags: '' });
const openInfo = () => {
  if (!props.skill) return;
  Object.assign(infoForm, {
    name: props.skill.name || '',
    description: props.skill.description || '',
    alias: props.skill.alias || '',
    remark: props.skill.remark || '',
    tags: (props.skill.tags || []).join(', '),
  });
  infoVisible.value = true;
};
const onSaveInfo = async () => {
  saving.value = true;
  try {
    await updateSkillMeta(props.skill.id, {
      name: infoForm.name,
      description: infoForm.description,
      alias: infoForm.alias,
      remark: infoForm.remark,
      tags: infoForm.tags,
    });
    ElMessage.success(t('message.saveSuccess'));
    infoVisible.value = false;
    emit('refresh');
  } catch { /* 请求层已提示 */ } finally { saving.value = false; }
};

// ─── 排序 ───
const sortVisible = ref(false);
const sortValue = ref(0);
const openSort = () => {
  sortValue.value = typeof props.skill?.sort_order === 'number' ? props.skill.sort_order : 0;
  sortVisible.value = true;
};
const onSaveSort = async () => {
  saving.value = true;
  try {
    await updateSkillSort(props.skill.id, Number(sortValue.value) || 0);
    ElMessage.success(t('message.saveSuccess'));
    sortVisible.value = false;
    emit('refresh');
  } catch { /* 请求层已提示 */ } finally { saving.value = false; }
};

// ─── 更新 / 删除 ───
const onUpdate = () => {
  if (!props.skill || isLocal.value) return;
  emit('openUpdate', props.skill);
};
const onRemove = async () => {
  if (!props.skill) return;
  try {
    await ElMessageBox.confirm(t('skill.confirmDeleteSkill', { name: displayTitle.value }), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeSkill(props.skill.id);
    ElMessage.success(t('message.deleteSuccess'));
    emit('refresh');
  } catch { /* 请求层已提示 */ }
};

// ─── 文件编辑 / 删除 ───
const editFileVisible = ref(false);
const editContent = ref('');
const openEditFile = async () => {
  if (!activeFile.value) return;
  try {
    const content = await readSkillFile(props.skill.id, activeFile.value);
    editContent.value = typeof content === 'string' ? content : '';
    editFileVisible.value = true;
  } catch { /* 请求层已提示 */ }
};
const onSaveFile = async () => {
  saving.value = true;
  try {
    await saveSkillFile(props.skill.id, activeFile.value, editContent.value);
    ElMessage.success(t('skill.saveFileSuccess'));
    editFileVisible.value = false;
    await loadContent(activeFile.value);
    emit('refresh');
  } catch { /* 请求层已提示 */ } finally { saving.value = false; }
};
const onRemoveFile = async () => {
  if (!props.skill || !activeFile.value) return;
  const target = activeFile.value;
  try {
    await ElMessageBox.confirm(t('skill.confirmDeleteFile', { path: target }), t('common.confirm_delete'), { type: 'warning' });
  } catch { return; }
  try {
    await removeSkillFile(props.skill.id, target);
    ElMessage.success(t('message.deleteSuccess'));
    activeFile.value = '';
    fileContent.value = '';
    await loadFiles();
    emit('refresh');
  } catch { /* 请求层已提示 */ }
};

defineExpose({ reload: loadFiles });
</script>

<style scoped>
.detail-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px;
}
.detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.detail-title {
  margin: 0;
  font-size: 20px;
  color: var(--text-primary);
}
.detail-tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.detail-remark {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.7;
  white-space: pre-wrap;
}
.detail-remark--empty {
  color: var(--text-tertiary);
}
.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
  color: var(--text-secondary);
}
.detail-path {
  word-break: break-all;
}
.detail-desc {
  font-size: 13px;
  color: var(--text-secondary);
  background: var(--el-fill-color-light);
  border-radius: 6px;
  padding: 8px 10px;
  white-space: pre-wrap;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.file-section {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 12px;
  min-height: 360px;
  flex: 1;
  border-top: 1px solid var(--border);
  padding-top: 12px;
}
.file-tree-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.file-section-title {
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--el-fill-color-light);
  border-bottom: 1px solid var(--border);
}
.file-tree-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 4px;
}
.tree-node {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.tree-node--file {
  color: var(--text-primary);
}
.file-viewer-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.file-viewer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  background: var(--el-fill-color-light);
  border-bottom: 1px solid var(--border);
}
.file-path {
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-viewer-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.file-viewer-body {
  flex: 1;
  min-height: 280px;
  overflow: auto;
}
.edit-file-path {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 8px;
}
.edit-file-textarea :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 13px;
  line-height: 1.6;
}
</style>
