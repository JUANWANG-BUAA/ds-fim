// Exercise the built extension with a minimal VS Code host and a loopback-only FIM server.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");
const { Script } = require("node:vm");
const { once } = require("node:events");

const root = path.resolve(process.argv[2] ?? "packages/vscode");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const noop = () => {};
const disposable = { dispose: noop };
const event = () => disposable;

async function main() {
  const requests = [];
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer sk-synthetic") return res.writeHead(403).end();
    if (req.url === "/models") return res.end(JSON.stringify({ data: [{ id: "remote-model" }] }));
    if (req.url !== "/beta/completions") return res.writeHead(404).end();
    let payload = "";
    for await (const chunk of req) payload += chunk;
    requests.push(JSON.parse(payload));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const prompt = requests.at(-1).prompt;
    const text = prompt.endsWith("= 42") ? ";" : prompt.endsWith("= 4") ? "2;" : "42;";
    res.end("data: " + JSON.stringify({ choices: [{ text, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const subscriptions = [];
  try {
    const base = "http://127.0.0.1:" + server.address().port + "/beta";
    const values = { apiBase: base, contextMode: "fast" };
    const commands = new Map();
    let provider, sidebar;
    const choices = ["list", "remote-model"];
    let src = "const answer = ";
    const changes = [];
    let copied, lastItem;
    const doc = {
      uri: { fsPath: "/app/main.ts", scheme: "file", toString: () => "/app/main.ts" },
      fileName: "/app/main.ts",
      version: 1,
      languageId: "typescript",
      offsetAt: (n) => n,
      positionAt: (n) => n,
      getText: (range) => src.slice(range.start, range.end),
    };
    const fake = {
      env: {
        clipboard: {
          writeText: async (text) => {
            copied = text;
          },
        },
      },
      TextDocumentChangeReason: { Undo: 1, Redo: 2 },
      EventEmitter: class {
        event = event;
        fire = noop;
        dispose = noop;
      },
      Range: class {
        constructor(start, end) {
          this.start = start;
          this.end = end;
        }
      },
      InlineCompletionItem: class {
        constructor(text, range, command) {
          this.command = command;
          this.insertText = text;
        }
      },
      MarkdownString: class {
        appendText = noop;
        appendMarkdown = noop;
      },
      InlineCompletionTriggerKind: { Automatic: 1, Invoke: 0 },
      CodeActionKind: {},
      StatusBarAlignment: {},
      ConfigurationTarget: { Global: 1 },
      l10n: { t: (s) => s },
      workspace: {
        isTrusted: true,
        textDocuments: [doc],
        getWorkspaceFolder: () => ({ uri: { fsPath: "/app" } }),
        getConfiguration: () => ({
          get: (k, d) => values[k] ?? d,
          inspect: (k) => ({ globalValue: values[k] }),
          update: async (k, v) => {
            values[k] = v;
          },
        }),
        onDidChangeWorkspaceFolders: event,
        onDidGrantWorkspaceTrust: event,
        onDidChangeConfiguration: event,
        onDidChangeTextDocument: (listener) => {
          changes.push(listener);
          return disposable;
        },
        createFileSystemWatcher: () => ({ onDidChange: event, onDidCreate: event, onDidDelete: event, ...disposable }),
      },
      commands: {
        registerCommand: (k, fn) => {
          commands.set(k, fn);
          return disposable;
        },
        executeCommand: (k, ...args) => commands.get(k)?.(...args),
      },
      languages: {
        registerInlineCompletionItemProvider: (_, p) => {
          provider = p;
          return disposable;
        },
        registerCodeActionsProvider: event,
      },
      window: {
        showInformationMessage: noop,
        createOutputChannel: () => ({ appendLine: console.log, ...disposable }),
        createStatusBarItem: () => ({ show: noop, ...disposable }),
        activeTextEditor: { document: doc, selections: [{}], selection: { isEmpty: true, active: src.length } },
        onDidChangeActiveTextEditor: event,
        onDidChangeTextEditorSelection: event,
        registerWebviewViewProvider: (_, s) => {
          sidebar = s;
          return disposable;
        },
        showQuickPick: async (items) => {
          const id = choices.shift();
          assert.ok(id, "Unexpected picker");
          return items.find((x) => x.id === id || x.action === id);
        },
      },
    };
    const ext = { exports: {} };
    const bundle = readFileSync(path.join(root, manifest.main), "utf8");
    new Function("module", "exports", "require", bundle)(ext, ext.exports, (id) =>
      id === "vscode" ? fake : require(id),
    );
    const state = { get: noop, update: async () => {} };
    await ext.exports.activate({
      subscriptions,
      globalState: state,
      workspaceState: state,
      secrets: { get: async () => "sk-synthetic", onDidChange: event },
    });
    const view = {
      visible: true,
      webview: { onDidReceiveMessage: event, postMessage: async () => true },
      onDidChangeVisibility: event,
      onDidDispose: event,
    };
    sidebar.resolveWebviewView(view);
    await new Promise((r) => setImmediate(r));
    assert.match(view.webview.html, /id="chooseModel"/);
    const script = view.webview.html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
    new Script(script);
    assert.ok(!view.webview.html.includes("sk-synthetic"));
    for (const [, command] of view.webview.html.matchAll(/data-command="([^"]+)"/g)) {
      assert.ok(commands.has(command), "unregistered sidebar command " + command);
    }
    for (const [, key] of view.webview.html.matchAll(/data-setting="([^"]+)"/g)) {
      assert.ok(
        manifest.contributes.configuration.some((group) => "dsFim." + key in group.properties),
        "unknown setting " + key,
      );
    }
    for (const match of script.matchAll(/byId\("([^"]+)"\)/g)) {
      assert.ok(view.webview.html.includes('id="' + match[1] + '"'), "missing webview control " + match[1]);
    }
    for (const [arg, expected] of [
      ["flash", "deepseek-flash"],
      ["pro", "deepseek-v4-pro"],
      ["org/custom:v2", "org/custom:v2"],
      [undefined, "remote-model"],
    ]) {
      await commands.get("dsFim.selectModel")(arg);
      const result = await provider.provideInlineCompletionItems(
        doc,
        src.length,
        { triggerKind: 0 },
        { onCancellationRequested: event },
      );
      assert.equal(result?.[0]?.insertText, "42;");
      assert.equal(requests.at(-1).model, expected);
      assert.ok(requests.at(-1).prompt.endsWith(src));
    }
    assert.equal(requests.length, 4);
    for (const char of "42") {
      const rangeOffset = src.length;
      src += char;
      doc.version++;
      fake.window.activeTextEditor.selection.active = src.length;
      for (const listener of changes) {
        listener({ document: doc, contentChanges: [{ rangeOffset, rangeLength: 0, text: char }] });
      }
      const result = await provider.provideInlineCompletionItems(
        doc,
        src.length,
        { triggerKind: 1 },
        { onCancellationRequested: event },
      );
      lastItem = result?.[0];
      assert.equal(result?.[0]?.insertText, char === "4" ? "2;" : ";");
    }
    if (process.argv.includes("--bench-feedback")) {
      assert.ok(global.gc, "Use node --expose-gc");
      // Replay identical edits against a warm cache. Do not send anything to a real service.
      view.visible = false;
      const replay = async () => {
        for (const [replace, text] of [
          [2, ""],
          [0, "4"],
          [0, "2"],
        ]) {
          const rangeOffset = src.length - replace;
          src = src.slice(0, rangeOffset) + text;
          doc.version++;
          fake.window.activeTextEditor.selection.active = src.length;
          for (const listener of changes)
            listener({ document: doc, contentChanges: [{ rangeOffset, rangeLength: replace, text }] });
          const result = await provider.provideInlineCompletionItems(
            doc,
            src.length,
            { triggerKind: 0 },
            { onCancellationRequested: event },
          );
          assert.ok(result?.length);
        }
      };
      for (let i = 0; i < 1000; i++) await replay();
      global.gc();
      const heap = process.memoryUsage().heapUsed;
      const start = process.cpuUsage();
      const startRequests = requests.length;
      const loops = 5000;
      for (let i = 0; i < loops; i++) await replay();
      const cpu = process.cpuUsage(start);
      global.gc();
      console.log({
        version: manifest.version,
        edits: loops * 3,
        cpuUsPerEdit: (cpu.user + cpu.system) / (loops * 3),
        heapDeltaKiB: Math.round((process.memoryUsage().heapUsed - heap) / 1024),
        network: requests.length - startRequests,
      });
      return;
    }
    if (commands.has("dsFim.copyMetrics")) {
      const report = async () => {
        await commands.get("dsFim.copyMetrics")();
        assert.doesNotMatch(copied, /sk-synthetic|main\.ts|const answer|remote-model/);
        return JSON.parse(copied);
      };
      const before = await report();
      assert.equal(before.metrics.requests, 4);
      assert.equal(before.metrics.reuses, 2);
      assert.equal(before.metrics.first.count, 2);
      assert.equal(before.feedback.accepted, 0);
      assert.equal(before.feedback.offered, 4);
      const rangeOffset = src.length;
      src += ";";
      doc.version++;
      for (const listener of changes)
        listener({ document: doc, contentChanges: [{ rangeOffset, rangeLength: 0, text: ";" }] });
      assert.equal((await report()).feedback.accepted, 0);
      await commands.get(lastItem.command.command)(...lastItem.command.arguments);
      const accepted = await report();
      assert.equal(accepted.feedback.accepted, 1);
      assert.equal(accepted.metrics.characters, 1);
      assert.equal(accepted.metrics.retainedShare, 33.3);
      doc.version++;
      src = src.slice(0, -1);
      for (const listener of changes)
        listener({ document: doc, reason: 1, contentChanges: [{ rangeOffset, rangeLength: 1, text: "" }] });
      assert.equal((await report()).metrics.reverted, 1);
      await commands.get("dsFim.resetMetrics")();
      assert.equal((await report()).metrics.requests, 0);
      assert.equal((await report()).feedback.offered, 0);
    }
    if (process.argv.includes("--measure-prefix")) {
      console.log("Requests for one suggestion followed by typing 4 and 2:", requests.length - 3);
    } else {
      assert.equal(requests.length, 4, "matching input should not send another HTTP request");
    }
    console.log(
      "Smoke OK",
      manifest.version,
      requests.map((r) => r.model),
    );
  } finally {
    subscriptions.forEach((s) => s.dispose());
    server.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
