# Changelog

## 0.5.0

- 用编辑器的插入回调确认采纳，区分估算部分采纳、手打和快速撤销。旧版推测数据不再参与新版偏好计算。
- 新增「本次会话统计」，展示首次可用和最终完成的 P50、P95，实际 HTTP 尝试数、前缀复用、保留字符和 token 用量。可复制纯数字汇总或重置会话。
- 流式预览等待首个非空白片段。增加重试、多候选、确认去重和即时撤销测试，以及可复现的离线 CPU 和堆内存对照。

## 0.4.0

- 继续键入匹配的前缀时，复用剩余候选，跳过上下文收集和网络请求。
- 自动等待跟随输入节奏，按光标附近代码选择单行或多行，支持固定长度模式。
- 在侧边栏「补全行为」控制上述功能，按工作区与语言微调自动补全，可关闭或重置本地偏好。
- 替换标识符后按 Ctrl + Alt + Enter 可预览其他匹配位置，确认后只修改一处。无候选时继续使用 Quick Fix。

## 0.3.0

- 侧边栏集中显示启用开关、连接测试、模型与发送范围。高级参数和上次补全统计可独立折叠。
- 状态栏标记当前上下文模式，区分手动关闭、敏感文件暂停和工作区未受信任。
- 配置控件支持完整数值范围，项目指定的有效参数显示为只读。多候选模式提示额外请求费用。

- 支持 DeepSeek 最新 Flash 别名、手动输入模型 ID 和按需获取模型列表。状态栏和侧边栏展示实际模型。
- 限制大文件读取、索引和缓存规模，减少重复的配置解析、语言服务请求、流式回调与磁盘写入。
- 缩短自动触发等待，取消过期建议，修复 IntelliSense 选中项重复和预设切换问题。
- 在收集额外标签页之前排除敏感文件及其他工作区目录。

## 0.2.0（未发布）

- 新增多供应商：DeepSeek 原生与 OpenAI 兼容 FIM
- 新增流式 delta 回调与调试输出
- 新增代码库感知上下文（工作区相关文件）
- 新增配置预设命令、手动触发、反馈统计命令
- 新增多候选补全与去重
- 缓存升级为 LRU，支持容量/TTL 配置
- API Key 不再自动从环境变量写入 SecretStorage
- 侧边栏改为增量更新，避免整页重绘
- 代码库检索加入 import 路径解析、工作区符号引用和最近编辑排序
- 新增基于诊断的 Next Edit Quick Fix，可生成缺失 import 的可预览 WorkspaceEdit
- 新增 Source Action 相邻测试文件骨架，可识别 Vitest/Jest/Pytest
- 行内建议支持 Ctrl/Cmd + → 部分接受，反馈统计区分完整接受、部分接受和拒绝


## 0.1.0

- Tab-only DeepSeek V4 Beta FIM (`prompt` + `suffix` on `/beta/completions`)
- Activity Bar control view, status bar menu, native Settings groups
- API key in SecretStorage
- Header + near-cursor context window (drop the middle)

### 0.2.0 追加

- 新增 `.dsfim.json` 项目级配置支持
- 新增网络重试/指数退避
- 新增按语言 stop tokens
- 新增文档文本按 version 缓存
- 状态栏显示延迟/token/缓存指标
- 侧边栏增加输出 token、候选数、代码库上下文快捷控制
- 日志脱敏
- 重做图标与 Walkthrough 插图

### 流式 ghost text 实验

- 单候选补全现在会先返回首个流式分块，并通过反复触发行内建议逐步更新幽灵文本
- 受 VS Code Inline Completion API 限制，这是基于“增量返回 + 重新触发”的实现

### 流式 ghost text 调整

- 流式 ghost text 改为实验性设置 `streamingGhost`，默认关闭
- 默认恢复为一次性完整显示，避免闪烁/不稳定

### 正确性修复批次

- Provider 切换 OpenAI 兼容时自动带默认 Base URL
- 新增 Test API Key 命令
- FeedbackTracker.shown 现在会自增
- 接受判定改为精确匹配，避免普通打字误计
- 缓存 TTL 支持动态生效
- 代码库索引改为按语言 glob 搜索
- 相关文件打分加入 import 与标识符
- 跳过注释、字符串、JSON/YAML/commit message
- 过长候选改为截断，不再直接丢弃
- trimIncompleteTail 不再删除末尾冒号/逗号
- 统一 extras/codebase 预算
- 合并 debounce 与 autoRetrigger 双重触发
- 状态栏显示“为什么没补全”
- 新增默认快捷键
- .dsfim.json 解析失败会提示

### 性能收尾

- `.dsfim.json` 配置读取增加短 TTL 缓存，避免每次按键同步读盘
- API Key 读取增加内存缓存，避免每次请求都访问 SecretStorage
- 代码库文件内容增加 30 秒缓存，避免每次补全重复读盘

### 速度再收尾

- 代码库相关文件结果增加 3 秒缓存，同一文件连续补全不再重复扫描
- 代码库索引支持文件变更事件局部失效，不再依赖 5 分钟全量重扫

### 上下文模式

- 新增 `contextMode`：fast / balanced / rich / custom
- Fast 模式发送最小上下文，接近 Zed 的响应速度
- Rich 模式保留代码库感知上下文
- 侧边栏可快速切换
