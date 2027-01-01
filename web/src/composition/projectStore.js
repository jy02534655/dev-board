// projectStore.js — 全局项目状态（单例 reactive，跨页面共享）
import { ref, computed } from 'vue';
import { ajaxBackAll } from '@/utils/request';

const projects = ref([]);
const currentProjectId = ref(null);
const loading = ref(false);
// 后端不可用标记：页面据此展示「服务未连接 + 重试」引导态，避免被误判为数据丢失
const loadError = ref(false);

let _loaded = false;

export async function loadProjects(force = false) {
  if (_loaded && !force) return;
  loading.value = true;
  try {
    const list = await ajaxBackAll('/projects', {}, { pageSize: 200 });
    projects.value = Array.isArray(list) ? list : [];
    const saved = localStorage.getItem('devboard-project-id');
    if (saved && projects.value.some((p) => p.id === saved)) {
      currentProjectId.value = saved;
    } else if (projects.value.length) {
      currentProjectId.value = projects.value[0].id;
      localStorage.setItem('devboard-project-id', currentProjectId.value);
    } else {
      currentProjectId.value = null;
    }
    _loaded = true; // 只有成功才标记，后端未启动时下次进入可重试
    loadError.value = false;
  } catch {
    /* 错误已由 request 层提示，保留 _loaded=false 允许重试；置 loadError 让页面展示引导态 */
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

export function useProjectStore() {
  const currentProject = computed(() =>
    projects.value.find((p) => p.id === currentProjectId.value) || null,
  );

  function selectProject(id) {
    currentProjectId.value = id || null;
    if (id) localStorage.setItem('devboard-project-id', id);
    else localStorage.removeItem('devboard-project-id');
  }

  function refreshProjects() {
    _loaded = false;
    return loadProjects(true);
  }

  return {
    projects,
    currentProjectId,
    currentProject,
    loading,
    loadError,
    loadProjects,
    selectProject,
    refreshProjects,
  };
}
