// composition/desktopAgent.js — 桌面驱动目标客户端共享状态（顶栏下拉 + AI 对话发送共用）
import { ref } from 'vue';
import { getDesktopAgentConfig, setDesktopAgentConfig, listClients } from '@/api/desktopAgent';

export const targetClient = ref('');
export const clientOptions = ref([]);

export async function loadTargetClient() {
  try {
    const cfg = await getDesktopAgentConfig();
    targetClient.value = cfg?.target_client || '';
  } catch { /* 忽略 */ }
}

export async function loadClientOptions() {
  try {
    const list = await listClients();
    clientOptions.value = (list || []).map((c) => c.title).filter(Boolean);
  } catch { /* 忽略 */ }
}

export async function saveTargetClient(title) {
  const t = String(title || '').trim();
  targetClient.value = t;
  try {
    await setDesktopAgentConfig({ target_client: t });
  } catch { /* 忽略 */ }
  return t;
}
