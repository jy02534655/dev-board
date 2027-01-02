import { describe, it, expect } from 'vitest';
import { escapeHtml, inlineMd } from '@/utils/escapeHtml';
import { sanitizeHtml } from '@/components/file/utils';

describe('HTML 渲染消毒', () => {
  it('escapeHtml 转义全部危险字符', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">&\'')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
  });

  it('inlineMd 先转义再拼接固定标签，且不保留链接 href', () => {
    const out = inlineMd('**粗体** `代码` [点我](javascript:alert(1)) <script>x</script>');
    expect(out).toContain('<strong>粗体</strong>');
    expect(out).toContain('<code>代码</code>');
    expect(out).toContain('点我');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('sanitizeHtml 在无 DOMParser 的 node 环境安全降级为空串', () => {
    expect(typeof DOMParser).toBe('undefined');
    expect(sanitizeHtml('<p>ok</p><script>alert(1)</script>')).toBe('');
  });
});
