import { createI18n } from 'vue-i18n';

// 模块化 i18n：公共 locales + views/*/i18n 深层合并（沿用 codewhale 机制）
const commonLocales = import.meta.glob('./locales/*.json', { eager: true });
const moduleLocales = import.meta.glob('./views/*/i18n/*.json', { eager: true });

// localStorage 在非浏览器环境（如 vitest node 环境）不存在，读取时做兜底
const savedLocale = (typeof localStorage !== 'undefined' && localStorage.getItem('devboard-locale')) || 'zh-Hans';

const deepMerge = (target, source) => {
  if (!source || typeof source !== 'object') return target;
  if (!target || typeof target !== 'object') target = {};
  for (const key of Object.keys(source)) {
    const v = source[key];
    if (Array.isArray(v)) target[key] = v;
    else if (v && typeof v === 'object') target[key] = deepMerge(target[key], v);
    else target[key] = v;
  }
  return target;
};

const buildMessages = () => {
  const messages = {};
  for (const [path, mod] of Object.entries(commonLocales)) {
    const locale = path.match(/\/([^/]+)\.json$/)?.[1];
    if (locale && mod.default) messages[locale] = { ...(messages[locale] || {}), ...mod.default };
  }
  for (const [path, mod] of Object.entries(moduleLocales)) {
    const locale = path.match(/\/([^/]+)\.json$/)?.[1];
    if (locale && mod.default) messages[locale] = deepMerge(messages[locale] || {}, mod.default);
  }
  return messages;
};

export const i18n = createI18n({
  legacy: false,
  locale: savedLocale,
  fallbackLocale: 'zh-Hans',
  messages: buildMessages(),
});

export function t(key) {
  return i18n.global.t(key);
}

export function setLocale(locale) {
  i18n.global.locale.value = locale;
  if (typeof localStorage !== 'undefined') localStorage.setItem('devboard-locale', locale);
}
