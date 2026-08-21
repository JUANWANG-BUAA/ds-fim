# Security

## API Key

- API Key 只保存在：
  - VS Code SecretStorage（系统钥匙串）
  - 环境变量 `DEEPSEEK_API_KEY`
- 不会写入 `settings.json`。
- 环境变量中的 key 不会自动持久化到 SecretStorage。
- 日志中会脱敏 `sk-` 和 `Bearer` 格式的密钥。

## 仓库安全

- `.env` 已被 `.gitignore` 忽略，禁止提交。
- 不要将真实 API Key 写入 README、issue 或 commit message。
- 如果怀疑 key 泄露，请立即在 Provider 后台轮换。

## 报告漏洞

请通过 GitHub 私有漏洞报告或联系维护者，不要公开包含密钥的细节。
