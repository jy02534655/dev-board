<!-- views/skill/install.vue — Skill 安装 / 更新弹窗（固定安装到当前项目）+ SSE 进度浮层 -->
<template>
  <el-dialog
    v-model="visible"
    :title="isUpdate ? $t('skill.updateTitle') : $t('skill.install')"
    width="820px"
    top="6vh"
    :close-on-click-modal="false"
    @close="onDialogClose"
  >
    <el-form ref="formRef" :model="formData" label-position="top">
      <div class="install-layout">
        <!-- 左侧：安装方式 -->
        <div class="install-left">
          <el-tabs v-model="formData.type">
            <el-tab-pane name="github" :label="$t('skill.installMode.github')" />
            <el-tab-pane name="githubPath" :label="$t('skill.installMode.githubPath')" />
            <el-tab-pane name="zip" :label="$t('skill.installMode.zip')" />
          </el-tabs>

          <!-- GitHub 仓库 -->
          <div v-if="formData.type === 'github'" class="install-config">
            <el-form-item :label="$t('skill.repoUrl')" required>
              <el-input v-model="formData.repoUrl" :placeholder="$t('skill.repoUrlPlaceholder')" />
            </el-form-item>
            <el-form-item :label="$t('skill.skillPath')">
              <el-input v-model="formData.skillPath" :placeholder="$t('skill.skillPathPlaceholder')" />
            </el-form-item>
            <el-form-item>
              <el-input v-model="formData.smartInput" :placeholder="$t('skill.smartInputPlaceholder')" size="small">
                <template #append>
                  <el-button :disabled="!formData.smartInput.trim()" @click="parseSmartInput">{{ $t('skill.parse') }}</el-button>
                </template>
              </el-input>
            </el-form-item>
          </div>

          <!-- GitHub Tree 路径 -->
          <div v-else-if="formData.type === 'githubPath'" class="install-config">
            <el-form-item :label="$t('skill.githubPathUrl')" required>
              <el-input v-model="formData.githubTreeUrl" :placeholder="$t('skill.githubPathPlaceholder')" />
            </el-form-item>
          </div>

          <!-- ZIP -->
          <div v-else class="install-config">
            <el-form-item :label="$t('skill.zipPath')">
              <el-input v-model="formData.zipPath" :placeholder="$t('skill.zipPathPlaceholder')" />
            </el-form-item>
            <el-form-item :label="$t('skill.zipUrl')">
              <el-input v-model="formData.zipUrl" :placeholder="$t('skill.zipUrlPlaceholder')" />
            </el-form-item>
            <el-form-item :label="$t('skill.zipSkillName')">
              <el-input v-model="formData.zipSkillName" :placeholder="$t('skill.zipSkillNamePlaceholder')" />
            </el-form-item>
          </div>
        </div>

        <!-- 右侧：目标项目 / 排序 / 代理 -->
        <div class="install-right">
          <el-form-item :label="$t('skill.targetProject')">
            <div class="target-project">
              <template v-if="targetProject">
                <span class="target-project-name">{{ targetProject.name }}</span>
                <span class="target-project-path mono" :title="targetProject.path">{{ targetProject.path }}</span>
              </template>
              <span v-else class="target-project-none">{{ $t('skill.noCurrentProject') }}</span>
            </div>
          </el-form-item>

          <el-form-item :label="$t('skill.sortOrder')">
            <el-input-number v-model="formData.sortOrder" :min="0" :max="99999" :step="1" size="small" style="width:100%" :disabled="isUpdate" />
          </el-form-item>

          <el-form-item :label="$t('skill.proxySelect')">
            <el-select v-model="formData.proxyId" :placeholder="$t('skill.proxySelectPlaceholder')" clearable style="width:100%">
              <el-option v-for="p in proxies" :key="p.id" :label="`${p.alias} (${p.type}://${p.host}:${p.port})`" :value="p.id" />
            </el-select>
          </el-form-item>
        </div>
      </div>
    </el-form>

    <template #footer>
      <el-button @click="visible = false">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="submitting" @click="onSubmit">{{ $t('common.confirm') }}</el-button>
    </template>
  </el-dialog>

  <!-- 安装进度浮层 -->
  <el-dialog
    v-model="progressVisible"
    :title="$t('skill.progressTitle')"
    width="680px"
    top="8vh"
    :close-on-click-modal="false"
    :close-on-press-escape="!running"
    :show-close="!running"
    @close="onProgressClose"
  >
    <div class="progress-step">
      <span class="progress-step-icon">{{ running ? '⏳' : (progressStatus === 'success' ? '✅' : (progressStatus === 'exception' ? '❌' : 'ℹ️')) }}</span>
      <span class="progress-step-label">{{ stageLabel }}</span>
      <span class="progress-step-detail">{{ stageDetail }}</span>
    </div>
    <el-progress :percentage="percent" :status="progressStatus" :stroke-width="14" />
    <div ref="logBoxRef" class="progress-log">
      <div v-for="(line, i) in logs" :key="i" class="progress-log-line" :class="{ 'is-error': line.level === 'ERROR' }">{{ line.message }}</div>
      <div v-if="!logs.length" class="progress-log-empty">{{ $t('skill.waitingStart') }}</div>
    </div>
    <template #footer>
      <el-button :disabled="running" type="primary" @click="progressVisible = false">{{ $t('skill.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive, computed, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { installSkill, updateSkill, skillInstallSseUrl } from '@/api/skill';

const props = defineProps({
  currentProject: { type: Object, default: null },
  proxies: { type: Array, default: () => [] },
});
const emit = defineEmits(['success']);
const { t } = useI18n({ useScope: 'global' });

const visible = ref(false);
const isUpdate = ref(false);
const updateSkillId = ref(null);
const updateProjectId = ref(null);
const submitting = ref(false);
const formRef = ref(null);

const formData = reactive({
  type: 'github',
  repoUrl: '',
  skillPath: '',
  smartInput: '',
  githubTreeUrl: '',
  zipPath: '',
  zipUrl: '',
  zipSkillName: '',
  proxyId: '',
  sortOrder: 0,
});

const targetProject = computed(() => {
  if (isUpdate.value) {
    // 更新场景：以 Skill 自身所属项目为准（列表本就按当前项目过滤，二者一致）
    return props.currentProject;
  }
  return props.currentProject;
});

const defaultProxyId = () => {
  const def = props.proxies.find((p) => p.default) || null;
  return def ? def.id : '';
};

const resetForm = () => {
  Object.assign(formData, {
    type: 'github',
    repoUrl: '',
    skillPath: '',
    smartInput: '',
    githubTreeUrl: '',
    zipPath: '',
    zipUrl: '',
    zipSkillName: '',
    proxyId: defaultProxyId(),
    sortOrder: 0,
  });
};

const openInstall = () => {
  if (!props.currentProject) return;
  isUpdate.value = false;
  updateSkillId.value = null;
  updateProjectId.value = null;
  resetForm();
  visible.value = true;
};

const openUpdate = (skill) => {
  if (!skill) return;
  isUpdate.value = true;
  updateSkillId.value = skill.id;
  updateProjectId.value = skill.projectId || skill.project_id || null;
  const params = skill.installParams || {};
  resetForm();
  formData.type = params.type || 'github';
  formData.repoUrl = params.repoUrl || '';
  formData.skillPath = params.skillPath || '';
  formData.githubTreeUrl = params.githubTreeUrl || '';
  formData.zipPath = params.zipPath || '';
  formData.zipUrl = params.zipUrl || '';
  formData.zipSkillName = params.zipSkillName || '';
  formData.proxyId = params.proxyId || '';
  visible.value = true;
};

const onDialogClose = () => {
  isUpdate.value = false;
  updateSkillId.value = null;
  updateProjectId.value = null;
};

const parseSmartInput = () => {
  const text = formData.smartInput.trim();
  if (!text) return;
  let match = text.match(/npx\s+skills\s+add\s+(\S+)(?:\s+--skill\s+(\S+))?/);
  if (match) {
    formData.repoUrl = match[1];
    if (match[2]) formData.skillPath = match[2];
    return;
  }
  match = text.match(/^(https?:\/\/\S+)/);
  if (!match) {
    ElMessage.warning(t('skill.parseFailed'));
    return;
  }
  if (match[1].includes('/tree/')) {
    formData.type = 'githubPath';
    formData.githubTreeUrl = match[1];
  } else {
    formData.repoUrl = match[1];
  }
};

// ─── 进度浮层 ───
const progressVisible = ref(false);
const running = ref(false);
const percent = ref(0);
const progressStatus = ref(undefined);
const stageLabel = ref('');
const stageDetail = ref('');
const logs = ref([]);
const logBoxRef = ref(null);
let es = null;

const pushLog = (entry) => {
  logs.value.push(entry);
  nextTick(() => {
    const el = logBoxRef.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
};

const finishProgress = (ok, message) => {
  running.value = false;
  progressStatus.value = ok ? 'success' : 'exception';
  stageLabel.value = ok ? t('skill.installDone') : t('skill.installFailed');
  if (ok) percent.value = 100;
  if (!ok && message) pushLog({ level: 'ERROR', message });
  if (es) { es.close(); es = null; }
  if (ok) emit('success');
};

const startProgress = (streamId) => {
  if (es) { es.close(); es = null; }
  logs.value = [];
  percent.value = 0;
  progressStatus.value = undefined;
  stageLabel.value = t('skill.waitingStart');
  stageDetail.value = '';
  running.value = true;
  progressVisible.value = true;
  visible.value = false;

  es = new EventSource(skillInstallSseUrl(streamId));
  es.addEventListener('progress', (e) => {
    try {
      const p = JSON.parse(e.data);
      if (p.stage && t(`skill.stage.${p.stage}`) !== `skill.stage.${p.stage}`) stageLabel.value = t(`skill.stage.${p.stage}`);
      if (typeof p.percent === 'number' && Number.isFinite(p.percent)) {
        percent.value = Math.max(0, Math.min(100, Math.round(p.percent)));
      }
      stageDetail.value = p.message || '';
    } catch { /* ignore */ }
  });
  es.addEventListener('log', (e) => {
    try { pushLog(JSON.parse(e.data)); } catch { /* ignore */ }
  });
  es.addEventListener('complete', (e) => {
    let data = null;
    try { data = JSON.parse(e.data).data; } catch { /* ignore */ }
    finishProgress(true);
    if (data && data.slug) stageDetail.value = data.path || data.slug;
  });
  es.addEventListener('error', (e) => {
    if (e && typeof e.data === 'string' && e.data) {
      try {
        const d = JSON.parse(e.data);
        finishProgress(false, d.message);
        return;
      } catch { /* ignore */ }
    }
    if (running.value) finishProgress(false, t('message.networkError'));
  });
};

const onProgressClose = () => {
  if (es) { es.close(); es = null; }
  running.value = false;
  emit('success');
};

const onSubmit = async () => {
  const projectId = isUpdate.value ? updateProjectId.value : (props.currentProject?.id || '');
  if (!projectId) {
    ElMessage.warning(t('skill.noCurrentProject'));
    return;
  }
  if (formData.type === 'github' && !formData.repoUrl.trim()) {
    ElMessage.warning(`${t('skill.repoUrl')}：${t('skill.required')}`);
    return;
  }
  if (formData.type === 'githubPath' && !formData.githubTreeUrl.trim()) {
    ElMessage.warning(`${t('skill.githubPathUrl')}：${t('skill.required')}`);
    return;
  }
  if (formData.type === 'zip' && !formData.zipPath.trim() && !formData.zipUrl.trim()) {
    ElMessage.warning(`${t('skill.zipPath')} / ${t('skill.zipUrl')}：${t('skill.required')}`);
    return;
  }
  const payload = {
    type: formData.type,
    projectId,
    proxyId: formData.proxyId || '',
  };
  if (formData.type === 'github') {
    payload.repoUrl = formData.repoUrl.trim();
    payload.skillPath = formData.skillPath.trim();
  } else if (formData.type === 'githubPath') {
    payload.githubTreeUrl = formData.githubTreeUrl.trim();
  } else {
    if (formData.zipPath.trim()) payload.zipPath = formData.zipPath.trim();
    if (formData.zipUrl.trim()) payload.zipUrl = formData.zipUrl.trim();
    payload.zipSkillName = formData.zipSkillName.trim();
  }
  if (!isUpdate.value) payload.sortOrder = Number(formData.sortOrder) || 0;

  submitting.value = true;
  try {
    let res;
    if (isUpdate.value) {
      payload.skillId = updateSkillId.value;
      res = await updateSkill(payload);
    } else {
      res = await installSkill(payload);
    }
    if (res && res.streamId) {
      startProgress(res.streamId);
    } else {
      ElMessage.error(t('message.networkError'));
    }
  } catch { /* 请求层已提示 */ } finally {
    submitting.value = false;
  }
};

defineExpose({ openInstall, openUpdate });
</script>

<style scoped>
.install-layout {
  display: flex;
  gap: 24px;
  min-height: 320px;
}
.install-left {
  flex: 1;
  min-width: 0;
}
.install-right {
  width: 300px;
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  padding-left: 20px;
}
.install-config {
  padding: 4px 0;
}
.target-project {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 10px;
  width: 100%;
  background: var(--el-fill-color-light);
  border-radius: 4px;
  box-sizing: border-box;
}
.target-project-name {
  font-weight: 600;
  font-size: 13px;
  color: var(--text-primary);
}
.target-project-path {
  font-size: 11px;
  color: var(--text-secondary);
  word-break: break-all;
}
.target-project-none {
  font-size: 12px;
  color: var(--text-secondary);
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.progress-step {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 13px;
}
.progress-step-label {
  font-weight: 600;
}
.progress-step-detail {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.progress-log {
  margin-top: 14px;
  height: 220px;
  overflow-y: auto;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
}
.progress-log-line {
  white-space: pre-wrap;
  word-break: break-all;
}
.progress-log-line.is-error {
  color: var(--el-color-danger);
}
.progress-log-empty {
  color: var(--text-tertiary);
}
</style>
