// tests/skill_proxy_unit.mjs — Skill 管理（仅项目级）+ 代理管理 单元测试（直连 core，不依赖服务）
// 覆盖：代理 CRUD/默认/掩码/校验；项目 Skill 列表/扫描发现/ZIP 安装/更新/删除/元数据/排序/
//       文件读写删/路径穿越防护/SSRF 防护/项目隔离/安装日志。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const ownsDataDir = !process.env.DEVBOARD_DATA_DIR;
const dataDir = ownsDataDir ? fs.mkdtempSync(path.join(os.tmpdir(), 'db-sp-data-')) : '';
if (dataDir) process.env.DEVBOARD_DATA_DIR = dataDir;

const require = createRequire(path.resolve('server/package.json'));
const AdmZip = require('adm-zip');

const m = await import('../server/src/core/managers.js');
const px = await import('../server/src/core/proxies.js');
const sk = await import('../server/src/core/skills.js');
const dl = await import('../server/src/core/skillDownload.js');

const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  PASS ${name}`);
  else { fails.push(name); console.error(`  FAIL ${name} ${extra}`); }
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'db-sp-'));
const tmpProj = path.join(tmpRoot, 'proj-a');
const tmpProj2 = path.join(tmpRoot, 'proj-b');
fs.mkdirSync(tmpProj, { recursive: true });
fs.mkdirSync(tmpProj2, { recursive: true });

let pid = null;
let pid2 = null;
const cleanup = () => {
  try { if (pid) m.deleteProject(pid); } catch { /* ignore */ }
  try { if (pid2) m.deleteProject(pid2); } catch { /* ignore */ }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
};
process.on('exit', cleanup);

// 构造测试用 ZIP：files = { 相对路径: 内容 }
const makeZip = (file, files) => {
  const zip = new AdmZip();
  for (const [rel, content] of Object.entries(files)) zip.addFile(rel, Buffer.from(content, 'utf-8'));
  zip.writeZip(file);
};

// ───────────────────────── 代理管理 ─────────────────────────
console.log('== 代理管理 ==');
const emptyPx = px.listProxies();
ok('空代理列表返回 []', !emptyPx.errors && Array.isArray(emptyPx.data) && emptyPx.data.length === 0, JSON.stringify(emptyPx.errors || {}));

const p1 = px.addProxy({ alias: '公司代理', type: 'socks5', host: '127.0.0.1', port: 1080, auth: { username: 'u1', password: 'secret' } });
ok('新增代理成功', !p1.errors && p1.data?.id?.startsWith('proxy_'), JSON.stringify(p1.errors || {}));
ok('首个代理自动设为默认', p1.data?.default === true, String(p1.data?.default));
ok('返回给前端的密码已掩码', p1.data?.auth?.password === px.MASKED_PASSWORD, JSON.stringify(p1.data?.auth));

const p2 = px.addProxy({ alias: '家用代理', type: 'http', host: 'proxy.example.com', port: 8080 });
ok('第二个代理新增成功且非默认', !p2.errors && p2.data?.default === false, JSON.stringify(p2.errors || p2.data));

// 校验
ok('缺 alias 被拒绝', px.addProxy({ type: 'http', host: '127.0.0.1', port: 8080 }).errors?.[0]?.field === 'alias');
ok('非法 type 被拒绝', px.addProxy({ alias: 'x', type: 'ftp', host: '127.0.0.1', port: 8080 }).errors?.[0]?.field === 'type');
ok('非法 host 被拒绝', px.addProxy({ alias: 'x', type: 'http', host: 'bad host!', port: 8080 }).errors?.[0]?.field === 'host');
ok('非法 port 被拒绝（越界）', px.addProxy({ alias: 'x', type: 'http', host: '127.0.0.1', port: 70000 }).errors?.[0]?.field === 'port');
ok('非法 port 被拒绝（非整数）', px.addProxy({ alias: 'x', type: 'http', host: '127.0.0.1', port: 'abc' }).errors?.[0]?.field === 'port');
ok('IPv6 主机被接受', !px.addProxy({ alias: 'v6', type: 'http', host: '::1', port: 3128 }).errors);

// 更新：掩码密码回传时保留原密码
const upd = px.updateProxy(p1.data.id, { port: 1081, auth: { username: 'u1', password: px.MASKED_PASSWORD } });
ok('更新代理成功', !upd.errors && upd.data?.port === 1081, JSON.stringify(upd.errors || upd.data));
ok('掩码密码不覆盖原密码', px.getProxyRaw(p1.data.id)?.auth?.password === 'secret', JSON.stringify(px.getProxyRaw(p1.data.id)?.auth));
const upd2 = px.updateProxy(p2.data.id, { auth: { username: 'u2', password: 'p2' } });
ok('新增认证信息生效', !upd2.errors && px.getProxyRaw(p2.data.id)?.auth?.password === 'p2', JSON.stringify(upd2.errors || {}));
ok('更新不存在的代理返回 404 标记', px.updateProxy('proxy_nope', { alias: 'x' }).notFound === true);

// 默认切换
const def = px.setDefaultProxy(p2.data.id);
ok('设为默认成功', !def.errors && def.data?.default === true, JSON.stringify(def.errors || {}));
ok('原默认被取消', px.getProxy(p1.data.id)?.default === false);
const list2 = px.listProxies().data;
ok('默认代理排在列表首位', list2[0]?.id === p2.data.id, JSON.stringify(list2.map((x) => x.alias)));
ok('列表密码均掩码', list2.every((x) => !x.auth || x.auth.password === px.MASKED_PASSWORD || x.auth.password === ''), JSON.stringify(list2.map((x) => x.auth)));

// 删除默认代理 → 剩余第一个自动成为默认
const delDef = px.removeProxy(p2.data.id);
ok('删除默认代理成功', !delDef.errors && delDef.data?.removed === true, JSON.stringify(delDef.errors || {}));
ok('删除后剩余代理自动成为默认', px.getProxy(p1.data.id)?.default === true);
ok('删除不存在的代理返回 404 标记', px.removeProxy('proxy_nope').notFound === true);
ok('设默认不存在的代理返回 404 标记', px.setDefaultProxy('proxy_nope').notFound === true);

// ───────────────────────── Skill 管理（仅项目级）─────────────────────────
console.log('== Skill 管理 ==');
const proj = m.createProject({ name: 'Skill 单测项目A', path: tmpProj });
if (proj.errors) { console.error('建项目失败', proj.errors); process.exit(1); }
pid = proj.data.id;
const proj2 = m.createProject({ name: 'Skill 单测项目B', path: tmpProj2 });
if (proj2.errors) { console.error('建项目失败', proj2.errors); process.exit(1); }
pid2 = proj2.data.id;

// 1. 空列表 / 必填 project_id
ok('项目 Skill 初始为空', sk.listProjectSkills(pid).data.length === 0);
ok('缺少 project_id 报错', sk.listProjectSkills().errors?.[0]?.field === 'project_id');
ok('不存在的项目报错', sk.listProjectSkills('proj_nope').errors?.[0]?.field === 'project_id');

// 2. 磁盘本地 Skill：列表自动扫描（local-<projectId>- 前缀），discover 后注册
const localDir = path.join(tmpProj, 'skills', 'local-demo');
fs.mkdirSync(localDir, { recursive: true });
fs.writeFileSync(path.join(localDir, 'SKILL.md'), '# Local Demo\n\nA local skill on disk.\n', 'utf-8');
const scanned = sk.listProjectSkills(pid).data;
ok('磁盘本地 Skill 被扫描出来', scanned.length === 1 && scanned[0].id === `local-${pid}-local-demo` && scanned[0].source === 'local', JSON.stringify(scanned));
ok('findSkill 能解析 local- 前缀', sk.findSkill(`local-${pid}-local-demo`)?.slug === 'local-demo');
const disc = sk.discoverSkills({ projectId: pid });
ok('discover 注册本地 Skill', !disc.errors && disc.data.found === 1 && disc.data.added === 1, JSON.stringify(disc));
ok('discover 幂等（再次扫描不重复新增）', sk.discoverSkills({ projectId: pid }).data.added === 0);
ok('注册后列表仍只有 1 条（同 slug 去重）', sk.listProjectSkills(pid).data.length === 1);

// 3. ZIP 安装到项目
const zipA = path.join(tmpRoot, 'find-skills.zip');
makeZip(zipA, {
  'find-skills/SKILL.md': '# Find Skills\n\nFind skills in a repo.\n',
  'find-skills/reference.md': 'reference content',
  'find-skills/scripts/run.txt': 'echo hi',
});
const inst = await sk.installSkill({ type: 'zip', zipPath: zipA, zipSkillName: 'find-skills', projectId: pid, sortOrder: 3 });
ok('ZIP 安装到项目成功', !inst.errors && inst.data?.slug === 'find-skills', JSON.stringify(inst.errors || {}));
ok('安装目录为 <项目>/skills/<slug>', inst.data?.path === path.join(tmpProj, 'skills', 'find-skills'), String(inst.data?.path));
ok('安装结果带项目信息', inst.data?.projectId === pid && inst.data?.project === 'Skill 单测项目A', JSON.stringify({ p: inst.data?.project, id: inst.data?.projectId }));
ok('SKILL.md 元数据被提取', inst.data?.name === 'Find Skills' && inst.data?.description === 'Find skills in a repo.', JSON.stringify({ n: inst.data?.name, d: inst.data?.description }));
ok('项目 Skill 列表含新装 Skill', sk.listProjectSkills(pid).data.some((s) => s.slug === 'find-skills'));
ok('另一个项目看不到该项目 Skill（隔离）', sk.listProjectSkills(pid2).data.length === 0);

// 重复安装同名 slug 被拒绝
const dup = await sk.installSkill({ type: 'zip', zipPath: zipA, zipSkillName: 'find-skills', projectId: pid });
ok('重复安装同名 Skill 被拒绝', dup.errors?.[0]?.field === 'slug', JSON.stringify(dup.errors || {}));

// 缺少 projectId / 项目不存在被拒绝（不支持全局安装）
const zipG = path.join(tmpRoot, 'demo.zip');
makeZip(zipG, { 'SKILL.md': '# Demo\n\nDemo skill.\n', 'notes.txt': 'note' });
const noProj = await sk.installSkill({ type: 'zip', zipPath: zipG, zipSkillName: 'no-proj-demo' });
ok('未指定 projectId 被拒绝（无全局安装）', noProj.errors?.[0]?.field === 'projectId', JSON.stringify(noProj.errors || {}));
const badProj = await sk.installSkill({ type: 'zip', zipPath: zipG, zipSkillName: 'x', projectId: 'proj_nope' });
ok('不存在的项目被拒绝', badProj.errors?.[0]?.field === 'projectId', JSON.stringify(badProj.errors || {}));

// 4. 元数据与排序
const meta = sk.updateSkillMeta(inst.data.id, { alias: '查找技能', remark: '备注说明', tags: 'a, b' });
ok('更新元数据成功', !meta.errors && meta.data?.alias === '查找技能' && meta.data?.tags?.join(',') === 'a,b', JSON.stringify(meta.errors || meta.data));
const sortRes = sk.updateSkillSortOrder(inst.data.id, 5);
ok('更新排序值成功', !sortRes.errors && sortRes.data?.sort_order === 5, JSON.stringify(sortRes.errors || {}));
ok('排序值非法被拒绝', sk.updateSkillSortOrder(inst.data.id, -1).errors?.[0]?.field === 'sortOrder');

// 5. 文件浏览与读写删
const files = sk.getSkillFiles(inst.data.id);
ok('文件列表递归返回相对路径', !files.errors && files.data.join(',') === 'SKILL.md,reference.md,scripts/run.txt', JSON.stringify(files.data || files.errors));
ok('读取文件内容', sk.readSkillFile(inst.data.id, 'SKILL.md').data.includes('# Find Skills'));
const saved = sk.saveSkillFile(inst.data.id, 'SKILL.md', '# Find Skills V1.1\n\nUpdated description.\n');
ok('保存文件成功', !saved.errors && sk.readSkillFile(inst.data.id, 'SKILL.md').data.includes('V1.1'), JSON.stringify(saved.errors || {}));
ok('保存 SKILL.md 后名称/描述同步刷新', sk.findSkill(inst.data.id)?.name === 'Find Skills V1.1');
ok('保存不存在的文件被拒绝', sk.saveSkillFile(inst.data.id, 'nope.md', 'x').errors?.[0]?.field === 'path');
ok('读取不存在文件被拒绝', sk.readSkillFile(inst.data.id, 'nope.md').errors?.[0]?.field === 'path');
// 路径穿越防护
ok('读取 ../ 穿越路径被拒绝', sk.readSkillFile(inst.data.id, '../local-demo/SKILL.md').errors?.[0]?.field === 'path');
ok('保存 ../ 穿越路径被拒绝', sk.saveSkillFile(inst.data.id, '../local-demo/SKILL.md', 'hack').errors?.[0]?.field === 'path');
ok('绝对路径被拒绝', sk.readSkillFile(inst.data.id, path.join(tmpProj, 'skills', 'find-skills', 'SKILL.md')).errors?.[0]?.field === 'path');
ok('反斜杠穿越被拒绝', sk.readSkillFile(inst.data.id, '..\\local-demo\\SKILL.md').errors?.[0]?.field === 'path');
ok('删除 SKILL.md 被拒绝', sk.removeSkillFile(inst.data.id, 'SKILL.md').errors?.[0]?.field === 'path');
const rmFile = sk.removeSkillFile(inst.data.id, 'reference.md');
ok('删除普通文件成功', !rmFile.errors && !fs.existsSync(path.join(tmpProj, 'skills', 'find-skills', 'reference.md')), JSON.stringify(rmFile.errors || {}));
ok('本地扫描 Skill 不支持在线编辑', (() => {
  fs.mkdirSync(path.join(tmpProj, 'skills', 'unregistered-demo'), { recursive: true });
  fs.writeFileSync(path.join(tmpProj, 'skills', 'unregistered-demo', 'SKILL.md'), '# Unregistered\n', 'utf-8');
  return sk.saveSkillFile(`local-${pid}-unregistered-demo`, 'SKILL.md', 'x').errors?.[0]?.field === 'id';
})());

// 6. 更新（原子替换）：新 ZIP 覆盖旧内容
const zipA2 = path.join(tmpRoot, 'find-skills-v2.zip');
makeZip(zipA2, {
  'find-skills/SKILL.md': '# Find Skills V2\n\nSecond version.\n',
  'find-skills/extra.md': 'extra',
});
const updSkill = await sk.updateSkill({ skillId: inst.data.id, type: 'zip', zipPath: zipA2, zipSkillName: 'find-skills' });
ok('更新 Skill 成功', !updSkill.errors && updSkill.data?.name === 'Find Skills V2', JSON.stringify(updSkill.errors || {}));
ok('更新后旧文件被替换、新文件存在', fs.existsSync(path.join(tmpProj, 'skills', 'find-skills', 'extra.md'))
  && !fs.existsSync(path.join(tmpProj, 'skills', 'find-skills', 'scripts', 'run.txt')), fs.readdirSync(path.join(tmpProj, 'skills', 'find-skills')).join(','));
ok('更新后保留元数据（alias/tags）', sk.findSkill(inst.data.id)?.alias === '查找技能' && sk.findSkill(inst.data.id)?.tags?.join(',') === 'a,b');
ok('更新不存在的 Skill 返回 404 标记', (await sk.updateSkill({ skillId: 'skill_nope' })).notFound === true);
ok('本地扫描 Skill 不支持在线更新', (await sk.updateSkill({ skillId: `local-${pid}-local-demo` })).errors?.[0]?.field === 'skillId');

// 7. 校验与安全防护
const badSlug = await sk.installSkill({ type: 'zip', zipPath: zipG, zipSkillName: '../evil', projectId: pid });
ok('非法 slug 被拒绝', badSlug.errors?.[0]?.field === 'slug', JSON.stringify(badSlug.errors || {}));
const badRepo = await sk.installSkill({ type: 'github', repoUrl: 'https://gitlab.com/a/b', projectId: pid });
ok('非 GitHub 仓库地址被拒绝', badRepo.errors?.[0]?.field === 'repoUrl', JSON.stringify(badRepo.errors || {}));
const ssrf = await sk.installSkill({ type: 'zip', zipUrl: 'http://127.0.0.1:1/x.zip', projectId: pid });
ok('zipUrl 内网地址被拒绝（SSRF 防护）', ssrf.errors?.[0]?.field === 'zipUrl', JSON.stringify(ssrf.errors || {}));
const badProxy = await sk.installSkill({ type: 'zip', zipPath: zipG, zipSkillName: 'proxy-demo', projectId: pid, proxyId: 'proxy_nope' });
ok('不存在的 proxyId 被拒绝', badProxy.errors?.[0]?.field === 'proxyId', JSON.stringify(badProxy.errors || {}));

// 8. 安装日志
const log = dl.getInstallLog().data;
ok('安装日志有记录', typeof log === 'string' && log.includes('安装'), log.slice(0, 120));
dl.clearInstallLog();
ok('清除安装日志后为空', dl.getInstallLog().data === '');

// 9. 删除 Skill（文件 + 记录）
const delSkill = sk.removeSkill(inst.data.id);
ok('删除项目 Skill 成功', !delSkill.errors && delSkill.data?.removed === true, JSON.stringify(delSkill.errors || {}));
ok('删除后目录被移除', !fs.existsSync(path.join(tmpProj, 'skills', 'find-skills')));
ok('删除后记录被移除', sk.findSkill(inst.data.id) === null);
ok('删除不存在的 Skill 返回 404 标记', sk.removeSkill('skill_nope').notFound === true);
// 本地扫描 Skill 删除
const delLocal = sk.removeSkill(`local-${pid}-local-demo`);
ok('删除本地扫描 Skill 成功', !delLocal.errors && !fs.existsSync(localDir), JSON.stringify(delLocal.errors || {}));

// 10. 下载工具函数
ok('parseRepoUrl 解析 GitHub 仓库', dl.parseRepoUrl('https://github.com/owner/repo.git').repo === 'repo');
ok('parseGithubTreeUrl 解析 tree 路径', (() => { const r = dl.parseGithubTreeUrl('https://github.com/o/r/tree/main/skills/x'); return r && r.branch === 'main' && r.path === 'skills/x'; })());
ok('parseGithubTreeUrl 非 tree 地址返回 null', dl.parseGithubTreeUrl('https://github.com/o/r') === null);
ok('proxyToUrl 生成代理地址', dl.proxyToUrl({ type: 'socks5', host: '127.0.0.1', port: 1080, auth: { username: 'u', password: 'p' } }) === 'socks5://u:p@127.0.0.1:1080');
ok('proxyToUrl 空代理返回空串', dl.proxyToUrl(null) === '');

if (fails.length) { console.error(`FAILED: ${fails.length} 项`); process.exit(1); }
console.log('skill/proxy unit ALL PASS');
