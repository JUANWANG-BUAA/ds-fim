# Contributing

感谢你对 ds-fim 感兴趣。

## 开发环境

- Node.js 22+
- pnpm 9.15.0
- VS Code 1.90+

## 本地开发

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

在 VS Code 中按 `F5` 启动扩展开发宿主。

## 代码规范

- TypeScript strict mode
- 核心逻辑尽量放在 `packages/core`，便于单测
- VS Code 相关代码放在 `packages/vscode`
- 不要提交 `.env`、`node_modules`、`dist`、`.vsix`

## 提交前检查

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm --filter ds-fim package
```

## 测试

核心单测在 `packages/core/tests`，vscode 层测试在 `packages/vscode/tests`。

## 功能边界

本项目只做 FIM 幽灵文本。除非有非常强的理由，不建议加入 Chat、Agent、MCP 或向量库。
