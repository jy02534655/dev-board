// core/aiConfig.js — AI 多模型配置存储（默认 server/config/ai-config.json）
// 结构：{ active: '<id>', models: [{ id, name, base_url, api_key, model, provider }] }
// provider: 'openai'（默认，chat/completions + Bearer）| 'anthropic'（/v1/messages + x-api-key）
// 未配置或未填完整时回退到环境变量（DEVBOARD_AI_BASE_URL / DEVBOARD_AI_API_KEY / DEVBOARD_AI_MODEL）。
// DEVBOARD_CONFIG_DIR 可重定向配置目录：回归/长测用隔离目录，避免写入真实配置与 API Key。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = process.env.DEVBOARD_CONFIG_DIR || path.join(__dirname, '..', '..', 'config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'ai-config.json');

const DEFAULT = { active: 'default', models: [{ id: 'default', name: '默认模型', base_url: '', api_key: '', model: '', provider: 'openai' }] };

function ensureFile() {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT, null, 2), 'utf8');
  } catch { /* 忽略，load 时兜底 */ }
}

export function loadConfig() {
  ensureFile();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.models)) return DEFAULT;
    return { active: raw.active || raw.models[0]?.id || 'default', models: raw.models };
  } catch {
    return DEFAULT;
  }
}

export function saveConfig(cfg) {
  ensureFile();
  const next = { active: cfg.active || (cfg.models[0]?.id || 'default'), models: Array.isArray(cfg.models) ? cfg.models : [] };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function listModels() {
  return loadConfig().models.map((m) => ({ ...m, api_key: m.api_key ? '***' : '' }));
}

export function getActiveModel() {
  const cfg = loadConfig();
  return cfg.models.find((m) => m.id === cfg.active) || cfg.models[0] || null;
}

export function setActive(id) {
  const cfg = loadConfig();
  if (!cfg.models.some((m) => m.id === id)) return { errors: [{ field: 'id', message: '模型不存在' }] };
  saveConfig({ ...cfg, active: id });
  return { data: { active: id } };
}

export function upsertModel(model) {
  const cfg = loadConfig();
  const id = model.id || `m${Date.now()}`;
  const idx = cfg.models.findIndex((m) => m.id === id);
  const clean = {
    id,
    name: String(model.name || id).slice(0, 64),
    base_url: String(model.base_url || '').trim().replace(/\/+$/, ''),
    api_key: String(model.api_key || '').trim(),
    model: String(model.model || '').trim(),
    provider: model.provider === 'anthropic' ? 'anthropic' : 'openai',
  };
  if (idx >= 0) cfg.models[idx] = clean; else cfg.models.push(clean);
  if (!cfg.active) cfg.active = id;
  saveConfig(cfg);
  return { data: clean };
}

export function removeModel(id) {
  const cfg = loadConfig();
  cfg.models = cfg.models.filter((m) => m.id !== id);
  if (cfg.active === id) cfg.active = cfg.models[0]?.id || 'default';
  saveConfig(cfg);
  return { data: { removed: id } };
}

// ─── 密钥轮换（安全审计：避免密钥散落手改 JSON，形成轮换历史） ───
const ROTATION_FILE = path.join(CONFIG_DIR, 'key-rotation.json');

function maskKey(key) {
  if (!key) return '';
  const s = String(key);
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}****${s.slice(-2)}`;
}

function readRotationLog() {
  try {
    if (!fs.existsSync(ROTATION_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(ROTATION_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeRotationLog(log) {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(ROTATION_FILE, JSON.stringify(log, null, 2), 'utf8');
  } catch { /* 忽略 */ }
}

// 轮换某模型的 API Key：更新 api_key，记录轮换历史（旧密钥脱敏）
export function rotateKey(modelId, newKey) {
  const key = String(newKey || '').trim();
  if (!key) return { errors: [{ field: 'new_key', message: '新密钥不能为空' }] };
  const cfg = loadConfig();
  const model = cfg.models.find((m) => m.id === modelId);
  if (!model) return { errors: [{ field: 'model_id', message: '模型不存在' }] };
  const oldMasked = maskKey(model.api_key);
  model.api_key = key;
  saveConfig(cfg);
  const log = readRotationLog();
  log.unshift({
    model_id: modelId,
    model_name: model.name,
    rotated_at: new Date().toISOString(),
    old_key_masked: oldMasked,
    new_key_masked: maskKey(key),
  });
  writeRotationLog(log.slice(0, 100)); // 保留最近 100 条
  return { data: { model_id: modelId, rotated: true, old_key_masked: oldMasked, new_key_masked: maskKey(key) } };
}

// 读取轮换历史（脱敏，不含明文）
export function getRotationLog() {
  return readRotationLog();
}
