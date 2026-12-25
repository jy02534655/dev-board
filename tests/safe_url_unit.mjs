// tests/safe_url_unit.mjs — Markdown 消毒器 URL 协议白名单单测（P1-6）
import assert from 'node:assert/strict';
import { safeUrl } from '../web/src/components/file/safeUrl.js';

let pass = 0, failed = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
};

t('javascript: 协议被拒绝', () => {
  assert.equal(safeUrl('javascript:alert(1)'), '');
});
t('java\\nscript: 换行绕过被拒绝', () => {
  assert.equal(safeUrl('java\nscript:alert(1)'), '');
});
t('java\\tscript: 制表符绕过被拒绝', () => {
  assert.equal(safeUrl('java\tscript:alert(1)'), '');
});
t('java\\rscript: 回车绕过被拒绝', () => {
  assert.equal(safeUrl('java\rscript:alert(1)'), '');
});
t('前导空白+换行绕过被拒绝', () => {
  assert.equal(safeUrl('  java\nscript:alert(1)'), '');
});
t('vbscript: 被拒绝', () => {
  assert.equal(safeUrl('vbscript:msgbox(1)'), '');
});
t('协议相对 URL //evil 被拒绝', () => {
  assert.equal(safeUrl('//evil.example/x.js'), '');
});
t('http/https 保留', () => {
  assert.equal(safeUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(safeUrl('http://example.com/a'), 'http://example.com/a');
});
t('mailto 链接保留、图片不允许', () => {
  assert.equal(safeUrl('mailto:a@example.com'), 'mailto:a@example.com');
  assert.equal(safeUrl('mailto:a@example.com', true), '');
});
t('相对路径与锚点保留', () => {
  assert.equal(safeUrl('/docs/a.md'), '/docs/a.md');
  assert.equal(safeUrl('../docs/a.md'), '../docs/a.md');
  assert.equal(safeUrl('../docs/a.md'), '../docs/a.md');
  assert.equal(safeUrl('#section-1'), '#section-1');
});
t('data:image 仅图片允许，data:text 链接拒绝', () => {
  assert.equal(safeUrl('data:image/png;base64,AAAA', true), 'data:image/png;base64,AAAA');
  assert.equal(safeUrl('data:image/png;base64,AAAA', false), '');
  assert.equal(safeUrl('data:text/html;base64,AAAA', true), '');
});

console.log(`\nURL 消毒单测：${pass} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);