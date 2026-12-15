import type { FimContextMode, FimProviderId } from "@ds-fim/core";
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { MetricsSnapshot } from "./session-metrics.ts";
import type { FeedbackStats, FeedbackTracker } from "./feedback.ts";
import { COMMAND } from "./ids.ts";
import type { ApiKeyStore } from "./secrets.ts";
import {
  type Behavior,
  readBehavior,
  isEnabled,
  getProjectModel,
  projectControlledFields,
  readFimConfig,
  updateEnable,
  updateSettings,
} from "./settings.ts";
import type { DsFimCompletionProvider } from "./provider.ts";
import { type FimStatusBar, type StatusKind } from "./statusBar.ts";

export const SIDEBAR_VIEW_ID = "dsFim.sidebar";
const SIDEBAR_COMMANDS: ReadonlySet<string> = new Set([
  COMMAND.resetProfiles,
  COMMAND.resetMetrics,
  COMMAND.copyMetrics,
  COMMAND.testApiKey,
  COMMAND.selectModel,
  COMMAND.setApiKey,
  COMMAND.openSettings,
  COMMAND.showContext,
]);
const CONTEXT_MODES = new Set<FimContextMode>(["fast", "balanced", "rich", "custom"]);

export type SidebarSnapshot = Behavior & {
  enabled: boolean;
  model: string;
  provider: FimProviderId;
  hasKey: boolean;
  envKey: boolean;
  projectModel?: string | undefined;
  locked: readonly string[];
  latency: number | null;
  cacheHit: boolean;
  status: StatusKind;
  statusLabel: string;
  error: string;
  context: { prompt: number; suffix: number; extras: number; gap: boolean } | null;
  feedback: FeedbackStats;
  metrics: MetricsSnapshot;
  maxOutputTokens: number;
  maxCandidates: number;
  includeCodebase: boolean;
  maxInputChars: number;
  maxSuffixChars: number;
  temperature: number;
  timeoutMs: number;
  maxExtraFiles: number;
  includeOpenTabs: boolean;
  enableInMarkup: boolean;
  streamingGhost: boolean;
  contextMode: FimContextMode;
};

export class DsFimSidebarProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private htmlInitialized = false;

  constructor(
    private readonly keys: ApiKeyStore,
    private readonly status: FimStatusBar,
    private readonly completion: DsFimCompletionProvider,
    private readonly feedback: FeedbackTracker,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.htmlInitialized = false;
    webviewView.onDidDispose(() => {
      if (this.view === webviewView) this.view = undefined;
    });
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      void this.onMessage(message).catch((error: unknown) => {
        void vscode.window.showErrorMessage(String(error));
        void this.refresh();
      });
    });
    webviewView.onDidChangeVisibility(() => {
      if (!webviewView.visible) this.htmlInitialized = false;
      if (webviewView.visible) {
        void this.refresh();
      }
    });
    void this.refresh();
  }

  async refresh(): Promise<void> {
    const view = this.view;
    if (!view?.visible) {
      return;
    }
    const snapshot = await this.snapshot();
    if (view !== this.view || !view.visible) return;
    if (!this.htmlInitialized) {
      const nonce = randomBytes(16).toString("hex");
      this.view.webview.html = renderSidebar(this.view.webview, nonce, snapshot);
      this.htmlInitialized = true;
      return;
    }
    await this.view.webview.postMessage({ type: "update", state: snapshot });
  }

  private async snapshot(): Promise<SidebarSnapshot> {
    const kind = this.status.getKind();
    const parts = this.completion.lastParts;
    const config = readFimConfig();
    return {
      ...readBehavior(),
      enabled: isEnabled(),
      model: config.model,
      provider: config.provider,
      hasKey: Boolean(await this.keys.get()),
      envKey: this.keys.usesEnvironment(),
      projectModel: getProjectModel(),
      locked: projectControlledFields(),
      latency: this.completion.lastLatencyMs ?? null,
      cacheHit: this.completion.lastCacheHit,
      status: kind,
      statusLabel: kind === "paused" ? this.status.getLastError() : statusLabel(kind),
      error: kind === "error" ? this.status.getLastError() : "",
      context: parts
        ? {
            prompt: parts.prompt.length,
            suffix: parts.suffix.length,
            extras: parts.extrasChars,
            gap: parts.gap,
          }
        : null,
      feedback: this.feedback.getStats(),
      metrics: this.feedback.metrics.snapshot(),
      maxOutputTokens: config.maxOutputTokens,
      maxCandidates: config.maxCandidates,
      includeCodebase: config.includeCodebase && config.maxCodebaseFiles > 0 && config.codebaseBudgetChars > 0,
      maxInputChars: config.maxInputChars,
      maxSuffixChars: config.maxSuffixChars,
      temperature: config.temperature,
      timeoutMs: config.timeoutMs,
      maxExtraFiles: config.maxExtraFiles,
      includeOpenTabs: config.includeOpenTabs && config.maxExtraFiles > 0,
      enableInMarkup: config.enableInMarkup,
      streamingGhost: config.streamingGhost,
      contextMode: config.contextMode,
    };
  }

  private async onMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== "object" || !("type" in message)) {
      return;
    }
    const body = message as { type: string; value?: boolean | number | string; command?: string; key?: string };
    if (body.type === "setEnable" && typeof body.value === "boolean") {
      await updateEnable(body.value);
      return;
    }
    if (
      body.type === "setSetting" &&
      typeof body.key === "string" &&
      (typeof body.value === "number" || typeof body.value === "boolean" || typeof body.value === "string")
    ) {
      if (projectControlledFields().includes(body.key)) return;
      if (
        body.key === "contextMode" &&
        typeof body.value === "string" &&
        CONTEXT_MODES.has(body.value as FimContextMode)
      ) {
        await updateSettings({ contextMode: body.value });
      } else if (body.key === "completionLength") {
        if (body.value === "auto" || body.value === "single" || body.value === "multi") {
          await updateSettings({ completionLength: body.value });
        }
      } else if (body.key !== "contextMode" && typeof body.value !== "string") {
        await updateSettings({ [body.key]: body.value });
      }
      return;
    }
    if (body.type === "command" && typeof body.command === "string" && SIDEBAR_COMMANDS.has(body.command)) {
      await vscode.commands.executeCommand(body.command);
    }
  }
}

function statusLabel(kind: StatusKind): string {
  switch (kind) {
    case "disabled":
      return vscode.l10n.t("Completions are disabled");
    case "nokey":
      return vscode.l10n.t("Set an API key to start");
    case "loading":
      return vscode.l10n.t("Requesting completion…");
    case "error":
      return vscode.l10n.t("Last request failed");
    default:
      return vscode.l10n.t("Completions enabled");
  }
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function renderSidebar(webview: vscode.Webview, nonce: string, state: SidebarSnapshot): string {
  const tr = (label: string) => escapeHtml(vscode.l10n.t(label));
  const numbers = [
    ["maxOutputTokens", "Output tokens", 16, 4096],
    ["maxCandidates", "Candidates", 1, 5],
    ["maxInputChars", "Input chars", 2000, 200000],
    ["maxSuffixChars", "Suffix chars", 0, 50000],
    ["maxExtraFiles", "Extra files", 0, 8],
    ["timeoutMs", "Timeout (ms)", 500, 120000],
    ["temperature", "Temperature", 0, 2],
  ] as const;
  const behaviorChecks = [
    ["reuseSuggestions", "Reuse matching suggestions"],
    ["adaptiveDebounce", "Adapt delay to typing speed"],
    ["personalize", "Learn from local acceptance counts"],
    ["predictEdits", "Predict the next edit locally"],
  ] as const;
  const checks = [
    ["includeOpenTabs", "Include open tabs"],
    ["includeCodebase", "Include codebase context"],
    ["enableInMarkup", "Enable in markup"],
    ["streamingGhost", "Streaming ghost (experimental)"],
  ] as const;
  const text = {
    current: vscode.l10n.t("Only the current file"),
    balanced: vscode.l10n.t("Current file and recent tabs"),
    rich: vscode.l10n.t("Current file, recent tabs and related workspace files"),
    files: vscode.l10n.t("Current file and related workspace files"),
    key: vscode.l10n.t("Set API Key"),
    update: vscode.l10n.t("Update API Key"),
    env: vscode.l10n.t("Using DEEPSEEK_API_KEY"),
    project: vscode.l10n.t("Project default"),
    cached: vscode.l10n.t("Cache hit"),
  };
  const json = (data: unknown) => JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="${escapeHtml(vscode.env?.language ?? "en")}">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { box-sizing: border-box }
    body { margin:0; padding:0 14px 16px; color:var(--vscode-foreground); background:var(--vscode-sideBar-background);
      font:var(--vscode-font-size,13px)/1.5 var(--vscode-font-family,sans-serif); overflow-wrap:anywhere; }
    section, details { padding:12px 0; border-bottom:1px solid var(--vscode-sideBarSectionHeader-border,var(--vscode-widget-border,transparent)); }
    .row { display:flex; align-items:center; gap:8px; justify-content:space-between; flex-wrap:wrap }
    label, summary, button, select, input[type=checkbox] { cursor:pointer }
    summary { font-weight:600; color:var(--vscode-sideBarSectionHeader-foreground) }
    .caption, p, small { color:var(--vscode-descriptionForeground); font-size:0.93em; margin:4px 0 0; }
    .label {display:block; margin:12px 0 5px; font-weight:600}
    .row label, .check { display:flex; align-items:center; gap:6px }
    .row strong { font-weight:600 }
    input,button,select { font:inherit; border:1px solid var(--vscode-input-border, transparent); border-radius:3px; margin:0;
      color:var(--vscode-input-foreground); background:var(--vscode-input-background); padding:4px 6px; min-width:0 }
    input[type=checkbox] {accent-color:var(--vscode-focusBorder)}
    select,button {width:100%}
    button { color:var(--vscode-button-secondaryForeground); background:var(--vscode-button-secondaryBackground); border-color:var(--vscode-button-border, transparent) }
    button:hover {background:var(--vscode-button-secondaryHoverBackground)}
    button.primary {color:var(--vscode-button-foreground); background:var(--vscode-button-background)}
    button.primary:hover {background:var(--vscode-button-hoverBackground)}
    :focus-visible { outline:1px solid var(--vscode-focusBorder); outline-offset:2px }
    :disabled {opacity:.55;cursor:default}
    #chooseModel {display:flex; align-items:center; justify-content:space-between; gap:8px; text-align:left; padding:6px 9px; margin-top:6px;}
    #activeModel,output {font-family:var(--vscode-editor-font-family,monospace);font-size:.95em}
    #statusText::before {content:""; display:inline-block; width:7px; height:7px; margin-right:6px; border-radius:50%;background:var(--vscode-descriptionForeground)}
    #statusText.idle::before {background:var(--vscode-testing-iconPassed,#65b779)}
    #statusText.loading::before {background:var(--vscode-progressBar-background)}
    #statusText.error::before {background:var(--vscode-errorForeground)}
    #statusError {color:var(--vscode-errorForeground)}
    .actions {display:flex;gap:6px; margin-top:9px; flex-wrap:wrap}
    .actions button {flex:1 1 78px}
    .field {display:grid;grid-template-columns:minmax(0,1fr) minmax(65px,38%);align-items:center;gap:6px;margin:8px 0}
    .check {margin-top:8px}
    p:empty, [hidden] {display:none!important}
    .stats {display:grid;grid-template-columns:1fr auto;gap:5px;margin:9px 0}
    output {text-align:right}
    #settings {margin-top:12px}
  </style>
</head>
<body>
  <section>
    <div class="row">
      <strong id="statusText" role="status"></strong>
      <label><input id="enable" type="checkbox">${tr("Enable completions")}</label>
    </div>
    <p id="statusError" role="alert"></p>
    <div class="actions">
      <button id="key" data-command="${COMMAND.setApiKey}"></button>
      <button id="test" data-command="${COMMAND.testApiKey}">${tr("Test connection")}</button>
    </div>
    <p id="keySource"></p>
  </section>
  <section>
    <div class="row"><strong>${tr("Model")}</strong><span class="caption" id="providerLabel"></span></div>
    <button id="chooseModel" data-command="${COMMAND.selectModel}"><span id="activeModel"></span><span>${tr("Change…")}</span></button>
    <p id="projectModel"></p>
    <label class="label" for="contextMode">${tr("Context mode")}</label>
    <select id="contextMode" data-setting="contextMode" aria-describedby="scope">
      <option value="fast">${tr("Fast")}</option><option value="balanced">${tr("Balanced")}</option>
      <option value="rich">${tr("Rich")}</option><option value="custom">${tr("Custom")}</option>
    </select>
    <p id="scope"></p>
  </section>
  <details id="behavior">
    <summary>${tr("Completion behavior")}</summary>
    <label class="label" for="completionLength">${tr("Completion length")}</label>
    <select id="completionLength" data-setting="completionLength">
      <option value="auto">${tr("Automatic")}</option>
      <option value="single">${tr("Single line")}</option>
      <option value="multi">${tr("Allow multiple lines")}</option>
    </select>
    ${behaviorChecks.map(([key, label]) => `<label class="check"><input type="checkbox" data-setting="${key}">${tr(label)}</label>`).join("")}
    <p>${tr("Resetting preferences keeps session metrics.")}</p>
    <button data-command="${COMMAND.resetProfiles}">${tr("Reset workspace preferences")}</button>
  </details>
  <details id="advanced">
    <summary>${tr("Advanced settings")}</summary>
    <p id="presetHint">${tr("Editing context limits switches to Custom.")}</p>
    ${numbers.map(([key, label, min, max]) => `<label class="field">${tr(label)}<input type="number" data-setting="${key}" min="${min}" max="${max}" step="${key === "temperature" ? "any" : 1}" required></label>`).join("")}
    ${checks.map(([key, label]) => `<label class="check"><input type="checkbox" data-setting="${key}">${tr(label)}</label>`).join("")}
    <p id="streamHint">${tr("Streaming requires one candidate. More candidates can increase API costs.")}</p>
    <p id="lockedHint">${tr("Some values are set by .dsfim.json. Edit that file to change them.")}</p>
  </details>
  <details id="diagnostics">
    <summary>${tr("Last completion")}</summary>
    <p id="empty">${tr("No completion has run in this session.")}</p>
    <div class="stats" id="metrics">
      <span>${tr("Total time")}</span><output id="elapsed"></output>
      <span>${tr("Prompt chars")}</span><output id="prompt"></output>
      <span>${tr("Suffix chars")}</span><output id="suffix"></output>
      <span>${tr("Extra context chars")}</span><output id="extras"></output>
    </div>
    <button id="context" data-command="${COMMAND.showContext}">${tr("Show Last Context")}</button>
  </details>
  <details id="session">
    <summary>${tr("Session metrics")}</summary>
    <div class="stats">
      <span>${tr("Confirmed / offered")}</span><output id="confirmed"></output>
      <span>${tr("Estimated partials")}</span><output id="partial"></output>
      <span>${tr("Accepted characters")}</span><output id="characters"></output>
      <span>${tr("Retained / inserted")}</span><output id="retainedShare"></output>
      <span>${tr("Removed within 5 s")}</span><output id="removed"></output>
    </div>
    <p>${tr("Automatic suggestions · P50 / P95")}</p>
    <div class="stats">
      <span>${tr("First available")}</span><output id="first"></output>
      <span>${tr("Final result")}</span><output id="final"></output>
      <span>${tr("Samples · first / final")}</span><output id="samples"></output>
    </div>
    <p>${tr("Network and reuse")}</p>
    <div class="stats">
      <span>${tr("Requests / edits")}</span><output id="requests"></output>
      <span>${tr("Requests per 100 edits")}</span><output id="per100"></output>
      <span>${tr("Reused / cached")}</span><output id="reuse"></output>
      <span>${tr("Input / output tokens")}</span><output id="tokens"></output>
      <span>${tr("Tokens per 1k retained chars")}</span><output id="efficiency"></output>
    </div>
    <p>${tr("Local only. Timing ends at delivery to VS Code. Missing usage reports can undercount tokens.")}</p>
    <button data-command="${COMMAND.copyMetrics}">${tr("Copy metrics as JSON")}</button>
    <button data-command="${COMMAND.resetMetrics}">${tr("Reset session metrics")}</button>
  </details>
  <button id="settings" data-command="${COMMAND.openSettings}">${tr("Open Settings")}</button>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const byId = id => document.getElementById(id);
    const text = ${json(text)};
    const fields = [...document.querySelectorAll("[data-setting]")];
    const previous = vscode.getState() || {};
    for (const details of document.querySelectorAll("details")) {
      details.open = Boolean(previous[details.id]);
      details.addEventListener("toggle", () => {
        previous[details.id] = details.open;
        vscode.setState(previous);
      });
    }
    function apply(state) {
      byId("statusText").className = state.status;
      byId("statusText").textContent = state.statusLabel;
      byId("statusError").textContent = state.error;
      byId("enable").checked = state.enabled;
      byId("key").textContent = state.hasKey ? text.update : text.key;
      byId("key").classList.toggle("primary", !state.hasKey);
      byId("keySource").textContent = state.envKey ? text.env : "";
      byId("test").hidden = !state.hasKey;
      byId("providerLabel").textContent = state.provider === "deepseek" ? "DeepSeek" : "OpenAI-compatible";
      byId("activeModel").textContent = state.model;
      byId("projectModel").textContent = state.projectModel ? text.project + " · " + state.projectModel : "";
      const tabs = state.includeOpenTabs && state.maxExtraFiles > 0;
      byId("scope").textContent = state.includeCodebase ? (tabs ? text.rich : text.files) : (tabs ? text.balanced : text.current);
      byId("presetHint").hidden = state.contextMode === "custom";
      byId("streamHint").hidden = state.maxCandidates === 1;
      byId("lockedHint").hidden = !fields.some(field => state.locked.includes(field.dataset.setting));
      for (const field of fields) {
        const id = field.dataset.setting;
        const incompatible = id === "streamingGhost" && state.maxCandidates > 1;
        field.disabled = incompatible || state.locked.includes(id);
        if (field.type === "checkbox") field.checked = !incompatible && state[id];
        else if (field.type !== "number" || field !== document.activeElement) field.value = String(state[id]);
      }
      byId("metrics").hidden = !state.context;
      byId("empty").hidden = Boolean(state.context);
      byId("context").disabled = !state.context;
      if (state.context) {
        byId("elapsed").textContent = state.latency + " ms" + (state.cacheHit ? " · " + text.cached : "");
        for (const key of ["prompt","suffix","extras"]) byId(key).textContent = state.context[key];
      }
      const fb = state.feedback;
      const m = state.metrics;
      const timing = sample => sample.count ? sample.p50 + " / " + sample.p95 + " ms" : "—";
      byId("confirmed").textContent = fb.accepted + " / " + fb.offered;
      byId("partial").textContent = fb.partialEstimated;
      byId("characters").textContent = m.characters;
      byId("retainedShare").textContent = m.retainedShare === null ? "—" : m.retainedShare + "%";
      byId("removed").textContent = m.reverted;
      byId("first").textContent = timing(m.first);
      byId("final").textContent = timing(m.final);
      byId("samples").textContent = m.first.count + " / " + m.final.count;
      byId("requests").textContent = m.requests + " / " + m.edits;
      byId("per100").textContent = m.requestsPer100 ?? "—";
      byId("reuse").textContent = m.reuses + " / " + m.hits;
      byId("tokens").textContent = m.usageReports ? m.promptTokens + " / " + m.outputTokens : "—";
      byId("efficiency").textContent = m.tokensPer1000 ?? "—";
    }
    for (const button of document.querySelectorAll("[data-command]")) {
      button.addEventListener("click", () => vscode.postMessage({type:"command", command:button.dataset.command}));
    }
    byId("enable").addEventListener("change", e => vscode.postMessage({type:"setEnable", value:e.target.checked}));
    for (const field of fields) {
      field.addEventListener("change", () => {
        if (field.disabled || !field.reportValidity()) return;
        const value = field.type === "checkbox" ? field.checked : field.type === "number" ? field.valueAsNumber : field.value;
        vscode.postMessage({type:"setSetting", key:field.dataset.setting, value});
      });
    }
    window.addEventListener("message", e => { if (e.data?.type === "update") apply(e.data.state); });
    apply(${json(state)});
  </script>
</body>
</html>`;
}
