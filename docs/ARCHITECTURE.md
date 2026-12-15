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
- `feedback.ts` 处理插入回调、部分接受推断和工作区偏好。只保留最近 32 个确认标识，30 秒后拒绝过期回调。
- `session-metrics.ts` 在内存汇总编辑、候选、请求及用量，按需计算延迟分位数。
- `sidebar.ts`：分组控制台与状态快照，交互约定见 [验收场景](INTERACTION.md)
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

## 配置与请求

- 行内补全配置按默认值、用户设置、项目文件、上下文预设合并。Custom 保留单独的上下文设置。配置只在设置、工作区、密钥或项目文件变化时重新解析。
- `model-picker.ts` 处理内置选项、手工输入与按需获取列表。项目指定模型时，选择器将本地覆盖值写入工作区状态，按供应商和项目模型区分。切换模型会取消旧请求并清理结果。
- 两个客户端共用 `completion-client.ts`，只有 DeepSeek 发送 `stream_options`。每个请求固定供应商、地址与模型。多候选共用上下文，合并相同温度。
- 自动触发等待 90 ms，显式触发立即开始。状态栏耗时从进入 Provider 算起。文本版本变化、切换编辑器或配置变化会取消旧请求。

## 资源预算

- 文本按范围读取，仅保留文件头、光标附近前缀和后缀。不维护打开文档的全文副本。
- Fast 跳过符号和引用查询。其他模式最多等待符号查询 40 ms。Rich 的引用和文件检索分别最多等待 80 ms 和 100 ms。超时继续用已有上下文，编辑器内部查询可能仍在执行。
- 只在启用代码库上下文时监听源文件。索引最多 500 个路径，活动记录最多 128 条，文件前缀缓存最多 24 条、每条至多 20,000 字符。保存文件只移除对应内容缓存。
- 附加标签页和索引文件限于当前工作区根目录，并排除敏感文件。分语言偏好每秒最多合并写入一次，会话统计不写盘。
