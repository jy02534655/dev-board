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
      </div>
      <el-card shadow="never">
        <BrandEmpty v-if="list.length === 0 && !loading" :text="$t('project.empty')" :hint="$t('project.emptyHint')" />
        <div v-else class="card-grid">
          <el-card v-for="p in list" :key="p.id" shadow="hover" class="proj-card">
            <template #header>
              <div class="card-header">
                <div class="card-title">
                  <span class="card-alias">{{ p.name }}</span>
                  <el-tag v-if="isCurrent(p)" size="small" type="success" effect="plain">{{ $t('project.card.current') }}</el-tag>
                </div>
                <div class="card-actions">
                  <el-button size="small" type="success" plain @click="onSwitch(p)">
                    <el-icon><Switch /></el-icon>{{ $t('project.card.switch') }}
                  </el-button>
                  <el-button size="small" type="primary" plain @click="dialogCtrl.showEditDialog(p)">
                    <el-icon><Edit /></el-icon>{{ $t('common.edit') }}
                  </el-button>
                  <el-button size="small" type="danger" @click="onRemove(p)">
                    <el-icon><Delete /></el-icon>{{ $t('common.delete') }}
                  </el-button>
                </div>
              </div>
            </template>
            <div class="card-fields">
              <div class="field-row">
                <span class="field-label">{{ $t('project.path') }}</span>
                <span class="field-value mono">{{ p.path }}</span>
              </div>
              <div class="field-row">
                <span class="field-label">{{ $t('project.created') }}</span>
                <span class="field-value">{{ formatTime(p.created_at) }}</span>
              </div>
            </div>

            <div class="proj-stats">
              <div class="stat-item">
                <span class="stat-num">{{ p.planCount || 0 }}</span>
                <span class="stat-label">{{ $t('project.card.plans') }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-num">{{ p.bugCount || 0 }}</span>
                <span class="stat-label">{{ $t('project.card.bugs') }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-num">{{ p.scriptCount || 0 }}</span>
                <span class="stat-label">{{ $t('project.card.scripts') }}</span>
              </div>
            </div>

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
          </el-card>
        </div>
      </el-card>
    </div>

    <ProjectEdit ref="dialogRef" @submitSuccess="fetchList" />
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ElMessageBox, ElMessage } from 'element-plus';
import { Plus, Edit, Delete, Switch } from '@element-plus/icons-vue';
import { getAllProjects, removeProject } from '@/api/project';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import ProjectEdit from './edit.vue';
import BrandEmpty from '@/components/brand/BrandEmpty.vue';

const { t } = useI18n({ useScope: 'global' });
const router = useRouter();
const dialogCtrl = compositionDialogContainer();
const { currentProjectId, selectProject, refreshProjects } = useProjectStore();

const planStatuses = ['planning', 'in_progress', 'done', 'archived'];
const bugStatuses = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'transferred', 'wont_fix', 'duplicate'];

const list = ref([]);
const loading = ref(false);
const dialogRef = ref(null);

const fetchList = async () => {
  loading.value = true;
  try { list.value = await getAllProjects(); } finally { loading.value = false; }
  refreshProjects();
};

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

onMounted(fetchList);
</script>

<style scoped>
.proj-stats {
  display: flex; gap: 16px; padding-top: 12px; margin-top: 4px;
  border-top: 1px solid var(--border);
}
.stat-item { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.stat-num { font-size: 20px; font-weight: 600; color: var(--accent); }
.stat-label { font-size: 11px; color: var(--text-secondary); }
.proj-breakdown {
  display: flex; flex-direction: column; gap: 6px;
  padding-top: 10px; margin-top: 10px; border-top: 1px dashed var(--border);
}
.breakdown-row { display: flex; align-items: flex-start; gap: 8px; }
.breakdown-label { font-size: 11px; color: var(--text-secondary); flex: none; padding-top: 2px; }
.breakdown-pills { display: flex; flex-wrap: wrap; gap: 5px; min-width: 0; }
.status-pill {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 1px 7px; font-size: 11px; line-height: 1.6; border-radius: 999px;
  border: 1px solid currentColor; background: color-mix(in srgb, currentColor 10%, transparent);
  cursor: pointer; user-select: none; transition: background 0.15s;
}
.status-pill:hover { background: color-mix(in srgb, currentColor 20%, transparent); }
.status-pill b { font-weight: 700; }
.breakdown-empty { font-size: 11px; color: var(--text-tertiary); }
.pill-planning, .pill-transferred, .pill-wont_fix, .pill-duplicate, .pill-archived, .pill-closed { color: var(--text-secondary); }
.pill-in_progress { color: var(--warning); }
.pill-done, .pill-fixed, .pill-verified { color: var(--success); }
.pill-open { color: var(--danger); }
</style>
