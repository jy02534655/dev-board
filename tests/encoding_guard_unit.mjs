// tests/encoding_guard_unit.mjs — 编码守卫单测（直接调校验层，不依赖服务与浏览器）
// 背景：写入方按非 UTF-8 编码提交时，中文会被逐个替换成 '?'（不可逆）。
// 守卫规则：文本长度 >= 6、'?' 占比 >= 50%、且整段不含任何汉字 → 拒绝。
import assert from 'node:assert/strict';
import { validateBug, validateRequirement, validatePlan, looksEncodingDamaged } from '../server/src/core/validation.js';

let pass = 0;
let failed = 0;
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
const fields = (errs) => errs.map((e) => e.field);

// ---- 判定函数本身 ----
t('整段中文被替换成 ? → 判定损坏', () => {
  assert.equal(looksEncodingDamaged('??NPC???????????????'), true);
});

t('中文正常文本 → 不判定损坏', () => {
  assert.equal(looksEncodingDamaged('点击 NPC 后玩家在交互圈外反复寻路'), false);
});

t('中英混排带问号 → 不判定损坏', () => {
  assert.equal(looksEncodingDamaged('为什么走不到 NPC？log: find_path 返回空?'), false);
});

t('纯 ASCII 代码定位 → 不判定损坏', () => {
  assert.equal(looksEncodingDamaged('scripts/main/services/g_navigation_service.gd'), false);
});

t('过短文本（<6 字符）不判定', () => {
  assert.equal(looksEncodingDamaged('????'), false);
});

// ---- Bug ----
t('Bug 标题全 ? → 400 级字段错误（title）', () => {
  const errs = validateBug({ project_id: 'p', title: '??NPC???????????????' });
  assert.ok(fields(errs).includes('title'), `期望 title 报错，实际：${JSON.stringify(errs)}`);
  assert.match(errs.find((e) => e.field === 'title').message, /编码损坏/);
});

t('Bug 描述全 ? → 字段错误（description）', () => {
  const desc = '??????NPC??????NPC??,?????? _npc_approach_world() ?NPC?????? npc_pos + (0,24)';
  const errs = validateBug({ project_id: 'p', title: '正常标题', description: desc });
  assert.ok(fields(errs).includes('description'));
});

t('Bug 中文正文 → 通过', () => {
  const errs = validateBug({
    project_id: 'p',
    title: '点击 NPC 后在交互圈外反复寻路：接近点未校验可站立',
    description: '`_npc_approach_world()` 直接取 `npc_pos + (0,24)` 作为收尾点，未校验是否可站立。',
  });
  assert.deepEqual(errs, []);
});

// ---- 需求 ----
t('需求依据全 ? → 字段错误（basis）', () => {
  const errs = validateRequirement({
    project_id: 'p',
    id: 'R-X-001',
    title: '正常标题',
    basis: '??NPC???????,?????????,????/??/??/????/???????????',
  });
  assert.ok(fields(errs).includes('basis'));
});

t('需求中文依据 → 通过', () => {
  const errs = validateRequirement({
    project_id: 'p',
    id: 'R-X-001',
    title: '仓库管理交互界面优化',
    basis: '仓库 NPC 面板交互体验差，缺乏排序/搜索/分类/批量操作。',
  });
  assert.deepEqual(errs, []);
});

// ---- 计划 ----
t('计划标题全 ? → 字段错误（title）', () => {
  const errs = validatePlan({ project_id: 'p', title: '?????????? - ????????' });
  assert.ok(fields(errs).includes('title'));
});

t('计划中文标题 → 通过', () => {
  const errs = validatePlan({ project_id: 'p', title: '背包分页与主壳加宽' });
  assert.deepEqual(errs, []);
});

console.log(`\n编码守卫单测：${pass} 通过 / ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
