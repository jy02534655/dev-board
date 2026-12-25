// tests/run_all.mjs — npm test 编排：临时端口起服务 → REST 回归 → 门禁回归 → 执行闭环冒烟 → UI 冒烟（可选）
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.DEVBOARD_TEST_PORT || 5199;
const BASE = `http://127.0.0.1:${PORT}/api`;
const TMP = path.join(__dirname, '.tmp-test-data');

let failures = 0;
const runStep = (name, cmd, args, env = {}) => {
  console.log(`\n=== ${name} ===`);
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' });
    p.on('exit', (code) => { if (code !== 0) failures++; resolve(code); });
  });
};

// 1. 起服务（临时端口 + 临时数据目录）
console.log(`=== 启动服务 :${PORT} ===`);
const server = spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
let serverUp = false;
for (let i = 0; i < 60; i++) {
  try {
    const res = await fetch(`${BASE}/health`);
    if (res.ok) { serverUp = true; break; }
  } catch { /* 未就绪 */ }
  await sleep(250);
}
if (!serverUp) { console.error('服务启动失败'); server.kill(); process.exit(1); }
console.log('服务就绪');

try {
  // 编码守卫单测（不依赖服务，直连校验层）
  await runStep('编码守卫单测', process.execPath, ['tests/encoding_guard_unit.mjs']);

  // 2. REST 全量回归
  await runStep('REST 全量回归', 'python', ['tests/rest_regress.py'], { DEVBOARD_BASE: BASE, DEVBOARD_TMP: TMP });

  // 3. 门禁互斥/排队回归
  await runStep('门禁互斥/排队回归', 'python', ['tests/run_gate_smoke.py'], { DEVBOARD_BASE: BASE, DEVBOARD_TMP: path.join(TMP, 'gate') });

  // 4. 执行闭环增强冒烟（直连 managers，不依赖服务）
  await runStep('执行闭环增强冒烟', process.execPath, ['tests/exec_enhance_smoke.mjs']);

  // 4.1 评审修复项回归（脱敏/通知/重试互斥/触发幂等）
  await runStep('修复项回归', process.execPath, ['tests/fix_regress.mjs']);

  // 4.2 令牌模式鉴权冒烟（独立临时端口）
  await runStep('令牌鉴权冒烟', process.execPath, ['tests/auth_smoke.mjs'], { DEVBOARD_AUTH_TEST_PORT: String(PORT + 1) });

  // 4.3 新项目 AGENTS.md 约束托管块回归
  await runStep('约束托管块冒烟', process.execPath, ['tests/constraints_smoke.mjs']);

  // 5. MCP 冒烟（协议 + run_script 开关验证，复用主服务建临时项目）
  await runStep('MCP 冒烟', process.execPath, ['tests/mcp_smoke.mjs'], { DEVBOARD_TEST_PORT: String(PORT) });

  // 6. UI 冒烟（Playwright，浏览器缺失或未构建时跳过不失败）
  const distExists = await import('node:fs/promises').then((fs) => fs.access(path.join(ROOT, 'web', 'dist')).then(() => true).catch(() => false));
  if (process.env.RUN_UI !== '0' && distExists) {
    await runStep('UI 冒烟（Playwright）', process.execPath, ['tests/ui_smoke.mjs']);
  } else {
    console.log('\n=== UI 冒烟跳过（未构建或 RUN_UI=0）===');
  }
} finally {
  server.kill();
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED: ${failures} 步`}`);
process.exit(failures === 0 ? 0 : 1);
