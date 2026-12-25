<!-- detail.vue — 需求详情：派生状态、承接计划、测试用例/记录、验收与 Bug 互链 -->
<template>
  <el-dialog
    v-model="isShow"
    :title="$t('requirement.detailTitle')"
    width="min(920px, 94vw)"
    top="4vh"
    :close-on-click-modal="false"
    @close="onClose"
  >
    <template v-if="req">
      <div class="req-head">
        <span class="req-id mono">{{ req.id }}</span>
        <CopyId :text="req.id" />
        <el-tag size="small" type="primary" effect="plain">{{ $t('requirement.kind.' + req.kind) }}</el-tag>
        <el-tag v-if="req.status" size="small" effect="plain">{{ req.status }}</el-tag>
        <el-tag size="small" :type="derivedType(req.derived_status)" effect="dark">
          {{ $t('requirement.derived.' + req.derived_status) }}
        </el-tag>
        <span v-if="req.category" class="req-cat">{{ req.category }}</span>
      </div>
      <h3 class="req-title">{{ req.title }}</h3>
      <div v-if="req.next_action" class="req-next">
        {{ $t('requirement.nextAction') }}：<b>{{ req.next_action }}</b>
      </div>

      <div v-if="req.gaps?.length" class="req-block">
        <div class="req-label">{{ $t('requirement.gaps') }}</div>
        <el-tag v-for="g in req.gaps" :key="g" size="small" type="danger" effect="plain" class="gap-tag">
          {{ $t('requirement.gap.' + g) }}
        </el-tag>
      </div>
      <div v-else class="req-block">
        <div class="req-label">{{ $t('requirement.gaps') }}</div>
        <el-tag size="small" type="success" effect="plain">{{ $t('requirement.noGaps') }}</el-tag>
      </div>

      <div v-if="req.basis" class="req-block">
        <div class="req-label">{{ $t('requirement.basis') }}</div>
        <div class="req-text">{{ req.basis }}</div>
      </div>
      <div v-if="req.impl_status" class="req-block">
        <div class="req-label">{{ $t('requirement.implNote') }}</div>
        <div class="req-text">{{ req.impl_status }}</div>
        <div class="req-hint">{{ $t('requirement.implNoteHint') }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.plans') }}（{{ req.plan_count }}）</div>
        <div v-if="req.plans?.length" class="plan-list">
          <div v-for="p in req.plans" :key="p.id" class="plan-row" @click="$emit('openPlan', p.id)">
            <span class="mono plan-id">{{ p.id }}</span>
            <span class="plan-title">{{ p.title || $t('requirement.planMissing') }}</span>
            <el-tag v-if="!p.title" size="small" type="danger" effect="plain">{{ $t('requirement.planMissing') }}</el-tag>
            <el-tag v-if="p.status" size="small" :type="planType(p.status)" effect="plain">{{ $t('plan.status.' + p.status) }}</el-tag>
            <span class="plan-stat">{{ $t('requirement.testCaseCount') }} {{ p.test_case_count }}</span>
            <span class="plan-stat">{{ $t('requirement.testRunCount') }} {{ p.test_passed_total }}/{{ p.test_run_total }}</span>
            <el-button size="small" link type="primary">{{ $t('common.detail') }}</el-button>
          </div>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noPlans') }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.testCases') }}（{{ req.test_cases?.length || 0 }}）</div>
        <div v-if="req.test_cases?.length" class="chip-wrap">
          <el-tag
            v-for="(c, i) in req.test_cases"
            :key="`${c.plan_id}-${i}`"
            size="small"
            type="primary"
            effect="plain"
            class="chip"
            :title="caseTitle(c)"
            @click="$emit('openCase', casePayload(c))"
          >{{ caseKey(c) }}</el-tag>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noTestCases') }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.testRuns') }}（{{ req.test_runs?.length || 0 }}）</div>
        <div v-if="req.test_runs?.length" class="run-list">
          <div v-for="r in req.test_runs" :key="r.id" class="run-row" @click="$emit('openRun', r.id)">
            <el-tag size="small" :type="runType(r.status)" effect="plain">{{ $t('testrun.status.' + r.status) }}</el-tag>
            <span class="run-kind">{{ r.kind === 'manual' ? $t('testrun.kindManual') : $t('testrun.kindScript') }}</span>
            <span class="run-plan mono" :title="r.plan_title">{{ r.plan_id }}</span>
            <span class="run-time">{{ formatDateTime(r.started_at) }}</span>
            <span class="run-link">{{ $t('testrun.output') }}</span>
          </div>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noTestRuns') }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.acceptances') }}（{{ req.acceptance_total }}）</div>
        <div v-if="req.acceptances?.length" class="chip-wrap">
          <el-tag
            v-for="a in req.acceptances"
            :key="a.key"
            size="small"
            type="success"
            effect="plain"
            class="chip"
            @click="$emit('openAcceptance', a.key)"
          >{{ a.id }}</el-tag>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noAcceptances') }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.bugs') }}（{{ req.bug_ids?.length || 0 }}）</div>
        <div v-if="req.bugs?.length" class="chip-wrap">
          <el-tag
            v-for="b in req.bugs"
            :key="b.id"
            size="small"
            type="warning"
            effect="plain"
            class="chip"
            @click="$emit('goBug', b.id)"
          >{{ b.id }}</el-tag>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noBugs') }}</div>
      </div>

      <div v-if="req.ai_opinion" class="req-block">
        <div class="req-label">{{ $t('ai.opinion') }}</div>
        <div class="req-text">{{ req.ai_opinion }}</div>
      </div>

      <div class="req-block">
        <div class="req-label">{{ $t('requirement.changes') }}</div>
        <div v-if="!changes.length" class="req-hint">{{ $t('requirement.noChanges') }}</div>
        <el-collapse v-else>
          <el-collapse-item v-for="c in changes" :key="c.id" :name="c.id">
            <template #title>
              <div class="change-head">
                <el-tag size="small" type="info" effect="plain">{{ $t('requirement.changeAction.' + c.action) }}</el-tag>
                <span class="change-time">{{ formatDateTime(c.created_at) }}</span>
              </div>
            </template>
            <div v-if="c.changes?.length" class="change-list">
              <div v-for="d in c.changes" :key="d.field" class="change-item">
                <span class="change-field">{{ d.field }}</span>
                <span class="change-old">{{ d.old || '—' }}</span>
                <span class="change-arrow">→</span>
                <span class="change-new">{{ d.new || '—' }}</span>
              </div>
            </div>
          </el-collapse-item>
        </el-collapse>
      </div>
    </template>

    <template #footer>
      <div class="detail-actions">
        <el-button type="primary" @click="$emit('edit', req)">{{ $t('common.edit') }}</el-button>
        <el-button @click="aiChatRef?.show()">{{ $t('ai.askAi') }}</el-button>
        <el-button @click="aiUpdateRef?.show()">{{ $t('ai.adjust') }}</el-button>
        <el-button v-if="canCreatePlan" @click="$emit('createPlan', req)">{{ $t('requirement.createPlan') }}</el-button>
        <el-button v-if="req && req.kind === 'requirement'" :loading="archiving" @click="toggleArchive">
          {{ req.archived ? $t('requirement.unarchive') : $t('requirement.archive') }}
        </el-button>
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>

  <AiIntake
    ref="aiChatRef"
    entity="requirement"
    :project-id="req?.project_id || ''"
    :record-id="req?.key || ''"
    :record-label="req ? (req.id + ' ' + req.title) : ''"
    :quick-actions="['opinion']"
    :apply-fn="applyAiRequirement"
    @opinion-saved="reloadReq"
  />
  <AiUpdate
    ref="aiUpdateRef"
    entity="requirement"
    :id="req?.key || ''"
    :project-id="req?.project_id || ''"
    @updated="onAiAdjusted"
  />
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getRequirement, getRequirementChanges, archiveRequirement, addRequirement, editRequirement } from '@/api/requirement';
import CopyId from '@/components/CopyId.vue';
import AiIntake from '@/components/AiIntake.vue';
import AiUpdate from '@/components/AiUpdate.vue';

const aiChatRef = ref(null);
const aiUpdateRef = ref(null);

// 意见保存后重新拉取需求（ai_opinion 字段在详情展示）
const reloadReq = async () => {
  const row = req.value;
  if (!row?.key) return;
  try { const full = await getRequirement(row.key, row.project_id); if (full) req.value = full; } catch { /* request 层已提示 */ }
};

// AI 调整：把生成的字段写回当前需求，再刷新详情与列表
const onAiAdjusted = async ({ data }) => {
  if (!req.value?.key) return;
  const res = await editRequirement(req.value.key, { project_id: req.value.project_id, ...data });
  if (res) req.value = res;
  ElMessage.success(t('message.saveSuccess'));
  emit('refresh');
};

// AI 录入新需求（与列表页同一创建链路，成功后通知列表刷新）
const applyAiRequirement = async (data) => {
  await addRequirement({
    project_id: req.value?.project_id,
    id: data.id,
    kind: data.kind || 'requirement',
    title: data.title || '(未命名需求)',
    category: data.category || '',
    basis: data.basis || '',
    related: data.related || '',
  });
  ElMessage.success(t('message.saveSuccess'));
  emit('refresh');
};

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['openPlan', 'openCase', 'openRun', 'goBug', 'openAcceptance', 'edit', 'createPlan', 'refresh']);

const isShow = ref(false);
const req = ref(null);
const archiving = ref(false);
const changes = ref([]);

const loadChanges = async (key, projectId) => {
  changes.value = [];
  if (!key || !projectId) return;
  try {
    changes.value = await getRequirementChanges(key, projectId) || [];
  } catch { /* 留痕加载失败不打扰 */ }
};

const derivedType = (s) => ({
  implemented: 'success',
  in_progress: 'primary',
  planned: 'info',
  pending_test: 'warning',
  test_failed: 'danger',
  partial: 'warning',
  archived: 'info',
  unplanned: 'danger',
}[s] || 'info');

const planType = (s) => ({ done: 'success', in_progress: 'primary', planning: 'info', archived: 'info' }[s] || 'info');

// 已实现 / 已归档的需求不再提供「制定计划」，避免把已闭环需求重新拉回未完成
const canCreatePlan = computed(() => (
  req.value?.kind === 'requirement' && !['implemented', 'archived'].includes(req.value?.derived_status)
));

const caseKey = (c) => {
  const tc = c?.case;
  if (typeof tc === 'string') return tc;
  return tc?.id || tc?.name || `#${(c?.index || 0) + 1}`;
};
const caseTitle = (c) => {
  const tc = c?.case;
  return tc && typeof tc === 'object' ? (tc.title || '') : '';
};
const casePayload = (c) => ({
  planId: c.plan_id,
  planTitle: c.plan_title,
  tc: c.case,
  index: c.index,
});
const runType = (s) => ({
  running: 'warning', queued: 'info', retrying: 'warning', passed: 'success',
  failed: 'danger', skipped: 'info', error: 'danger',
}[s] || 'info');
const formatDateTime = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const show = async (row) => {
  isShow.value = true;
  req.value = row;
  try {
    const full = await getRequirement(row.key, row.project_id);
    if (full) req.value = full;
  } catch { /* request 层已提示 */ }
  loadChanges(row.key, row.project_id);
};

const hideDialog = () => { isShow.value = false; };
const onClose = () => { req.value = null; };

// 归档 / 取消归档：归档后派生状态固定为「已归档」，不再参与未闭环统计
const toggleArchive = async () => {
  if (!req.value) return;
  archiving.value = true;
  try {
    await archiveRequirement(req.value.key, !req.value.archived, req.value.project_id);
    ElMessage.success(t('message.saveSuccess'));
    hideDialog();
    emit('refresh');
  } finally {
    archiving.value = false;
  }
};

defineExpose({ show, hideDialog });
</script>

<style scoped>
.req-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.req-id { font-size: 15px; font-weight: 700; color: var(--text-primary); }
.req-cat { font-size: 12px; color: var(--text-secondary); }
.req-title { margin: 8px 0 4px; font-size: 16px; line-height: 1.5; }
.req-next { font-size: 13px; color: var(--text-secondary); margin-bottom: 10px; }
.req-block { margin-top: 14px; }
.req-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.req-text { font-size: 13px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; }
.req-hint { font-size: 12px; color: var(--text-tertiary); }
.gap-tag { margin: 0 6px 6px 0; }
.chip-wrap { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { cursor: pointer; }
.plan-list { display: flex; flex-direction: column; gap: 6px; }
.plan-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; }
.plan-row:hover { background: var(--bg-secondary); }
.plan-id { font-size: 12px; color: var(--text-secondary); }
.plan-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plan-stat { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
.run-list { display: flex; flex-direction: column; gap: 4px; }
.run-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; font-size: 12px; }
.run-row:hover { background: var(--bg-secondary); }
.run-kind { color: var(--text-secondary); }
.run-plan { color: var(--text-tertiary); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.run-time { color: var(--text-tertiary); }
.run-link { margin-left: auto; color: var(--el-color-primary); }
.detail-actions { display: flex; gap: 8px; justify-content: center; }
.change-head { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.change-time { color: var(--text-tertiary); }
.change-list { display: flex; flex-direction: column; gap: 6px; padding: 4px 0 8px; }
.change-item { display: flex; align-items: center; gap: 8px; font-size: 12px; flex-wrap: wrap; }
.change-field { font-weight: 600; color: var(--text-primary); }
.change-old { color: var(--text-tertiary); text-decoration: line-through; word-break: break-all; }
.change-arrow { color: var(--text-tertiary); }
.change-new { color: var(--text-primary); word-break: break-all; }
</style>
