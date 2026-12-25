<!-- run.vue — 一键执行确认弹窗：临时覆盖参数（不写入脚本配置）、指定本次关联 Bug / 计划 -->
<template>
  <el-dialog v-model="isShow" :title="$t('script.runDialogTitle')" width="680px" @close="onClose">
    <template v-if="script">
      <div class="run-script-summary">
        <div class="run-script-name">{{ script.name }}</div>
        <div class="run-script-cmd mono">{{ previewCommand }}</div>
      </div>

      <el-alert v-if="isHighRisk" :title="$t('script.runGateWarning')" type="warning" :closable="false" show-icon class="run-gate-alert" />

      <el-form label-width="110px" label-position="left">
        <el-form-item v-if="isHighRisk" :label="$t('script.runConfirmNote')" required>
          <el-input
            v-model="form.confirm_note"
            type="textarea"
            :rows="2"
            :placeholder="$t('script.runConfirmNotePlaceholder')"
          />
        </el-form-item>
        <el-form-item :label="$t('script.runParams')">
          <el-input
            v-model="paramsText"
            type="textarea"
            :rows="5"
            class="mono-input"
            :placeholder="$t('script.runParamsPlaceholder')"
          />
          <div class="field-hint">{{ $t('script.runParamsHint') }}</div>
        </el-form-item>

        <el-form-item :label="$t('testrun.bug')">
          <el-select v-model="form.bug_id" filterable clearable style="width:100%" :placeholder="$t('script.runBugPlaceholder')" @change="onBugChange">
            <el-option-group v-if="linkedBugOptions.length" :label="$t('script.linkedGroup')">
              <el-option v-for="o in linkedBugOptions" :key="'lb-' + o.value" :label="o.label" :value="o.value" />
            </el-option-group>
            <el-option-group :label="$t('script.allBugGroup')">
              <el-option v-for="o in otherBugOptions" :key="'ab-' + o.value" :label="o.label" :value="o.value" />
            </el-option-group>
          </el-select>
        </el-form-item>

        <el-form-item :label="$t('testrun.plan')">
          <div class="plan-row">
            <el-select v-model="form.plan_id" filterable clearable style="flex:1" :placeholder="$t('script.runPlanPlaceholder')" @change="planTouched = true">
              <el-option v-for="o in planOptions" :key="o.value" :label="o.label" :value="o.value" />
            </el-select>
            <el-button size="small" :disabled="!form.plan_id" @click="fillPlanParam">{{ $t('script.fillPlanParam') }}</el-button>
          </div>
          <div class="field-hint">{{ $t('script.runPlanHint') }}</div>
        </el-form-item>
      </el-form>
    </template>

    <template #footer>
      <el-button @click="hideDialog">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="submitting" @click="onSubmit">
        <el-icon><VideoPlay /></el-icon>{{ $t('script.runStart') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { VideoPlay } from '@element-plus/icons-vue';
import { ajaxBack, ajaxBackAll } from '@/utils/request';
import { runScript } from '@/api/script';
import { compositionDialogBase } from '@/composition/dialog/Base';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['started']);

const { isShow, showDialogByData, hideDialog } = compositionDialogBase();

const script = ref(null);
const bugs = ref([]);
const plans = ref([]);
const links = ref([]);
const submitting = ref(false);
const planTouched = ref(false);
const paramsText = ref('');
const form = reactive({ bug_id: null, plan_id: null, confirm_note: '' });
const isHighRisk = computed(() => script.value?.gate === 'confirm');

const bugLabel = (b) => `${b.id} · ${b.title}`;
const planLabel = (p) => `${p.id} · ${p.title}`;

const linkedBugIds = computed(() => links.value.filter((l) => l.source_type === 'bug').map((l) => l.source_id));
const linkedBugOptions = computed(() => {
  const set = new Set(linkedBugIds.value);
  return bugs.value.filter((b) => set.has(b.id)).map((b) => ({ value: b.id, label: bugLabel(b) }));
});
const otherBugOptions = computed(() => {
  const set = new Set(linkedBugIds.value);
  return bugs.value.filter((b) => !set.has(b.id)).map((b) => ({ value: b.id, label: bugLabel(b) }));
});
const planOptions = computed(() => plans.value.map((p) => ({ value: p.id, label: planLabel(p) })));

const parsedParams = computed(() => {
  try { return JSON.parse(paramsText.value || '{}'); } catch { return null; }
});

const secretKeySet = computed(() => {
  const declared = Array.isArray(script.value?.secret_params) ? script.value.secret_params : [];
  const p = parsedParams.value || {};
  return new Set([
    ...declared,
    ...Object.keys(p).filter((k) => /token|secret|password|passwd|api[_-]?key|pwd/i.test(k)),
  ]);
});

const previewCommand = computed(() => {
  if (!script.value) return '';
  const p = parsedParams.value;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return script.value.command;
  const args = Object.entries(p).map(([k, v]) => `${k}=${secretKeySet.value.has(k) ? '***' : v}`);
  return [script.value.command, ...args].join(' ');
});

const onBugChange = (val) => {
  if (planTouched.value) return;
  const b = bugs.value.find((x) => x.id === val);
  form.plan_id = b?.plan_id || null;
};

const fillPlanParam = () => {
  const cur = parsedParams.value && typeof parsedParams.value === 'object' && !Array.isArray(parsedParams.value)
    ? { ...parsedParams.value } : {};
  cur['--plan'] = form.plan_id;
  paramsText.value = JSON.stringify(cur, null, 2);
};

const onSubmit = async () => {
  let params;
  try { params = paramsText.value.trim() ? JSON.parse(paramsText.value) : {}; } catch {
    ElMessage.warning(t('script.paramsInvalid'));
    return;
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    ElMessage.warning(t('script.paramsInvalid'));
    return;
  }
  for (const v of Object.values(params)) {
    if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) {
      ElMessage.warning(t('script.paramsValueInvalid'));
      return;
    }
  }
  const confirmNote = form.confirm_note.trim();
  if (isHighRisk.value && !confirmNote) {
    ElMessage.warning(t('script.runConfirmNoteRequired'));
    return;
  }
  submitting.value = true;
  try {
    const payload = {
      params,
      bug_id: form.bug_id || null,
      plan_id: form.plan_id || null,
    };
    if (isHighRisk.value) {
      payload.confirm = true;
      payload.confirm_note = confirmNote;
    }
    const run = await runScript(script.value.id, payload);
    emit('started', run);
    hideDialog();
  } catch { /* 错误已由 request 层提示 */ } finally { submitting.value = false; }
};

const onClose = () => { script.value = null; links.value = []; };

const showDialogByDataExternal = async (v, data) => {
  showDialogByData(v, data);
  script.value = data;
  planTouched.value = false;
  paramsText.value = JSON.stringify(data.params && typeof data.params === 'object' ? data.params : {}, null, 2);
  form.bug_id = null;
  form.plan_id = null;
  form.confirm_note = '';
  try {
    const [bugList, planList, linkList] = await Promise.all([
      ajaxBackAll('/bugs', { project_id: data.project_id }),
      ajaxBackAll('/plans', { project_id: data.project_id }),
      ajaxBackAll('/links', { project_id: data.project_id, script_id: data.id }),
    ]);
    bugs.value = Array.isArray(bugList) ? bugList : [];
    plans.value = Array.isArray(planList) ? planList : [];
    links.value = Array.isArray(linkList) ? linkList : [];
    const firstBug = links.value.find((l) => l.source_type === 'bug');
    const firstPlan = links.value.find((l) => l.source_type === 'plan');
    form.bug_id = firstBug?.source_id || null;
    const b = bugs.value.find((x) => x.id === form.bug_id);
    form.plan_id = firstPlan?.source_id || b?.plan_id || null;
  } catch {
    bugs.value = []; plans.value = []; links.value = [];
  }
};

defineExpose({ showDialogByData: showDialogByDataExternal });
</script>

<style scoped>
.run-script-summary { margin-bottom: 14px; }
.run-gate-alert { margin-bottom: 14px; }
.run-script-name { font-size: 14px; font-weight: 600; color: var(--text-primary); margin-bottom: 6px; }
.run-script-cmd {
  font-size: 12px; color: var(--text-secondary); background: var(--bg-secondary);
  border: 1px solid var(--border); border-radius: 4px; padding: 6px 8px; word-break: break-all;
}
.mono-input :deep(textarea) { font-family: Consolas, Monaco, monospace; font-size: 12px; }
.field-hint { font-size: 12px; color: var(--text-tertiary); line-height: 1.5; margin-top: 4px; }
.plan-row { display: flex; align-items: center; gap: 8px; width: 100%; }
</style>
