# ds-fim 优化任务清单

历史开发记录保留在下方。0.4.0 的功能与验收以 [交互说明](docs/INTERACTION.md)、[更新记录](packages/vscode/CHANGELOG.md) 和 [测试记录](docs/TESTING.md) 为准。

> 状态说明：
> - [ ] 未开始
> - [x] 已完成
> - [~] 进行中

## P0 - 核心体验

- [x] 自定义供应商/多 Provider 支持
  - [x] Provider 注册表与工厂
  - [x] DeepSeek 原生
  - [x] OpenAI 兼容 FIM
  - [x] 自定义 Base URL / Model / Key 前缀
  - [x] 设置面板暴露 Provider、Custom Model、Custom Headers
- [x] 真正的流式文本（API/Engine/调试流式；VS Code 通过增量返回+重触发实现 ghost 更新）
  - [x] Client 层 onDelta 回调
  - [x] Engine 透传流式增量
  - [x] VS Code 层流式状态/预览（受 Inline Completion API 限制，已用调试输出/状态指标替代）
  - [x] 调试输出实时展示流式文本
- [x] 代码库感知补全（基础版）
  - [x] 工作区文件索引
  - [x] 相关文件排序（同目录/路径/文件名/扩展名）
  - [x] 与打开标签页融合
  - [x] 预算与去重
  - [x] 设置项（includeCodebase / maxCodebaseFiles / codebaseBudgetChars）
- [x] 配置建议
  - [x] 预设命令（Fast / Balanced / Quality / Codebase Aware）
  - [x] 侧边栏/状态栏入口（菜单）
  - [x] 配置文件支持（可选 .dsfim.json）

## P1 - 补全质量与闭环

- [x] 多轮候选
  - [x] 候选数量配置
  - [x] Engine completeMany / 去重
  - [x] Provider 返回多个 InlineCompletionItem
  - [x] 候选切换命令
- [x] 反馈闭环
  - [x] 接受/拒绝推断
  - [x] 统计持久化
  - [x] 侧边栏/状态栏展示
  - [x] 接受率展示（本地自适应仍为可选增强）
- [x] 后处理增强
  - [x] 按语言 stop tokens
  - [x] 语法/缩进感知修剪
  - [x] 多行候选过滤

## P2 - 性能与缓存

- [x] 缓存升级
  - [x] LRU + 最大条数配置
  - [x] 缓存命中统计
  - [x] 可配置 TTL
- [x] Token 预算
  - [x] 按模型估算 token
  - [x] 请求/响应 token 展示（debug/状态栏）
- [x] 文档读取优化
  - [x] 按 version 缓存文档文本
  - [x] 大文件限制/分片
- [x] 网络健壮性
  - [x] 超时/重试/退避
  - [x] 错误结构化
  - [x] SSE CRLF/多行 data 支持

## P3 - 安全

- [x] API Key 安全
  - [x] 不自动把 env key 写入 SecretStorage
  - [x] 日志脱敏
  - [x] 密钥只存 SecretStorage/环境变量
- [x] 配置安全
  - [x] 不把 key 写 settings.json
  - [x] 自定义 header 不落盘敏感值（提示+不日志）
- [x] 仓库安全
  - [x] .env 不入库
  - [x] 示例密钥清理（.env.example/.dsfim.example.json）

## P4 - UI / 交互

- [x] 输入后卡住不补全：自动重触发兜底（autoRetrigger）

- [x] 侧边栏重绘问题
  - [x] 改为 postMessage 增量更新
  - [x] 保留滚动/焦点（不再整页刷新）
- [x] 侧边栏信息架构
  - [x] 状态 + 最近请求指标
  - [x] 模型/Provider 选择
  - [x] 常用参数
  - [x] 反馈统计
- [x] 状态栏
  - [x] 显示模型/Provider（tooltip）
  - [x] 显示耗时/token/缓存
  - [x] 错误可读
- [x] 图标与 Walkthrough
  - [x] 重做主图标
  - [x] 重做活动栏图标
  - [x] 重做三张 Walkthrough 插图
  - [x] 统一设计语言
- [x] 新命令
  - [x] 手动触发补全
  - [x] 切换候选
  - [x] 配置建议
  - [x] 查看反馈统计

## 测试与发布

- [x] core 单测覆盖新增功能
- [x] vscode 层少量单测/契约测试（settings contract）
- [x] typecheck / build / package
- [x] 更新 README / CHANGELOG / l10n
