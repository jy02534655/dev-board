<!-- index.vue — 项目管理（卡片网格 + 统计） -->
<template>
  <div v-loading="loading" class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('project.title') }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" size="small" @click="dialogCtrl.showAddDialog(null)">
          <el-icon><Plus /></el-icon>{{ $t('common.add') }}
        </el-button>
        <el-button size="small" :disabled="!currentProjectId" @click="openSync">
          <el-icon><Share /></el-icon>{{ $t('sync.title') }}
        </el-button>
        <el-button size="small" @click="router.push('/constraints')">
          <el-icon><Lock /></el-icon>{{ $t('constraints.title') }}
        </el-button>
      </div>
      <el-card shadow="never">
        <BrandEmpty v-if="list.length === 0 && !loading" :text="$t('project.empty')" :hint="$t('project.emptyHint')" />
        <div v-else class="card-grid">
          <el-card v-for="p in list" :key="p.id" shadow="hover" class="proj-card" :class="{ 'proj-card--current': isCurrent(p) }">
            <div class="proj-card__inner">
              <!-- 头部：项目标识 -->
              <div class="proj-head">
                <div class="proj-head__title">
                  <span class="proj-icon"><el-icon><FolderOpened /></el-icon></span>
                  <div class="proj-head__text">
                    <span class="proj-alias" :title="p.name">{{ p.name }}</span>
                    <CopyId :text="p.id" />
                    <el-tag v-if="isCurrent(p)" size="small" type="success" effect="light" round class="current-tag">
                      <span class="current-dot" />{{ $t('project.card.current') }}
                    </el-tag>
                  </div>
                </div>
              </div>

              <!-- 元信息条 -->
              <div class="proj-meta">
                <span class="proj-meta__item" :title="p.path">
                  <el-icon><Folder /></el-icon>
                  <span class="meta-label">{{ $t('project.path') }}</span>
                  <span class="mono proj-meta__path">{{ p.path }}</span>
                </span>
                <span class="proj-meta__item">
                  <el-icon><Calendar /></el-icon>
                  <span class="meta-label">{{ $t('project.created') }}</span>
                  <span>{{ formatTime(p.created_at) }}</span>
                </span>
              </div>

              <!-- 三等分统计 -->
              <div class="proj-stats">
                <div class="stat-tile stat-tile--plan">
                  <span class="stat-tile__num">{{ p.planCount || 0 }}</span>
                  <span class="stat-tile__label">{{ $t('project.card.plans') }}</span>
                </div>
                <div class="stat-tile stat-tile--bug">
                  <span class="stat-tile__num">{{ p.bugCount || 0 }}</span>
                  <span class="stat-tile__label">{{ $t('project.card.bugs') }}</span>
                </div>
                <div class="stat-tile stat-tile--script">
                  <span class="stat-tile__num">{{ p.scriptCount || 0 }}</span>
                  <span class="stat-tile__label">{{ $t('project.card.scripts') }}</span>
                </div>
              </div>

              <!-- 状态分布 -->
              <div class="proj-breakdown" :title="$t('project.card.statusHint')">
                <div class="breakdown-row">
                  <span class="breakdown-label">{{ $t('project.card.plans') }}</span>
                  <div class="breakdown-pills">
                    <template v-for="s in planStatuses" :key="'plan-' + s">
                      <span v-if="statusCount(p.planStatusCounts, s)" class="status-pill" :class="'pill-' + s" @click.stop="goStatus(p, 'plans', s)">
                        {{ $t('plan.status.' + s) }} <b>{{ p.planStatusCounts[s] }}</b>
                      </span>
                    </template>
                    <span v-if="!hasStatus(p.planStatusCounts, planStatuses)" class="breakdown-empty">—</span>
                  </div>
                </div>
                <div class="breakdown-row">
                  <span class="breakdown-label">{{ $t('project.card.bugs') }}</span>
                  <div class="breakdown-pills">
                    <template v-for="s in bugStatuses" :key="'bug-' + s">
                      <span v-if="statusCount(p.bugStatusCounts, s)" class="status-pill" :class="'pill-' + s" @click.stop="goStatus(p, 'bugs', s)">
                        {{ $t('bug.status.' + s) }} <b>{{ p.bugStatusCounts[s] }}</b>
                      </span>
                    </template>
                  <span v-if="!hasStatus(p.bugStatusCounts, bugStatuses)" class="breakdown-empty">—</span>
                </div>
              </div>
              </div>

              <!-- 底部操作组：与其他列表页卡片统一（时间/状态在头部，操作组右对齐） -->
              <div class="proj-card__footer">
                <div class="proj-card__actions">
                  <el-button size="small" link type="success" @click="onSwitch(p)">
                    <el-icon><Switch /></el-icon>{{ $t('project.card.switch') }}
                  </el-button>
                  <el-button size="small" link type="primary" @click="dialogCtrl.showEditDialog(p)">{{ $t('common.edit') }}</el-button>
                  <el-button size="small" link type="info" :title="$t('project.card.migrateHint')" @click="onExportZip(p)">{{ $t('project.card.exportZip') }}</el-button>
                  <el-button size="small" link type="info" :title="$t('project.card.migrateHint')" @click="onPickImport(p)">{{ $t('project.card.importZip') }}</el-button>
                  <el-button size="small" link type="danger" @click="onRemove(p)">{{ $t('common.delete') }}</el-button>
                </div>
              </div>
            </div>
          </el-card>
        </div>
      </el-card>
    </div>

    <ProjectEdit ref="dialogRef" @submit-success="fetchList" />
    <SyncDialog ref="syncRef" />
    <input ref="zipInput" type="file" accept=".zip" class="zip-file-input" @change="onImportFile" />
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessageBox, ElMessage } from 'element-plus';
import { Plus, Switch, FolderOpened, Folder, Calendar, Share, Lock } from '@element-plus/icons-vue';
import { getAllProjects, removeProject, exportProjectZip, importProjectZip } from '@/api/project';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import { registerPageRefresher } from '@/composition/table/pageRefresh';
import ProjectEdit from './edit.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';
import CopyId from '@/components/CopyId.vue';
import SyncDialog from '@/components/sync/SyncDialog.vue';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const dialogCtrl = compositionDialogContainer();
const { currentProjectId, selectProject, refreshProjects } = useProjectStore();

const planStatuses = ['planning', 'in_progress', 'done', 'archived'];
const bugStatuses = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];

const list = ref([]);
const loading = ref(false);
const dialogRef = ref(null);
const syncRef = ref(null);
const openSync = () => { syncRef.value?.showDialog(currentProjectId.value); };

const fetchList = async () => {
  loading.value = true;
  try { list.value = await getAllProjects(); } finally { loading.value = false; }
  refreshProjects();
};

// 浮动刷新按钮（App.vue）：重拉项目列表
registerPageRefresher(fetchList);

const isCurrent = (p) => p.id === currentProjectId.value;

// 切换到该项目：写入当前项目并跳到计划页
const onSwitch = async (p) => {
  if (!isCurrent(p)) {
    selectProject(p.id);
    ElMessage.success(t('project.card.switched', { name: p.name }));
  }
  await router.push({ name: 'plans' });
};

const onRemove = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + row.name + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeProject(row.id);
      ElMessage.success(t('message.deleteSuccess'));
      fetchList();
    }).catch(() => {});
};

// 数据包导出/导入（换机迁移）：zip = 数据表 + 附件，导入为全量替换
const zipInput = ref(null);
let importTarget = null;
const onExportZip = async (p) => {
  try {
    const { blob, filename } = await exportProjectZip(p.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    ElMessage.success(t('project.card.exportDone'));
  } catch (err) {
    ElMessage.error(err?.message || t('project.card.exportFail'));
  }
};
const onPickImport = (p) => {
  importTarget = p;
  if (zipInput.value) { zipInput.value.value = ''; zipInput.value.click(); }
};
const onImportFile = async (e) => {
  const file = e.target.files?.[0];
  const target = importTarget;
  if (!file || !target) return;
  try {
    await ElMessageBox.confirm(
      t('project.card.importConfirm', { name: target.name }), t('project.card.importZip'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') },
    );
  } catch { importTarget = null; return; }
  try {
    const r = await importProjectZip(target.id, file);
    ElMessage.success(t('project.card.importDone', { rows: r.imported_rows || 0, files: r.uploads_restored || 0 }));
    fetchList();
  } catch (err) {
    ElMessage.error(err?.message || t('project.card.importFail'));
  } finally {
    importTarget = null;
    if (zipInput.value) zipInput.value.value = '';
  }
};

// 点击状态彩标：切换项目并跳到对应状态 tab
const goStatus = async (p, routeName, status) => {
  if (!isCurrent(p)) {
    selectProject(p.id);
    ElMessage.success(t('project.card.switched', { name: p.name }));
  }
  await router.push({ name: routeName, query: { status } });
};

const statusCount = (counts, status) => Number(counts?.[status] || 0);
const hasStatus = (counts, list) => list.some((s) => statusCount(counts, s) > 0);

const formatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

onMounted(() => { fetchList(); });
</script>

<style scoped>
/* 卡片容器：柔和描边 + 悬停微抬升，当前项目加主题色描边 */
.proj-card {
  overflow: hidden;
  border: 1px solid var(--border) !important;
  border-radius: var(--radius) !important;
  transition: box-shadow 0.2s, border-color 0.2s, transform 0.2s;
}
.proj-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-md) !important; }
.proj-card--current {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border)) !important;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent), var(--shadow-sm) !important;
}
.proj-card :deep(.el-card__body) { padding: 0 !important; }
.proj-card__inner { padding: 18px 20px 16px; }

/* 头部 */
.proj-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
.proj-head__title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.proj-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex: none; border-radius: 10px; font-size: 18px;
  color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.proj-head__text { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.current-tag { display: inline-flex; align-items: center; gap: 4px; }
.current-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }

/* 底部操作组 */
.proj-card__footer { display: flex; align-items: center; justify-content: flex-end; margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--border); }
.proj-card__actions { display: flex; gap: 4px; }

/* 元信息条 */
.proj-meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px;
  margin-top: 14px; padding: 8px 12px;
  background: var(--bg-secondary); border-radius: var(--radius);
  font-size: 12px; color: var(--text-secondary);
}
.proj-meta__item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.proj-meta__item .el-icon { color: var(--text-tertiary); flex: none; }
.meta-label { color: var(--text-tertiary); }
.proj-meta__path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; }

/* 三等分统计块 */
.proj-stats {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;
  margin-top: 14px;
}
.stat-tile {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  padding: 12px 8px; border-radius: var(--radius);
  background: color-mix(in srgb, var(--tile-color) 9%, var(--bg-secondary));
  border: 1px solid color-mix(in srgb, var(--tile-color) 18%, transparent);
}
.stat-tile--plan { --tile-color: var(--accent); }
.stat-tile--bug { --tile-color: var(--danger); }
.stat-tile--script { --tile-color: var(--warning); }
.stat-tile__num {
  font-size: 24px; font-weight: 700; line-height: 1.15; color: var(--tile-color);
  font-variant-numeric: tabular-nums;
}
.stat-tile__label { font-size: 11px; color: var(--text-secondary); }

/* 状态分布 */
.proj-breakdown {
  display: flex; flex-direction: column; gap: 8px;
  margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--border);
}
.breakdown-row { display: flex; align-items: flex-start; gap: 10px; }
.breakdown-label {
  flex: none; width: 30px; padding-top: 3px; text-align: right;
  font-size: 11px; font-weight: 500; color: var(--text-secondary);
}
.breakdown-pills { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.status-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; font-size: 11px; line-height: 1.5; border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  background: color-mix(in srgb, currentColor 10%, transparent);
  cursor: pointer; user-select: none; transition: background 0.15s, transform 0.15s;
}
.status-pill:hover { background: color-mix(in srgb, currentColor 18%, transparent); transform: translateY(-1px); }
.status-pill b { font-weight: 700; font-variant-numeric: tabular-nums; }
.breakdown-empty { font-size: 11px; color: var(--text-tertiary); }
.pill-planning, .pill-transferred, .pill-wont_fix, .pill-duplicate, .pill-archived, .pill-closed { color: var(--text-secondary); }
.pill-in_progress { color: var(--warning); }
.pill-done, .pill-fixed, .pill-verified { color: var(--success); }
.pill-open { color: var(--danger); }

.zip-file-input { display: none; }

/* 窄屏适配 */
@media (max-width: 480px) {
  .proj-head { flex-wrap: wrap; }
  .proj-card__footer { flex-wrap: wrap; }
}
</style>
