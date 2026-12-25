<!-- CopyId.vue — 编号复制按钮：点击把编号（或路径）写入剪贴板，成功后短暂显示对勾 -->
<template>
  <el-tooltip :content="tip" placement="top" :show-after="200">
    <el-button
      link
      class="copy-id"
      :class="{ 'copy-id--done': done }"
      :aria-label="tip"
      @click.stop="onCopy"
    >
      <el-icon><Check v-if="done" /><CopyDocument v-else /></el-icon>
    </el-button>
  </el-tooltip>
</template>

<script setup>
import { ref, computed, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { CopyDocument, Check } from '@element-plus/icons-vue';
import { copyText } from '@/utils/clipboard';

const props = defineProps({
  /** 要复制的文本（编号 / 路径） */
  text: { type: String, default: '' },
  /** 提示文案，省略时用「复制编号」 */
  label: { type: String, default: '' },
});

const { t } = useI18n({ useScope: 'global' });
const done = ref(false);
let timer = null;

const tip = computed(() => props.label || t('common.copyId'));

const onCopy = async () => {
  if (!props.text) return;
  const ok = await copyText(props.text);
  if (!ok) {
    ElMessage.warning(t('common.copyFailed'));
    return;
  }
  ElMessage.success(`${t('common.copied')} ${props.text}`);
  done.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => { done.value = false; }, 1500);
};

onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.copy-id {
  padding: 0 2px;
  margin-left: 4px;
  height: 18px;
  vertical-align: middle;
  flex: none;
  color: var(--text-tertiary);
}
.copy-id:hover { color: var(--accent); }
.copy-id--done,
.copy-id--done:hover { color: var(--success, #67c23a); }
.copy-id :deep(.el-icon) { font-size: 14px; }
</style>
