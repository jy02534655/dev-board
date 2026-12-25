<!-- detail.vue — 计划详情（概述/验收 + 进度记录/测试用例/配置/原始文档/关联 Bug/动态字段） -->
<template>
  <el-dialog v-model="isShow" class="detail-dialog" :fullscreen="true" :show-close="false" :title="$t('plan.detailTitle')" @close="onClose">
    <template #footer>
      <div class="detail-actions">
        <el-button type="primary" @click="onEdit">{{ $t('common.edit') }}</el-button>
        <el-button type="danger" @click="onDelete">{{ $t('common.delete') }}</el-button>
        <el-button v-if="plan" @click="aiChatRef?.show()">{{ $t('ai.askAi') }}</el-button>
        <el-button v-if="plan" :type="plan.status === 'archived' ? 'warning' : 'info'" plain @click="onArchive">
          {{ plan.status === 'archived' ? $t('plan.unarchive') : $t('plan.archive') }}
        </el-button>
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
    <template v-if="plan">
      <div class="detail-head">
        <span class="detail-head__id">
          <span class="detail-id mono">{{ plan.id }}</span>
          <CopyId :text="plan.id" />
        </span>
        <div class="detail-badges">
          <el-tag v-if="plan.priority" size="small" :type="priorityType(plan.priority)" effect="dark">{{ plan.priority }}</el-tag>
          <el-tag v-if="plan.category" size="small" type="info" effect="plain">{{ plan.category }}</el-tag>
          <el-tag size="small" :type="planStatusType(plan.status)" effect="plain">{{ $t('plan.status.' + plan.status) }}</el-tag>
        </div>
      </div>
      <h3 class="detail-title">{{ plan.title }}</h3>

      <div class="detail-scroll">
      <div v-if="summary" class="detail-block">
        <div class="detail-block__label">{{ $t('plan.card.summary') }}</div>
        <div class="detail-block__text">{{ summary }}</div>
      </div>
      <div v-if="acceptance" class="detail-block">
        <div class="detail-block__label">{{ $t('plan.acceptance') }}</div>
        <div class="detail-block__text">{{ acceptance }}</div>
      </div>

      <div class="detail-block closure-block">
        <div class="detail-block__label">{{ $t('plan.closure.title') }}</div>
        <div class="closure-row">
          <el-tag
            v-for="r in (plan.requirements || [])"
            :key="r.id"
            size="small"
            type="success"
            effect="plain"
            class="clickable-tag"
            @click="goToRequirement(r.id)"
          >{{ r.id }} · {{ $t('requirement.derived.' + r.derived_status) }}</el-tag>
          <span v-if="!(plan.requirements || []).length" class="closure-warn">{{ $t('plan.closure.noRequirement') }}</span>
          <span class="closure-stat">{{ $t('plan.card.testCasesCount') }} {{ plan.test_case_count ?? 0 }}</span>
          <span class="closure-stat">{{ $t('plan.card.testRuns') }} {{ plan.test_passed_total ?? 0 }}/{{ plan.test_run_total ?? 0 }}</span>
          <el-tag v-for="g in (plan.closure_gaps || [])" :key="g" size="small" type="danger" effect="plain">{{ $t('plan.gap.' + g) }}</el-tag>
        </div>
        <div v-if="hasLastRunFailed" class="closure-hint">
          <span>{{ $t('plan.closure.lastRunFailedHint') }}</span>
          <el-button size="small" type="warning" plain @click="reopenPlan">{{ $t('plan.closure.reopen') }}</el-button>
        </div>
        <div class="closure-actions">
          <el-button size="small" type="primary" plain @click="verifyVisible = true">{{ $t('plan.closure.recordVerify') }}</el-button>
          <el-button v-if="plan.status !== 'done'" size="small" type="success" plain @click="markDone">{{ $t('plan.closure.markDone') }}</el-button>
        </div>
        <div v-if="(plan.test_runs || []).length" class="run-list">
          <div v-for="run in plan.test_runs.slice(0, 5)" :key="run.id" class="run-row" @click="openRun(run.id)">
            <el-tag size="small" :type="run.status === 'passed' ? 'success' : 'danger'" effect="plain">{{ run.status }}</el-tag>
            <span class="run-kind">{{ run.kind }}</span>
            <span class="run-time">{{ fmtTime(run.started_at) }}</span>
            <span class="run-link">{{ $t('plan.closure.viewRun') }}</span>
          </div>
        </div>
      </div>

      <el-tabs v-if="tabs.length" v-model="activeTab" class="plan-tabs">
        <!-- 进度记录 -->
        <el-tab-pane v-if="hasChecklist" name="checklist" :label="checklistTabLabel">
          <div v-if="checklist.length" class="check-list">
            <div v-for="(item, i) in checklist" :key="i" class="check-item">
              <template v-if="typeof item === 'string'">
                <span class="check-item__text">{{ item }}</span>
              </template>
              <template v-else>
                <div class="check-item__head">
                  <el-icon class="check-item__icon"><CircleCheck /></el-icon>
                  <span v-if="item.date" class="check-item__date">{{ item.date }}</span>
                  <span v-if="item.section" class="check-item__section">{{ item.section }}</span>
                  <span class="check-item__action">{{ item.action || item.title || item.text || item.item }}</span>
                </div>
                <div v-if="item.files" class="check-item__line mono">{{ item.files }}</div>
                <div v-if="item.note" class="check-item__line">{{ item.note }}</div>
              </template>
            </div>
          </div>
          <!-- 没有结构化条目（纯正文）时直接显示原文 -->
          <div v-else-if="checklistRaw" class="doc-preview">
            <FilePreview path="checklists.md" :content="checklistRaw" show-header />
          </div>
          <el-collapse v-if="checklist.length && checklistRaw" v-model="rawPanels" class="raw-collapse">
            <el-collapse-item :title="$t('plan.rawChecklist')" name="cl">
              <div class="doc-preview doc-preview--raw">
                <FilePreview path="checklists.md" :content="checklistRaw" show-header />
              </div>
            </el-collapse-item>
          </el-collapse>
        </el-tab-pane>

        <!-- 测试用例：点击弹出用例明细 -->
        <el-tab-pane v-if="hasTestCases" name="tests" :label="testCasesTabLabel">
          <div v-if="testCasesNote" class="hint-block">{{ testCasesNote }}</div>
          <div v-if="testCases.length" class="tc-list">
            <el-tag
              v-for="(tc, i) in testCases"
              :key="tcKey(tc, i)"
              class="tc-tag"
              effect="plain"
              @click="openCase(tc, i)"
            >{{ tcKey(tc, i) }}</el-tag>
          </div>
          <el-collapse v-if="testcasesRaw" v-model="rawPanels" class="raw-collapse">
            <el-collapse-item :title="$t('plan.rawTestcases')" name="tc">
              <div class="doc-preview doc-preview--raw">
                <FilePreview path="testcases.md" :content="testcasesRaw" show-header />
              </div>
            </el-collapse-item>
          </el-collapse>
        </el-tab-pane>

        <!-- 配置（configs.md） -->
        <el-tab-pane v-if="hasConfigs" name="configs" :label="`${$t('plan.configTab')}${configTableCount ? `（${configTableCount}）` : ''}`">
          <div class="doc-preview">
            <FilePreview v-if="configs.raw" path="configs.md" :content="configs.raw" show-header />
            <template v-else>
              <div v-if="configs.note" class="hint-block">{{ configs.note }}</div>
              <div v-for="(t, ti) in configs.tables" :key="ti" class="config-table-wrap">
                <table class="config-table">
                  <thead><tr><th v-for="(h, hi) in t.headers" :key="hi" v-html="inlineMd(h)"></th></tr></thead>
                  <tbody>
                    <tr v-for="(row, ri) in t.rows" :key="ri">
                      <td v-for="(c, ci) in row" :key="ci" v-html="inlineMd(c)"></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
          </div>
        </el-tab-pane>

        <!-- 原始文档（plan.md / requirements.md / research.md / 其他） -->
        <el-tab-pane v-if="docNames.length" name="docs" :label="`${$t('plan.docsTab')}（${docNames.length}）`">
          <div class="doc-tabs">
            <el-button
              v-for="n in docNames"
              :key="n"
              size="small"
              :type="activeDoc === n ? 'primary' : 'default'"
              :plain="activeDoc !== n"
              @click="activeDoc = n"
            >{{ n }}</el-button>
          </div>
          <div class="doc-preview">
            <FilePreview v-if="activeDoc && docs[activeDoc]" :path="activeDoc" :content="docs[activeDoc]" show-header />
          </div>
        </el-tab-pane>

        <!-- 关联 Bug -->
        <el-tab-pane v-if="linkedBugIds.length" name="bugs" :label="`${$t('plan.card.linkedBugs')}（${linkedBugIds.length}）`">
          <div class="tc-list">
            <el-tag
              v-for="bid in linkedBugIds"
              :key="bid"
              size="small"
              :type="isTransferredBug(bid) ? 'warning' : 'info'"
              :effect="isTransferredBug(bid) ? 'dark' : 'plain'"
              class="clickable-tag"
              @click="goToBug(bid)"
            >
              {{ bid }}
              <span v-if="isTransferredBug(bid)" class="transferred-mark"> · {{ $t('plan.card.fromBug') }}</span>
            </el-tag>
          </div>
        </el-tab-pane>

        <!-- 动态字段 -->
        <el-tab-pane v-if="fields.length" name="fields" :label="$t('plan.dynamicFields')">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item v-for="f in fields" :key="f.name" :label="f.name">
              <span v-if="f.type === 'boolean'">{{ f.value ? $t('common.yes') : $t('common.no') }}</span>
              <span v-else>{{ f.value ?? '-' }}</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>
      </el-tabs>
      </div>
    </template>
  </el-dialog>

    <AiIntake
      ref="aiChatRef"
      entity="plan"
      :project-id="plan?.project_id || ''"
      :record-id="plan?.id || ''"
      :record-label="plan ? (plan.id + ' ' + plan.title) : ''"
      :quick-actions="['opinion']"
      :apply-fn="applyAiPlan"
    />
    <TestCaseDialog ref="caseRef" />
    <ExecutionDrawer :run-id="activeRunId" :project-id="plan?.project_id || ''" @closed="activeRunId = ''" />

    <!-- 计划级人工验证：写一条 kind=manual 的 test_run，作为计划完成门槛的证据 -->
    <el-dialog v-model="verifyVisible" :title="$t('plan.closure.recordVerify')" width="480px" append-to-body>
      <el-form label-width="80px">
        <el-form-item :label="$t('plan.closure.result')">
          <el-radio-group v-model="verifyForm.result">
            <el-radio value="passed">{{ $t('plan.closure.passed') }}</el-radio>
            <el-radio value="failed">{{ $t('plan.closure.failed') }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="$t('plan.closure.note')">
          <el-input v-model="verifyForm.note" type="textarea" :rows="4" :placeholder="$t('plan.closure.notePlaceholder')" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="verifyVisible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="verifying" @click="submitVerify">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { CircleCheck } from '@element-plus/icons-vue';
import { compositionDialogBase } from '@/composition/dialog/Base';
import { ajaxBack, ajaxBackAll } from '@/utils/request';
import { getPlan, editPlan, removePlan, verifyPlan, addPlan } from '@/api/plan';
import FilePreview from '@/components/file/preview.vue';
import AiIntake from '@/components/AiIntake.vue';
import TestCaseDialog from '@/components/TestCaseDialog.vue';
import ExecutionDrawer from '@/components/execution/Drawer.vue';
import CopyId from '@/components/CopyId.vue';

const router = useRouter();
const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['closed', 'edit', 'updated', 'deleted']);

const plan = ref(null);
const aiChatRef = ref(null);

// AI 录入新计划（与列表页一致：必须关联需求，成功后通知列表刷新）
const applyAiPlan = async (data) => {
  if (!Array.isArray(data.requirement_ids) || !data.requirement_ids.length) {
    throw { errors: [{ field: 'requirement_ids', message: t('plan.fields.requirementsRequired') }] };
  }
  await addPlan({
    project_id: plan.value?.project_id,
    title: data.title || '(未命名计划)',
    category: data.category || '',
    priority: data.priority || '',
    status: data.status || 'planning',
    requirement_ids: data.requirement_ids,
    config: { summary: data.summary || '', acceptance: data.acceptance || '' },
  });
  ElMessage.success(t('message.saveSuccess'));
  emit('updated');
};
const planBugs = ref([]);
// 计划级人工验证（写 kind=manual 的 test_run）
const verifyVisible = ref(false);
const verifying = ref(false);
const verifyForm = ref({ result: 'passed', note: '' });
const hasLastRunFailed = computed(() => (plan.value?.closure_gaps || []).includes('last_run_failed'));
const activeTab = ref('');
const activeDoc = ref('');
const caseRef = ref(null);
const activeRunId = ref('');
const { isShow, showDialogByData, hideDialog } = compositionDialogBase();

const planStatusType = (s) => ({
  planning: 'info', in_progress: 'warning', done: 'success', archived: 'info'
}[s] || 'info');
const priorityType = (p) => ({
  P0: 'danger', P1: 'warning', P2: 'primary', P3: 'info'
}[p] || 'info');

const config = computed(() => {
  const c = plan.value?.config;
  if (!c) return {};
  if (typeof c === 'object') return c;
  try { return JSON.parse(c); } catch { return {}; }
});

const cleanText = (s) => String(s || '').replace(/[#>*`]/g, '').trim();
const summary = computed(() => cleanText(config.value.summary));
const acceptance = computed(() => cleanText(config.value.acceptance));
const checklist = computed(() => (Array.isArray(config.value.checklist) ? config.value.checklist : []));
const checklistRaw = computed(() => config.value.checklist_raw || '');
const hasChecklist = computed(() => checklist.value.length > 0 || !!checklistRaw.value);
const checklistTabLabel = computed(() => (
  checklist.value.length
    ? `${t('plan.card.checklistCount')}（${checklist.value.length}）`
    : t('plan.card.checklistCount')
));
const rawPanels = ref([]);
const fields = computed(() => (Array.isArray(config.value.fields) ? config.value.fields : []));
const testCasesNote = computed(() => cleanText(config.value.test_cases_note));
const testcasesRaw = computed(() => config.value.testcases_raw || '');
const testCases = computed(() => {
  const raw = config.value.test_cases;
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => x !== null && x !== undefined && x !== '');
});
const hasTestCases = computed(() => testCases.value.length > 0 || !!testcasesRaw.value);
const testCasesTabLabel = computed(() => (
  testCases.value.length
    ? `${t('plan.card.testCasesCount')}（${testCases.value.length}）`
    : t('plan.card.testCasesCount')
));

const configs = computed(() => {
  const c = config.value.configs;
  if (!c || typeof c !== 'object') return { tables: [], note: '', raw: '' };
  return {
    tables: Array.isArray(c.tables) ? c.tables : [],
    note: c.note || '',
    raw: c.raw || '',
  };
});
const hasConfigs = computed(() => !!(configs.value.raw || configs.value.tables.length || configs.value.note));
const configTableCount = computed(() => configs.value.tables.length);

const docs = computed(() => {
  const d = config.value.docs;
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
});
const docNames = computed(() => Object.keys(docs.value));

// 计划 config.linked_bugs ∪ 实际 plan_id 指向该计划的 Bug
const linkedBugIds = computed(() => {
  const set = new Set(Array.isArray(config.value.linked_bugs) ? config.value.linked_bugs : []);
  for (const b of planBugs.value) set.add(b.id);
  return [...set];
});

// 转需求的 Bug（status='transferred' 且 plan_id 指向本计划）
const transferredBugIds = computed(() => new Set(
  planBugs.value.filter((b) => b.status === 'transferred').map((b) => b.id),
));
const isTransferredBug = (bid) => transferredBugIds.value.has(bid);

// 标签页顺序（决定默认选中项）
const tabs = computed(() => {
  const list = [];
  if (hasChecklist.value) list.push('checklist');
  if (hasTestCases.value) list.push('tests');
  if (hasConfigs.value) list.push('configs');
  if (docNames.value.length) list.push('docs');
  if (linkedBugIds.value.length) list.push('bugs');
  if (fields.value.length) list.push('fields');
  return list;
});

watch(tabs, (list) => {
  if (!list.includes(activeTab.value)) activeTab.value = list[0] || '';
});

// 测试用例
const tcKey = (tc, i) => {
  if (typeof tc === 'string') return tc;
  return tc?.id || tc?.name || `#${i + 1}`;
};
// 用例明细走弹窗：不在详情里内嵌展开，避免长用例把页面撑得很长
const openCase = (tc, i) => {
  caseRef.value?.show({
    planId: plan.value?.id || '',
    planTitle: plan.value?.title || '',
    tc,
    index: i,
  });
};

// 行内 markdown：转义 HTML 后支持 `code` / **bold** / [text](url)
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const inlineMd = (s) => escapeHtml(s)
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

const loadPlanBugs = async () => {
  if (!plan.value) { planBugs.value = []; return; }
  try {
    const list = await ajaxBackAll('/bugs', { project_id: plan.value.project_id, plan_id: plan.value.id });
    planBugs.value = Array.isArray(list) ? list : [];
  } catch { planBugs.value = []; }
};

const resetState = () => {
  plan.value = null;
  planBugs.value = [];
  activeTab.value = '';
  activeDoc.value = '';
  activeRunId.value = '';
};

const onEdit = () => {
  emit('edit', plan.value);
};

const onDelete = () => {
  if (!plan.value) return;
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + plan.value.title + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removePlan(plan.value.id, plan.value.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      hideDialog();
      emit('deleted');
    }).catch(() => {});
};

const onClose = () => { resetState(); emit('closed'); };

const goToBug = (bugId) => {
  hideDialog();
  router.push({ name: 'bugs', query: { q: bugId } });
};

const fmtTime = (s) => {
  if (!s) return '-';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const goToRequirement = (rid) => {
  if (!rid) return;
  hideDialog();
  router.push({ name: 'requirements', query: { q: rid } });
};

const openRun = async (runId) => {
  if (!runId) return;
  activeRunId.value = '';
  await nextTick();
  activeRunId.value = runId;
};

const reloadPlan = async () => {
  if (!plan.value) return;
  try {
    const data = await getPlan(plan.value.id, plan.value.project_id);
    if (data) plan.value = data;
  } catch { /* 保持旧数据，错误已由请求层提示 */ }
};

const submitVerify = async () => {
  if (!plan.value || verifying.value) return;
  verifying.value = true;
  try {
    const r = await verifyPlan(plan.value.id, {
      project_id: plan.value.project_id,
      result: verifyForm.value.result,
      note: verifyForm.value.note,
    });
    if (r?.plan) plan.value = r.plan;
    else await reloadPlan();
    verifyVisible.value = false;
    verifyForm.value = { result: 'passed', note: '' };
    ElMessage.success(t('message.saveSuccess'));
    emit('updated');
  } catch (e) {
    const errs = e?.response?.data?.errors;
    ElMessage.error(Array.isArray(errs) && errs.length ? errs.map((x) => x.message).join('；') : (e?.message || t('message.fieldError')));
  } finally {
    verifying.value = false;
  }
};

const setPlanStatus = async (status) => {
  if (!plan.value) return;
  try {
    await editPlan({ id: plan.value.id, project_id: plan.value.project_id, status });
    await reloadPlan();
    ElMessage.success(t('message.saveSuccess'));
    emit('updated');
  } catch (e) {
    const errs = e?.response?.data?.errors;
    ElMessage.error(Array.isArray(errs) && errs.length ? errs.map((x) => x.message).join('；') : (e?.message || t('message.fieldError')));
  }
};

// 归档 / 取消归档：归档时把原状态记进 config.archived_from，取消归档恢复原状态
const onArchive = async () => {
  if (!plan.value) return;
  const archived = plan.value.status === 'archived';
  try {
    if (archived) {
      const from = config.value.archived_from || 'planning';
      await editPlan({ id: plan.value.id, project_id: plan.value.project_id, status: from, config: { archived_from: '' } });
    } else {
      await editPlan({
        id: plan.value.id,
        project_id: plan.value.project_id,
        status: 'archived',
        config: { archived_from: plan.value.status || 'planning' },
      });
    }
    await reloadPlan();
    ElMessage.success(t('message.saveSuccess'));
    emit('updated');
  } catch (e) {
    const errs = e?.response?.data?.errors;
    ElMessage.error(Array.isArray(errs) && errs.length ? errs.map((x) => x.message).join('；') : (e?.message || t('message.fieldError')));
  }
};

const markDone = () => setPlanStatus('done');
const reopenPlan = () => setPlanStatus('in_progress');

const showDialogByDataExternal = (v, data) => {
  showDialogByData(v, data);
  plan.value = data;
  activeDoc.value = docNames.value[0] || '';
  // 默认打开第一个可用的标签页
  activeTab.value = tabs.value[0] || '';
  loadPlanBugs();
  // 列表给的是精简计划：补一次详情，拿到闭环字段（关联需求/缺口/测试记录）
  reloadPlan();
};

// 关闭详情时一并收起执行抽屉，避免挂在 body 上的抽屉留在新页面上
const closeAll = () => { activeRunId.value = ''; hideDialog(); };
defineExpose({ showDialogByData: showDialogByDataExternal, hideDialog: closeAll });
</script>

<style scoped>
.detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.detail-head__id { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
.detail-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.detail-id { font-size: 13px; color: var(--text-secondary); }
.detail-badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.detail-title { font-size: 17px; font-weight: 600; margin: 0 0 12px; color: var(--text-primary); line-height: 1.5; }
.detail-block { margin-top: 10px; }
.detail-block__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.detail-block__text { font-size: 13px; color: var(--text-primary); line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; }
.closure-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.closure-stat { font-size: 12px; color: var(--text-secondary); }
.closure-warn { font-size: 12px; color: var(--warning, #e6a23c); }
.closure-hint { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--warning, #e6a23c); background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 6px 10px; margin-top: 8px; line-height: 1.6; }
.closure-actions { display: flex; gap: 8px; margin-top: 8px; }
.run-list { margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.run-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); cursor: pointer; padding: 3px 6px; border-radius: var(--radius-sm); }
.run-row:hover { background: var(--bg-secondary); }
.run-time { color: var(--text-tertiary); }
.run-link { margin-left: auto; color: var(--primary); }
.plan-tabs { margin-top: 14px; }
.plan-tabs :deep(.el-tabs__content) { padding-right: 4px; }
.check-list { display: flex; flex-direction: column; gap: 8px; }
.check-item { border-left: 2px solid var(--border); padding: 2px 0 2px 10px; }
.check-item__head { display: flex; align-items: center; gap: 6px; }
.check-item__icon { color: var(--success, #67c23a); }
.check-item__date { font-size: 12px; color: var(--text-tertiary); }
.check-item__section { font-size: 11px; color: var(--text-secondary); background: var(--bg-secondary); border-radius: 3px; padding: 0 5px; white-space: nowrap; }
.check-item__action { font-size: 13px; color: var(--text-primary); font-weight: 500; }
.raw-collapse { margin-top: 12px; border: none; }
.raw-collapse :deep(.el-collapse-item__header) { font-size: 12px; color: var(--text-secondary); height: 34px; }
.doc-preview--raw { height: 38vh; min-height: 240px; }
.check-item__line { font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-top: 2px; word-break: break-word; }
.check-item__text { font-size: 13px; color: var(--text-primary); }
.tc-list { display: flex; flex-wrap: wrap; gap: 6px; }
.tc-tag { margin: 0; cursor: pointer; }
.tc-detail { margin-top: 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-secondary); overflow: hidden; }
.tc-detail__head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg-card, var(--bg-secondary)); }
.tc-detail__id { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.tc-detail__title { font-size: 13px; color: var(--text-secondary); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-detail__close { flex: none; }
.tc-detail__body { max-height: 300px; overflow-y: auto; padding: 4px 12px; font-size: 13px; }
.tc-detail :deep(.el-descriptions) { padding: 8px 10px; }
.tc-detail :deep(.el-descriptions__label) { white-space: nowrap; }
.hint-block { font-size: 12px; color: var(--text-secondary); background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 6px 10px; margin-bottom: 8px; line-height: 1.6; }
.doc-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.doc-preview { height: 42vh; min-height: 260px; border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
.config-table-wrap { overflow-x: auto; margin-top: 8px; }
.config-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.config-table th, .config-table td { border: 1px solid var(--border); padding: 6px 8px; text-align: left; vertical-align: top; line-height: 1.6; word-break: break-word; }
.config-table th { background: var(--bg-secondary); color: var(--text-secondary); font-weight: 600; white-space: nowrap; }
.clickable-tag { cursor: pointer; }
.transferred-mark { font-weight: 600; }
.detail-actions { display: flex; gap: 8px; justify-content: center; }
</style>
