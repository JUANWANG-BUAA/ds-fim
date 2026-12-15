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

## 0.3.0 本地对比记录

2026-12-15，macOS arm64，Node v26.14.0，Balanced 模式。基线取自 0.2.0 的提交 `4d46fa3`。每个版本启动 3 次独立进程，下表分别取 3 个中位数和 3 个 P95 的中位数。光标位于文件末尾，无额外标签页，单位为毫秒。

| 源码字符数 | 0.2.0 中位数 | 0.3.0 中位数 | 0.2.0 P95 | 0.3.0 P95 | 每次读取字符数（旧 → 新） |
|---:|---:|---:|---:|---:|---:|
| 约 4,000 | 0.050 | 0.023 | 0.067 | 0.079 | 8,020 → 4,010 |
| 约 180,000 | 1.240 | 0.104 | 1.543 | 0.149 | 360,022 → 32,000 |
| 约 1,000,000 | 6.545 | 0.103 | 7.299 | 0.142 | 2,000,012 → 32,000 |

小文件 P95 略有增加，差值仅 0.012 毫秒。大文件的改进主要来自按范围读取和限制语义扫描。64 个文件的额外堆保留量，旧版 3 次为 11,006、11,001、10,855 KiB，新版为 247、−22、247 KiB。旧版保留了全文副本，新版移除了这项缓存。真实项目中，编辑器自身仍可能保留已打开的文本。
