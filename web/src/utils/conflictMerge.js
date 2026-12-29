// conflictMerge.js — 同步冲突「按字段合并」的纯计算逻辑（与 Vue 解耦，便于单测）
// 输入是冲突行的 local/remote 两个行对象；输出是字段级差异列表与按选择合成的合并行。

/** 对象值（含 JSON 字符串形式的 plan.config 等）解析为普通对象；数组/其它返回 null */
export function parseObj(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try {
      const o = JSON.parse(v);
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : null;
    } catch { return null; }
  }
  return null;
}

/**
 * 字段级 diff：顶层不同的字段逐项列出；两侧都是对象时（如 plan.config）拆到子字段。
 * 返回 [{ key: 'config.summary' | 'title', path: ['config','summary'], local, remote }]
 */
export function buildFieldRows(local, remote) {
  const l = local || {};
  const r = remote || {};
  const out = [];
  const push = (path, lv, rv) => {
    if (JSON.stringify(lv) === JSON.stringify(rv)) return;
    out.push({ key: path.join('.'), path, local: lv, remote: rv });
  };
  const keys = [...new Set([...Object.keys(l), ...Object.keys(r)])].sort();
  for (const k of keys) {
    const lv = l[k];
    const rv = r[k];
    if (JSON.stringify(lv) === JSON.stringify(rv)) continue;
    const lo = parseObj(lv);
    const ro = parseObj(rv);
    if (lo && ro) {
      for (const sk of [...new Set([...Object.keys(lo), ...Object.keys(ro)])].sort()) push([k, sk], lo[sk], ro[sk]);
    } else {
      push([k], lv, rv);
    }
  }
  return out;
}

/**
 * 按字段选择合成合并行：以本地行为底，choiceMap[key] === 'remote' 的字段换成远端值。
 * 字符串形式的 JSON（如 plan.config）合并后仍回写成字符串，保持存库格式不变。
 */
export function mergeByField(local, remote, choiceMap = {}) {
  const l = local || {};
  const r = remote || {};
  const rows = buildFieldRows(l, r);
  const merged = JSON.parse(JSON.stringify(l));
  const nested = {};
  for (const row of rows) {
    if ((choiceMap[row.key] || 'local') !== 'remote') continue;
    if (row.path.length === 1) {
      if (Object.prototype.hasOwnProperty.call(r, row.path[0])) merged[row.path[0]] = r[row.path[0]];
      else delete merged[row.path[0]];
      continue;
    }
    const [top, sub] = row.path;
    if (!nested[top]) {
      nested[top] = { obj: JSON.parse(JSON.stringify(parseObj(l[top]) || {})), asString: typeof l[top] === 'string' };
    }
    const ro = parseObj(r[top]) || {};
    if (Object.prototype.hasOwnProperty.call(ro, sub)) nested[top].obj[sub] = ro[sub];
    else delete nested[top].obj[sub];
  }
  for (const [top, s] of Object.entries(nested)) merged[top] = s.asString ? JSON.stringify(s.obj) : s.obj;
  return merged;
}

/** 单元格文本：undefined 显示 —，过长截断 */
export function textOf(v) {
  if (v === undefined) return '—';
  if (typeof v === 'string') return v.length > 300 ? `${v.slice(0, 300)}…` : v;
  const s = JSON.stringify(v);
  return s && s.length > 300 ? `${s.slice(0, 300)}…` : s;
}
