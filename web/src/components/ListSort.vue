<!-- ListSort.vue — 列表排序控件：排序字段下拉 + 升/降序切换（与后端 sort_by / sort_order 对应） -->
<template>
  <div class="list-sort">
    <el-select
      :model-value="field"
      class="list-sort__field"
      :disabled="disabled"
      :placeholder="$t('sort.label')"
      @update:model-value="onFieldChange"
    >
      <el-option v-for="f in fields" :key="f" :label="labelOf(f)" :value="f" />
    </el-select>
    <el-button
      class="list-sort__order"
      :disabled="disabled"
      :title="order === 'asc' ? $t('sort.asc') : $t('sort.desc')"
      @click="toggleOrder"
    >
      <el-icon><SortUp v-if="order === 'asc'" /><SortDown v-else /></el-icon>
      <span>{{ order === 'asc' ? $t('sort.asc') : $t('sort.desc') }}</span>
    </el-button>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
import { SortUp, SortDown } from '@element-plus/icons-vue';

const props = defineProps({
  field: { type: String, default: '' },
  order: { type: String, default: 'desc' },
  fields: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
});
const emit = defineEmits(['update:field', 'update:order', 'change']);

const { t, te } = useI18n({ useScope: 'global' });
const labelOf = (f) => (te(`sort.fields.${f}`) ? t(`sort.fields.${f}`) : f);

const onFieldChange = (v) => {
  emit('update:field', v);
  emit('change', { field: v, order: props.order });
};
const toggleOrder = () => {
  const next = props.order === 'asc' ? 'desc' : 'asc';
  emit('update:order', next);
  emit('change', { field: props.field, order: next });
};
</script>

<style scoped>
.list-sort { display: inline-flex; align-items: center; gap: 6px; }
.list-sort__field { width: 128px; }
.list-sort__order { display: inline-flex; align-items: center; gap: 4px; }
</style>
