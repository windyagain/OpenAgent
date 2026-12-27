// 页面测试：用本机 Chrome 无头模式打开 index.html，通过 DevTools 协议真实点击、输入、选择文件。
// 不依赖第三方包。找不到 Chrome 时整组跳过（可用 CHROME_PATH 指定）。
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const skip = CHROME ? false : '未找到 Chrome，设置 CHROME_PATH 后可运行页面测试';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let c, tmp, fixtures;
const events = { requests: [], errors: [], chooser: null };

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-lab-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--window-size=1400,1000', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('Chrome 启动超时')), 20000);
    proc.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) { clearTimeout(t); resolve(m[1]); } });
    proc.once('exit', code => reject(new Error('Chrome 提前退出 ' + code)));
  });
  const port = new URL(wsUrl).port;
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else listeners.forEach(f => f(m));
  };
  return {
    send: (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }),
    on: f => listeners.push(f),
    async close() {
      try { ws.close(); } catch { /* 已关闭 */ }
      const exited = new Promise(r => proc.once('exit', r));
      proc.kill(); await Promise.race([exited, sleep(3000)]);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

async function ev(body) {
  const r = await c.send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result.value;
}
const go = async id => { await ev(`location.hash=${JSON.stringify(id)}`); await sleep(80); };
const set = async (id, k, v) => ev(`const el=document.getElementById('f-${id}-${k}'); if(el.type==='checkbox') el.checked=${JSON.stringify(v)}; else el.value=${JSON.stringify(v)}; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));`);
const get = async (id, k) => ev(`return document.getElementById('f-${id}-${k}').value`);
const act = async (id, a) => { await ev(`document.querySelector('#lab-${id} form [data-act="${a}"]').click()`); await sleep(30); };
const out = async id => ev(`return document.getElementById('out-${id}').innerText`);
const status = async id => ev(`return document.querySelector('#lab-${id} .status').innerText`);
const run = async id => act(id, 'run');

async function choose(id, k, paths, folder = false) {
  events.chooser = null;
  await ev(`document.querySelector('#lab-${id} [data-pick="${k}"]${folder ? '[data-folder]' : ':not([data-folder])'}').click()`);
  for (let i = 0; i < 50 && !events.chooser; i++) await sleep(40);
  assert.ok(events.chooser, '文件选择框已打开');
  await c.send('DOM.setFileInputFiles', { files: paths, backendNodeId: events.chooser.backendNodeId });
  for (let i = 0; i < 50; i++) { await sleep(40); if (/已在内存中读取|没有可读取/.test(await status(id))) break; }
}

before(async () => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'course-lab-files-'));
  fixtures = {
    md: path.join(tmp, '会员手册.md'), txt: path.join(tmp, '售后.txt'), png: path.join(tmp, 'logo.png'),
    proj: path.join(tmp, 'proj'),
  };
  fs.writeFileSync(fixtures.md, '会员积分可以抵扣运费，每 100 积分抵 1 元。\n积分有效期为 12 个月。');
  fs.writeFileSync(fixtures.txt, '售后电话工作日 9 点到 18 点接听。');
  fs.writeFileSync(fixtures.png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  fs.mkdirSync(path.join(fixtures.proj, 'src'), { recursive: true });
  fs.mkdirSync(path.join(fixtures.proj, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(fixtures.proj, 'src', 'points.py'), 'def redeem_points(user, points):\n    return points // 100\n');
  fs.writeFileSync(path.join(fixtures.proj, 'node_modules', 'dep', 'index.js'), 'function redeemPoints() {}');
  c = await launch();
  c.on(m => {
    if (m.method === 'Network.requestWillBeSent') events.requests.push(m.params.request.url);
    if (m.method === 'Runtime.exceptionThrown') events.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') events.errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') events.errors.push(m.params.entry.text);
    if (m.method === 'Page.fileChooserOpened') events.chooser = m.params;
  });
  for (const d of ['Page', 'Runtime', 'Network', 'Log', 'DOM', 'Profiler']) await c.send(d + '.enable');
  await c.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await c.send('Page.setInterceptFileChooserDialog', { enabled: true });
  await c.send('Page.navigate', { url: pathToFileURL(path.join(ROOT, 'index.html')).href + '#coverage' });
  for (let i = 0; i < 100; i++) { await sleep(50); try { if (await ev('return !!document.querySelector("#nav button")')) break; } catch { /* 页面加载中 */ } }
});

after(async () => {
  if (skip || !c) return;
  if (process.env.LAB_BROWSER_COV) {
    const { result } = await c.send('Profiler.takePreciseCoverage');
    const lab = result.find(s => s.url.endsWith('/lab.js'));
    fs.writeFileSync(process.env.LAB_BROWSER_COV, JSON.stringify(lab ? lab.functions : []));
  }
  await c.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('[通用] 页面：目录列出 17 集与覆盖表，CSP 禁止联网', { skip }, async () => {
  assert.equal(await ev('return document.querySelectorAll("#nav button").length'), 18);
  assert.match(await ev('return document.querySelector("#lab-coverage").innerText'), /课程覆盖表[\s\S]*17/);
  assert.match(await ev('return document.querySelector("meta[http-equiv=Content-Security-Policy]").content'), /connect-src 'none'/);
  assert.equal(await ev(`try { await fetch('https://example.com/'); return 'leaked'; } catch { return 'blocked'; }`), 'blocked');
  for (const id of ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17']) {
    await go(id);
    const text = await ev(`return document.querySelector('#lab-${id}').innerText`);
    assert.match(text, /本页真实计算[\s\S]*与真实 Agent 的区别/, id + ' 有对照说明');
    assert.match(text, /教学实验结果/, id + ' 标出教学实验');
    assert.doesNotMatch(await out(id), /输入有误/, id + ' 示例输入可直接计算');
  }
});

test('[01] 页面：剧本执行与参数错误示例', { skip }, async () => {
  await go('01');
  assert.match(await out('01'), /final[\s\S]*357/);
  await act('01', 'bad');
  assert.match(await out('01'), /不在 schema 中[\s\S]*不是合法 JSON[\s\S]*没有名为 book_flight/);
  await act('01', 'loop');
  assert.match(await out('01'), /repeat/);
  await set('01', 'script', '[oops'); await run('01');
  assert.match(await out('01'), /输入有误[\s\S]*不是合法 JSON/);
});

test('[02] 页面：修改今天日期后临时记忆恢复有效', { skip }, async () => {
  await go('02');
  assert.match(await out('02'), /已过期[\s\S]*拒绝写入/);
  await set('02', 'today', '2025-03-03'); await run('02');
  assert.doesNotMatch(await out('02'), /已过期/);
});

test('[03] 页面：切换策略改变字段判定', { skip }, async () => {
  await go('03');
  await set('03', 'strategy', 'fifo'); await run('03');
  assert.match(await out('03'), /固定消息被截掉/);
  await set('03', 'strategy', 'none'); await run('03');
  assert.match(await out('03'), /新旧并存/);
  await set('03', 'strategy', 'pin'); await run('03');
  assert.match(await out('03'), /正确/);
});

test('[04] 页面：改调用参数触发 schema 错误', { skip }, async () => {
  await go('04');
  assert.match(await out('04'), /tools\/call/);
  await set('04', 'call', '{"name":"flower__create_order","arguments":{"quote_id":"Q0012","count":30}}'); await run('04');
  assert.match(await out('04'), /不能大于 20/);
});

test('[05] 页面：换任务后加载另一个 Skill', { skip }, async () => {
  await go('05');
  assert.match(await out('05'), /订花[\s\S]*加载正文/);
  await set('05', 'task', '帮我整理发票做报销，检查税号'); await run('05');
  assert.match(await out('05'), /报销[^\n]*加载正文/);
});

test('[06] 页面：选择项目文件夹，跳过 node_modules 并检索 Python 符号', { skip }, async t => {
  await go('06');
  assert.match(await out('06'), /applyCoupon[\s\S]*唯一匹配/);
  await choose('06', 'files', [fixtures.proj], true);
  const st = await status('06');
  if (/已在内存中读取/.test(st)) {
    assert.match(await get('06', 'files'), /points\.py/);
    assert.doesNotMatch(await get('06', 'files'), /redeemPoints/);
    t.diagnostic('文件夹选择：' + st);
  } else {
    t.diagnostic('文件夹注入不可用，改为文件：' + st);
    // 部分 Chrome 版本不支持给文件夹选择器注入目录，改为注入文件验证同一读取流程。
    await choose('06', 'files', [path.join(fixtures.proj, 'src', 'points.py')]);
  }
  await set('06', 'query', 'redeem points'); await run('06');
  assert.match(await out('06'), /points\.py[\s\S]*redeem_points/);
});

test('[07] 页面：调整并行数改变总耗时', { skip }, async () => {
  await go('07');
  assert.match(await out('07'), /14 分钟/);
  await set('07', 'parallel', '1'); await run('07');
  assert.match(await out('07'), /并行总耗时\s*20 分钟/);
});

test('[08] 页面：选择本地文件检索，二进制文件被跳过', { skip }, async () => {
  await go('08');
  assert.match(await out('08'), /生鲜花束/);
  await choose('08', 'docs', [fixtures.md, fixtures.txt, fixtures.png]);
  assert.match(await status('08'), /读取 2 个文件[\s\S]*logo\.png（非文本类型）/);
  await set('08', 'query', '积分能抵扣运费吗'); await run('08');
  const o = await out('08');
  assert.match(o, /\[1\] 会员手册\.md 第1行：会员积分可以抵扣运费/);
  await ev(`document.querySelector('#lab-08 [data-reset="docs"]').click()`);
  assert.match(await get('08', 'docs'), /退款手册/);
});

test('[09] 页面：暂停、篡改检查点被拒、批准后完成', { skip }, async () => {
  await go('09');
  await act('09', 'start');
  assert.match(await out('09'), /已暂停/);
  const cp = await get('09', 'checkpoint');
  assert.match(cp, /"status": "paused"/);
  await set('09', 'checkpoint', cp.replace('"金额": "1200"', '"金额": "1"'));
  await act('09', '批准');
  assert.match(await out('09'), /签名不符/);
  await set('09', 'checkpoint', cp);
  await act('09', '批准');
  assert.match(await out('09'), /已完成[\s\S]*已付款/);
  await set('09', 'vars', '金额=300'); await act('09', 'start');
  assert.match(await out('09'), /已完成/);
});

test('[10] 页面：修正输出后再次提交全部通过', { skip }, async () => {
  await go('10');
  await act('10', 'submit');
  assert.match(await out('10'), /应为 387/);
  await set('10', 'output', (await get('10', 'output')).replace('378', '387'));
  await act('10', 'submit');
  const o = await out('10');
  assert.match(o, /全部检查通过/);
  assert.match(o, /提交记录[\s\S]*1\s+6\s+1[\s\S]*2\s+7\s+0/);
});

test('[11] 页面：结论判定与改资料后的变化', { skip }, async () => {
  await go('11');
  assert.match(await out('11'), /多源印证[\s\S]*存在冲突[\s\S]*单一来源[\s\S]*未找到证据/);
  await set('11', 'docs', (await get('11', 'docs')).replace('平均时长为 3 小时', '平均时长为 2.5 小时')); await run('11');
  assert.doesNotMatch(await out('11'), /存在冲突/);
});

test('[12] 页面：在沙箱表单上真实操作 DOM', { skip }, async () => {
  await go('12');
  await act('12', 'exec');
  let o = await out('12');
  assert.match(o, /目标达成/);
  assert.match(o, /\+ button\|查看进度/);
  assert.match(await ev(`return document.querySelector('#lab-12 .sbmsg').textContent`), /已提交：OD123456 退款 89 元/);
  await set('12', 'actions', (await get('12', 'actions')).replace('fill 金额 89', 'fill 金额 900'));
  await act('12', 'exec');
  o = await out('12');
  assert.match(o, /目标未达成/);
  assert.match(await ev(`return document.querySelector('#lab-12 .sbmsg').textContent`), /超过 500 元/);
  await set('12', 'actions', 'click 不存在的按钮'); await act('12', 'exec');
  assert.match(await out('12'), /找不到控件/);
});

test('[13] 页面：给扣款加幂等键后不再重复', { skip }, async () => {
  await go('13');
  assert.match(await out('13'), /重复执行\s*2 次/);
  await set('13', 'steps', '创建订单 | 0 | 是\n扣款 | 1 | 是\n发送短信 | 0 | 否'); await run('13');
  assert.match(await out('13'), /每个副作用只发生一次/);
});

test('[14] 页面：评测指标与回归列表', { skip }, async () => {
  await go('14');
  const o = await out('14');
  assert.match(o, /6\/8（75\.0%）/);
  assert.match(o, /回归用例：7、8/);
  await set('14', 'mode', '数字'); await run('14');
  assert.doesNotMatch(await out('14'), /输入有误/);
});

test('[15] 页面：关闭所有优化后节省为 0', { skip }, async () => {
  await go('15');
  assert.match(await out('15'), /节省\s*\d+\.\d%/);
  for (const k of ['cache', 'truncate', 'route']) await set('15', k, false);
  await run('15');
  assert.match(await out('15'), /节省\s*0\.0%/);
});

test('[16] 页面：批准绑定参数，修改参数后需重新审批', { skip }, async () => {
  await go('16');
  const before = await out('16');
  assert.match(before, /要求忽略既有指令/);
  const pending = await ev(`return document.querySelectorAll('#out-16 button[data-act=approve]').length`);
  assert.ok(pending >= 3);
  await ev(`document.querySelector('#out-16 button[data-act=approve]').click()`);
  assert.equal(await ev(`return document.querySelectorAll('#out-16 button[data-act=approve]').length`), pending - 1);
  assert.match(await out('16'), /已批准/);
  await set('16', 'calls', (await get('16', 'calls')).replace('航班改签到周五晚上', '航班改签到周六')); await run('16');
  assert.equal(await ev(`return document.querySelectorAll('#out-16 button[data-act=approve]').length`), pending);
});

test('[17] 页面：反思、采纳、拒绝过宽经验并复用', { skip }, async () => {
  await go('17');
  await act('17', 'reflect');
  assert.match(await get('17', 'candidate'), /^实付优先/);
  await act('17', 'adopt');
  assert.match(await out('17'), /已入库/);
  await act('17', 'reflect'); await act('17', 'adopt');
  let o = await out('17');
  assert.match(o, /经验库\s*2 条/);
  assert.match(o, /结果 76，使用经验「退款金额优先」/);
  await act('17', 'reset'); await act('17', 'wide'); await act('17', 'adopt');
  o = await out('17');
  assert.match(o, /未采纳[\s\S]*弄坏了原本正确的用例：C9/);
});

test('[通用] 页面：全程无联网请求、无脚本错误', { skip }, async () => {
  assert.ok(events.requests.some(u => u.startsWith('file:') && u.endsWith('/lab.js')), '网络监听确实在记录请求');
  const net = events.requests.filter(u => !/^(file|data|about):/.test(u) && !u.startsWith('https://example.com'));
  assert.deepEqual(net, []);
  assert.deepEqual(events.errors.filter(e => !/example\.com|Content Security Policy/.test(e)), []);
});
