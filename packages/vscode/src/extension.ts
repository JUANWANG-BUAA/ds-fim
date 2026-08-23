import { FimEngine } from "@ds-fim/core";
import { CodebaseContext } from "./codebase-context.ts";
import { DynamicFimClient } from "./dynamic-client.ts";
import { FeedbackTracker } from "./feedback.ts";
import * as vscode from "vscode";
import { registerCommands } from "./commands.ts";
import { DsFimCompletionProvider } from "./provider.ts";
import { ApiKeyStore } from "./secrets.ts";
import { isAutoRetriggerEnabled, readFimConfig } from "./settings.ts";
import { DsFimSidebarProvider, SIDEBAR_VIEW_ID } from "./sidebar.ts";
import { FimStatusBar, syncStatus } from "./statusBar.ts";
import { TabLru } from "./tab-lru.ts";
import { UiHub } from "./ui-hub.ts";
import { NextEditCodeActionProvider } from "./next-edit.ts";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel("DeepSeek FIM");
  const hub = new UiHub();
  const status = new FimStatusBar();
  const keys = new ApiKeyStore(context.secrets);
  const tabs = new TabLru();
  const engine = new FimEngine(new DynamicFimClient(readFimConfig));
  const codebase = new CodebaseContext();
  const codebaseWatcher = vscode.workspace.createFileSystemWatcher(
    "**/*.{ts,tsx,js,jsx,mjs,cjs,py,go,rs,java,kt,cs,cpp,c,h,hpp,vue,svelte,php,rb,swift}",
  );
  const invalidateCodebase = (): void => codebase.invalidate();
  codebaseWatcher.onDidChange(invalidateCodebase);
  codebaseWatcher.onDidCreate(invalidateCodebase);
  codebaseWatcher.onDidDelete(invalidateCodebase);
  const feedback = new FeedbackTracker(context.globalState);
  const provider = new DsFimCompletionProvider(engine, keys, status, tabs, output, hub, codebase, feedback);
  const nextEditProvider = new NextEditCodeActionProvider();
  const sidebar = new DsFimSidebarProvider(keys, status, provider, feedback);

  if (vscode.window.activeTextEditor) {
    tabs.touch(vscode.window.activeTextEditor.document.uri.toString());
    codebase.touch(vscode.window.activeTextEditor.document.uri);
  }

  await syncStatus(status, Boolean(await keys.get()));
  registerCommands(context, keys, status, provider, output, hub, feedback);
  let autoRetriggerTimer: NodeJS.Timeout | undefined;
  hub.onDidChange(() => {
    void sidebar.refresh();
  });

  context.subscriptions.push(
    output,
    status,
    hub,
    codebaseWatcher,
    feedback,
    vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_ID, sidebar, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        tabs.touch(editor.document.uri.toString());
        codebase.touch(editor.document.uri);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      codebase.touch(event.document.uri);
      if (event.document.uri.toString() !== vscode.window.activeTextEditor?.document.uri.toString()) {
        return;
      }
      let inserted = "";
      for (const change of event.contentChanges) {
        inserted += change.text;
      }
      if (!inserted || inserted.trim().length === 0 || !isAutoRetriggerEnabled()) {
        return;
      }
      // If this looks like accepting the last suggestion, do not force re-trigger.
      const normalized = inserted.replace(/\r?\n$/, "").trimEnd();
      if (provider.lastCompletionTexts.some((text) => text.length > 0 && normalized === text.trimEnd())) {
        return;
      }
      // Avoid double-triggering when the provider was just called by VS Code.
      if (Date.now() - provider.lastProviderCallAt < 500) {
        return;
      }
      if (autoRetriggerTimer) {
        clearTimeout(autoRetriggerTimer);
      }
      autoRetriggerTimer = setTimeout(() => {
        void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
      }, 320);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!event.affectsConfiguration("dsFim")) {
        return;
      }
      await syncStatus(status, Boolean(await keys.get()));
      hub.ping();
    }),
    vscode.languages.registerInlineCompletionItemProvider({ pattern: "**" }, provider),
    vscode.languages.registerCodeActionsProvider(
      { scheme: "file" },
      nextEditProvider,
      NextEditCodeActionProvider.metadata,
    ),
  );
}

export function deactivate(): void {
  // VS Code disposes subscriptions from activate.
}
