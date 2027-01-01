/**
 * Vue 3 应用入口（dev-board）
 * 沿用 codewhale-tool 的装配方式：Pinia + Router + i18n + Element Plus（含暗色主题与语言 locale）
 */
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import zhCn from 'element-plus/dist/locale/zh-cn.mjs';
import enLoc from 'element-plus/dist/locale/en.mjs';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';
import App from './App.vue';
import router from './router';
import { i18n } from './i18n';
import './styles/common.css';

const elLocales = { 'zh-Hans': zhCn, en: enLoc };

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(i18n);
app.use(ElementPlus, { locale: elLocales[i18n.global.locale.value] || zhCn });

for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}

// 全局错误兜底：组件渲染/生命周期/事件处理中未捕获的异常不再整页白屏，而是显示可重试的提示
const showFatalOverlay = (err) => {
  if (typeof document === 'undefined') return;
  if (document.getElementById('devboard-fatal-overlay')) return;
  const t = (key, fallback) => {
    const text = i18n.global.t(key);
    return text === key ? fallback : text;
  };
  const overlay = document.createElement('div');
  overlay.id = 'devboard-fatal-overlay';
  overlay.setAttribute('role', 'alert');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(15,23,42,0.55);';
  const card = document.createElement('div');
  card.style.cssText = 'width:100%;max-width:480px;padding:24px;border-radius:12px;background:var(--bg-primary,#fff);color:var(--text-primary,#1f2937);border:1px solid var(--border,#e5e7eb);box-shadow:0 12px 40px rgba(0,0,0,0.25);font-size:14px;line-height:1.6;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:16px;font-weight:600;margin-bottom:8px;';
  title.textContent = t('common.pageErrorTitle', '页面出错了');
  const desc = document.createElement('div');
  desc.style.cssText = 'color:var(--text-secondary,#6b7280);margin-bottom:16px;';
  desc.textContent = t('common.pageErrorDesc', '页面渲染时发生未预期的错误，可点击重试；你的数据不受影响。');
  const detail = document.createElement('pre');
  detail.style.cssText = 'margin:0 0 16px;padding:10px 12px;max-height:120px;overflow:auto;border-radius:8px;background:var(--bg-secondary,#f3f4f6);font-size:12px;white-space:pre-wrap;word-break:break-word;';
  detail.textContent = t('common.pageErrorDetail', '页面渲染时发生未预期的错误，请点击重试或返回首页。');
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.id = 'devboard-fatal-retry';
  retry.textContent = t('common.retry', '重试');
  retry.style.cssText = 'padding:8px 18px;border:0;border-radius:6px;background:var(--accent,#2563eb);color:#fff;cursor:pointer;font-size:14px;';
  retry.addEventListener('click', () => location.reload());
  const home = document.createElement('button');
  home.type = 'button';
  home.textContent = t('common.backHome', '返回首页');
  home.style.cssText = 'padding:8px 18px;border:1px solid var(--border,#d1d5db);border-radius:6px;background:transparent;color:var(--text-primary,#1f2937);cursor:pointer;font-size:14px;';
  home.addEventListener('click', () => { location.href = '/'; });
  actions.append(home, retry);
  card.append(title, desc, detail, actions);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
};

app.config.errorHandler = (err, instance, info) => {
  console.error('[dev-board] 组件未捕获异常:', info, err);
  showFatalOverlay(err);
};

// 兜底未捕获的同步脚本错误（资源加载错误不冒泡到 window，不会触发）
window.addEventListener('error', (event) => {
  if (!event.error) return;
  console.error('[dev-board] 脚本未捕获异常:', event.error);
  showFatalOverlay(event.error);
});

app.mount('#app');
