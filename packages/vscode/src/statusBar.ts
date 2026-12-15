import * as vscode from "vscode";
import { isSensitivePath } from "./redact.ts";
import { COMMAND } from "./ids.ts";
import { isEnabled, readFimConfig } from "./settings.ts";

export function pauseReason(doc = vscode.window.activeTextEditor?.document): string | undefined {
  if (!vscode.workspace.isTrusted) return vscode.l10n.t("Paused in an untrusted workspace");
  if (doc && (isSensitivePath(doc.fileName) || doc.languageId === "dotenv")) {
    return vscode.l10n.t("Paused for this sensitive file");
  }
  return undefined;
}

export type StatusKind = "paused" | "disabled" | "nokey" | "idle" | "loading" | "error";

export class FimStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private kind: StatusKind = "idle";
  private lastError = "";
  private metricsText = "";

  constructor() {
    this.item = vscode.window.createStatusBarItem("dsFim.status", vscode.StatusBarAlignment.Right, 100);
    this.item.name = "DeepSeek FIM";
    this.item.command = COMMAND.showMenu;
    this.render();
    this.item.show();
  }

  getKind(): StatusKind {
    return this.kind;
  }

  getLastError(): string {
    return this.lastError;
  }

  set(kind: StatusKind, error = ""): void {
    this.kind = kind;
    this.lastError = error;
    this.render();
  }

  setMetrics(text: string): void {
    this.metricsText = text;
  }

  dispose(): void {
    this.item.dispose();
  }

  private render(): void {
    const { model, provider: id } = readFimConfig();
    const provider = id === "openai-compatible" ? "OpenAI-compatible" : "DeepSeek";
    this.item.command = COMMAND.showMenu;
    this.item.accessibilityInformation = {
      label: vscode.l10n.t("DeepSeek FIM, {0}", model),
    };

    switch (this.kind) {
      case "paused":
        this.item.text = "$(shield) DS FIM";
        this.item.backgroundColor = undefined;
        this.item.tooltip = tooltip(this.lastError, model, provider);
        break;
      case "disabled":
        this.item.text = "$(circle-slash) DS FIM";
        this.item.backgroundColor = undefined;
        this.item.tooltip = tooltip(vscode.l10n.t("Completions are disabled"), model, provider, this.metricsText);
        break;
      case "nokey":
        this.item.text = "$(key) DS FIM";
        this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
        this.item.tooltip = tooltip(vscode.l10n.t("Set an API key to start"), model, provider, this.metricsText);
        break;
      case "loading":
        this.item.text = "$(loading~spin) DS FIM";
        this.item.backgroundColor = undefined;
        this.item.tooltip = tooltip(vscode.l10n.t("Requesting completion…"), model, provider, this.metricsText);
        break;
      case "error":
        this.item.text = "$(warning) DS FIM";
        this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
        this.item.tooltip = tooltip(
          this.lastError || vscode.l10n.t("Last request failed"),
          model,
          provider,
          this.metricsText,
        );
        break;
      default:
        this.item.text = "$(sparkle) DS FIM";
        this.item.backgroundColor = undefined;
        this.item.tooltip = tooltip(vscode.l10n.t("Completions enabled"), model, provider, this.metricsText);
    }
  }
}

function tooltip(status: string, model: string, provider: string, metrics = ""): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: [COMMAND.openSettings, COMMAND.setApiKey, COMMAND.selectModel] };
  md.supportThemeIcons = true;
  md.appendMarkdown("**DeepSeek FIM** · ");
  md.appendText(`${model} · ${provider}\n\n${status}\n\n`);
  if (metrics) {
    md.appendText(`\n${metrics}\n`);
  }
  md.appendMarkdown(
    `[${vscode.l10n.t("Select model…")}](command:${COMMAND.selectModel}) · [$(gear) ${vscode.l10n.t("Settings")}](command:${COMMAND.openSettings}) · [$(key) ${vscode.l10n.t("API Key")}](command:${COMMAND.setApiKey})`,
  );
  return md;
}

export async function syncStatus(status: FimStatusBar, hasKey: boolean): Promise<void> {
  if (status.getKind() === "loading") {
    return;
  }
  if (!isEnabled()) {
    status.set("disabled");
    return;
  }
  const reason = pauseReason();
  if (reason) status.set("paused", reason);
  else status.set(hasKey ? "idle" : "nokey");
}
