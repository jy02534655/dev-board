<!-- index.vue — Bug 管理（卡片式 + 模糊搜索 / 分类 / 状态 / 严重度 / 重点关注筛选） -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('bug.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" @click="dialogCtrl.showAddDialog(null)">
          <el-icon><Plus /></el-icon>{{ $t('common.add') }}
        </el-button>
        <el-button @click="aiIntakeRef?.show()">
          <el-icon><MagicStick /></el-icon>{{ $t('ai.intake') }}
        </el-button>
      </div>

      <el-tabs v-model="activeTab" class="status-tabs" @tab-change="onTabChange">
        <el-tab-pane v-for="s in tabNames" :key="s" :name="s">
          <template #label>
            <span class="tab-dot" :style="{ background: statusColor(s) }"></span>{{ tabLabel(s) }}
          </template>
        </el-tab-pane>
      </el-tabs>

      <div class="filter-bar">
        <el-input
          v-model="filters.q"
          clearable
          class="filter-bar__search"
          :placeholder="$t('bug.filter.searchPlaceholder')"
          @keyup.enter="search"
          @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="filters.category" clearable class="filter-bar__select" :placeholder="$t('bug.filter.allCategories')" @change="search">
          <el-option v-for="c in categories" :key="c" :label="c" :value="c" />
        </el-select>
        <el-select v-model="filters.severity" clearable class="filter-bar__select filter-bar__select--sm" :placeholder="$t('bug.filter.allSeverities')" @change="search">
          <el-option v-for="s in severities" :key="s" :label="$t('bug.severity.' + s)" :value="s" />
        </el-select>
        <el-checkbox v-model="filters.focusOnly" @change="search">{{ $t('bug.filter.focusOnly') }}</el-checkbox>
        <el-switch v-model="filters.showArchived" :active-text="$t('bug.filter.showArchived')" @change="onShowArchivedChange" />
        <el-button type="primary" @click="search">{{ $t('common.search') }}</el-button>
        <el-button @click="resetFilters">{{ $t('common.reset') }}</el-button>
      </div>

      <div v-if="selected.length" class="batch-bar">
        <span class="batch-bar__text">{{ $t('bug.selected', { n: selected.length }) }}</span>
        <el-button size="small" type="success" plain :loading="promptBusy" @click="generatePrompt">{{ $t('bug.promptSummarize') }}</el-button>
        <el-button size="small" link @click="selected = []">{{ $t('common.cancel') }}</el-button>
      </div>

      <div v-loading="dataStore.isLoading">
        <BrandEmpty v-if="dataStore.data.length === 0 && !dataStore.isLoading" :text="$t('bug.title')" :hint="$t('bug.card.noDesc')" />

        <div v-else class="card-grid">
          <el-card
            v-for="row in dataStore.data"
            :key="row.id"
            shadow="hover"
            class="bug-card"
            :class="{ 'bug-card--focus': row.focus }"
          >
            <div class="bug-card__header">
              <el-checkbox :model-value="selected.includes(row.id)" class="bug-card__check" @click.stop @change="toggleSelect(row.id)" />
              <span class="bug-card__id mono">{{ row.id }}</span>
              <CopyActions :id="row.id" type="bug" />
            </div>
            <div class="bug-card__title-row">
              <span class="bug-card__title" :title="row.title">{{ row.title }}</span>
              <div class="bug-card__badges">
                <el-tag v-if="row.focus" size="small" type="danger" effect="dark">{{ $t('bug.focusBadge') }}</el-tag>
                <el-tag v-if="row.type" size="small" type="info" effect="plain">{{ row.type }}</el-tag>
                <el-tag size="small" :class="'tag-' + row.severity" effect="plain">{{ $t('bug.severity.' + row.severity) }}</el-tag>
                <el-tag size="small" :type="statusType(row.status)" effect="plain">{{ $t('bug.status.' + row.status) }}</el-tag>
                <el-tag v-if="row.archived" size="small" type="info" effect="dark">{{ $t('bug.card.archived') }}</el-tag>
                <el-tag
                  v-if="(row.status === 'fixed' || row.status === 'transferred') && row.verified_at"
                  size="small"
                  type="success"
                  effect="dark"
                >{{ $t('bug.checkVerified') }}</el-tag>
              </div>
            </div>

            <div v-if="snippetOf(row)" class="bug-card__desc">{{ snippetOf(row) }}</div>

            <div v-if="reproOf(row)" class="bug-card__repro" :title="row.steps || row.actual">
              {{ $t('bug.card.steps') }}：{{ reproOf(row) }}
            </div>

            <div v-if="mediaOf(row).length" class="bug-card__media" @click.stop>
              <button
                v-for="(m, i) in mediaOf(row).slice(0, 3)"
                :key="m.key"
                type="button"
                class="bug-card__thumb"
                :title="m.name"
                @click="previewMedia(row, i)"
              >
                <img v-if="m.is_image" :src="m.url" :alt="m.name" loading="lazy" />
                <span v-else class="bug-card__thumb-ext">{{ extOf(m.name) }}</span>
              </button>
              <button
                v-if="mediaOf(row).length > 3"
                type="button"
                class="bug-card__thumb bug-card__thumb--more"
                @click="previewMedia(row, 3)"
              >+{{ mediaOf(row).length - 3 }}</button>
            </div>

            <div class="bug-card__tags">
              <el-tag
                v-if="row.status === 'transferred'"
                size="small"
                type="warning"
                effect="dark"
                class="bug-card__transferred"
              >{{ $t('bug.card.transferred') }}</el-tag>
              <el-tag
                v-if="row.status === 'transferred' && row.linked_plan"
                size="small"
                :type="planStatusType(row.linked_plan.status)"
                effect="plain"
                class="clickable"
                @click.stop="goToPlan(row.linked_plan.id)"
              >{{ $t('bug.card.planStatus') }}：{{ $t('plan.status.' + row.linked_plan.status) }}</el-tag>
              <el-tag
                v-if="row.plan_id"
                size="small"
                type="warning"
                effect="plain"
                class="clickable"
                :title="row.plan_id"
                @click.stop="goToPlan(row.plan_id)"
              >{{ $t('bug.card.plan') }} · {{ planLabel(row) }}</el-tag>
            </div>

            <div class="bug-card__footer">
              <span class="bug-card__date">
                {{ $t('bug.createdShort') }} {{ formatDateTime(row.created_at) }}
                <template v-if="row.updated_at"> · {{ $t('bug.updatedShort') }} {{ formatDateTime(row.updated_at) }}</template>
              </span>
              <div class="bug-card__actions card-actions-row" @click.stop>
                <el-button size="small" link type="primary" @click="openDetail(row)">{{ $t('bug.detail') }}</el-button>
                <el-button size="small" link type="primary" @click="dialogCtrl.showEditDialog(row)">{{ $t('common.edit') }}</el-button>
                <el-button size="small" link type="primary" @click="openAiAdjust(row)">
                  <el-icon><MagicStick /></el-icon>{{ $t('ai.adjust') }}
                </el-button>
                <el-button
                  v-if="(row.status === 'fixed' || row.status === 'transferred') && !row.verified_at"
                  size="small"
                  link
                  type="success"
                  @click="onCheck(row)"
                >{{ $t('bug.checkAction') }}</el-button>
                <el-button
                  size="small"
                  link
                  :type="row.archived ? 'warning' : 'info'"
                  @click="onArchive(row)"
                >{{ row.archived ? $t('bug.unarchive') : $t('bug.archive') }}</el-button>
                <el-button size="small" link type="danger" @click="onRemove(row)">{{ $t('common.delete') }}</el-button>
              </div>
            </div>
          </el-card>
        </div>
      </div>

      <div v-if="dataStore.proxy.total > 0" class="pager">
        <el-pagination
          v-model:current-page="dataStore.proxy.page"
          v-model:page-size="dataStore.proxy.pageSize"
          :total="dataStore.proxy.total"
          :page-sizes="dataStore.pageSizes"
          layout="total, sizes, prev, pager, next, jumper"
          background
          @current-change="dataStore.loadPage"
          @size-change="dataStore.loadPageSize"
        />
      </div>
    </div>

    <BugEdit ref="dialogRef" @submitSuccess="onDataChanged" />
    <BugDetail ref="detailRef" @updated="onDataChanged" @edit="onEditFromDetail" @deleted="onDeleted" />
    <AiIntake ref="aiIntakeRef" entity="bug" :project-id="currentProjectId" :apply-fn="applyAiBug" />
    <AiUpdate ref="aiUpdateRef" entity="bug" :id="aiTarget?.id || ''" :project-id="aiTarget?.project_id || ''" @updated="onAiAdjusted" />

    <el-image-viewer
      v-if="viewer.visible"
      :url-list="viewer.urls"
      :initial-index="viewer.index"
      hide-on-click-modal
      @close="viewer.visible = false"
    />
  </div>
</template>

<script setup>
import { ref, reactive, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessageBox, ElMessage } from 'element-plus';
import { Plus, Search, MagicStick } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { filtersFromQuery, syncFiltersToQuery } from '@/composition/table/querySync';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import { getBugList, removeBug, getBugCategories, getBugStatusCounts, addBug, editBug, setBugArchived, checkBug } from '@/api/bug';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import BugEdit from './edit.vue';
import BugDetail from './detail.vue';
import AiIntake from '@/components/AiIntake.vue';
import AiUpdate from '@/components/AiUpdate.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyActions from '@/components/CopyActions.vue';

const { t } = useI18n({ useScope: 'global' });
const route = useRoute();
const router = useRouter();
const dialogCtrl = compositionDialogContainer();
const { currentProjectId } = useProjectStore();

const severities = ['critical', 'high', 'normal', 'low'];
const statuses = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];
const tabNames = ['all', ...statuses, 'archived'];

// 筛选条件与 URL query 双向同步：刷新 / 分享链接后筛选状态不丢
const queryDefaults = { q: '', category: '', severity: '', focusOnly: 'false', showArchived: 'false', status: 'all' };
const qf = filtersFromQuery(route, queryDefaults);

const categories = ref([]);
const activeTab = ref(tabNames.includes(qf.status) ? qf.status : 'all');
const statusCounts = reactive({ total: 0, counts: {}, archived: 0 });
const filters = reactive({
  q: qf.q,
  category: qf.category,
  status: activeTab.value === 'all' || activeTab.value === 'archived' ? '' : activeTab.value,
  archived: activeTab.value === 'archived',
  showArchived: qf.showArchived === 'true',
  severity: qf.severity,
  focusOnly: qf.focusOnly === 'true',
});

// 把当前筛选写回地址栏（router.replace，不产生历史记录；goToPlan 等跳转参数原样保留）
const syncQuery = () => {
  syncFiltersToQuery(router, route, {
    q: filters.q,
    category: filters.category,
    severity: filters.severity,
    focusOnly: filters.focusOnly,
    showArchived: filters.showArchived,
    status: activeTab.value,
  }, queryDefaults);
};

// 每次加载都自动带上当前项目 id（刷新/分页/重新查询都不会丢项目过滤）
const dataStore = compositionTableData({
  requestFun: getBugList,
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
  // 卡片网格每行 2~4 张，每页条数取 12 的倍数避免最后一行空位
  pageSize: 24,
  pageSizes: [12, 24, 36, 48, 60, 96],
  pageSizeKey: 'bugs',
});

const selected = ref([]);
const promptBusy = ref(false);
const toggleSelect = (id) => {
  selected.value = selected.value.includes(id) ? selected.value.filter((x) => x !== id) : [...selected.value, id];
};
// 复制能力增强：勾选多条 Bug → 一键生成汇总 Prompt 并复制
const generatePrompt = async () => {
  if (!selected.value.length) return;
  promptBusy.value = true;
  const items = dataStore.data.filter((r) => selected.value.includes(r.id));
  const text = `请汇总以下 ${items.length} 条 Bug 的复现步骤与根因：\n${items.map((r) => `- [${r.id}] ${r.title}${r.severity ? '（' + r.severity + '）' : ''}`).join('\n')}`;
  try { await navigator.clipboard.writeText(text); ElMessage.success(t('bug.promptCopied')); }
  catch { ElMessage.error(t('bug.promptCopyFailed')); }
  finally { promptBusy.value = false; }
};

const buildParams = () => ({
  q: filters.q ? filters.q.trim() : undefined,
  category: filters.category || undefined,
  status: filters.status || undefined,
  severity: filters.severity || undefined,
  focus: filters.focusOnly ? true : undefined,
  // 默认只看未归档；「显示已归档」开关开启（archived=all）时展示全部；已归档 tab 只看向归档
  archived: filters.archived ? true : (filters.showArchived ? 'all' : false),
});

const onShowArchivedChange = () => {
  if (filters.showArchived && filters.archived) {
    filters.archived = false;
    activeTab.value = 'all';
    filters.status = '';
  }
  search();
};

const loadStatusCounts = async () => {
  if (!currentProjectId.value) return;
  try {
    const res = await getBugStatusCounts({
      project_id: currentProjectId.value,
      q: filters.q.trim() || undefined,
      category: filters.category || undefined,
      severity: filters.severity || undefined,
      focus: filters.focusOnly ? true : undefined,
    });
    statusCounts.total = res?.total ?? 0;
    statusCounts.counts = res?.counts || {};
    statusCounts.archived = res?.archived ?? 0;
  } catch { statusCounts.total = 0; statusCounts.counts = {}; statusCounts.archived = 0; }
};

const tabLabel = (name) => {
  const base = name === 'all' ? t('bug.filter.allStatuses')
    : name === 'archived' ? t('bug.filter.archivedTab')
      : t('bug.status.' + name);
  const count = name === 'all' ? statusCounts.total
    : name === 'archived' ? statusCounts.archived
      : (statusCounts.counts[name] || 0);
  return `${base}（${count}）`;
};

const onTabChange = (name) => {
  filters.archived = name === 'archived';
  filters.status = name === 'all' || name === 'archived' ? '' : name;
  search();
};

const search = () => {
  if (!currentProjectId.value) return;
  syncQuery();
  return Promise.all([dataStore.loadByParams(buildParams()), loadStatusCounts()]);
};
const resetFilters = () => {
  filters.q = ''; filters.category = ''; filters.severity = ''; filters.focusOnly = false;
  activeTab.value = 'all';
  filters.status = '';
  filters.archived = false;
  filters.showArchived = false;
  search();
};

// 浮动刷新按钮（App.vue）：重查列表 + 状态计数
registerPageRefresher(search);

const loadCategories = async (pid) => {
  if (!pid) { categories.value = []; return; }
  try { categories.value = await getBugCategories(pid); } catch { categories.value = []; }
};

watch(currentProjectId, (id) => {
  if (!id) return;
  loadCategories(id);
  search();
}, { immediate: true });

watch(() => route.query.q, (q) => {
  // 自己写入地址栏触发的变化不再回查，避免重复加载
  if (q === undefined || String(q || '') === String(filters.q || '')) return;
  filters.q = String(q || '');
  search();
});

// 从项目卡牌状态统计跳转过来：直接定位对应状态 tab
watch(() => route.query.status, (s) => {
  if (!s || String(s) === activeTab.value || !tabNames.includes(String(s))) return;
  activeTab.value = String(s);
  filters.archived = String(s) === 'archived';
  filters.status = String(s) === 'all' || String(s) === 'archived' ? '' : String(s);
  search();
});

const dialogRef = ref(null);
const detailRef = ref(null);
const aiIntakeRef = ref(null);
const aiUpdateRef = ref(null);
const aiTarget = ref(null);

const openDetail = (row) => { detailRef.value?.showDialogByData(0, row); };
const goToPlan = (planId) => { router.push({ name: 'plans', query: { focusPlan: planId } }); };

// 列表直接对单条 Bug 做 AI 调整，不必先打开详情
const openAiAdjust = async (row) => {
  aiTarget.value = row;
  await nextTick();
  aiUpdateRef.value?.show();
};
const onAiAdjusted = async ({ data }) => {
  if (!aiTarget.value) return;
  await editBug({ id: aiTarget.value.id, project_id: aiTarget.value.project_id, ...data });
  ElMessage.success(t('message.saveSuccess'));
  onDataChanged();
};

// AI 快速录入：把 AI 提取的结构化字段直接建成 Bug（作为 applyFn 交给 AiIntake，失败时弹窗保留草稿）
const applyAiBug = async (data) => {
  await addBug({
    project_id: currentProjectId.value,
    title: data.title || '(未命名问题)',
    type: data.type || '',
    severity: data.severity || 'normal',
    description: data.description || '',
    steps: data.steps || '',
    expected: data.expected || '',
    actual: data.actual || '',
    code_location: data.code_location || '',
    env: data.env || '',
    status: 'open',
  });
  ElMessage.success(t('message.saveSuccess'));
  search();
};

const onCheck = async (row) => {
  await checkBug(row.id, row.project_id);
  ElMessage.success(t('bug.checked'));
  dataStore.refresh({ state: 1 });
  loadStatusCounts();
};

const onArchive = async (row) => {
  await setBugArchived(row.id, !row.archived, row.project_id);
  ElMessage.success(t('message.saveSuccess'));
  search();
};

const onDataChanged = () => {
  dataStore.refresh({ state: 1 });
  loadStatusCounts();
};

const onDeleted = () => {
  dataStore.refresh({ state: 2 });
  loadStatusCounts();
};

const onEditFromDetail = (row) => {
  detailRef.value?.hideDialog();
  dialogRef.value?.showEditDialog(row);
};

const onRemove = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + row.title + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeBug(row.id, row.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      dataStore.refresh({ state: 2 });
    }).catch(() => {});
};

const statusType = (s) => ({
  open: 'danger', in_progress: 'warning', fixed: 'success',
  verified: 'primary', closed: 'info', transferred: 'warning',
  wont_fix: 'info', duplicate: 'info',
}[s] || 'info');

const statusColor = (s) => ({
  all: 'var(--text-secondary)',
  open: 'var(--danger)',
  in_progress: 'var(--warning)',
  fixed: 'var(--success)',
  verified: 'var(--accent)',
  closed: 'var(--text-secondary)',
  transferred: 'color-mix(in srgb, var(--warning) 50%, var(--accent) 50%)',
  wont_fix: 'color-mix(in srgb, var(--text-secondary) 40%, var(--text-tertiary) 60%)',
  duplicate: 'color-mix(in srgb, var(--text-secondary) 25%, var(--text-tertiary) 75%)',
  archived: 'color-mix(in srgb, var(--text-secondary) 15%, var(--text-tertiary) 85%)',
}[s] || 'var(--text-secondary)');

const planStatusType = (s) => ({
  planning: 'info', in_progress: 'warning', done: 'success', archived: 'info',
}[s] || 'info');

// 关联计划展示标题（截断），无标题时退回计划编号；完整编号放 title 提示
const planLabel = (row) => {
  const title = row.linked_plan?.title || '';
  const text = title || row.plan_id || '';
  return text.length > 18 ? text.slice(0, 18) + '…' : text;
};

const cleanText = (s) => String(s || '')
  .replace(/\[meta\][\s\S]*$/, '')
  .replace(/[#>*`]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const snippetOf = (row) => {
  const text = cleanText(row.description) || cleanText(row.actual) || cleanText(row.expected) || cleanText(row.steps);
  return text.length > 120 ? text.slice(0, 120) + '…' : text;
};

// 卡片媒体：已上传附件 + 正文 Markdown 引用的图片，点击快速预览
const mediaOf = (row) => [
  ...(row.attachments || []).map((a) => ({ ...a, key: 'att-' + a.id })),
  ...(row.images || []).map((m) => ({ ...m, key: 'img-' + m.ref })),
];

const reproOf = (row) => {
  const text = cleanText(row.steps) || cleanText(row.actual);
  return text.length > 70 ? text.slice(0, 70) + '…' : text;
};

const extOf = (name) => {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  return i > 0 ? s.slice(i + 1).toUpperCase().slice(0, 4) : 'FILE';
};

const viewer = reactive({ visible: false, urls: [], index: 0 });

const previewMedia = (row, index) => {
  const list = mediaOf(row);
  const item = list[index] || list[0];
  if (!item) return;
  if (!item.is_image) {
    window.open(item.download_url || item.url, '_blank', 'noopener');
    return;
  }
  const images = list.filter((x) => x.is_image);
  viewer.urls = images.map((x) => x.url);
  viewer.index = Math.max(0, images.findIndex((x) => x.key === item.key));
  viewer.visible = true;
};

const formatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
</script>

<style scoped>
.status-tabs { margin-bottom: 2px; }
.status-tabs :deep(.el-tabs__item) { font-size: 13px; padding: 0 12px; }
.tab-dot {
  display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  margin-right: 5px; vertical-align: middle; flex-shrink: 0;
}
.filter-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 14px 16px; margin-bottom: 14px;
  background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius);
}
.filter-bar__search { width: 360px; }
.filter-bar__select { width: 190px; }
.filter-bar__select--sm { width: 150px; }
.bug-card { transition: box-shadow 0.15s, border-color 0.15s; }
.bug-card:hover { box-shadow: var(--shadow-md); }
.bug-card--focus { border-left: 3px solid var(--danger); }
.bug-card__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.bug-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.bug-card__id { flex: none; white-space: nowrap; font-size: 12px; color: var(--text-secondary); }
.bug-card__title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.bug-card__badges { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.bug-card__title-row .bug-card__badges { flex-wrap: nowrap; }
.bug-card__title { flex: 1; min-width: 0; font-size: 14px; font-weight: 500; color: var(--text-primary); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.bug-card__desc { font-size: 13px; color: var(--text-secondary); line-height: 1.5; margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.bug-card__tags { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.clickable { cursor: pointer; }
.bug-card__repro { font-size: 12px; color: var(--text-tertiary); line-height: 1.5; margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.bug-card__media { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
.bug-card__thumb { width: 64px; height: 44px; padding: 0; border: 1px solid var(--border); border-radius: var(--radius-sm); overflow: hidden; background: var(--bg-secondary); cursor: zoom-in; display: flex; align-items: center; justify-content: center; }
.bug-card__thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.bug-card__thumb--more { cursor: pointer; font-size: 12px; color: var(--text-secondary); }
.bug-card__thumb-ext { font-size: 10px; font-weight: 600; color: var(--text-secondary); }
.bug-card__footer { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
.bug-card__date { font-size: 12px; color: var(--text-tertiary); }
.bug-card__actions { display: flex; gap: 4px; }
</style>
