import {
  clampConfig,
  CONTEXT_MODE_PRESETS,
  DEFAULT_FIM_CONFIG,
  defaultApiBaseForProvider,
  FIM_MODEL_ALIASES,
  isProviderId,
  type FimConfig,
  type FimContextMode,
  type FimProviderId,
} from "@ds-fim/core";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && /^[^\s<>\x00-\x1f\x7f]{1,200}$/u.test(value);
}

export function resolveModel(provider: FimProviderId, value: string): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (provider === "deepseek" && (id === "flash" || id === "pro")) return FIM_MODEL_ALIASES[id];
  return isModelId(id) ? id : DEFAULT_FIM_CONFIG.model;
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

function readExtraHeaders(): Record<string, string> {
  const raw = vscode.workspace.getConfiguration("dsFim").get<Record<string, string>>("extraHeaders", {});
  return raw ?? {};
}

let projectConfigWarningShown = false;
let config: FimConfig | undefined;
export type Behavior = {
  reuseSuggestions: boolean;
  adaptiveDebounce: boolean;
  completionLength: "auto" | "single" | "multi";
  personalize: boolean;
  predictEdits: boolean;
};
let behavior: Behavior | undefined;

export function readBehavior(): Behavior {
  if (behavior) return behavior;
  const cfg = vscode.workspace.getConfiguration("dsFim");
  const length = cfg.get<string>("completionLength", "auto");
  return (behavior = {
    reuseSuggestions: cfg.get("reuseSuggestions", true),
    adaptiveDebounce: cfg.get("adaptiveDebounce", true),
    completionLength: length === "single" || length === "multi" ? length : "auto",
    personalize: cfg.get("personalize", true),
    predictEdits: cfg.get("predictEdits", true),
  });
}
let projectModel: string | undefined;
let projectFields: string[] = [];
let modelState: vscode.Memento | undefined;

export function initModelState(state: vscode.Memento): void {
  modelState = state;
  invalidateConfig();
}

export function invalidateConfig(): void {
  config = undefined;
  behavior = undefined;
  projectModel = undefined;
}

export function getProjectModel(): string | undefined {
  readFimConfig();
  return projectModel;
}

function overrideKey(provider: FimProviderId, project: string): string {
  return "dsFim.modelOverride." + provider + "." + project;
}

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
    if (key === "model") {
      if (typeof item === "string" && isModelId(item.trim())) safe.model = item.trim();
    } else if (typeof item === typeof DEFAULT_FIM_CONFIG[key]) {
      (safe as Record<string, unknown>)[key] = item;
    }
  }
  return safe;
}

function loadProjectConfig(): Partial<FimConfig> {
  if (!vscode.workspace.isTrusted) return {};
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return {};
  }
  for (const folder of folders) {
    const path = join(folder.uri.fsPath, ".dsfim.json");
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 64 * 1024) throw new Error("Invalid project settings file");
      const raw = readFileSync(path, "utf8");
      const parsed = parseProjectConfig(raw);
      if (!parsed) {
        throw new SyntaxError("invalid JSON");
      }
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      if (!projectConfigWarningShown) {
        projectConfigWarningShown = true;
        void vscode.window.showWarningMessage(`DeepSeek FIM: invalid ${path} — project configuration ignored.`);
      }
    }
  }
  return {};
}

export function readFimConfig(): FimConfig {
  if (config) return config;
  const cfg = vscode.workspace.getConfiguration("dsFim");
  const provider = readProvider();
  const modelKey = provider === "deepseek" ? "model" : "customModel";
  const model = cfg.get<string>(modelKey, DEFAULT_FIM_CONFIG.model);
  const userConfig = {
    provider,
    apiBase: cfg.inspect<string>("apiBase")?.globalValue ?? defaultApiBaseForProvider(provider),
    model,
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
  };
  const project = loadProjectConfig();
  const mode = readContextMode();
  projectModel = project.model;
  projectFields = Object.keys(project).filter(
    (key) => key !== "model" && (mode === "custom" || !(key in CONTEXT_MODE_PRESETS[mode])),
  );
  const override = projectModel ? modelState?.get<string>(overrideKey(provider, projectModel)) : undefined;
  config = clampConfig({
    ...userConfig,
    ...project,
    ...(mode === "custom" ? {} : CONTEXT_MODE_PRESETS[mode]),
    contextMode: mode,
    model: resolveModel(provider, override ?? projectModel ?? model),
  });
  return config;
}

export function projectControlledFields(): readonly string[] {
  readFimConfig();
  return projectFields;
}

function targetFor(cfg: vscode.WorkspaceConfiguration, key: string): vscode.ConfigurationTarget {
  return cfg.inspect(key)?.workspaceValue !== undefined
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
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
  const cfg = vscode.workspace.getConfiguration("dsFim");
  await cfg.update("enable", enabled, targetFor(cfg, "enable"));
}

// Keep an explicit local choice separate from a checked-in project default.
export async function updateModel(id: string | undefined): Promise<void> {
  if (id !== undefined && !isModelId(id)) throw new Error("Invalid FIM model ID");
  const { provider } = readFimConfig();
  if (projectModel && modelState) {
    await modelState.update(overrideKey(provider, projectModel), id);
  } else if (id) {
    const cfg = vscode.workspace.getConfiguration("dsFim");
    const key = provider === "deepseek" ? "model" : "customModel";
    const target = targetFor(cfg, key);
    await cfg.update(key, id, target);
  }
  invalidateConfig();
}

export async function updateProvider(provider: FimProviderId): Promise<void> {
  await vscode.workspace.getConfiguration("dsFim").update("provider", provider, vscode.ConfigurationTarget.Global);
}

export async function updateSettings(values: Record<string, unknown>): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("dsFim");
  const allowed = new Set([
    "contextMode",
    "completionLength",
    "adaptiveDebounce",
    "reuseSuggestions",
    "personalize",
    "predictEdits",
    "maxInputChars",
    "headerChars",
    "extrasBudgetChars",
    "maxSuffixChars",
    "maxOutputTokens",
    "maxCompletionLines",
    "temperature",
    "timeoutMs",
    "maxExtraFiles",
    "includeOpenTabs",
    "includeCodebase",
    "maxCodebaseFiles",
    "codebaseBudgetChars",
    "enableInMarkup",
    "streamingGhost",
    "maxCandidates",
  ]);
  if (!values.contextMode && Object.keys(values).some((key) => key in CONTEXT_MODE_PRESETS.balanced)) {
    // Start with the effective preset so changing one control preserves the others.
    const mode = readContextMode();
    if (mode !== "custom") values = { ...CONTEXT_MODE_PRESETS[mode], ...values, contextMode: "custom" };
  }
  if (values.includeCodebase === true) {
    if (!(values.maxCodebaseFiles ?? readFimConfig().maxCodebaseFiles))
      values.maxCodebaseFiles = DEFAULT_FIM_CONFIG.maxCodebaseFiles;
    if (!(values.codebaseBudgetChars ?? readFimConfig().codebaseBudgetChars))
      values.codebaseBudgetChars = DEFAULT_FIM_CONFIG.codebaseBudgetChars;
  }
  if (values.includeOpenTabs === true && !(values.maxExtraFiles ?? readFimConfig().maxExtraFiles)) {
    values.maxExtraFiles = DEFAULT_FIM_CONFIG.maxExtraFiles;
  }
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.has(key)) {
      continue;
    }
    if (cfg.get(key) !== value) await cfg.update(key, value, targetFor(cfg, key));
  }
}
