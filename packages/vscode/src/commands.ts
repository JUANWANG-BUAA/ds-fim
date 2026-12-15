import { createFimClient } from "@ds-fim/core";
import * as vscode from "vscode";
import type { NextPrediction } from "./next-prediction.ts";
import { CONFIRM_COMPLETION, type FeedbackTracker } from "./feedback.ts";
import { COMMAND, EXTENSION_ID } from "./ids.ts";
import { redactSecrets } from "./redact.ts";
import { selectModel } from "./model-picker.ts";
import { showStatusMenu } from "./menu.ts";
import type { DsFimCompletionProvider } from "./provider.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { isEnabled, readFimConfig, updateEnable, updateSettings } from "./settings.ts";
import { SIDEBAR_VIEW_ID } from "./sidebar.ts";
import { syncStatus, type FimStatusBar } from "./statusBar.ts";
import type { UiHub } from "./ui-hub.ts";

export function registerCommands(
  context: vscode.ExtensionContext,
  keys: ApiKeyStore,
  status: FimStatusBar,
  provider: DsFimCompletionProvider,
  output: vscode.OutputChannel,
  hub: UiHub,
  feedback: FeedbackTracker,
  prediction: NextPrediction,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND.showMenu, () => showStatusMenu(keys, status)),
    vscode.commands.registerCommand(COMMAND.openSettings, async () => {
      await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${EXTENSION_ID}`);
    }),
    vscode.commands.registerCommand(COMMAND.openSidebar, async () => {
      await vscode.commands.executeCommand(`${SIDEBAR_VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand(COMMAND.selectModel, async (id?: string) => {
      const before = readFimConfig().model;
      await selectModel(keys, id);
      if (before !== readFimConfig().model) {
        provider.reset();
        await syncStatus(status, Boolean(await keys.get()));
        hub.ping();
      }
    }),
    vscode.commands.registerCommand(COMMAND.setApiKey, async () => {
      const value = await vscode.window.showInputBox({
        title: vscode.l10n.t("DeepSeek API Key"),
        prompt: vscode.l10n.t("Stored in the OS keychain via SecretStorage. Never written to settings.json."),
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-… or provider key",
        validateInput: (text) => (text.trim().length === 0 ? vscode.l10n.t("API key cannot be empty") : undefined),
      });
      if (!value) {
        return;
      }
      try {
        await keys.set(value);
        await syncStatus(status, true);
        hub.ping();
        void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key saved."));
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }),
    vscode.commands.registerCommand(COMMAND.clearApiKey, async () => {
      await keys.clear();
      await syncStatus(status, Boolean(await keys.get()));
      hub.ping();
      void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key cleared."));
    }),
    vscode.commands.registerCommand(COMMAND.toggle, async () => {
      await updateEnable(!isEnabled());
      await syncStatus(status, Boolean(await keys.get()));
    }),
    vscode.commands.registerCommand(COMMAND.showContext, () => {
      const parts = provider.lastParts;
      output.show(true);
      if (!parts) {
        output.appendLine(vscode.l10n.t("No completion has run in this session."));
        return;
      }
      output.appendLine("--- last assembled context ---");
      output.appendLine(
        `extras=${parts.extrasChars} header=${parts.headerChars} near=${parts.nearChars} suffix=${parts.suffixChars} gap=${parts.gap}`,
      );
      output.appendLine(`prompt chars=${parts.prompt.length}`);
      output.appendLine(parts.prompt.slice(0, 4000));
      if (parts.prompt.length > 4000) {
        output.appendLine("…");
      }
    }),
    vscode.commands.registerCommand(COMMAND.triggerCompletion, () => {
      void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
    }),
    vscode.commands.registerCommand(COMMAND.cycleCandidate, () => {
      void vscode.commands.executeCommand("editor.action.inlineSuggest.next");
    }),
    vscode.commands.registerCommand(COMMAND.testApiKey, async () => {
      const apiKey = await keys.get();
      if (!apiKey) {
        void vscode.window.showErrorMessage(vscode.l10n.t("Set an API key first."));
        return;
      }
      const config = readFimConfig();
      const client = createFimClient(config);
      try {
        await client.complete({
          apiBase: config.apiBase,
          apiKey,
          model: config.model,
          extraHeaders: config.extraHeaders,
          prompt: "// ping\n",
          suffix: "",
          maxTokens: 1,
          temperature: 0,
          stop: [],
          timeoutMs: 5000,
          signal: new AbortController().signal,
        });
        void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key works."));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(
          vscode.l10n.t("DeepSeek FIM: API key check failed — {0}", redactSecrets(message)),
        );
      }
    }),
    vscode.commands.registerCommand(COMMAND.suggestConfig, async () => {
      const presets = [
        {
          label: vscode.l10n.t("$(zap) Fast & Cheap"),
          description: vscode.l10n.t("Smaller output, tighter context"),
          settings: { contextMode: "fast", maxOutputTokens: 64, temperature: 0.1, maxCandidates: 1 },
        },
        {
          label: vscode.l10n.t("$(balance) Balanced"),
          description: vscode.l10n.t("Current defaults"),
          settings: { contextMode: "balanced", maxOutputTokens: 128, temperature: 0.2, maxCandidates: 1 },
        },
        {
          label: vscode.l10n.t("$(rocket) Quality"),
          description: vscode.l10n.t("More output, more context"),
          settings: { contextMode: "rich", maxOutputTokens: 256, temperature: 0.3, maxCandidates: 2 },
        },
        {
          label: vscode.l10n.t("$(database) Codebase Aware"),
          description: vscode.l10n.t("Include workspace-related files"),
          settings: { contextMode: "rich", maxOutputTokens: 128, temperature: 0.2, maxCandidates: 1 },
        },
      ];
      const picked = await vscode.window.showQuickPick(presets, {
        title: vscode.l10n.t("DeepSeek FIM config preset"),
        placeHolder: vscode.l10n.t("Choose a preset"),
      });
      if (!picked) {
        return;
      }
      await updateSettings(picked.settings);
      hub.ping();
      void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: preset applied."));
    }),
    vscode.commands.registerCommand(CONFIRM_COMPLETION, (id: unknown) => feedback.confirm(id)),
    vscode.commands.registerCommand(COMMAND.copyMetrics, async () => {
      const report = { feedback: feedback.getStats(), metrics: feedback.metrics.snapshot() };
      await vscode.env.clipboard.writeText(JSON.stringify(report, null, 2));
      void vscode.window.showInformationMessage(vscode.l10n.t("Session metrics copied."));
    }),
    vscode.commands.registerCommand(COMMAND.resetMetrics, () => {
      provider.changeEditor();
      feedback.resetSession();
    }),
    vscode.commands.registerCommand(COMMAND.showFeedback, () => {
      const stats = feedback.getStats();
      const metrics = feedback.metrics.snapshot();
      void vscode.window.showInformationMessage(
        vscode.l10n.t(
          "Session: {0} offers, {1} confirmed, {2} characters, {3} quick removals, {4} HTTP attempts.",
          stats.offered,
          stats.accepted,
          metrics.characters,
          metrics.reverted,
          metrics.requests,
        ),
      );
      return { feedback: stats, metrics };
    }),
    vscode.commands.registerCommand(COMMAND.suggestNextEdit, () => prediction.suggest()),
    vscode.commands.registerCommand(COMMAND.resetProfiles, async () => {
      await feedback.resetProfiles();
      void vscode.window.showInformationMessage(vscode.l10n.t("Workspace completion preferences reset."));
    }),
    vscode.commands.registerCommand(COMMAND.suggestTestFile, () =>
      vscode.commands.executeCommand("editor.action.sourceAction"),
    ),
  );
}
