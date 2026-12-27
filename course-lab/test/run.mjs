// 运行全部测试，合并 Node 与 Chrome 的 lab.js 覆盖率，生成 COVERAGE.md 与 coverage-data.js。
// 任一测试失败时退出码为 1。
import { run } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAB = path.join(ROOT, 'lab.js');
const L = createRequire(import.meta.url)(LAB);
const DATA = path.join(ROOT, 'coverage-data.js');
if (!fs.existsSync(DATA)) fs.writeFileSync(DATA, '// 由 npm test 生成；尚未运行测试。\nwindow.LAB_COVERAGE = null;\n');

const covFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'course-lab-cov-')), 'browser.json');
process.env.LAB_BROWSER_COV = covFile;

async function suite(file) {
  const results = []; let nodeCov = null;
  const stream = run({ files: [path.join(ROOT, 'test', file)], coverage: true, concurrency: 1 });
  stream.on('test:pass', d => { if (d.nesting === 0 && d.details?.type !== 'suite') results.push({ name: d.name, ok: true, skip: !!d.skip }); });
  stream.on('test:fail', d => { if (d.nesting === 0) results.push({ name: d.name, ok: false, error: String(d.details?.error?.cause?.message || d.details?.error?.message || '').slice(0, 300) }); });
  stream.on('test:coverage', d => { nodeCov = d.summary.files.find(f => path.resolve(f.path) === LAB) || nodeCov; });
  for await (const _ of stream) { /* 消费事件流 */ }
  return { results, nodeCov };
}

const engine = await suite('engine.test.js');
const ui = await suite('ui.test.js');

// ---- 合并覆盖率 ----
const src = fs.readFileSync(LAB, 'utf8');
const lineStarts = [0]; for (let i = 0; i < src.length; i++) if (src[i] === '\n') lineStarts.push(i + 1);
const lines = src.split('\n');
const executable = new Set();
let inBlock = false;
lines.forEach((t, i) => {
  const s = t.trim();
  if (inBlock) { if (s.includes('*/')) inBlock = false; return; }
  if (s.startsWith('/*')) { if (!s.includes('*/')) inBlock = true; return; }
  if (!s || s.startsWith('//')) return;
  executable.add(i + 1);
});
const covered = new Set();
const fnCovered = new Map();
if (engine.nodeCov) {
  for (const l of engine.nodeCov.lines) if (l.count > 0) covered.add(l.line);
  for (const f of engine.nodeCov.functions) if (f.name) { const k = f.line + ':' + f.name; fnCovered.set(k, (fnCovered.get(k) || false) || f.count > 0); }
}
let browserFns = [];
if (fs.existsSync(covFile)) browserFns = JSON.parse(fs.readFileSync(covFile, 'utf8'));
const ranges = browserFns.flatMap(f => f.ranges);
const offsetLine = off => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; } return lo + 1; };
if (ranges.length) {
  for (const ln of executable) {
    const off = lineStarts[ln - 1] + (lines[ln - 1].length - lines[ln - 1].trimStart().length);
    let best = null;
    for (const r of ranges) if (r.startOffset <= off && off < r.endOffset && (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset)) best = r;
    if (best && best.count > 0) covered.add(ln);
  }
  for (const f of browserFns) if (f.functionName) { const k = offsetLine(f.ranges[0].startOffset) + ':' + f.functionName; fnCovered.set(k, (fnCovered.get(k) || false) || f.ranges[0].count > 0); }
}
const execCovered = [...executable].filter(l => covered.has(l)).length;
const linePct = executable.size ? (execCovered / executable.size * 100).toFixed(1) + '%' : '-';
const fnTotal = fnCovered.size, fnHit = [...fnCovered.values()].filter(Boolean).length;
const fnPct = fnTotal ? (fnHit / fnTotal * 100).toFixed(1) + '%' : '-';
const uncoveredFns = [...fnCovered].filter(([, v]) => !v).map(([k]) => k);
const nodeOnly = engine.nodeCov ? `${engine.nodeCov.coveredLineCount}/${engine.nodeCov.totalLineCount}` : '无数据';

// ---- 按集汇总 ----
const all = [...engine.results.map(r => ({ ...r, suite: '引擎' })), ...ui.results.map(r => ({ ...r, suite: '页面' }))];
const epOf = name => (/^\[(\d{2}|通用)\]/.exec(name) || [])[1] || '通用';
const episodes = {};
for (const ep of [...L.EPISODES.map(e => e.id), '通用']) {
  const ts = all.filter(r => epOf(r.name) === ep && !r.skip);
  episodes[ep] = { total: ts.length, passed: ts.filter(r => r.ok).length, failed: ts.filter(r => !r.ok).length, engine: ts.filter(r => r.suite === '引擎').length, ui: ts.filter(r => r.suite === '页面').length };
}
const count = rs => ({ total: rs.filter(r => !r.skip).length, passed: rs.filter(r => r.ok && !r.skip).length, skipped: rs.filter(r => r.skip).length });
const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
const data = { generated: stamp, engine: count(engine.results), ui: count(ui.results), lines: linePct, functions: fnPct, episodes };
fs.writeFileSync(DATA, '// 由 npm test 自动生成，请勿手改。\nwindow.LAB_COVERAGE = ' + JSON.stringify(data, null, 1) + ';\n');

const esc = s => String(s).replace(/\|/g, '\\|');
let md = `# 课程实验室覆盖表

> 由 \`npm test\` 自动生成于 ${stamp}，Node ${process.version}。请勿手改，重新运行测试即更新。

## 汇总

| 项 | 结果 |
|---|---|
| 引擎测试（Node，node:test） | ${data.engine.passed}/${data.engine.total} 通过 |
| 页面测试（Chrome 无头，DevTools 协议真实操作） | ${data.ui.passed}/${data.ui.total} 通过${data.ui.skipped ? `，跳过 ${data.ui.skipped}（未找到 Chrome）` : ''} |
| lab.js 可执行行覆盖（两套测试合并） | ${linePct}（${execCovered}/${executable.size}，空行与纯注释不计） |
| lab.js 具名函数覆盖（两套测试合并） | ${fnPct}（${fnHit}/${fnTotal}） |
| 仅 Node 引擎测试的行覆盖 | ${nodeOnly}（Node 统计口径，含页面代码，页面代码只在浏览器里执行） |

## 按集

| 集 | 实验 | Python 核心现状 | 本实验室实际计算 | 引擎测试 | 页面测试 | 结果 |
|---|---|---|---|---|---|---|
`;
for (const ep of L.EPISODES) {
  const e = episodes[ep.id];
  md += `| ${ep.id} | ${esc(ep.short)}${ep.focus ? '（重点）' : ''} | ${esc(ep.core)} | ${esc(ep.lab)} | ${e.engine} | ${e.ui} | ${e.failed ? `**${e.failed} 失败**` : `${e.passed}/${e.total} 通过`} |\n`;
}
md += `| 通用 | 哈希、计算器、切词、Schema、页面离线与无报错 | - | - | ${episodes['通用'].engine} | ${episodes['通用'].ui} | ${episodes['通用'].failed ? `**${episodes['通用'].failed} 失败**` : `${episodes['通用'].passed}/${episodes['通用'].total} 通过`} |

## 全部测试

| 套件 | 测试 | 结果 |
|---|---|---|
${all.map(r => `| ${r.suite} | ${esc(r.name)} | ${r.skip ? '跳过' : r.ok ? '通过' : '失败：' + esc(r.error)} |`).join('\n')}

## 未被任何测试执行的具名函数

${uncoveredFns.length ? uncoveredFns.map(k => `- 第 ${k.split(':')[0]} 行 \`${k.split(':').slice(1).join(':')}\``).join('\n') : '无'}

## 这些测试能证明什么

- 每个实验的计算按写明的规则执行，换输入会得到对应结果；页面上的输入、按钮、文件选择、DOM 操作真实可用。
- 页面运行全程没有发出 file: 以外的请求，CSP 拦截了主动联网。
- 不能证明真实 Agent 的效果。模型的判断在这里由规则或用户编写的剧本代替，各页“与真实 Agent 的区别”列出了具体差距。
- “Python 核心现状”一列是编写时对 agent-17/openagent 源码的核对结果，那边更新后需要人工复核，测试不会自动检查。
`;
fs.writeFileSync(path.join(ROOT, 'COVERAGE.md'), md);
fs.rmSync(path.dirname(covFile), { recursive: true, force: true });

const failed = all.filter(r => !r.ok);
console.log(`引擎 ${data.engine.passed}/${data.engine.total}，页面 ${data.ui.passed}/${data.ui.total}${data.ui.skipped ? `（跳过 ${data.ui.skipped}）` : ''}，行覆盖 ${linePct}，函数覆盖 ${fnPct}`);
for (const f of failed) console.log('失败：' + f.name + '\n  ' + f.error);
console.log('已生成 COVERAGE.md 与 coverage-data.js');
process.exit(failed.length ? 1 : 0);
