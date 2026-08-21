import type { FimContextMode, FimModelAlias, FimProviderId } from "@ds-fim/core";
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { FeedbackStats, FeedbackTracker } from "./feedback.ts";
import { COMMAND } from "./ids.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { isEnabled, readFimConfig, readModelAlias, readProvider, updateEnable, updateModelAlias, updateSettings } from "./settings.ts";
import type { DsFimCompletionProvider } from "./provider.ts";
import { type FimStatusBar, type StatusKind } from "./statusBar.ts";

export const SIDEBAR_VIEW_ID = "dsFim.sidebar";

export type SidebarSnapshot = {
  enabled: boolean;
  model: FimModelAlias;
  provider: FimProviderId;
  hasKey: boolean;
  status: StatusKind;
  statusLabel: string;
  error: string;
  context: { prompt: number; suffix: number; extras: number; gap: boolean } | null;
  feedback: FeedbackStats;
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
    private readonly feedback?: FeedbackTracker,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      void this.onMessage(message);
    });
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.refresh();
      }
    });
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.view) {
      return;
    }
    const snapshot = await this.snapshot();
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
      enabled: isEnabled(),
      model: readModelAlias(),
      provider: readProvider(),
      hasKey: Boolean(await this.keys.get()),
      status: kind,
      statusLabel: statusLabel(kind),
      error: kind === "error" ? this.status.getLastError() : "",
      context: parts
        ? {
            prompt: parts.prompt.length,
            suffix: parts.suffix.length,
            extras: parts.extrasChars,
            gap: parts.gap,
          }
        : null,
      feedback: this.feedback?.getStats() ?? { shown: 0, accepted: 0, rejected: 0 },
      maxOutputTokens: config.maxOutputTokens,
      maxCandidates: config.maxCandidates,
      includeCodebase: config.includeCodebase,
      maxInputChars: config.maxInputChars,
      maxSuffixChars: config.maxSuffixChars,
      temperature: config.temperature,
      timeoutMs: config.timeoutMs,
      maxExtraFiles: config.maxExtraFiles,
      includeOpenTabs: config.includeOpenTabs,
      enableInMarkup: config.enableInMarkup,
      streamingGhost: config.streamingGhost,
      contextMode: config.contextMode,
    };
  }

  private async onMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== "object" || !("type" in message)) {
      return;
    }
    const body = message as { type: string; value?: boolean | number; alias?: FimModelAlias; command?: string; key?: string };
    if (body.type === "setEnable" && typeof body.value === "boolean") {
      await updateEnable(body.value);
      return;
    }
    if (body.type === "setModel" && (body.alias === "flash" || body.alias === "pro")) {
      await updateModelAlias(body.alias);
      return;
    }
    if (body.type === "setOutput" && typeof body.value === "number") {
      await updateSettings({ maxOutputTokens: body.value });
      return;
    }
    if (body.type === "setCandidates" && typeof body.value === "number") {
      await updateSettings({ maxCandidates: body.value });
      return;
    }
    if (body.type === "setIncludeCodebase" && typeof body.value === "boolean") {
      await updateSettings({ includeCodebase: body.value });
      return;
    }
    if (body.type === "setSetting" && typeof body.key === "string" && (typeof body.value === "number" || typeof body.value === "boolean")) {
      await updateSettings({ [body.key]: body.value });
      return;
    }
    if (body.type === "command" && typeof body.command === "string") {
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
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderSidebar(webview: vscode.Webview, nonce: string, state: SidebarSnapshot): string {
  const s = {
    enable: vscode.l10n.t("Enable completions"),
    model: vscode.l10n.t("Model"),
    output: vscode.l10n.t("Output tokens"),
    candidates: vscode.l10n.t("Candidates"),
    inputChars: vscode.l10n.t("Input chars"),
    suffixChars: vscode.l10n.t("Suffix chars"),
    temperature: vscode.l10n.t("Temperature"),
    timeout: vscode.l10n.t("Timeout (ms)"),
    extraFiles: vscode.l10n.t("Extra files"),
    includeOpenTabs: vscode.l10n.t("Include open tabs"),
    includeCodebase: vscode.l10n.t("Include codebase context"),
    enableInMarkup: vscode.l10n.t("Enable in markup"),
    streamingGhost: vscode.l10n.t("Streaming ghost (experimental)"),
    contextMode: vscode.l10n.t("Context mode"),
    settingsTitle: vscode.l10n.t("Settings"),
    flash: "Flash",
    pro: "Pro",
    keyMissing: vscode.l10n.t("API key is not set"),
    keyReady: vscode.l10n.t("API key is stored in the OS keychain"),
    setKey: vscode.l10n.t("Set API Key"),
    updateKey: vscode.l10n.t("Update API Key"),
    settings: vscode.l10n.t("Open Settings"),
    context: vscode.l10n.t("Show Last Context"),
    last: vscode.l10n.t("Last request"),
    none: vscode.l10n.t("No completion has run in this session."),
    hint: vscode.l10n.t("Tab ghost text only. Tune budgets in Settings — this panel does not duplicate them."),
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    :root {
      color-scheme: light dark;
    }
    body {
      margin: 0;
      padding: 12px;
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.45;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
    }
    .card {
      margin-bottom: 12px;
      padding: 10px 12px;
      border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
      border-radius: 6px;
      background: var(--vscode-sideBar-background);
    }
    .card-title {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
      margin-bottom: 8px;
    }
    .field {
      margin-bottom: 8px;
    }
    .field label {
      display: block;
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      margin-bottom: 3px;
    }
    .field input[type="number"],
    .field select {
      width: 100%;
      box-sizing: border-box;
      padding: 4px 6px;
      border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
      border-radius: 3px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font: inherit;
    }
    .range-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .range-row input[type="range"] {
      flex: 1;
    }
    .range-row span {
      min-width: 28px;
      text-align: right;
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }
    .checks {
      display: flex;
      flex-direction: column;
      gap: 5px;
      margin-top: 6px;
    }
    .checks label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      cursor: pointer;
    }
    .status {
      font-weight: 600;
    }
    .muted, .hint {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }
    .error {
      margin-top: 6px;
      color: var(--vscode-errorForeground);
      word-break: break-word;
    }
    label.row {
      display: flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
    }
    .seg {
      display: flex;
      gap: 6px;
      margin-top: 8px;
    }
    button {
      flex: 1;
      padding: 4px 10px;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: 2px;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      font: inherit;
      cursor: pointer;
    }
    button:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    button.primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    button.primary:hover {
      background: var(--vscode-button-hoverBackground);
    }
    button.active {
      outline: 1px solid var(--vscode-focusBorder);
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .stack button {
      flex: none;
      width: 100%;
      text-align: left;
    }
    ul.stats {
      margin: 8px 0 0;
      padding-left: 16px;
    }
  </style>
</head>
<body>
  <h1>DeepSeek FIM</h1>
  <section class="card">
    <div class="status" id="statusText">${escapeHtml(state.statusLabel)}</div>
    <div class="error" id="statusError">${state.error ? escapeHtml(state.error) : ""}</div>
    <p class="hint">${escapeHtml(s.hint)}</p>
  </section>
  <section class="card">
    <label class="row">
      <input id="enable" type="checkbox" ${state.enabled ? "checked" : ""} />
      ${escapeHtml(s.enable)}
    </label>
    <div class="muted" style="margin-top:10px">${escapeHtml(s.model)}</div>
    <div class="muted" id="providerLabel">${escapeHtml(state.provider === "openai-compatible" ? "OpenAI-compatible" : "DeepSeek")}</div>
    <div class="seg">
      <button id="flash" class="${state.model === "flash" ? "primary active" : ""}" type="button">${escapeHtml(s.flash)}</button>
      <button id="pro" class="${state.model === "pro" ? "primary active" : ""}" type="button">${escapeHtml(s.pro)}</button>
    </div>
  </section>
  <section class="card">
    <div class="card-title">${escapeHtml(s.settingsTitle)}</div>
    <div class="field">
      <label>${escapeHtml(s.contextMode)}</label>
      <select id="contextMode">
        <option value="fast">Fast</option>
        <option value="balanced">Balanced</option>
        <option value="rich">Rich</option>
        <option value="custom">Custom</option>
      </select>
    </div>
    <div class="field">
      <label>${escapeHtml(s.output)}</label>
      <select id="output">
        <option value="64">64</option>
        <option value="128">128</option>
        <option value="256">256</option>
        <option value="512">512</option>
      </select>
    </div>
    <div class="field">
      <label>${escapeHtml(s.candidates)}</label>
      <select id="candidates">
        <option value="1">1</option>
        <option value="2">2</option>
        <option value="3">3</option>
      </select>
    </div>
    <div class="field">
      <label>${escapeHtml(s.inputChars)}</label>
      <input id="maxInput" type="number" min="2000" max="200000" step="1000" value="${state.maxInputChars}" />
    </div>
    <div class="field">
      <label>${escapeHtml(s.suffixChars)}</label>
      <input id="maxSuffix" type="number" min="0" max="50000" step="500" value="${state.maxSuffixChars}" />
    </div>
    <div class="field">
      <label>${escapeHtml(s.temperature)}</label>
      <div class="range-row">
        <input id="temperature" type="range" min="0" max="2" step="0.1" value="${state.temperature}" />
        <span id="tempValue">${state.temperature}</span>
      </div>
    </div>
    <div class="field">
      <label>${escapeHtml(s.timeout)}</label>
      <select id="timeout">
        <option value="3000">3000</option>
        <option value="8000">8000</option>
        <option value="15000">15000</option>
        <option value="30000">30000</option>
      </select>
    </div>
    <div class="field">
      <label>${escapeHtml(s.extraFiles)}</label>
      <select id="extraFiles">
        <option value="0">0</option>
        <option value="1">1</option>
        <option value="2">2</option>
        <option value="3">3</option>
        <option value="5">5</option>
      </select>
    </div>
    <div class="checks">
      <label><input id="openTabs" type="checkbox" ${state.includeOpenTabs ? "checked" : ""} /> ${escapeHtml(s.includeOpenTabs)}</label>
      <label><input id="codebase" type="checkbox" ${state.includeCodebase ? "checked" : ""} /> ${escapeHtml(s.includeCodebase)}</label>
      <label><input id="markup" type="checkbox" ${state.enableInMarkup ? "checked" : ""} /> ${escapeHtml(s.enableInMarkup)}</label>
      <label><input id="streaming" type="checkbox" ${state.streamingGhost ? "checked" : ""} /> ${escapeHtml(s.streamingGhost)}</label>
    </div>
  </section>
  <section class="card">
    <div id="keyStatus">${escapeHtml(state.hasKey ? s.keyReady : s.keyMissing)}</div>
    <div class="stack" style="margin-top:8px">
      <button id="key" class="primary" type="button">${escapeHtml(state.hasKey ? s.updateKey : s.setKey)}</button>
      <button id="settings" type="button">${escapeHtml(s.settings)}</button>
      <button id="context" type="button">${escapeHtml(s.context)}</button>
    </div>
  </section>
  <section class="card">
    <div class="status">${escapeHtml(s.last)}</div>
    <div id="statsBlock">
      ${
        state.context
          ? `<ul class="stats">
              <li>prompt ${state.context.prompt}</li>
              <li>suffix ${state.context.suffix}</li>
              <li>extras ${state.context.extras}</li>
              <li>gap ${state.context.gap ? "yes" : "no"}</li>
            </ul>`
          : `<p class="muted" id="statsNone">${escapeHtml(s.none)}</p>`
      }
    </div>
    <div class="muted" id="feedbackStats" style="margin-top:6px">
      shown ${state.feedback.shown} · accepted ${state.feedback.accepted} · rejected ${state.feedback.rejected} · rate ${(() => { const t = state.feedback.accepted + state.feedback.rejected; return t > 0 ? Math.round((state.feedback.accepted / t) * 100) : 0; })()}%
    </div>
  </section>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const s = {
      keyMissing: ${JSON.stringify(s.keyMissing)},
      keyReady: ${JSON.stringify(s.keyReady)},
      setKey: ${JSON.stringify(s.setKey)},
      updateKey: ${JSON.stringify(s.updateKey)},
      none: ${JSON.stringify(s.none)},
    };
    function apply(state) {
      document.getElementById("statusText").textContent = state.statusLabel;
      document.getElementById("statusError").textContent = state.error || "";
      document.getElementById("enable").checked = state.enabled;
      document.getElementById("flash").className = state.model === "flash" ? "primary active" : "";
      document.getElementById("pro").className = state.model === "pro" ? "primary active" : "";
      document.getElementById("keyStatus").textContent = state.hasKey ? s.keyReady : s.keyMissing;
      document.getElementById("key").textContent = state.hasKey ? s.updateKey : s.setKey;
      document.getElementById("providerLabel").textContent = state.provider === "openai-compatible" ? "OpenAI-compatible" : "DeepSeek";
      const fbTotal = state.feedback.accepted + state.feedback.rejected;
      const fbRate = fbTotal > 0 ? Math.round((state.feedback.accepted / fbTotal) * 100) : 0;
      document.getElementById("feedbackStats").textContent = "shown " + state.feedback.shown + " · accepted " + state.feedback.accepted + " · rejected " + state.feedback.rejected + " · rate " + fbRate + "%";
      document.getElementById("contextMode").value = state.contextMode;
      document.getElementById("output").value = String(state.maxOutputTokens);
      document.getElementById("candidates").value = String(state.maxCandidates);
      document.getElementById("maxInput").value = String(state.maxInputChars);
      document.getElementById("maxSuffix").value = String(state.maxSuffixChars);
      document.getElementById("temperature").value = String(state.temperature);
      document.getElementById("tempValue").textContent = String(state.temperature);
      document.getElementById("timeout").value = String(state.timeoutMs);
      document.getElementById("extraFiles").value = String(state.maxExtraFiles);
      document.getElementById("openTabs").checked = state.includeOpenTabs;
      document.getElementById("codebase").checked = state.includeCodebase;
      document.getElementById("markup").checked = state.enableInMarkup;
      document.getElementById("streaming").checked = state.streamingGhost;
      const block = document.getElementById("statsBlock");
      if (state.context) {
        block.innerHTML = '<ul class="stats">' +
          '<li>prompt ' + state.context.prompt + '</li>' +
          '<li>suffix ' + state.context.suffix + '</li>' +
          '<li>extras ' + state.context.extras + '</li>' +
          '<li>gap ' + (state.context.gap ? "yes" : "no") + '</li>' +
          '</ul>';
      } else {
        block.innerHTML = '<p class="muted">' + s.none + '</p>';
      }
    }
    window.addEventListener("message", (event) => {
      if (event.data && event.data.type === "update") {
        apply(event.data.state);
      }
    });
    document.getElementById("enable").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setEnable", value: event.target.checked });
    });
    document.getElementById("flash").addEventListener("click", () => {
      vscode.postMessage({ type: "setModel", alias: "flash" });
    });
    document.getElementById("pro").addEventListener("click", () => {
      vscode.postMessage({ type: "setModel", alias: "pro" });
    });
    document.getElementById("contextMode").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "contextMode", value: event.target.value });
    });
    document.getElementById("output").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setOutput", value: Number(event.target.value) });
    });
    document.getElementById("candidates").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setCandidates", value: Number(event.target.value) });
    });
    document.getElementById("codebase").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setIncludeCodebase", value: event.target.checked });
    });
    document.getElementById("maxInput").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "maxInputChars", value: Number(event.target.value) });
    });
    document.getElementById("maxSuffix").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "maxSuffixChars", value: Number(event.target.value) });
    });
    document.getElementById("temperature").addEventListener("input", (event) => {
      document.getElementById("tempValue").textContent = event.target.value;
      vscode.postMessage({ type: "setSetting", key: "temperature", value: Number(event.target.value) });
    });
    document.getElementById("timeout").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "timeoutMs", value: Number(event.target.value) });
    });
    document.getElementById("extraFiles").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "maxExtraFiles", value: Number(event.target.value) });
    });
    document.getElementById("openTabs").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "includeOpenTabs", value: event.target.checked });
    });
    document.getElementById("markup").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "enableInMarkup", value: event.target.checked });
    });
    document.getElementById("streaming").addEventListener("change", (event) => {
      vscode.postMessage({ type: "setSetting", key: "streamingGhost", value: event.target.checked });
    });
    document.getElementById("key").addEventListener("click", () => {
      vscode.postMessage({ type: "command", command: "${COMMAND.setApiKey}" });
    });
    document.getElementById("settings").addEventListener("click", () => {
      vscode.postMessage({ type: "command", command: "${COMMAND.openSettings}" });
    });
    document.getElementById("context").addEventListener("click", () => {
      vscode.postMessage({ type: "command", command: "${COMMAND.showContext}" });
    });
    apply(${JSON.stringify(state)});
  </script>
</body>
</html>`;
}
