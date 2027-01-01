<template>
  <div class="brand-empty">
    <el-icon class="brand-empty__icon"><FolderOpened /></el-icon>
    <p class="brand-empty__text">{{ displayText }}</p>
    <p v-if="hint" class="brand-empty__hint">{{ hint }}</p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { FolderOpened } from '@element-plus/icons-vue';

defineOptions({ name: 'BrandEmpty' });
const props = defineProps({
  text: { type: String, default: '' },
  hint: { type: String, default: '' },
});
const { t } = useI18n({ useScope: 'global' });
// 未传 text 时取语言包的「暂无数据」，避免组件内硬编码中文
const displayText = computed(() => props.text || t('common.empty'));
</script>

<style scoped>
.brand-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 40px 20px; text-align: center; gap: 12px;
}
.brand-empty__icon {
  width: 64px; height: 64px; font-size: 48px; color: var(--accent); opacity: 0.55;
}
.brand-empty__text { font-size: var(--text-base); color: var(--text-secondary); margin: 0; }
.brand-empty__hint { font-size: var(--text-sm); color: var(--text-tertiary); margin: 0; max-width: 360px; line-height: var(--leading-normal); }
</style>
