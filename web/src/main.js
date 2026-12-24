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

app.mount('#app');
