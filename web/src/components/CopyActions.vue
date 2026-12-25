<!-- CopyActions.vue — 编号旁的「主复制 + 场景下拉」按钮组：主按钮一键复制最常用话术，下拉提供常用场景，末项固定「复制编号」 -->
<template>
  <span class="copy-actions" @click.stop>
    <el-tooltip :content="primaryText" placement="top" :show-after="300">
      <button
        type="button"
        class="copy-actions__main"
        :class="{ 'copy-actions__main--done': done }"
        :aria-label="primaryText"
        @click="copyPrimary"
      >
        <el-icon><Check v-if="done" /><CopyDocument v-else /></el-icon>
      </button>
    </el-tooltip>
    <el-dropdown
      trigger="click"
      placement="bottom-start"
      popper-class="copy-actions-popper"
      @command="onCommand"
      @visible-change="onVisibleChange"
    >
      <button
        type="button"
        class="copy-actions__caret"
        :class="{ 'copy-actions__caret--open': open }"
        :aria-label="t('common.copyActions.menu')"
      >
        <el-icon><ArrowDown /></el-icon>
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item
            v-for="scene in menuScenes"
            :key="scene"
            :command="scene"
            :title="sceneText(scene)"
          >{{ sceneLabel(scene) }}</el-dropdown-item>
          <el-dropdown-item divided command="__id__" :title="String(id)">{{ t('common.copyId') }}</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
  </span>
</template>

<script setup>
import { ref, computed, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { CopyDocument, Check, ArrowDown } from '@element-plus/icons-vue';
import { copyText } from '@/utils/clipboard';

const props = defineProps({
  /** 记录编号（需求 / 计划 / Bug / 资料 / 测试脚本 id） */
  id: { type: [String, Number], required: true },
  /** 类型：requirement / plan / bug / doc / script */
  type: { type: String, required: true },
});

const { t } = useI18n({ useScope: 'global' });

// 各类型的场景顺序：首个为主按钮文案，其余进下拉菜单，末项固定「复制编号」
const SCENES = {
  requirement: ['toPlan', 'adjust', 'archive', 'review', 'linkDoc'],
  plan: ['toTasks', 'checkReal', 'adjust', 'genScript', 'pause', 'archive'],
  bug: ['fix', 'repro', 'verify', 'adjust', 'archive'],
  doc: ['summarize', 'toRequirement', 'toPlan', 'archive'],
  script: ['run', 'analyzeFail', 'adjust', 'archive'],
};

const done = ref(false);
const open = ref(false);
let timer = null;

const primaryScene = computed(() => (SCENES[props.type] || [])[0] || '');
const menuScenes = computed(() => (SCENES[props.type] || []).slice(1));
const primaryText = computed(() => (primaryScene.value ? sceneText(primaryScene.value) : String(props.id)));

const sceneLabel = (scene) => t(`common.copyActions.${props.type}.${scene}Label`);
const sceneText = (scene) => t(`common.copyActions.${props.type}.${scene}`, { id: String(props.id) });

const onVisibleChange = (v) => { open.value = v; };

const flashDone = () => {
  done.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => { done.value = false; }, 1500);
};

const copyPrimary = async () => {
  const ok = await copyText(primaryText.value);
  if (!ok) {
    ElMessage.warning(t('common.copyFailed'));
    return;
  }
  ElMessage.success(`${t('common.copied')}：${sceneLabel(primaryScene.value)}`);
  flashDone();
};

const onCommand = async (command) => {
  const isId = command === '__id__';
  const text = isId ? String(props.id) : sceneText(command);
  const ok = await copyText(text);
  if (!ok) {
    ElMessage.warning(t('common.copyFailed'));
    return;
  }
  ElMessage.success(`${t('common.copied')}：${isId ? String(props.id) : sceneLabel(command)}`);
};

onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.copy-actions {
  display: inline-flex;
  align-items: stretch;
  height: 20px;
  margin-left: 6px;
  vertical-align: middle;
  flex: none;
}
.copy-actions__main,
.copy-actions__caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border);
  background: var(--bg-card, #fff);
  color: var(--text-tertiary);
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}
.copy-actions__main { width: 22px; border-radius: 3px 0 0 3px; border-right: none; }
.copy-actions__caret { width: 16px; border-radius: 0 3px 3px 0; }
.copy-actions__main:hover,
.copy-actions__caret:hover,
.copy-actions__caret--open { color: var(--accent); border-color: var(--accent); }
.copy-actions__caret:hover,
.copy-actions__caret--open { border-left: 1px solid var(--accent); }
.copy-actions__main--done,
.copy-actions__main--done:hover { color: var(--success, #67c23a); border-color: var(--success, #67c23a); }
.copy-actions :deep(.el-icon) { font-size: 12px; }
.copy-actions :deep(.el-dropdown) { height: 100%; display: inline-flex; }
.copy-actions :deep(.el-tooltip__trigger) { display: inline-flex; height: 100%; }
</style>

<style>
.copy-actions-popper .el-dropdown-menu__item { font-size: 13px; }
</style>
