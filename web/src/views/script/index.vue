<!-- index.vue — 测试脚本注册与关联 -->
<template>
  <div class="page-view">
    <div class="page-section">
      <div class="section-header">
        <span class="section-title">{{ $t('script.title') }}</span>
        <span class="section-count">{{ dataStore.proxy.total }}</span>
      </div>
      <div class="section-actions">
        <el-button type="primary" size="small" @click="dialogCtrl.showAddDialog(null)">
          <el-icon><Plus /></el-icon>{{ $t('common.add') }}
        </el-button>
      </div>
      <el-card shadow="never" class="table-panel">
        <el-table :data="dataStore.data" v-loading="dataStore.isLoading" stripe>
          <el-table-column prop="id" :label="$t('common.id')" width="150" show-overflow-tooltip>
            <template #default="{ row }"><span class="mono">{{ row.id }}</span></template>
          </el-table-column>
          <el-table-column prop="name" :label="$t('script.name')" min-width="180" show-overflow-tooltip />
          <el-table-column :label="$t('common.type')" width="110">
            <template #default="{ row }">
              <el-tag size="small" effect="plain">{{ $t('script.type.' + row.type) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="command" :label="$t('script.command')" min-width="200" show-overflow-tooltip>
            <template #default="{ row }"><span class="mono">{{ row.command }}</span></template>
          </el-table-column>
          <el-table-column prop="timeout" :label="$t('script.timeout')" width="90">
            <template #default="{ row }">{{ row.timeout }}s</template>
          </el-table-column>
          <el-table-column :label="$t('common.actions')" width="280" fixed="right">
            <template #default="{ row }">
              <el-button size="small" type="success" :loading="runningId === row.id" @click="onRun(row)">
                <el-icon><VideoPlay /></el-icon>{{ $t('script.run') }}
              </el-button>
              <el-button size="small" link type="primary" @click="openLink(row)">{{ $t('script.link') }}</el-button>
              <el-button size="small" link type="primary" @click="dialogCtrl.showEditDialog(row)">{{ $t('common.edit') }}</el-button>
              <el-button size="small" link type="danger" @click="onRemove(row)">{{ $t('common.delete') }}</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="pager">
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
      </el-card>
    </div>

    <ScriptEdit ref="dialogRef" @submitSuccess="() => dataStore.refreshTable({ state: 0 })" />
    <ScriptLink ref="linkRef" @changed="() => dataStore.refresh({ state: 1 })" />
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, VideoPlay } from '@element-plus/icons-vue';
import { compositionTableData } from '@/composition/table/Data';
import { getScriptList, removeScript, runScript } from '@/api/script';
import { compositionDialogContainer } from '@/composition/dialog/Container';
import { useProjectStore } from '@/composition/projectStore';
import ScriptEdit from './edit.vue';
import ScriptLink from './link.vue';

const { t } = useI18n({ useScope: 'global' });
const dialogCtrl = compositionDialogContainer();
const { currentProjectId } = useProjectStore();

const dataStore = compositionTableData({
  requestFun: getScriptList,
  delItemFun: (id) => removeScript(id, currentProjectId.value),
  defaultParams: {},
  transformParams: (p) => ({ ...(p || {}), project_id: currentProjectId.value || undefined }),
});

const runningId = ref(null);
const dialogRef = ref(null);
const linkRef = ref(null);

watch(currentProjectId, (id) => {
  if (!id) return;
  dataStore.loadByParams({});
}, { immediate: true });

const openLink = (row) => { linkRef.value?.showDialogByData(0, row); };

const onRun = (row) => {
  ElMessageBox.confirm(t('script.runConfirm', { name: row.name }), t('common.confirm'), { type: 'info' })
    .then(async () => {
      runningId.value = row.id;
      try {
        await runScript(row.id);
        ElMessage.success(t('script.runStarted'));
        dataStore.refresh({ state: 1 });
      } catch { /* 错误已由 request 层提示 */ } finally { runningId.value = null; }
    }).catch(() => {});
};

const onRemove = (row) => {
  ElMessageBox.confirm(t('common.confirm_delete') + ' "' + row.name + '"?', t('common.confirm'), { type: 'warning' })
    .then(async () => {
      await removeScript(row.id, row.project_id);
      ElMessage.success(t('message.deleteSuccess'));
      dataStore.refresh({ state: 2 });
    }).catch(() => {});
};
</script>
