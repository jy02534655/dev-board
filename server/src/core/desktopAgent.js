// core/desktopAgent.js — 桌面驱动 desktop-agent 配置（目标 AI 客户端窗口标题）
// 结构：{ target_client: '<窗口标题>' }
// DEVBOARD_CONFIG_DIR 可重定向配置目录（回归/长测隔离）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = process.env.DEVBOARD_CONFIG_DIR || path.join(__dirname, '..', '..', 'config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'desktop-agent.json');

const DEFAULT = { target_client: '' };

function ensureFile() {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT, null, 2), 'utf8');
  } catch { /* 忽略，load 时兜底 */ }
}

export function getDesktopAgentConfig() {
  ensureFile();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return { target_client: String(raw?.target_client || '') };
  } catch {
    return { ...DEFAULT };
  }
}

export function setTargetClient(title) {
  ensureFile();
  const next = { target_client: String(title || '') };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
