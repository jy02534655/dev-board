<!-- closure.vue — 需求闭环明细弹窗：承接计划 / 测试用例 / 测试记录，逐条点击看明细 -->
<template>
  <el-dialog
    v-model="visible"
    :title="$t('requirement.closureTitle')"
    width="min(820px, 94vw)"
    top="6vh"
    append-to-body
    @close="onClose"
  >
    <template v-if="req">
      <div class="closure-head">
        <span class="mono closure-id">{{ req.id }}</span>
        <span class="closure-title" :title="req.title">{{ req.title }}</span>
        <el-tag size="small" :type="derivedType(req.derived_status)" effect="dark">
          {{ $t('requirement.derived.' + req.derived_status) }}
        </el-tag>
      </div>

      <el-tabs v-model="tab" class="closure-tabs">
        <el-tab-pane name="plans" :label="`${$t('requirement.plans')}（${plans.length}）`">
          <div v-if="plans.length" class="closure-list">
            <div v-for="p in plans" :key="p.id" class="closure-row" @click="$emit('openPlan', p.id)">
              <span class="mono row-id">{{ p.id }}</span>
              <span class="row-title" :title="p.title">{{ p.title || $t('requirement.planMissing') }}</span>
              <el-tag size="small" :type="planType(p.status)" effect="plain">{{ $t('plan.status.' + p.status) }}</el-tag>
              <span class="row-stat">{{ $t('requirement.testCaseCount') }} {{ p.test_case_count }}</span>
              <span class="row-stat">{{ $t('requirement.testRunCount') }} {{ p.test_passed_total }}/{{ p.test_run_total }}</span>
              <span class="row-link">{{ $t('common.detail') }}</span>
            </div>
          </div>
          <div v-else class="closure-empty">{{ $t('requirement.noPlans') }}</div>
        </el-tab-pane>

        <el-tab-pane name="testCases" :label="`${$t('requirement.testCases')}（${cases.length}）`">
          <div v-if="req.test_cases_note" class="closure-note">{{ req.test_cases_note }}</div>
          <div v-if="cases.length" class="closure-list">
            <div v-for="(c, i) in cases" :key="`${c.plan_id}-${i}`" class="closure-row" @click="$emit('openCase', casePayload(c))">
              <span class="mono row-id">{{ caseKey(c) }}</span>
              <span class="row-title" :title="caseTitle(c)">{{ caseTitle(c) || $t('requirement.caseNoTitle') }}</span>
              <span class="row-plan mono" :title="c.plan_title">{{ c.plan_id }}</span>
              <span class="row-link">{{ $t('common.detail') }}</span>
            </div>
          </div>
          <div v-else class="closure-empty">{{ $t('requirement.noTestCases') }}</div>
        </el-tab-pane>

        <el-tab-pane name="testRuns" :label="`${$t('requirement.testRuns')}（${runs.length}）`">
          <div v-if="runs.length" class="closure-list">
            <div v-for="r in runs" :key="r.id" class="closure-row" @click="$emit('openRun', r.id)">
              <el-tag size="small" :type="runType(r.status)" effect="plain">{{ $t('testrun.status.' + r.status) }}</el-tag>
              <span class="row-kind">{{ r.kind === 'manual' ? $t('testrun.kindManual') : $t('testrun.kindScript') }}</span>
              <span class="row-plan mono" :title="r.plan_title">{{ r.plan_id }}</span>
              <span class="row-time">{{ formatDateTime(r.started_at) }}</span>
              <span class="row-link">{{ $t('testrun.output') }}</span>
            </div>
          </div>
          <div v-else class="closure-empty">{{ $t('requirement.noTestRuns') }}</div>
        </el-tab-pane>
      </el-tabs>
    </template>

    <template #footer>
      <el-button @click="visible = false">{{ $t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { getRequirement } from '@/api/requirement';

defineEmits(['openPlan', 'openCase', 'openRun']);

const visible = ref(false);
const req = ref(null);
const tab = ref('plans');
const loading = ref(false);

const plans = computed(() => req.value?.plans || []);
const cases = computed(() => req.value?.test_cases || []);
const runs = computed(() => req.value?.test_runs || []);

const show = async (row, initialTab = 'plans') => {
  req.value = row || null;
  tab.value = ['plans', 'testCases', 'testRuns'].includes(initialTab) ? initialTab : 'plans';
  visible.value = true;
  if (!row?.key) return;
  loading.value = true;
  try {
    const full = await getRequirement(row.key, row.project_id);
    if (full) req.value = full;
  } catch { /* request 层已提示 */ } finally {
    loading.value = false;
  }
};
const hide = () => { visible.value = false; };
const onClose = () => { req.value = null; };

const derivedType = (s) => ({
  implemented: 'success', in_progress: 'primary', planned: 'info', pending_test: 'warning',
  test_failed: 'danger', partial: 'warning', archived: 'info', unplanned: 'danger',
}[s] || 'info');
const planType = (s) => ({ done: 'success', in_progress: 'warning', planning: 'info', archived: 'info' }[s] || 'info');
const runType = (s) => ({
  running: 'warning', queued: 'info', retrying: 'warning', passed: 'success',
  failed: 'danger', skipped: 'info', error: 'danger',
}[s] || 'info');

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

const formatDateTime = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

defineExpose({ show, hide });
</script>

<style scoped>
.closure-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
.closure-id { font-size: 15px; font-weight: 700; color: var(--text-primary); }
.closure-title { font-size: 14px; color: var(--text-secondary); max-width: 520px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.closure-tabs { margin-top: 6px; }
.closure-note { font-size: 12px; color: var(--text-secondary); background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 6px 10px; margin-bottom: 8px; white-space: pre-wrap; }
.closure-list { display: flex; flex-direction: column; gap: 4px; max-height: 56vh; overflow-y: auto; }
.closure-row { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; font-size: 13px; }
.closure-row:hover { background: var(--bg-secondary); }
.row-id { font-size: 12px; color: var(--text-secondary); flex: none; }
.row-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.row-plan { font-size: 12px; color: var(--text-tertiary); flex: none; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-stat { font-size: 12px; color: var(--text-tertiary); flex: none; }
.row-kind, .row-time { font-size: 12px; color: var(--text-tertiary); flex: none; }
.row-link { margin-left: auto; color: var(--el-color-primary); flex: none; }
.closure-empty { font-size: 12px; color: var(--text-tertiary); padding: 10px 2px; }
</style>
