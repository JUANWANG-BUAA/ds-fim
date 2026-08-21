# Testing

## 运行全部测试

```bash
pnpm test
```

会同时运行：

- `packages/core`：核心引擎单测
- `packages/vscode`：vscode 层单测（目前覆盖 FeedbackTracker）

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
- FeedbackTracker

## CI

`.github/workflows/ci.yml` 会执行：

```text
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm --filter ds-fim package
```
