# OpenAgent 课程实验室

对照 `agent-17/README.md` 的 17 集，每集一个可改输入、即时计算的离线实验。双击或由 Electron 工具栏打开 `index.html` 即可使用，不需要服务器。

## 文件

| 文件 | 作用 |
|---|---|
| `index.html` | 页面骨架，CSP 禁止一切网络连接（`connect-src 'none'`） |
| `lab.js` | 上半部分是纯计算引擎 `Lab`（Node 测试共用），下半部分是页面渲染 |
| `style.css` | 沿用 OpenAgent 网页的配色与字体 |
| `coverage-data.js` | `npm test` 生成的测试结果，覆盖表页面读取；缺失时页面提示未运行测试 |
| `COVERAGE.md` | `npm test` 生成的真实覆盖表 |
| `test/` | 引擎测试、Chrome 页面测试和汇总脚本 |

## Electron 接入

在工具栏里用 `BrowserWindow.loadFile('course-lab/index.html')` 打开。可以加 hash 直达某一集，如 `{ hash: '08' }`，`coverage` 表示覆盖表。页面不需要 Node 集成，也不需要 preload。

## 数据边界

- 只读取用户通过“选择文件 / 选择文件夹”主动选中的文本，内容只留在页面内存里。不上传，也不写入 localStorage 或磁盘。
- 文件夹读取会跳过 `node_modules`、`.git`、`.venv`、`__pycache__`、`dist`、`build` 和非文本文件。单个文件上限 200 KB，总量上限 1 MB，最多 80 个文件。
- 不调用模型，也不联网。每页都分开写了“本页真实计算”和“与真实 Agent 的区别”。

## 测试

```
npm test            # 全部测试，并重新生成 COVERAGE.md 与 coverage-data.js
npm run test:engine # 只跑 Node 引擎测试
npm run test:ui     # 只跑页面测试
```

需要 Node 22 及以上版本，没有第三方依赖。页面测试会用本机 Chrome 的无头模式打开 `index.html`，通过 DevTools 协议输入、点击、注入文件，并检查页面没有发出网络请求。找不到 Chrome 时这组测试会跳过，可以用 `CHROME_PATH` 指定浏览器路径。
