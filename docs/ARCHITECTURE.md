# Architecture

## 分层

```text
VS Code Extension (packages/vscode)
        |
        v
Core Engine (packages/core)
```

### packages/core

- `types.ts`：公共类型与配置
- `defaults.ts`：默认配置与 clamp
- `skip.ts`：跳过策略
- `context/`：上下文组装（当前文件窗口、额外文件、文件头）
- `schedule/`：缓存、等待/信号
- `client/`：DeepSeek / OpenAI 兼容客户端、SSE、重试
- `postprocess/`：停止符、后缀重叠、不完整尾部裁剪
- `complete.ts`：FimEngine 主流程

### packages/vscode

- `extension.ts`：扩展入口、注册
- `provider.ts`：InlineCompletionItemProvider
- `workspace.ts`：收集当前文档和打开标签页
- `codebase-context.ts`：工作区代码库索引与相关文件
- `feedback.ts`：接受/拒绝统计
- `sidebar.ts`：控制台 Webview
- `statusBar.ts`：状态栏
- `settings.ts`：VS Code 设置 + `.dsfim.json`
- `secrets.ts`：密钥存储
- `redact.ts`：日志脱敏

## 补全管线

```text
按键
  -> InlineCompletionItemProvider
  -> shouldSkip
  -> assembleContext
  -> cache
  -> HTTP client (SSE)
  -> postprocess
  -> InlineCompletionItem
```

## 配置优先级

```text
默认值 < VS Code 设置 < .dsfim.json
```

## 性能策略

- 配置读取短 TTL 缓存
- API Key 内存缓存
- 文档文本按 version 缓存
- 代码库文件内容 30s 缓存
- 代码库索引按语言 glob 搜索
- 请求级 abort / 防重复触发
