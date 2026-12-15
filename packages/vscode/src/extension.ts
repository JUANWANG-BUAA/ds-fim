import { FimEngine } from "@ds-fim/core";
import { CODE_GLOB, CodebaseContext } from "./codebase-context.ts";
import { DynamicFimClient } from "./dynamic-client.ts";
import { FeedbackTracker } from "./feedback.ts";
import * as vscode from "vscode";
import { registerCommands } from "./commands.ts";
import { DsFimCompletionProvider } from "./provider.ts";
import { ApiKeyStore } from "./secrets.ts";
import { initModelState, invalidateConfig, isAutoRetriggerEnabled, isEnabled, readFimConfig } from "./settings.ts";
import { DsFimSidebarProvider, SIDEBAR_VIEW_ID } from "./sidebar.ts";
import { FimStatusBar, syncStatus } from "./statusBar.ts";
import { TabLru } from "./tab-lru.ts";
import { UiHub } from "./ui-hub.ts";
import { NextEditCodeActionProvider } from "./next-edit.ts";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  initModelState(context.workspaceState);
  const output = vscode.window.createOutputChannel("DeepSeek FIM");
  const hub = new UiHub();
  const status = new FimStatusBar();
  const keys = new ApiKeyStore(context.secrets);
  const tabs = new TabLru();
  const engine = new FimEngine(new DynamicFimClient());
  const codebase = new CodebaseContext();
  let codebaseWatcher: vscode.FileSystemWatcher | undefined;
  function watchCodebase(): void {
    const enabled = vscode.workspace.isTrusted && isEnabled() && readFimConfig().includeCodebase;
    if (!enabled) {
      codebaseWatcher?.dispose();
      codebaseWatcher = undefined;
      codebase.invalidate();
    } else if (!codebaseWatcher) {
      codebaseWatcher = vscode.workspace.createFileSystemWatcher(CODE_GLOB);
      codebaseWatcher.onDidChange((uri) => codebase.invalidate(uri));
      codebaseWatcher.onDidCreate(() => codebase.invalidate());
      codebaseWatcher.onDidDelete(() => codebase.invalidate());
    }
  }
  watchCodebase();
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
  const stopTimer = () => {
    clearTimeout(autoRetriggerTimer);
    autoRetriggerTimer = undefined;
  };
  function refreshConfig(): void {
    stopTimer();
    invalidateConfig();
    provider.reset();
    watchCodebase();
    void keys
      .get()
      .then((key) => syncStatus(status, Boolean(key)))
      .then(() => hub.ping());
  }
  const projectWatcher = vscode.workspace.createFileSystemWatcher("**/.dsfim.json");
  context.subscriptions.push(
    {
      dispose: () => {
        stopTimer();
        provider.cancel();
        codebaseWatcher?.dispose();
      },
    },
    projectWatcher,
    projectWatcher.onDidChange(refreshConfig),
    projectWatcher.onDidCreate(refreshConfig),
    projectWatcher.onDidDelete(refreshConfig),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      codebase.invalidate();
      refreshConfig();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(refreshConfig),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("dsFim")) refreshConfig();
    }),
    context.secrets.onDidChange((event) => {
      if (event.key === "dsFim.apiKey") {
        keys.invalidate();
        refreshConfig();
      }
    }),
    hub.onDidChange(() => {
      void sidebar.refresh();
    }),
    output,
    status,
    hub,
    feedback,
    vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_ID, sidebar, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      stopTimer();
      provider.cancel();
      void keys
        .get()
        .then((key) => syncStatus(status, Boolean(key)))
        .then(() => hub.ping());
      if (editor) {
        tabs.touch(editor.document.uri.toString());
        codebase.touch(editor.document.uri);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document !== vscode.window.activeTextEditor?.document || !event.contentChanges.length) return;
      stopTimer();
      provider.cancel();
      if (!isEnabled() || !vscode.workspace.isTrusted || !isAutoRetriggerEnabled()) return;
      if (codebaseWatcher) codebase.touch(event.document.uri);
      if (event.contentChanges.length > 1 || event.contentChanges[0]!.text.length > 4096) return;
      const inserted = event.contentChanges[0]!.text;
      if (!inserted || inserted.trim().length === 0) {
        return;
      }
      // If this looks like accepting the last suggestion, do not force re-trigger.
      const normalized = inserted.replace(/\r?\n$/, "").trimEnd();
      if (provider.lastCompletionTexts.some((text) => text.length > 0 && normalized === text.trimEnd())) {
        return;
      }
      // The editor may schedule the real provider after the change event.
      const lastCall = provider.callCount;
      const version = event.document.version;
      autoRetriggerTimer = setTimeout(() => {
        autoRetriggerTimer = undefined;
        if (
          provider.callCount !== lastCall ||
          event.document !== vscode.window.activeTextEditor?.document ||
          event.document.version !== version
        )
          return;
        void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
      }, 320);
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
