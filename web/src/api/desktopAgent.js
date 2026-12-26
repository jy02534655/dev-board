/**
 * 桌面驱动 desktop-agent API：目标客户端配置 + 发送即自动投递
 */
import { ajaxBack, ajaxPostBack } from '@/utils/request';

/** 读取目标客户端窗口标题 */
export function getDesktopAgentConfig() {
  return ajaxBack('/desktop-agent/config');
}

/** 设置目标客户端窗口标题 { target_client } */
export function setDesktopAgentConfig(payload) {
  return ajaxPostBack('/desktop-agent/config', payload);
}

/** 枚举当前打开的窗口（进程名 + 窗口名），供下拉直接选 */
export function listClients() {
  return ajaxBack('/desktop-agent/clients');
}

/** 发送即自动投递：认领草稿并后台投递到目标客户端 { project_id, client, content } */
export function dispatchInbox(id, payload) {
  return ajaxPostBack(`/desktop-agent/dispatch/${id}`, payload);
}
