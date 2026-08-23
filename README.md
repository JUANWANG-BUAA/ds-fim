# ds-fim

> DeepSeek V4 Beta Fill-In-the-Middle · VS Code / Cursor 扩展 · 仅 Tab 幽灵文本

**ds-fim** 是一个轻量的 FIM 行内补全扩展：自带 API Key，不做聊天、不做 Agent、不做 RAG。核心管线清晰，面向“停一下出灰字、Tab 接受”的纯补全体验。

## 特性

- 🧠 纯 FIM：`prompt + suffix` 填充中间缺失代码
- 🔑 BYOK：密钥存入 VS Code SecretStorage（系统钥匙串）
- 🧩 多供应商：DeepSeek 原生 / OpenAI 兼容（本地、自托管）
- 📁 代码库感知：自动纳入工作区相关文件
- ⚡ 缓存与性能：LRU 缓存、TTL 动态、文档/配置/文件内容缓存
- 📊 反馈统计：展示/接受/拒绝/接受率
- 🎛 配置预设：快速 / 平衡 / 质量 / 代码库感知
- 🖥 控制面板：状态栏 + 侧边栏，支持常用参数快捷调整
- 🌍 中英文 l10n

## 仓库结构

```text
packages/
  core/       核心引擎：窗口、跳过、缓存、客户端、后处理
  vscode/     VS Code 扩展：Provider、侧边栏、状态栏、密钥
docs/         文档
experiments/  性能/API 探测脚本
```

## 快速开始

### 1. 安装依赖

```bash
pnpm install
```

### 2. 配置密钥

复制环境变量模板：

```bash
cp .env.example .env
```

编辑 `.env`：

```env
DEEPSEEK_API_KEY=sk-your-key
```

或者在 VS Code 中执行：

```text
DeepSeek FIM: Set API Key
```

### 3. 开发调试

```bash
pnpm build
```

在 VS Code 中按 `F5`，选择 **Run DeepSeek FIM**。

### 4. 测试

```bash
pnpm test
```

### 5. 打包

```bash
pnpm --filter ds-fim package
```

生成：

```text
packages/vscode/ds-fim-0.2.0.vsix
```

## 项目级配置

在工作区根目录放置 `.dsfim.json` 可覆盖部分上下文与性能设置：

```json
{
  "model": "deepseek-v4-flash",
  "includeCodebase": true,
  "maxCodebaseFiles": 5,
  "maxOutputTokens": 256
}
```

优先级：

```text
VS Code 设置 < .dsfim.json
```

出于安全考虑，项目配置不能覆盖 Provider、API Base、API Key 前缀或自定义 Header；这些敏感设置只能由用户在全局设置中配置。

## 常用命令

| 命令 | 说明 |
|---|---|
| `DeepSeek FIM: Test API Key` | 测试当前 Provider 的密钥和 Base URL |
| `DeepSeek FIM: Trigger Completion` | 手动触发补全 |
| `DeepSeek FIM: Cycle Candidate` | 切换候选 |
| `DeepSeek FIM: Suggest Config` | 配置预设 |
| `DeepSeek FIM: Show Feedback Stats` | 查看反馈统计 |
| `DeepSeek FIM: Suggest Next Edit` | 对诊断提供安全的缺失 import 修复 |
| `DeepSeek FIM: Suggest Adjacent Test File` | 生成相邻测试文件 Source Action |
| `DeepSeek FIM: Show Last Context` | 查看上次上下文 |

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+Alt+Space` | 手动触发补全 |
| `Ctrl+Alt+.` | 切换候选 |
| `Ctrl+Alt+Enter` | 打开下一处编辑建议/Quick Fix |

当编辑器显示“找不到名称”或“未导出成员”等诊断时，Quick Fix 会尝试通过工作区定义和符号索引生成缺失 import。它只生成可预览的 WorkspaceEdit，不会自动修改文件。

在 Source Actions 中可选择创建相邻测试文件：TypeScript/JavaScript 生成 Vitest/Jest 兼容骨架，Python 生成 pytest 骨架。

行内建议出现时，`Ctrl/Cmd + →` 可接受下一个词，反馈统计会区分完整接受、部分接受和拒绝。

## 更多文档

- [架构说明](docs/ARCHITECTURE.md)
- [测试指南](docs/TESTING.md)
- [贡献指南](CONTRIBUTING.md)
- [安全说明](SECURITY.md)

## License

MIT

## 上下文模式

`contextMode` 控制“速度 vs 质量”：

| 模式 | 说明 |
|---|---|
| `fast` | 最小上下文，响应最快 |
| `balanced` | 当前文件 + 打开标签页 |
| `rich` | 包含代码库相关文件 |
| `custom` | 完全使用单独设置 |
