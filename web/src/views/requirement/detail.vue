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
          <div v-for="p in req.plans" :key="p.id" class="plan-row" @click="$emit('goPlan', p.id)">
            <span class="mono plan-id">{{ p.id }}</span>
            <span class="plan-title">{{ p.title || $t('requirement.planMissing') }}</span>
            <el-tag v-if="!p.title" size="small" type="danger" effect="plain">{{ $t('requirement.planMissing') }}</el-tag>
            <el-tag v-if="p.status" size="small" :type="planType(p.status)" effect="plain">{{ $t('plan.status.' + p.status) }}</el-tag>
            <span class="plan-stat">{{ $t('requirement.testCaseCount') }} {{ p.test_case_count }}</span>
            <span class="plan-stat">{{ $t('requirement.testRunCount') }} {{ p.test_passed_total }}/{{ p.test_run_total }}</span>
            <el-button size="small" link type="primary">{{ $t('requirement.goPlan') }}</el-button>
          </div>
        </div>
        <div v-else class="req-hint">{{ $t('requirement.noPlans') }}</div>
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
    </template>

    <template #footer>
      <div class="detail-actions">
        <el-button type="primary" @click="$emit('edit', req)">{{ $t('common.edit') }}</el-button>
        <el-button @click="$emit('createPlan', req)">{{ $t('requirement.createPlan') }}</el-button>
        <el-button v-if="req && req.kind === 'requirement'" :loading="archiving" @click="toggleArchive">
          {{ req.archived ? $t('requirement.unarchive') : $t('requirement.archive') }}
        </el-button>
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage } from 'element-plus';
import { getRequirement, archiveRequirement } from '@/api/requirement';
import CopyId from '@/components/CopyId.vue';

const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['goPlan', 'goBug', 'openAcceptance', 'edit', 'createPlan', 'refresh']);

const isShow = ref(false);
const req = ref(null);
const archiving = ref(false);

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

const show = async (row) => {
  isShow.value = true;
  req.value = row;
  try {
    const full = await getRequirement(row.key, row.project_id);
    if (full) req.value = full;
  } catch { /* request 层已提示 */ }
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
.detail-actions { display: flex; gap: 8px; justify-content: center; }
</style>
