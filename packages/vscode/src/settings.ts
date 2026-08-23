import {
  clampConfig,
  CONTEXT_MODE_PRESETS,
  DEFAULT_FIM_CONFIG,
  defaultApiBaseForProvider,
  FIM_MODEL_ALIASES,
  isProviderId,
  type FimConfig,
  type FimContextMode,
  type FimModelAlias,
  type FimProviderId,
} from "@ds-fim/core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";

function isAlias(value: string): value is FimModelAlias {
  return value === "flash" || value === "pro";
}

export function readModelAlias(): FimModelAlias {
  const alias = vscode.workspace.getConfiguration("dsFim").get<string>("model", "flash");
  return isAlias(alias) ? alias : "flash";
}

export function readProvider(): FimProviderId {
  const provider = vscode.workspace.getConfiguration("dsFim").get<string>("provider", DEFAULT_FIM_CONFIG.provider);
  return isProviderId(provider) ? provider : "deepseek";
}

export function readContextMode(): FimContextMode {
  const mode = vscode.workspace.getConfiguration("dsFim").get<string>("contextMode", DEFAULT_FIM_CONFIG.contextMode);
  return (["fast", "balanced", "rich", "custom"] as const).includes(mode as FimContextMode)
    ? (mode as FimContextMode)
    : "balanced";
}

export function readCustomModel(): string {
  return vscode.workspace.getConfiguration("dsFim").get<string>("customModel", "deepseek-v4-flash");
}

function readExtraHeaders(): Record<string, string> {
  const raw = vscode.workspace.getConfiguration("dsFim").get<Record<string, string>>("extraHeaders", {});
  return raw ?? {};
}

let projectConfigWarningShown = false;
let projectConfigCache: { raw: string; parsed: Partial<FimConfig> } | undefined;
let projectConfigCacheAt = 0;
const PROJECT_CONFIG_CACHE_TTL_MS = 2_000;

const PROJECT_CONFIG_KEYS = new Set<keyof FimConfig>([
  "model",
  "maxInputChars",
  "maxSuffixChars",
  "maxOutputTokens",
  "maxCompletionLines",
  "headerChars",
  "extrasBudgetChars",
  "maxExtraFiles",
  "maxExtraFileChars",
  "minPromptChars",
  "temperature",
  "debounceMs",
  "timeoutMs",
  "maxRetries",
  "retryDelayMs",
  "cacheTtlMs",
  "cacheMaxEntries",
  "maxCandidates",
  "streamingGhost",
  "includeCodebase",
  "maxCodebaseFiles",
  "codebaseBudgetChars",
  "includeOpenTabs",
  "enableInMarkup",
]);

function parseProjectConfig(raw: string): Partial<FimConfig> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const source = value as Record<string, unknown>;
  const safe: Partial<FimConfig> = {};
  for (const key of PROJECT_CONFIG_KEYS) {
    const item = source[key];
    if (item === undefined) {
      continue;
    }
    if (key === "model" && typeof item === "string") {
      safe.model = item.trim().slice(0, 120);
    } else if (typeof item === "number" || typeof item === "boolean") {
      (safe as Record<string, unknown>)[key] = item;
    }
  }
  return safe;
}

function loadProjectConfig(): Partial<FimConfig> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return {};
  }
  for (const folder of folders) {
    const path = join(folder.uri.fsPath, ".dsfim.json");
    try {
      const raw = readFileSync(path, "utf8");
      if (projectConfigCache && projectConfigCache.raw === raw && Date.now() - projectConfigCacheAt < PROJECT_CONFIG_CACHE_TTL_MS) {
        return projectConfigCache.parsed;
      }
      const parsed = parseProjectConfig(raw);
      if (!parsed) {
        throw new SyntaxError("invalid JSON");
      }
      projectConfigCache = { raw, parsed };
      projectConfigCacheAt = Date.now();
      return projectConfigCache.parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      if (!projectConfigWarningShown) {
        projectConfigWarningShown = true;
        void vscode.window.showWarningMessage(
          `DeepSeek FIM: invalid ${path} — project configuration ignored.`,
        );
      }
    }
  }
  return {};
}

export function readFimConfig(): FimConfig {
  const cfg = vscode.workspace.getConfiguration("dsFim");
  const provider = readProvider();
  const aliasModel = FIM_MODEL_ALIASES[readModelAlias()];
  const userConfig: FimConfig = clampConfig({
    provider,
    apiBase: cfg.get<string>(
      "apiBase",
      provider === "openai-compatible" ? defaultApiBaseForProvider(provider) : DEFAULT_FIM_CONFIG.apiBase,
    ),
    model: provider === "deepseek" ? aliasModel : readCustomModel(),
    apiKeyPrefix: cfg.get<string>("apiKeyPrefix", DEFAULT_FIM_CONFIG.apiKeyPrefix),
    maxInputChars: cfg.get<number>("maxInputChars", DEFAULT_FIM_CONFIG.maxInputChars),
    maxSuffixChars: cfg.get<number>("maxSuffixChars", DEFAULT_FIM_CONFIG.maxSuffixChars),
    maxOutputTokens: cfg.get<number>("maxOutputTokens", DEFAULT_FIM_CONFIG.maxOutputTokens),
    maxCompletionLines: cfg.get<number>("maxCompletionLines", DEFAULT_FIM_CONFIG.maxCompletionLines),
    headerChars: cfg.get<number>("headerChars", DEFAULT_FIM_CONFIG.headerChars),
    extrasBudgetChars: cfg.get<number>("extrasBudgetChars", DEFAULT_FIM_CONFIG.extrasBudgetChars),
    maxExtraFiles: cfg.get<number>("maxExtraFiles", DEFAULT_FIM_CONFIG.maxExtraFiles),
    maxExtraFileChars: cfg.get<number>("maxExtraFileChars", DEFAULT_FIM_CONFIG.maxExtraFileChars),
    minPromptChars: cfg.get<number>("minPromptChars", DEFAULT_FIM_CONFIG.minPromptChars),
    temperature: cfg.get<number>("temperature", DEFAULT_FIM_CONFIG.temperature),
    debounceMs: cfg.get<number>("debounceMs", DEFAULT_FIM_CONFIG.debounceMs),
    timeoutMs: cfg.get<number>("timeoutMs", DEFAULT_FIM_CONFIG.timeoutMs),
    maxRetries: cfg.get<number>("maxRetries", DEFAULT_FIM_CONFIG.maxRetries),
    retryDelayMs: cfg.get<number>("retryDelayMs", DEFAULT_FIM_CONFIG.retryDelayMs),
    cacheTtlMs: cfg.get<number>("cacheTtlMs", DEFAULT_FIM_CONFIG.cacheTtlMs),
    cacheMaxEntries: cfg.get<number>("cacheMaxEntries", DEFAULT_FIM_CONFIG.cacheMaxEntries),
    maxCandidates: cfg.get<number>("maxCandidates", DEFAULT_FIM_CONFIG.maxCandidates),
    streamingGhost: cfg.get<boolean>("streamingGhost", DEFAULT_FIM_CONFIG.streamingGhost),
    includeCodebase: cfg.get<boolean>("includeCodebase", DEFAULT_FIM_CONFIG.includeCodebase),
    maxCodebaseFiles: cfg.get<number>("maxCodebaseFiles", DEFAULT_FIM_CONFIG.maxCodebaseFiles),
    codebaseBudgetChars: cfg.get<number>("codebaseBudgetChars", DEFAULT_FIM_CONFIG.codebaseBudgetChars),
    includeOpenTabs: cfg.get<boolean>("includeOpenTabs", DEFAULT_FIM_CONFIG.includeOpenTabs),
    enableInMarkup: cfg.get<boolean>("enableInMarkup", DEFAULT_FIM_CONFIG.enableInMarkup),
    stop: cfg.get<string[]>("stop", [...DEFAULT_FIM_CONFIG.stop]),
    extraHeaders: readExtraHeaders(),
  });
  const project = loadProjectConfig();
  const mode = readContextMode();
  const merged: FimConfig = clampConfig({
    ...userConfig,
    ...project,
    contextMode: mode,
    extraHeaders: { ...userConfig.extraHeaders, ...(project.extraHeaders ?? {}) },
  });
  if (mode !== "custom") {
    return clampConfig({
      ...merged,
      ...CONTEXT_MODE_PRESETS[mode],
      contextMode: mode,
    });
  }
  return merged;
}

export function isEnabled(): boolean {
  return vscode.workspace.getConfiguration("dsFim").get<boolean>("enable", true);
}

export function isDebugContext(): boolean {
  return vscode.workspace.getConfiguration("dsFim").get<boolean>("debugContext", false);
}

export function isAutoRetriggerEnabled(): boolean {
  return vscode.workspace.getConfiguration("dsFim").get<boolean>("autoRetrigger", true);
}

export async function updateEnable(enabled: boolean): Promise<void> {
  await vscode.workspace.getConfiguration("dsFim").update("enable", enabled, vscode.ConfigurationTarget.Global);
}

export async function updateModelAlias(alias: FimModelAlias): Promise<void> {
  await vscode.workspace.getConfiguration("dsFim").update("model", alias, vscode.ConfigurationTarget.Global);
}

export async function updateProvider(provider: FimProviderId): Promise<void> {
  await vscode.workspace.getConfiguration("dsFim").update("provider", provider, vscode.ConfigurationTarget.Global);
}

export async function updateSettings(values: Record<string, unknown>): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("dsFim");
  const allowed = new Set([
    "contextMode",
    "maxInputChars",
    "maxSuffixChars",
    "maxOutputTokens",
    "maxCompletionLines",
    "temperature",
    "timeoutMs",
    "maxExtraFiles",
    "includeOpenTabs",
    "includeCodebase",
    "enableInMarkup",
    "streamingGhost",
    "maxCandidates",
  ]);
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.has(key)) {
      continue;
    }
    await cfg.update(key, value, vscode.ConfigurationTarget.Global);
  }
}
