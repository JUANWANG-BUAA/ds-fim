# Testing

## 运行全部测试

```bash
pnpm test
```

会同时运行：

- `packages/core`：核心引擎单测
- `packages/vscode`：vscode 层单测（模型、配置、上下文、取消与反馈）

## 只跑核心

```bash
pnpm --filter @ds-fim/core test
```

## 只跑 vscode 层

```bash
pnpm --filter ds-fim test
```

## 当前覆盖

- 上下文组装
- 窗口截断
- 后处理 / 停止符 / 重叠
- 跳过策略（注释/字符串/语言）
- DeepSeek 客户端
- Provider 工厂
- 多候选
- 设置契约
- 反馈统计、编辑器暂停原因、项目控制的设置项
- [真实编辑器交互验收](INTERACTION.md)（独立于模拟宿主测试）

## CI

`.github/workflows/ci.yml` 会执行：

```text
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm --filter ds-fim package
node experiments/extension-smoke.cjs
```

## 离线复现

`pnpm build && pnpm smoke` 使用模拟的 VS Code 接口和本地 HTTP 服务检查构建产物。可传入解压后的扩展目录，如 `node experiments/extension-smoke.cjs /tmp/check/extension`。只使用虚构的密钥和源码。

`pnpm bench` 使用合成 TypeScript 文本、模拟语言服务与客户端。每种文件大小预热 10 次，测量 60 次，每次增加文档版本但保持文本不变。覆盖设置读取、上下文收集、跳过判断、组装和热缓存查找。比较其他版本时，向 `node --expose-gc experiments/context-bench.mjs` 传入已安装依赖的检出目录。

堆内存指标取依次读取 64 个约 18 万字符的文件前后、强制回收后的差值；接近零时会因 GC 噪声出现负数。此测试不测编辑器进程总内存、键盘防抖、网络或真实模型延迟。

## 0.5.0 会话统计与开销

```bash
node --expose-gc experiments/extension-smoke.cjs packages/vscode --bench-feedback
```

传入解压后的扩展目录即可对比其他版本。在相同的模拟宿主中先预热 1,000 轮，再回放 5,000 轮。每轮依次删除两个字符、键入 4、键入 2，并调用提供器。关闭侧边栏，使用热缓存。每次测量 15,000 次编辑，确认测量期间额外 HTTP 请求为 0。记录 Node 进程的 CPU 时间和两次强制回收之间的堆变化。该用例不包含图形渲染、其他扩展、真实模型或网络延迟。

macOS arm64，Node v26.14.0，比较发布构建，各运行 3 次，取中位数。0.4.0 每次编辑消耗 3.62 微秒 CPU，0.5.0 为 4.94 微秒。两者堆变化中位数分别为 −2 KiB 和 18 KiB。负值可来自 GC 波动。这个差值不能推算日常使用的 VS Code 总内存。

### 实际编辑器验收

以下命令在临时的 VS Code 配置下运行 `experiments/editor-smoke.cjs`，需要可启动图形程序的 macOS 会话。测试用本地 HTTP 服务、虚构密钥和未命名文档检查补全提交、确认回调及撤销。只在输出 `Editor completion, confirmation and undo OK` 时视为通过。命令行安装和模拟宿主测试单独验收。

```bash
pnpm build
profile=$(mktemp -d)
mkdir -p "$profile/data/User" "$profile/ext"
echo '{"dsFim.contextMode":"fast","dsFim.apiBase":"http://127.0.0.1:43187/beta","dsFim.autoRetrigger":false,"editor.inlineSuggest.enabled":true,"editor.quickSuggestions":false,"telemetry.telemetryLevel":"off"}' > "$profile/data/User/settings.json"
DEEPSEEK_API_KEY=sk-synthetic "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --user-data-dir "$profile/data" --extensions-dir "$profile/ext" --disable-extensions \
  --extensionDevelopmentPath "$PWD/packages/vscode" \
  --extensionTestsPath "$PWD/experiments/editor-smoke.cjs" --new-window --verbose
```

会话样本只匹配文档版本、光标位置一致且在编辑后 2 秒内触发的自动补全。长度超过 4,096 的插入和多段编辑不参与延迟统计。编辑次数以启用补全、受信任且未暂停的活动文档变更事件为单位，排除撤销和重做。字符按 UTF-16 长度计，候选中的 CRLF 统一为 LF。每千保留字符 token 用量为已知输入输出 token 总和乘以 1,000，再除以保留字符数。

## 0.4.0 连续输入对照

2026-12-15，在同一个模拟宿主中用本地 HTTP 服务给出 `42;`，依次键入 `4` 和 `2`，每次都调用行内补全。包含首次生成，0.3.0 发出 3 次请求，0.4.0 发出 1 次，双方都依次返回 `42;`、`2;`、`;`。可对两份解压后的扩展分别运行以下命令。

```bash
node experiments/extension-smoke.cjs /path/to/extension --measure-prefix
```

这个用例只测完全匹配候选前缀时的请求数。普通冒烟测试会断言额外请求数为 0。单测覆盖失效、跨行偏移、粘贴、输入节奏、单行流式预览、偏好隔离、预览取消和过期写入保护。实际节省量取决于输入与候选的重合程度。测试未使用真实密钥或付费服务。

## 0.3.0 本地对比记录

2026-12-15，macOS arm64，Node v26.14.0，Balanced 模式。基线取自 0.2.0 的提交 `4d46fa3`。每个版本启动 3 次独立进程，下表分别取 3 个中位数和 3 个 P95 的中位数。光标位于文件末尾，无额外标签页，单位为毫秒。

| 源码字符数 | 0.2.0 中位数 | 0.3.0 中位数 | 0.2.0 P95 | 0.3.0 P95 | 每次读取字符数（旧 → 新） |
|---:|---:|---:|---:|---:|---:|
| 约 4,000 | 0.050 | 0.023 | 0.067 | 0.079 | 8,020 → 4,010 |
| 约 180,000 | 1.240 | 0.104 | 1.543 | 0.149 | 360,022 → 32,000 |
| 约 1,000,000 | 6.545 | 0.103 | 7.299 | 0.142 | 2,000,012 → 32,000 |

小文件 P95 略有增加，差值仅 0.012 毫秒。大文件的改进主要来自按范围读取和限制语义扫描。64 个文件的额外堆保留量，旧版 3 次为 11,006、11,001、10,855 KiB，新版为 247、−22、247 KiB。旧版保留了全文副本，新版移除了这项缓存。真实项目中，编辑器自身仍可能保留已打开的文本。
