# DeepSeek FIM

Tab-only Fill-In-the-Middle for [DeepSeek V4 Beta](https://api-docs.deepseek.com/guides/fim_completion). Bring your own key. No chat, no agent, no RAG.

仅 Tab 幽灵文本。密钥保存在 VS Code SecretStorage（系统钥匙串），不会写入 `settings.json`。

## Install from a VSIX (local)

```bash
pnpm install
pnpm --filter ds-fim package
code --install-extension packages/vscode/ds-fim-0.2.0.vsix
```

Cursor 使用：

```bash
cursor --install-extension packages/vscode/ds-fim-0.2.0.vsix
```

## Usage

1. 左侧活动栏打开 **DeepSeek FIM** 控制台，或点状态栏 **DS FIM**。
2. `DeepSeek FIM: Set API Key` 写入钥匙串。
3. 在代码中间停顿，出现灰色幽灵文本后按 Tab。
4. 完整选项在 **Settings → DeepSeek FIM**（上下文 / 输出 / 高级分组）。

## Publish to the Visual Studio Marketplace

扩展 ID 是 `publisher.name`，当前为 `ds-fim.ds-fim`。`publisher` 必须与 Marketplace 上创建的 Publisher ID **完全一致**。

1. 用 Microsoft 账号打开 [Create a publisher](https://marketplace.visualstudio.com/manage)。
2. Publisher ID 若不是 `ds-fim`，改 `packages/vscode/package.json` 里的 `publisher` 字段。
3. 在 Azure DevOps 建 PAT：scope 选 **Marketplace → Manage / Publish**。
4. 打包装包并发布（不要把 PAT 写进仓库）：

```bash
export VSCE_PAT="your-pat"
pnpm install
pnpm test
pnpm --filter ds-fim package   # 得到 .vsix，可先本地安装验收
pnpm --filter ds-fim publish   # 上传到 marketplace.visualstudio.com
```

`vscode:prepublish` 会用 esbuild 把 `@ds-fim/core` 打进 `dist/extension.js`，因此使用 `--no-dependencies`，VSIX 里不含 workspace 源码。

## Open VSX (Cursor / Gitpod)

Cursor 主要走 [Open VSX](https://open-vsx.org/)，不是 Microsoft Marketplace。

```bash
pnpm --filter ds-fim exec -- ovsx publish --pat "$OVSX_PAT" --no-dependencies
```

在 [open-vsx.org](https://open-vsx.org/) 用 GitHub 登录后创建 token。

## Requirements

- VS Code / Cursor `^1.90`
- DeepSeek API key，请求发往 `https://api.deepseek.com/beta/completions`

## 当前能力（0.2.0 开发版）

- 多供应商：DeepSeek 原生 / OpenAI 兼容（本地、自托管）
- 流式 API 增量解析，调试输出实时展示
- 代码库感知：自动纳入工作区相关文件
- 配置预设命令：快速 / 平衡 / 质量 / 代码库感知
- 多候选：可请求多个补全候选
- 反馈统计：接受/拒绝计数（本地持久化）
- LRU 缓存、可配置 TTL/容量
- 侧边栏增量更新，避免整页闪烁

## 项目级配置 `.dsfim.json`

在工作区根目录放一个 `.dsfim.json` 可以覆盖全局设置，例如：

```json
{
  "provider": "deepseek",
  "model": "deepseek-v4-flash",
  "includeCodebase": true,
  "maxCodebaseFiles": 5,
  "maxOutputTokens": 256
}
```

优先级：`VS Code 设置 < .dsfim.json`。

## 实验性流式幽灵文本

默认关闭。如需尝试，在设置中开启 `dsFim.streamingGhost`。

## 常用快捷键

- `Ctrl+Alt+Space`：手动触发补全
- `Ctrl+Alt+.`：切换候选

## 测试 API 密钥

命令面板执行：

```text
DeepSeek FIM: Test API Key
```

会向当前 Provider 发送一次最小请求，验证密钥和 Base URL 是否配置正确。
