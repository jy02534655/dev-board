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

// Markdown 渲染输出消毒：防存储型 XSS（项目文档 / 测试用例 / 附件内容视为不可信输入）
const DANGEROUS_TAGS = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link', 'meta', 'base', 'form', 'button', 'select', 'textarea', 'option', 'input', 'svg', 'math', 'template', 'noscript']);
const ALLOWED_TAGS = new Set(['a', 'p', 'br', 'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'hr', 'img', 'div', 'span', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'details', 'summary', 'kbd', 'abbr']);
const GLOBAL_ATTRS = new Set(['class', 'title', 'lang', 'dir']);
export function safeUrl(url, isImage = false) {
  const v = String(url || '').trim();
  if (!v) return '';
  // 浏览器解析 URL 时会剥离 ASCII 控制字符/空白（如 java\nscript:），判定前先清理防止绕过
  const probe = v.replace(/[\u0000-\u0020\u007f]/g, '');
  if (!probe) return '';
  if (/^https?:\/\//i.test(probe)) return probe;
  if (!isImage && /^mailto:/i.test(probe)) return probe;
  if (isImage && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(probe)) return probe;
  if (/^(\/(?!\/)|\.\.?\/|#)/.test(probe)) return probe;
  if (/^\/\//.test(probe)) return ''; // 协议相对 URL 一律拒绝
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(probe)) return ''; // 其它协议（javascript:/vbscript:/data:text 等）一律拒绝
  return probe;
}
export function sanitizeHtml(html) {
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(`<div id="md-root">${String(html || '')}</div>`, 'text/html');
  const root = doc.getElementById('md-root');
  if (!root) return '';
  const walk = (node) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (DANGEROUS_TAGS.has(tag)) { child.remove(); continue; }
      if (!ALLOWED_TAGS.has(tag)) {
        walk(child);
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        let keep = GLOBAL_ATTRS.has(name);
        if (tag === 'a' && name === 'href') { keep = true; child.setAttribute('rel', 'noopener noreferrer'); child.setAttribute('target', '_blank'); }
        else if (tag === 'img' && name === 'src') keep = true;
        else if (tag === 'img' && (name === 'alt' || name === 'width' || name === 'height')) keep = true;
        else if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan' || name === 'align')) keep = true;
        else if (tag === 'ol' && name === 'start') keep = true;
        else if (tag === 'code' || tag === 'pre' || tag === 'div' || tag === 'span' || tag === 'p' || tag === 'th' || tag === 'td' || tag === 'li') {
          if (name === 'align' || (name === 'data-lang' && (tag === 'code' || tag === 'pre'))) keep = true;
        }
        if (!keep) { child.removeAttribute(attr.name); continue; }
        if ((name === 'href' || name === 'src')) {
          const clean = safeUrl(attr.value, tag === 'img');
          if (clean) child.setAttribute(attr.name, clean); else child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

export function renderMarkdown(content) {
  return sanitizeHtml(marked.parse(String(content || '')));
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
