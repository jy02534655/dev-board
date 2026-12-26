#!/usr/bin/env node
// 文档通用化检查：验证 README 去个人化、引用链接可解析、LICENSE、数据模型文档完整。
// 用法：node tools/check_docs_links.mjs（在仓库根目录执行）
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });

// TC1: README 无本机盘符绝对路径
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const absPaths = readme.match(/(?:^|[\s`(])([A-Za-z]:\\|[A-Za-z]:\/)/g) || [];
check('TC1 README 无本机盘符绝对路径', absPaths.length === 0, absPaths.length ? `发现: ${absPaths.join(', ')}` : '无盘符路径');

// TC2: README 引用的仓库内文件全部存在
const refs = [...readme.matchAll(/\]\(([^)#]+?\.(?:md|png|webp))/g)].map((m) => m[1]).filter((p) => !p.startsWith('http'));
const missing = refs.filter((p) => !existsSync(join(root, p)));
check('TC2 README 引用链接全部可解析', missing.length === 0, missing.length ? `缺失: ${missing.join(', ')}` : `${refs.length} 个引用全部存在`);

// TC3: LICENSE 存在且为 MIT
const license = existsSync(join(root, 'LICENSE')) ? readFileSync(join(root, 'LICENSE'), 'utf8') : '';
check('TC3 LICENSE 存在且为 MIT', license.includes('MIT License') && license.includes('Permission is hereby granted'), license ? 'MIT 协议' : 'LICENSE 缺失');

// TC4: 数据模型与快速上手文档完整
const dm = existsSync(join(root, 'docs', '数据模型.md')) ? readFileSync(join(root, 'docs', '数据模型.md'), 'utf8') : '';
const quick = existsSync(join(root, 'docs', '快速上手.md')) ? readFileSync(join(root, 'docs', '快速上手.md'), 'utf8') : '';
const tables = ['plan', 'bug', 'script', 'test_run'].filter((t) => dm.includes(`### ${t}`) || dm.includes(`\`${t}\``) || dm.includes(`${t}（`));
check('TC4 数据模型与快速上手文档完整',
  dm.includes('数据模型') && tables.length === 4 && quick.includes('快速上手') && quick.includes('npm start'),
  `数据模型核心表 ${tables.length}/4，快速上手含启动步骤`);

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' | ' + r.detail : ''}`);
console.log(failed.length ? `\n${failed.length} 项未通过` : '\n全部通过');
process.exit(failed.length ? 1 : 0);
