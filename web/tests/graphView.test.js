import { describe, it, expect } from 'vitest';
import {
  edgeKey,
  isDense,
  isOpenNode,
  orderColumns,
  traceChain,
  layoutColumns,
  layoutForce,
  buildGraphView,
  NODE_W,
  NODE_H,
  ROW_H,
  COL_W,
  PAD_X,
  PAD_Y,
} from '@/utils/graphView';

describe('基础判定', () => {
  it('isDense 仅当节点数超过阈值才为 true', () => {
    expect(isDense(200)).toBe(false);
    expect(isDense(201)).toBe(true);
    expect(isDense(5, 5)).toBe(false);
    expect(isDense(6, 5)).toBe(true);
  });

  it('isOpenNode 按节点类型与状态判断是否未完成', () => {
    expect(isOpenNode({ kind: 'stage', status: 'done' })).toBe(false);
    expect(isOpenNode({ kind: 'stage', status: 'in_progress' })).toBe(true);
    expect(isOpenNode({ kind: 'requirement', status: 'implemented' })).toBe(false);
    expect(isOpenNode({ kind: 'requirement', status: 'archived' })).toBe(false);
    expect(isOpenNode({ kind: 'requirement', status: 'valid' })).toBe(true);
    expect(isOpenNode({ kind: 'plan', status: 'done' })).toBe(false);
    expect(isOpenNode({ kind: 'plan', status: 'in_progress' })).toBe(true);
    // fixed = AI 说修了，不算完成
    expect(isOpenNode({ kind: 'bug', status: 'fixed' })).toBe(true);
    expect(isOpenNode({ kind: 'bug', status: 'closed' })).toBe(false);
    expect(isOpenNode({ kind: 'script' })).toBe(true);
  });

  it('edgeKey 由 from/to/kind 组成', () => {
    expect(edgeKey({ from: 'a', to: 'b', kind: 'k' })).toBe('a->b#k');
  });
});

describe('traceChain', () => {
  const edges = [
    { from: 'req:1', to: 'plan:1', kind: 'requirement_plan' },
    { from: 'plan:1', to: 'bug:1', kind: 'plan_bug' },
    { from: 'plan:1', to: 'bug:2', kind: 'plan_bug' },
    { from: 'plan:2', to: 'bug:2', kind: 'plan_bug' },
  ];

  it('从计划出发：上游含需求，下游含两个 Bug，且只保留链内边', () => {
    const r = traceChain(edges, 'plan:1');
    expect([...r.up]).toEqual(['req:1']);
    expect([...r.down].sort()).toEqual(['bug:1', 'bug:2']);
    expect([...r.nodes].sort()).toEqual(['bug:1', 'bug:2', 'plan:1', 'req:1']);
    expect(r.edgeKeys.has('plan:1->bug:1#plan_bug')).toBe(true);
    expect(r.edgeKeys.has('plan:2->bug:2#plan_bug')).toBe(false);
  });

  it('不把起点自身算入上下游，成环也不会死循环', () => {
    const cyc = [
      { from: 'a', to: 'b', kind: 'x' },
      { from: 'b', to: 'a', kind: 'x' },
    ];
    const r = traceChain(cyc, 'a');
    expect(r.up.has('a')).toBe(false);
    expect(r.down.has('a')).toBe(false);
    expect([...r.nodes].sort()).toEqual(['a', 'b']);
  });
});

describe('orderColumns', () => {
  it('无阶段时输出 4 列：需求 → 计划（按所属需求）→ Bug（按所属计划）→ 脚本', () => {
    const visible = [
      { id: 'req:r1', kind: 'requirement' },
      { id: 'req:r2', kind: 'requirement' },
      { id: 'plan:p2', kind: 'plan' },
      { id: 'plan:p1', kind: 'plan' },
      { id: 'bug:b2', kind: 'bug' },
      { id: 'bug:b1', kind: 'bug' },
      { id: 'script:s1', kind: 'script' },
    ];
    const edges = [
      { from: 'req:r1', to: 'plan:p1', kind: 'requirement_plan' },
      { from: 'req:r2', to: 'plan:p2', kind: 'requirement_plan' },
      { from: 'plan:p1', to: 'bug:b1', kind: 'plan_bug' },
      { from: 'plan:p2', to: 'bug:b2', kind: 'plan_bug' },
    ];
    const cols = orderColumns(visible, edges);
    expect(cols.length).toBe(4);
    expect(cols[0].map((n) => n.id)).toEqual(['req:r1', 'req:r2']);
    expect(cols[1].map((n) => n.id)).toEqual(['plan:p1', 'plan:p2']);
    expect(cols[2].map((n) => n.id)).toEqual(['bug:b1', 'bug:b2']);
    expect(cols[3].map((n) => n.id)).toEqual(['script:s1']);
  });

  it('有阶段时输出 5 列，需求按 stage_ref 排，计划先按阶段再按需求', () => {
    const visible = [
      { id: 'stage:s2', kind: 'stage', ref: 'g2' },
      { id: 'stage:s1', kind: 'stage', ref: 'g1' },
      { id: 'req:r1', kind: 'requirement', stage_ref: 'g2' },
      { id: 'req:r2', kind: 'requirement', stage_ref: 'g1' },
      { id: 'plan:p1', kind: 'plan' },
      { id: 'plan:p2', kind: 'plan' },
    ];
    const edges = [
      { from: 'stage:s1', to: 'plan:p2', kind: 'stage_plan' },
      { from: 'stage:s2', to: 'plan:p1', kind: 'stage_plan' },
      { from: 'req:r1', to: 'plan:p1', kind: 'requirement_plan' },
      { from: 'req:r2', to: 'plan:p2', kind: 'requirement_plan' },
    ];
    const cols = orderColumns(visible, edges);
    expect(cols.length).toBe(5);
    expect(cols[0].map((n) => n.id)).toEqual(['stage:s2', 'stage:s1']);
    expect(cols[1].map((n) => n.id)).toEqual(['req:r1', 'req:r2']);
    expect(cols[2].map((n) => n.id)).toEqual(['plan:p1', 'plan:p2']);
  });
});

describe('layoutColumns', () => {
  it('列 x 固定、行内 y 递增，宽高包住所有节点', () => {
    const cols = [[{ id: 'a' }], [{ id: 'b' }, { id: 'c' }]];
    const { width, height, pos } = layoutColumns(cols);
    expect(pos.get('a')).toEqual({ x: PAD_X, y: PAD_Y });
    expect(pos.get('b')).toEqual({ x: PAD_X + COL_W, y: PAD_Y });
    expect(pos.get('c')).toEqual({ x: PAD_X + COL_W, y: PAD_Y + ROW_H });
    expect(width).toBe(PAD_X * 2 + 2 * COL_W - (COL_W - NODE_W));
    expect(height).toBe(PAD_Y * 2 + 2 * ROW_H);
  });
});

describe('layoutForce', () => {
  const cols = [[{ id: 'a' }], [{ id: 'b' }, { id: 'c' }]];
  const edges = [{ from: 'a', to: 'b', kind: 'x' }];

  it('确定性：同输入两次结果一致，所有节点都有坐标且落在画布内', () => {
    const r1 = layoutForce(cols, edges);
    const r2 = layoutForce(cols, edges);
    expect(r1.kind).toBe('force');
    expect([...r1.pos.entries()]).toEqual([...r2.pos.entries()]);
    expect(r1.pos.size).toBe(3);
    for (const [, p] of r1.pos) {
      expect(p.x).toBeGreaterThanOrEqual(PAD_X);
      expect(p.y).toBeGreaterThanOrEqual(PAD_Y);
      expect(p.x + NODE_W).toBeLessThanOrEqual(r1.width);
      expect(p.y + NODE_H).toBeLessThanOrEqual(r1.height);
    }
  });
});

describe('buildGraphView', () => {
  const nodes = [
    { id: 'req:r1', kind: 'requirement', status: 'valid' },
    { id: 'plan:p1', kind: 'plan', status: 'in_progress' },
    { id: 'bug:b1', kind: 'bug', status: 'open' },
    { id: 'bug:b2', kind: 'bug', status: 'closed' },
    { id: 'script:s1', kind: 'script', status: '' },
  ];
  const edges = [
    { from: 'req:r1', to: 'plan:p1', kind: 'requirement_plan' },
    { from: 'plan:p1', to: 'bug:b1', kind: 'plan_bug' },
    { from: 'plan:p1', to: 'bug:b2', kind: 'plan_bug' },
    { from: 'plan:p1', to: 'script:s1', kind: 'script_link' },
  ];

  it('默认折叠计划下的 Bug，并给出计划 Bug 统计', () => {
    const r = buildGraphView({ nodes, edges });
    expect(r.visible.map((n) => n.id).sort()).toEqual(['plan:p1', 'req:r1', 'script:s1']);
    expect(r.foldedBugCount).toBe(2);
    expect(r.planBugStats.get('plan:p1')).toEqual({ total: 2, open: 1 });
    expect(r.columns.map((c) => c.map((n) => n.id))).toEqual([['req:r1'], ['plan:p1'], [], ['script:s1']]);
  });

  it('展开计划后其 Bug 进入可见节点', () => {
    const r = buildGraphView({ nodes, edges, expandedPlans: new Set(['plan:p1']) });
    expect(r.visible.map((n) => n.id).sort()).toEqual(['bug:b1', 'bug:b2', 'plan:p1', 'req:r1', 'script:s1']);
    expect(r.foldedBugCount).toBe(0);
  });

  it('只看未完成会剔除已完成需求与已关闭 Bug', () => {
    const r = buildGraphView({
      nodes: [...nodes, { id: 'req:r2', kind: 'requirement', status: 'implemented' }],
      edges,
      scope: 'open',
      expandedPlans: new Set(['plan:p1']),
    });
    expect(r.visible.some((n) => n.id === 'req:r2')).toBe(false);
    expect(r.visible.some((n) => n.id === 'bug:b2')).toBe(false);
  });

  it('按需求聚焦只保留该需求子树', () => {
    const r = buildGraphView({ nodes, edges, focusReq: 'r1', expandedPlans: new Set(['plan:p1']) });
    expect(r.visible.map((n) => n.id).sort()).toEqual(['bug:b1', 'bug:b2', 'plan:p1', 'req:r1', 'script:s1']);
  });
});
