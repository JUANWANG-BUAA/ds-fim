# ds-fim

VS Code / Cursor 的行内代码补全扩展。光标停在代码中间时，扩展把前缀和后缀交给 FIM 模型，返回的建议以灰字显示。按 Tab 接受，按 Esc 取消。

## 安装与第一次补全

1. 在扩展面板的「…」菜单中选择「从 VSIX 安装」，打开 `ds-fim-0.3.0.vsix`。从源码构建的步骤见下文。
2. 打开左侧 **DeepSeek FIM**，点「设置 API 密钥」。密钥由编辑器的 SecretStorage 保存。环境变量 `DEEPSEEK_API_KEY` 也可使用，已保存的密钥优先。
3. 确认模型与上下文范围。首次使用建议保留 `deepseek-flash`、Balanced 和单候选。点「测试连接」会发送一次很短的补全请求，内容是固定的 `// ping`，可能产生少量费用。
4. 在受信任的工作区打开代码文件。在函数中间输入半行代码，停顿后按 Tab 接受建议。检查当前语言已开启 `editor.inlineSuggest.enabled`。

## 切换或新增模型

点击状态栏 **DS FIM → 切换模型**、侧边栏的模型按钮，或运行命令 `DeepSeek FIM: Select Model`。面板与状态栏悬浮提示显示实际使用的 ID。

| 需求 | 操作 |
| --- | --- |
| 使用 DeepSeek 官方 FIM | 选择 `deepseek-flash` 或 `deepseek-v4-pro`，兼容旧设置 `flash`、`pro` |
| 新模型尚未列入内置选项 | 点「从服务端获取模型列表」，也可直接输入完整模型 ID |
| 同一仓库临时换模型 | 若 `.dsfim.json` 指定了模型，选择会保存在本机工作区状态中。用「恢复项目指定的模型」撤销 |
| 使用兼容服务 | 在用户设置中选择 `openai-compatible`，核对地址、密钥及前缀，再选择模型。兼容服务须支持带 `suffix` 的流式 `/completions` |

DeepSeek 使用 `dsFim.model`，兼容服务使用 `dsFim.customModel`。没有项目模型时，选择器优先更新已有工作区设置，否则更新用户设置。获取列表按需请求 `GET /models`，不附带代码。列表中的聊天模型可能不支持 FIM，选好后可测试连接。详见 [DeepSeek FIM 文档](https://api-docs.deepseek.com/zh-cn/api/create-completion/)。

## 上下文和费用

| 模式 | 前缀 / 后缀字符上限 | 可能附加的内容 |
| --- | --- | --- |
| Fast | 8,000 / 2,000 | 仅当前文件，无语言服务查询 |
| Balanced（默认） | 32,000 / 8,000 | 当前文件的导入与作用域、最多 2 个最近标签页 |
| Rich | 64,000 / 12,000 | 最多 4 个最近标签页、5 个相关文件，按预算截断 |
| Custom | 按设置 | 可分别控制标签页和代码库范围 |

- 自动触发默认额外等待 90 毫秒，手动触发跳过等待。连续输入会取消过期请求。已发出的请求仍可能计费。
- 候选数默认为 1。多个候选可能产生多次请求。流式灰字预览为实验选项，仅在单候选时生效。
- 侧边栏的「高级参数」用于调整预算、候选数和采样参数。手动调整上下文预算或范围会切换到 Custom。「上次补全与反馈」显示最近一次成功补全的总耗时、缓存和估算接受率。接受率根据文本变化推断。
- 已启用时仍可能出现「暂停」。未受信任的工作区和敏感文件会暂停补全。切回普通文件后自动恢复。敏感路径与脱敏规则无法识别所有秘密，私有项目使用前请阅读 [数据与密钥说明](SECURITY.md)。

## 快捷操作

| 操作 | 默认按键 |
| --- | --- |
| 手动触发 | Ctrl + Alt + Space |
| 切换候选 | Ctrl + Alt + . |
| 按词接受 | Ctrl / Cmd + → |
| 下一处编辑建议 | Ctrl + Alt + Enter |

下一处编辑建议通过编辑器的 Quick Fix 提供缺失导入修复。源代码操作还可生成相邻测试文件骨架。两者都需要用户选中操作才会改动代码。

## 项目配置

工作区根目录的 [配置示例](.dsfim.example.json) 可复制为 `.dsfim.json`。下例在 Custom 模式下使用最多 3 个相关文件，同时关闭额外标签页。

```json
{
  "model": "deepseek-flash",
  "maxOutputTokens": 128,
  "includeOpenTabs": false,
  "includeCodebase": true,
  "maxCodebaseFiles": 3,
  "codebaseBudgetChars": 8000
}
```

配置按默认值、编辑器设置、项目文件、上下文预设的顺序合并。Fast、Balanced、Rich 会覆盖对应的上下文预算，选择 Custom 可使用单独的设置。由项目文件控制的参数在侧边栏显示为只读。多根工作区目前读取第一个有效的项目配置。供应商、地址、自定义请求头和密钥前缀只允许在用户设置中指定。

## 从源码构建

项目使用 TypeScript、pnpm 9.15.0 和 esbuild。CI 使用 Node.js 22。扩展要求 VS Code 1.90 或兼容版本。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
pnpm --filter ds-fim package
```

安装包生成在 `packages/vscode/ds-fim-0.3.0.vsix`。在仓库中按 F5 启动调试宿主，调试配置可加载根目录的 `.env`。普通安装不会读取项目里的 `.env`。

- [实现与资源预算](docs/ARCHITECTURE.md)
- [测试、基准结果与复现步骤](docs/TESTING.md)
- [交互设计与验收场景](docs/INTERACTION.md)
- [更新记录](packages/vscode/CHANGELOG.md)
- [MIT 许可证](LICENSE)
