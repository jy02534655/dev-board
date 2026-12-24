// file utils — 统一文件预览辅助（迁移自 codewhale）
import { computed } from 'vue';
import { marked } from 'marked';
import hljs from 'highlight.js';

const markdownExtensions = ['md', 'markdown'];
const codeExtensions = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'css', 'scss', 'sass', 'less', 'html', 'vue', 'yml', 'yaml', 'toml', 'ini', 'sh', 'ps1', 'py', 'go', 'rs', 'java', 'kt', 'swift', 'php', 'sql', 'xml', 'env'];
const textExtensions = ['txt', 'gitignore', 'npmrc', 'editorconfig'];

marked.setOptions({ gfm: true, breaks: true });

const getFilename = (filePath) => {
  const segments = String(filePath || '').split('/');
  return segments[segments.length - 1] || '';
};

export function getFileExtension(filePath) {
  const filename = getFilename(filePath);
  if (!filename) return '';
  const parts = filename.split('.');
  if (filename.charAt(0) === '.' && parts.length === 2) return parts[1].toLowerCase();
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
}

export function getPreviewMode(filePath) {
  const ext = getFileExtension(filePath);
  if (markdownExtensions.indexOf(ext) !== -1) return 'markdown';
  if (codeExtensions.indexOf(ext) !== -1) return 'code';
  return 'text';
}

export function getPreviewModeLabel(filePath) {
  const mode = getPreviewMode(filePath);
  if (mode === 'markdown') return 'Markdown';
  if (mode === 'code') return 'Code';
  return 'Text';
}

export function renderMarkdown(content) {
  return marked.parse(String(content || ''));
}

export function renderCodeAsHtml(content, filePath) {
  const code = String(content || '');
  const lang = getFileExtension(filePath);
  if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang }).value;
  return hljs.highlightAuto(code).value;
}

export function useFilePresentation(pathRef, contentRef, t) {
  const previewMode = computed(() => getPreviewMode(pathRef.value));
  const previewModeLabel = computed(() => getPreviewModeLabel(pathRef.value));
  const previewHtml = computed(() => renderMarkdown(contentRef.value));
  const previewCodeHtml = computed(() => renderCodeAsHtml(contentRef.value, pathRef.value));
  const syntaxMessage = computed(() => {
    if (!pathRef.value) return '';
    return t ? t('file.syntaxOk') : '';
  });
  const syntaxType = computed(() => 'success');
  return { previewMode, previewModeLabel, previewHtml, previewCodeHtml, syntaxType, syntaxMessage };
}
