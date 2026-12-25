// tests/longterm/lib/git.mjs — git 读取与「提交 → 模块」映射（只读，不修改仓库）
import { runProcess, ROOT } from './util.mjs';

export async function git(args, { timeout = 30000 } = {}) {
  const r = await runProcess('git', ['-c', 'core.quotepath=false', ...args], { cwd: ROOT, timeout });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} 失败（${r.code}）：${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout;
}

export async function headSha() {
  return (await git(['rev-parse', 'HEAD'])).trim();
}

export async function resolveCommit(ref) {
  try {
    return (await git(['rev-parse', '--verify', `${ref}^{commit}`])).trim();
  } catch {
    return null;
  }
}

export async function isAncestor(a, b) {
  try {
    await git(['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

export async function logRange(fromExclusive, to = 'HEAD') {
  const fmt = '%H%x1f%h%x1f%cI%x1f%s%x1f%b%x1e';
  const args = ['log', '--no-merges', `--format=${fmt}`];
  if (fromExclusive) args.push(`${fromExclusive}..${to}`);
  else args.push('-n', '40', to);
  const out = await git(args);
  return out.split('\x1e').map((rec) => rec.replace(/^\s+/, '')).filter(Boolean).map((rec) => {
    const [hash, short, date, subject, body] = rec.split('\x1f');
    return { hash, short, date, subject: subject || '', body: (body || '').trim() };
  });
}

export async function filesOf(sha) {
  const out = await git(['show', '--name-only', '--format=', '--diff-filter=ACMR', sha]);
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

export async function addedRouteLines(sha) {
  let out = '';
  try {
    out = await git(['show', '--format=', '--unified=0', sha, '--', 'server/src/routes']);
  } catch {
    return [];
  }
  const lines = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const m = /^\+\s*router\.(get|post|put|delete)\(\s*['"`]([^'"`]+)['"`]/.exec(line);
    if (m) lines.push(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return [...new Set(lines)];
}

// 提交类型：feat/fix/ui/perf/refactor/test 才可能产生用例；docs/chore/ci/style/build 忽略
const CASE_TYPES = new Set(['feat', 'fix', 'ui', 'perf', 'refactor', 'test', 'revert']);

const SCOPE_MAP = {
  project: 'project', projects: 'project', proj: 'project',
  requirement: 'requirement', requirements: 'requirement', req: 'requirement', reqs: 'requirement',
  plan: 'plan', plans: 'plan',
  bug: 'bug', bugs: 'bug',
  script: 'script', scripts: 'script', scr: 'script',
  testrun: 'testrun', testruns: 'testrun', 'test-run': 'testrun', run: 'testrun', runs: 'testrun',
  library: 'library', lib: 'library', doc: 'library', docs: 'library',
  category: 'category', categories: 'category', cat: 'category',
  constraints: 'constraints', cons: 'constraints', constraint: 'constraints',
  ai: 'ai-config', 'ai-config': 'ai-config', model: 'ai-config', models: 'ai-config',
  menu: 'menu-manage', 'menu-manage': 'menu-manage', menumgr: 'menu-manage',
  sync: 'sync', cloud: 'sync',
};

const FILE_PREFIX_MAP = [
  ['web/src/views/project/', ['project']],
  ['web/src/views/requirement/', ['requirement']],
  ['web/src/views/plan/', ['plan']],
  ['web/src/views/bug/', ['bug']],
  ['web/src/views/script/', ['script']],
  ['web/src/views/testrun/', ['testrun']],
  ['web/src/views/library/', ['library']],
  ['web/src/views/category/', ['category']],
  ['web/src/views/constraints/', ['constraints']],
  ['web/src/views/ai/', ['ai-config']],
  ['web/src/views/menumgr/', ['menu-manage']],
  ['web/src/views/sync/', ['sync']],
  ['web/src/components/sync/', ['sync']],
  ['web/src/components/execution/', ['testrun']],
  ['web/src/components/TestCaseDialog.vue', ['plan']],
  ['web/src/components/CopyActions.vue', ['shared-ui']],
  ['web/src/components/CopyId.vue', ['shared-ui']],
  ['web/src/components/brand/', ['shared-ui']],
  ['web/src/styles/', ['shared-ui']],
  ['web/src/locales/', ['shared-ui']],
  ['web/src/composition/', ['shared-ui']],
  ['web/src/App.vue', ['shared-ui']],
  ['web/src/router/', ['shared-ui']],
  ['web/src/api/project.js', ['project']],
  ['web/src/api/plan.js', ['plan']],
  ['web/src/api/bug.js', ['bug']],
  ['web/src/api/script.js', ['script']],
  ['web/src/api/testrun.js', ['testrun']],
  ['web/src/api/library.js', ['library']],
  ['web/src/api/category.js', ['category']],
  ['web/src/api/constraints.js', ['constraints']],
  ['web/src/api/ai.js', ['ai-config']],
  ['web/src/api/sync.js', ['sync']],
  ['server/src/routes/project.js', ['project', 'constraints']],
  ['server/src/routes/plan.js', ['plan']],
  ['server/src/routes/bug.js', ['bug']],
  ['server/src/routes/script.js', ['script']],
  ['server/src/routes/link.js', ['script']],
  ['server/src/routes/testrun.js', ['testrun']],
  ['server/src/routes/library.js', ['library', 'requirement']],
  ['server/src/routes/category.js', ['category']],
  ['server/src/routes/ai.js', ['ai-config']],
  ['server/src/routes/approval.js', ['script']],
  ['server/src/routes/sync.js', ['sync']],
  ['server/src/core/libraryWrite.js', ['library', 'requirement']],
  ['server/src/core/constraints.js', ['constraints']],
  ['server/src/core/closure.js', ['requirement', 'plan']],
  ['server/src/core/aiConfig.js', ['ai-config']],
  ['server/src/core/ai.js', ['ai-config']],
  ['server/src/core/sync.js', ['sync']],
];

const KEYWORD_MAP = [
  [/云端同步|同步记录|同步日志|supabase|turso/i, ['sync']],
  [/约束/i, ['constraints']],
  [/需求台账|需求|闭环缺口|缺口/i, ['requirement']],
  [/计划|完成门槛|人工验证/i, ['plan']],
  [/bug|缺陷|转需求/i, ['bug']],
  [/测试脚本|脚本|关联/i, ['script']],
  [/测试记录|执行日志|重放|历史对比/i, ['testrun']],
  [/资料|文档|验收清单/i, ['library']],
  [/分类/i, ['category']],
  [/菜单/i, ['menu-manage']],
  [/AI 设置|模型配置|多模型/i, ['ai-config']],
  [/项目登记|项目页|项目卡片/i, ['project']],
  [/卡片|布局|按钮|菜单|弹窗|复制|交互|样式|i18n|文案/i, ['shared-ui']],
];

export function parseSubject(subject) {
  const m = /^([a-zA-Z]+)(?:\(([^)]+)\))?!?:\s*(.*)$/.exec(subject);
  if (!m) return { type: 'other', scope: '', text: subject };
  return { type: m[1].toLowerCase(), scope: (m[2] || '').toLowerCase(), text: m[3] || '' };
}

export function mapCommitToModules(commit, files) {
  const parsed = parseSubject(commit.subject);
  const modules = new Set();
  const reasons = [];
  const excluded = new Set();

  const add = (id, why) => {
    if (!id) return;
    if (id === 'sync') { excluded.add('sync'); return; }
    if (modules.has(id)) return;
    modules.add(id);
    reasons.push(`${id}←${why}`);
  };

  const scopeMod = parsed.scope ? SCOPE_MAP[parsed.scope] : null;
  if (scopeMod) add(scopeMod, `scope:${parsed.scope}`);

  for (const file of files) {
    const hit = FILE_PREFIX_MAP.find(([prefix]) => file === prefix || file.startsWith(prefix));
    if (hit) for (const id of hit[1]) add(id, file);
    else if (/^server\/src\/core\/(managers|db|validation|schemas|backup)\.js$/.test(file) || file === 'server/src/index.js') {
      // 共享内核：影响面由全量模块用例覆盖，不单独生成 smoke（避免每个提交都新增 N 条）
      reasons.push(`shared-core←${file}`);
    }
  }

  if (!modules.size && !excluded.size) {
    for (const [re, ids] of KEYWORD_MAP) {
      if (re.test(commit.subject) || re.test(commit.body)) {
        for (const id of ids) add(id, `keyword:${re.source.slice(0, 18)}`);
      }
    }
  }

  return {
    parsed,
    modules: [...modules],
    excluded: [...excluded],
    reasons,
    caseWorthy: CASE_TYPES.has(parsed.type) && !/^Merge\b/i.test(commit.subject),
  };
}
