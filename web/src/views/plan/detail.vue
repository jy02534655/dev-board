<!-- detail.vue — 计划详情（概述/验收 + 进度记录/测试用例/配置/原始文档/关联 Bug/动态字段） -->
<template>
  <el-dialog v-model="isShow" :fullscreen="true" :show-close="false" :title="$t('plan.detailTitle')" @close="onClose">
    <template #footer>
      <div class="detail-actions">
        <el-button type="primary" @click="onEdit">{{ $t('common.edit') }}</el-button>
        <el-button type="danger" @click="onDelete">{{ $t('common.delete') }}</el-button>
        <el-button v-if="plan" @click="opinionRef?.show()">{{ $t('ai.opinion') }}</el-button>
        <el-button @click="hideDialog">{{ $t('common.close') }}</el-button>
      </div>
    </template>
    <template v-if="plan">
      <div class="detail-head">
        <span class="detail-id mono">{{ plan.id }}</span>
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
                  <span class="check-item__action">{{ item.action || item.title || item.text }}</span>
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

        <!-- 测试用例：点击查看详情 -->
        <el-tab-pane v-if="hasTestCases" name="tests" :label="testCasesTabLabel">
          <div v-if="testCasesNote" class="hint-block">{{ testCasesNote }}</div>
          <div v-if="testCases.length" class="tc-list">
            <el-tag
              v-for="(tc, i) in testCases"
              :key="tcKey(tc, i)"
              :class="['tc-tag', { 'tc-tag--active': activeTcKey === tcKey(tc, i) }]"
              :effect="activeTcKey === tcKey(tc, i) ? 'dark' : 'plain'"
              @click="selectTc(tc, i)"
            >{{ tcKey(tc, i) }}</el-tag>
          </div>

          <div v-if="activeTc" class="tc-detail">
            <div class="tc-detail__head">
              <span class="mono tc-detail__id">{{ activeTcKey }}</span>
              <span v-if="activeTc.title" class="tc-detail__title">{{ activeTc.title }}</span>
              <el-button link size="small" class="tc-detail__close" @click="activeTcKey = ''">✕</el-button>
            </div>
            <!-- 小节式用例：渲染正文 markdown -->
            <div v-if="activeTc.detail" class="tc-detail__body md-body markdown-preview skill-preview" v-html="renderMarkdown(activeTc.detail)"></div>
            <!-- 表格式用例：渲染字段 -->
            <el-descriptions v-else-if="tcFields.length" :column="1" border size="small">
              <el-descriptions-item v-for="f in tcFields" :key="f.label" :label="f.label">
                <span v-html="inlineMd(f.value)"></span>
              </el-descriptions-item>
            </el-descriptions>
            <div v-else class="hint-block">{{ $t('plan.tcNoDetail') }}</div>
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

    <AiOpinion ref="opinionRef" entity="plan" :id="plan?.id || ''" :project-id="plan?.project_id || ''" />
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { CircleCheck } from '@element-plus/icons-vue';
import { compositionDialogBase } from '@/composition/dialog/Base';
import { ajaxBack } from '@/utils/request';
import { removePlan } from '@/api/plan';
import { renderMarkdown } from '@/components/file/utils';
import FilePreview from '@/components/file/preview.vue';
import AiOpinion from '@/components/AiOpinion.vue';

const router = useRouter();
const { t } = useI18n({ useScope: 'global' });
const emit = defineEmits(['closed', 'edit']);

const plan = ref(null);
const opinionRef = ref(null);
const planBugs = ref([]);
const activeTab = ref('');
const activeTcKey = ref('');
const activeDoc = ref('');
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
const activeTc = computed(() => {
  if (!activeTcKey.value) return null;
  const idx = testCases.value.findIndex((tc, i) => tcKey(tc, i) === activeTcKey.value);
  return idx >= 0 ? testCases.value[idx] : null;
});
const tcFields = computed(() => {
  const tc = activeTc.value;
  if (!tc || typeof tc !== 'object') return [];
  return Object.entries(tc)
    .filter(([k, v]) => k !== 'id' && k !== 'detail' && v !== '' && v !== null && v !== undefined)
    .map(([k, v]) => ({ label: k, value: String(v) }));
});
const selectTc = (tc, i) => {
  const key = tcKey(tc, i);
  activeTcKey.value = activeTcKey.value === key ? '' : key;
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
    const list = await ajaxBack('/bugs', { project_id: plan.value.project_id, plan_id: plan.value.id });
    planBugs.value = Array.isArray(list) ? list : [];
  } catch { planBugs.value = []; }
};

const resetState = () => {
  plan.value = null;
  planBugs.value = [];
  activeTab.value = '';
  activeTcKey.value = '';
  activeDoc.value = '';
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
      emit('closed');
    }).catch(() => {});
};

const onClose = () => { resetState(); emit('closed'); };

const goToBug = (bugId) => {
  hideDialog();
  router.push({ name: 'bugs', query: { q: bugId } });
};

const showDialogByDataExternal = (v, data) => {
  showDialogByData(v, data);
  plan.value = data;
  activeTcKey.value = '';
  activeDoc.value = docNames.value[0] || '';
  // 默认打开第一个可用的标签页
  activeTab.value = tabs.value[0] || '';
  loadPlanBugs();
};

defineExpose({ showDialogByData: showDialogByDataExternal });
</script>

<style scoped>
.detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
:deep(.el-dialog) { display: flex; flex-direction: column; }
:deep(.el-dialog__header) { flex: none; }
:deep(.el-dialog__body) { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; padding: 16px 20px; }
:deep(.el-dialog__footer) { flex: none; }
.detail-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.detail-id { font-size: 13px; color: var(--text-secondary); }
.detail-badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.detail-title { font-size: 17px; font-weight: 600; margin: 0 0 12px; color: var(--text-primary); line-height: 1.5; }
.detail-block { margin-top: 10px; }
.detail-block__label { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.detail-block__text { font-size: 13px; color: var(--text-primary); line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: var(--bg-secondary); border-radius: var(--radius-sm); padding: 8px 10px; max-height: 180px; overflow-y: auto; }
.plan-tabs { margin-top: 14px; }
.plan-tabs :deep(.el-tabs__content) { max-height: 46vh; overflow-y: auto; padding-right: 4px; }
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
.detail-actions { display: flex; gap: 8px; justify-content: flex-end; }
</style>
