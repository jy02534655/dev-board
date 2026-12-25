// safeUrl.js — Markdown 链接/图片 URL 协议白名单校验（独立纯函数，便于单测）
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
