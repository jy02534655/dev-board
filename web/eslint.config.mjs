// eslint flat config — 规则思路参考 D:\Code\me\codewhale-tool（recommended 基础 + no-undef 严格 + vue 推荐）
// 重点抓「变量用了没声明/没导入」这类运行时错误；风格规则暂不引入，避免一次性噪音过大
import js from '@eslint/js';
import globals from 'globals';
import pluginVue from 'eslint-plugin-vue';

export default [
  {
    ignores: ['node_modules/**', 'dist/**'],
  },
  js.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.{js,vue}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['warn', { vars: 'all', args: 'after-used' }],
      'vue/multi-word-component-names': 'off',
      'vue/no-mutating-props': 'off',
      // 纯格式噪音（每属性一行等极端排版）关闭，只留语义规则
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/attributes-order': 'off',
      'vue/order-in-components': 'off',
      'vue/require-default-prop': 'off',
      'vue/require-v-for-key': 'off',
    },
  },
  // safeUrl.js 的 \u0000-\u0020 清理是有意的安全消毒（防 java\nscript: 绕过），豁免 no-control-regex
  {
    files: ['src/components/file/safeUrl.js'],
    rules: { 'no-control-regex': 'off' },
  },
];
