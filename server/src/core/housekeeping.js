// core/housekeeping.js — 定时清道夫：按保留策略清理旧 test_run（默认 6 小时一次；DEVBOARD_TESTRUN_PRUNE_INTERVAL_MS=0 关闭）
// 保留口径见 managers.pruneTestRuns：每脚本最近 N 条 + 最近 D 天 + 每条计划最近 1 条 passed + 运行中记录。
import { pruneTestRuns } from './managers.js';

export function startTestRunPrune({ intervalMs } = {}) {
  const envMs = process.env.DEVBOARD_TESTRUN_PRUNE_INTERVAL_MS;
  const ms = intervalMs !== undefined ? intervalMs
    : (envMs !== undefined && envMs !== '' ? Number(envMs) : 6 * 60 * 60 * 1000);
  if (!ms || ms <= 0) return null;
  const tick = () => {
    try {
      const r = pruneTestRuns();
      if (r?.data?.deleted) console.log(`[prune] 清理旧测试记录 ${r.data.deleted} 条（保留 ${r.data.kept} 条）`);
    } catch (err) {
      console.error('[prune] 清理测试记录失败:', err?.message || err);
    }
  };
  // 启动后稍等再跑一次（避开启动高峰），之后按间隔执行
  const first = setTimeout(tick, Math.min(30_000, ms));
  if (first.unref) first.unref();
  const timer = setInterval(tick, ms);
  if (timer.unref) timer.unref();
  return timer;
}
