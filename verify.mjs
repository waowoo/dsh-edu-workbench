/**
 * 发布前自检（零依赖）。
 * 用法: node verify.mjs
 * 检查：版本四处一致、模块 id / 补丁包名、技能清单完整、构建产物一致、发布集脱敏。
 * 任一硬检查失败 → exit 1（prepack 会挡住 npm pack）。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const checks = [];
const ok = (label, cond, detail = '') => checks.push({ label, pass: !!cond, detail });

const pkg = JSON.parse(read('package.json'));
const version = pkg.version;

ok('package.json 版本为 SemVer', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version), version);
ok('README 顶部版本一致', read('README.md').includes(`版本 v${version}`), `v${version}`);
ok('CHANGELOG 含本版段落', /^##\s*\[?v?/.test(read('CHANGELOG.md').split('\n').find(l => l.startsWith('##')) || '') && read('CHANGELOG.md').includes(`v${version}`), `v${version}`);

/* 模块 id / 补丁包名必须与 npm 包名一致，否则 dsh 客户端加载不到面板。 */
const client = read('client.js');
const ui = read('src/ui/ui-panel.js');
ok('client.js 模块 id 与包名一致', client.includes(`id: '${pkg.name}'`), pkg.name);
ok('构建产物与源码一致', client === ui, 'client.js === src/ui/ui-panel.js');
ok('cordis.patch.yml 指向包名', read('cordis.patch.yml').includes(`name: ${pkg.name}`), pkg.name);
ok('index.js 不含旧 scope', !read('index.js').includes('@koithink/'));

/* 技能清单：skills-provider.js 的 locator 与 skills/ 目录一一对应。 */
const providerSrc = read('skills-provider.js');
const locators = [...providerSrc.matchAll(/locator:\s*'([^']+)'/g)].map(m => m[1]);
const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true })
  .filter(e => e.isDirectory()).map(e => e.name).sort();
ok('技能目录齐全（10 个）', skillDirs.length === 10, skillDirs.join(', '));
ok('provider 覆盖全部技能', locators.length === skillDirs.length && skillDirs.every(d => locators.includes(d)),
  `provider=${locators.length} dirs=${skillDirs.length}`);
ok('每个技能有 SKILL.md', skillDirs.every(d => existsSync(join(root, 'skills', d, 'SKILL.md'))));
ok('课堂素材脚本随包', ['edu-solid-geometry', 'edu-analytic-geometry', 'edu-chem-reaction', 'edu-math-book']
  .every(d => existsSync(join(root, 'skills', d, 'scripts')) && existsSync(join(root, 'skills', d, 'template'))));

/* 语法校验：宿主半 + 技能注册 + 面板半。 */
for (const f of ['index.js', 'skills-provider.js', 'client.js', 'build.mjs', 'verify.mjs']) {
  let pass = true, detail = '';
  try { execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'pipe' }); }
  catch (e) { pass = false; detail = String(e.stderr || e.message || e).slice(0, 200); }
  ok(`语法 ${basename(f)}`, pass, detail);
}

/* 发布集脱敏：不得出现本机绝对路径、旧仓库内部路径、旧 scope。 */
const forbidden = [
  /[A-Za-z]:\\(?:WorkBuddy|Users|home)/,
  /\/Users\/|\/home\//,
  /edu\/packages\//,
  /@koithink\//,
  /file:E:/,
];
const textFiles = [];
const walk = (rel) => {
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const p = join(rel, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|mjs|md|json|yml|yaml|py|html|css|svg)$/.test(e.name)) textFiles.push(p);
  }
};
walk('skills');
for (const f of ['index.js', 'client.js', 'skills-provider.js', 'cordis.patch.yml', 'README.md', 'CHANGELOG.md', 'LICENSE', 'LICENSE-docs']) {
  if (existsSync(join(root, f))) textFiles.push(f);
}
const hits = [];
for (const f of textFiles) {
  const text = read(f);
  for (const re of forbidden) if (re.test(text)) hits.push(`${f} ~ ${re}`);
}
ok('发布集无本地路径 / 旧包名残留', hits.length === 0, hits.slice(0, 5).join(' | '));

const failed = checks.filter(c => !c.pass);
for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.label}${c.detail ? '  — ' + c.detail : ''}`);
console.log(`\n${checks.length - failed.length}/${checks.length} 通过`);
if (failed.length) { console.error('verify 失败，禁止发版'); process.exit(1); }
console.log('✓ 可以发版');
