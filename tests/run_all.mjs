// tests/run_all.mjs — npm test 编排：临时端口起服务 → REST 回归 → 门禁回归 → 执行闭环冒烟 → UI 冒烟（可选）
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// 选一个真正空闲的端口：上一次异常退出留下的监听会让固定端口 EADDRINUSE
const pickFreePort = async (start) => {
  for (let p = start; p < start + 20; p++) {
    const free = await new Promise((res) => {
      const s = net.createServer();
      s.once('error', () => res(false));
      s.once('listening', () => s.close(() => res(true)));
      s.listen(p, '127.0.0.1');
    });
    if (free) return p;
  }
  throw new Error('找不到空闲测试端口');
};
const PORT = Number(process.env.DEVBOARD_TEST_PORT) || await pickFreePort(5199);
const BASE = `http://127.0.0.1:${PORT}/api`;
const TMP = path.join(__dirname, '.tmp-test-data');
// 隔离注册库数据目录：每次测试新建 temp 目录，并通过 DEVBOARD_DATA_DIR 传给服务与各测试子进程
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'devboard-test-data-'));
process.env.DEVBOARD_DATA_DIR = DATA_DIR;

// Windows 下只 kill 直接子进程可能留下孙进程占端口，按进程树强杀
const stopServer = (proc) => {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    else proc.kill('SIGTERM');
  } catch { /* 已退出 */ }
};

let failures = 0;
// GitHub Actions 下用 ::error:: 输出失败步骤，检查注解 / 失败邮件里能直接看到是哪一步挂了
const failNote = (msg) => {
  console.log(`\n[FAIL] ${msg}`);
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error title=回归失败::${msg}`);
};
const runStep = (name, cmd, args, env = {}) => {
  console.log(`\n=== ${name} ===`);
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' });
    p.on('exit', (code, signal) => {
      if (code !== 0) {
        failures++;
        failNote(`${name} 退出码=${code}${signal ? ` 信号=${signal}` : ''}`);
      }
      resolve(code);
    });
    p.on('error', (err) => { failures++; failNote(`${name} 启动失败: ${err.message}`); resolve(-1); });
  });
};

// 1. 起服务（临时端口 + 临时数据目录）
console.log(`=== 启动服务 :${PORT} ===`);
const server = spawn(process.execPath, ['src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DEVBOARD_DATA_DIR: DATA_DIR },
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
if (!serverUp) { console.error('服务启动失败'); stopServer(server); process.exit(1); }
console.log('服务就绪');

try {
  // 编码守卫单测（不依赖服务，直连校验层）
  await runStep('编码守卫单测', process.execPath, ['tests/encoding_guard_unit.mjs']);

  // URL 消毒器单测（不依赖服务）
  await runStep('URL 消毒单测', process.execPath, ['tests/safe_url_unit.mjs']);

  // 2. REST 全量回归
  await runStep('REST 全量回归', 'python', ['tests/rest_regress.py'], { DEVBOARD_BASE: BASE, DEVBOARD_TMP: TMP });

  // 3. 门禁互斥/排队回归
  await runStep('门禁互斥/排队回归', 'python', ['tests/run_gate_smoke.py'], { DEVBOARD_BASE: BASE, DEVBOARD_TMP: path.join(TMP, 'gate') });

  // 4. 执行闭环增强冒烟（直连 managers，不依赖服务）
  await runStep('执行闭环增强冒烟', process.execPath, ['tests/exec_enhance_smoke.mjs']);

  // 4.1 评审修复项回归（脱敏/通知/重试互斥/触发幂等）
  await runStep('修复项回归', process.execPath, ['tests/fix_regress.mjs']);

  // 4.1.1 列表排序回归（默认更新时间倒序 + sort_by/sort_order + REST 透传）
  await runStep('列表排序回归', process.execPath, ['tests/sort_regress.mjs'], { DEVBOARD_BASE: BASE });

  // 4.1.2 资料删除回归（文档回收站 + 验收清单回写删行 + 参数/跨项目保护）
  await runStep('资料删除回归', process.execPath, ['tests/library_delete_regress.mjs'], { DEVBOARD_BASE: BASE });

  // 4.1.3 需求 ↔ 用例组绑定回归（独立临时端口/数据目录，自起服务）
  await runStep('需求用例组绑定回归', process.execPath, ['tests/requirement_test_groups.test.mjs'], { DEVBOARD_TEST_PORT: '5238' });

  // 4.1.5 备份快照轮转单元（直连 core/backup.js）
  await runStep('备份单元', process.execPath, ['tests/backup_unit.mjs']);

  // 4.1.6 备份/恢复 + session_id + 脚本最近执行 + ID 错误引导（HTTP 冒烟）
  await runStep('备份冒烟', process.execPath, ['tests/backup_smoke.mjs'], { DEVBOARD_BASE: BASE, DEVBOARD_TMP: TMP });

  // 4.1.7 云端同步协议单元（mock Provider + LWW）
  await runStep('同步单元', process.execPath, ['tests/sync_unit.mjs']);

  // 4.1.8 计划验收用例独立表单元（config.test_cases 拆表 / 迁移 / 同步线格式）
  await runStep('计划验收用例单元', process.execPath, ['tests/plan_cases_unit.mjs']);

  // 4.1.9 测试记录保留策略 + flaky 统计单元
  await runStep('测试记录清理单元', process.execPath, ['tests/testrun_housekeeping_unit.mjs']);

  // 4.1.10 进度报告 Markdown 导出单元
  await runStep('进度报告导出单元', process.execPath, ['tests/report_export_unit.mjs']);

  // 4.1.11 同步冲突按字段合并单元（web/src/utils/conflictMerge.js）
  await runStep('冲突按字段合并单元', process.execPath, ['tests/conflict_merge_unit.mjs']);

  // 4.1.12 项目数据包（zip 导出/导入）单元
  await runStep('项目数据包单元', process.execPath, ['tests/project_zip_unit.mjs']);

  // 4.1.12.1 评审高风险修复回归（R-02 ~ R-05：数据包完整性 / 云端恢复 / 同步白名单与互斥）
  await runStep('评审高风险修复回归', process.execPath, ['tests/review_high_fix_unit.mjs']);

  // 4.1.12.1.1 排队超时锁释放单元（R-15，需较短超时环境变量，独立子进程运行）
  await runStep('排队超时锁释放单元', process.execPath, ['tests/run_lock_unit.mjs']);

  // 4.1.12.2 前端单测（Vitest）：与后端门禁统一入口，避免只跑后端全绿却漏前端回归
  const vitestCli = path.join(ROOT, 'web', 'node_modules', 'vitest', 'vitest.mjs');
  if (fs.existsSync(vitestCli)) {
    await runStep('前端单测（Vitest）', process.execPath, [vitestCli, 'run', '--root', path.join(ROOT, 'web')]);
  } else {
    console.log('\n=== 前端单测跳过（web/node_modules 未安装）===');
  }

  // 4.1.13 批量保存单元（计划 / Bug）
  await runStep('批量保存单元', process.execPath, ['tests/batch_save_unit.mjs']);

  // 4.1.14 关系图数据单元
  await runStep('关系图数据单元', process.execPath, ['tests/graph_unit.mjs']);

  // 4.1.15 保存的筛选视图单元
  await runStep('筛选视图单元', process.execPath, ['tests/saved_view_unit.mjs']);

  // 4.1.16 关系图视图逻辑单元（聚焦 / Bug 折叠 / 列排序）
  await runStep('关系图视图单元', process.execPath, ['tests/graph_view_unit.mjs']);

  // 4.1.17 出站 Webhook SSRF 防护 + 环境指纹探测缓存单元
  await runStep('出站地址防护单测', process.execPath, ['tests/net_guard_unit.mjs']);

  // 4.1.18 代理管理 单元
  await runStep('代理管理单元', process.execPath, ['tests/proxy_unit.mjs']);

  // 4.1.19 代理管理 REST 冒烟（自起隔离临时服务）
  await runStep('代理管理冒烟', process.execPath, ['tests/proxy_smoke.mjs']);

  // 4.2 令牌模式鉴权冒烟（独立临时端口）
  await runStep('令牌鉴权冒烟', process.execPath, ['tests/auth_smoke.mjs'], { DEVBOARD_AUTH_TEST_PORT: String(PORT + 1) });

  // 4.3 新项目 AGENTS.md 约束托管块回归
  await runStep('约束托管块冒烟', process.execPath, ['tests/constraints_smoke.mjs']);

  // 5. MCP 冒烟（协议 + run_script 开关验证，复用主服务建临时项目）
  await runStep('MCP 冒烟', process.execPath, ['tests/mcp_smoke.mjs'], { DEVBOARD_TEST_PORT: String(PORT) });

  // 6. UI 冒烟（Playwright，浏览器缺失或未构建时跳过不失败）
  const distExists = await import('node:fs/promises').then((fs) => fs.access(path.join(ROOT, 'web', 'dist')).then(() => true).catch(() => false));
  if (process.env.RUN_UI !== '0' && distExists) {
    // 预览服务通过 DEVBOARD_API_TARGET 把 /api 代理到本次临时后端，数据断言才真正生效
    await runStep('UI 冒烟（Playwright）', process.execPath, ['tests/ui_smoke.mjs'], { DEVBOARD_API_TARGET: `http://127.0.0.1:${PORT}` });
  } else {
    console.log('\n=== UI 冒烟跳过（未构建或 RUN_UI=0）===');
  }
} finally {
  stopServer(server);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows 文件锁，忽略 */ }
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED: ${failures} 步`}`);
process.exit(failures === 0 ? 0 : 1);
