// Run with node --expose-gc experiments/context-bench.mjs from a checkout with dependencies.
// Uses synthetic documents, no credentials, disk reads or network during the measured loop.
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const require = createRequire(resolve(root, "packages/vscode/package.json"));
const { buildSync } = require("esbuild");
const { outputFiles } = buildSync({
  stdin: {
    contents: `
    export {collectInput} from "./src/workspace.ts";
    export {readFimConfig} from "./src/settings.ts";
    export {FimEngine} from "@ds-fim/core";
  `,
    resolveDir: resolve(root, "packages/vscode"),
  },
  platform: "node",
  format: "cjs",
  external: ["vscode"],
  bundle: true,
  write: false,
});
let reads = 0,
  symbols = 0,
  settings = 0;
const vscode = {
  Range: class {
    constructor(start, end) {
      this.start = start;
      this.end = end;
    }
  },
  workspace: {
    getWorkspaceFolder: () => ({ uri: { fsPath: "/synthetic" } }),
    getConfiguration: () => ({
      inspect: () => ({}),
      get: (key, def) => {
        settings++;
        return def;
      },
    }),
    textDocuments: [],
  },
  commands: {
    executeCommand: async () => {
      symbols++;
      return [];
    },
  },
};
const mod = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(mod, mod.exports, (id) =>
  id === "vscode" ? vscode : require(id),
);
const { collectInput, readFimConfig, FimEngine } = mod.exports;
const engine = new FimEngine({ id: "mock", complete: async () => ({ text: "42;", finishReason: "stop" }) });
const signal = new AbortController().signal;
const tabs = { recent: () => [] };
function document(i, size) {
  const text = "const n = 12345;\n".repeat(Math.floor(size / 17)) + "const result = ";
  const fsPath = "/synthetic/" + i + ".ts";
  const pos = (n) => ({
    offset: Math.min(text.length, n),
    line: Math.floor(Math.min(text.length, n) / 17),
    character: Math.min(text.length, n) % 17,
  });
  return {
    version: 1,
    languageId: "typescript",
    fileName: fsPath,
    uri: { fsPath, scheme: "file", toString: () => fsPath },
    lineCount: Math.floor(text.length / 17) + 1,
    positionAt: pos,
    offsetAt: (p) => p.offset,
    lineAt: () => ({ range: { end: pos(text.length) } }),
    getText(range) {
      const s = range ? text.slice(range.start.offset, range.end.offset) : text;
      reads += s.length;
      return s;
    },
  };
}
for (const chars of [4000, 180000, 1000000]) {
  const doc = document(chars, chars);
  const position = doc.positionAt(Infinity);
  const durations = [];
  for (let i = -10; i < 60; i++) {
    if (!i) {
      reads = symbols = settings = 0;
      global.gc?.();
    }
    doc.version++;
    const start = performance.now();
    const config = readFimConfig();
    const input = await collectInput(doc, position, config, tabs, undefined);
    const result = await engine.complete({ input, config, apiKey: "sk-fake", signal });
    if (!result.ok) throw Error(result.message);
    if (i >= 0) durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  console.log({
    chars,
    medianMs: +durations[29].toFixed(3),
    p95Ms: +durations[56].toFixed(3),
    charsReadPerRequest: reads / 60,
    symbols,
    settings,
  });
}
if (global.gc) {
  global.gc();
  const initial = process.memoryUsage().heapUsed;
  for (let i = 0; i < 64; i++) {
    const doc = document(i, 180000);
    await collectInput(doc, doc.positionAt(Infinity), readFimConfig(), tabs, undefined);
  }
  global.gc();
  console.log({ retainedKiB: Math.round((process.memoryUsage().heapUsed - initial) / 1024) });
}
