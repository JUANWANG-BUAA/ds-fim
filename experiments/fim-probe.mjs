#!/usr/bin/env node
/**
 * DeepSeek Beta FIM probe: latency, cache, flash vs pro, tiny vs large prefix.
 * Usage: DEEPSEEK_API_KEY=sk-... node experiments/fim-probe.mjs
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_BASE = "https://api.deepseek.com/beta";
const API_KEY = process.env.DEEPSEEK_API_KEY ?? "";
const MAX_TOKENS = 96;
const TEMPERATURE = 0.2;
const TIMEOUT_MS = 20_000;

if (!API_KEY.startsWith("sk-")) {
  console.error("Set DEEPSEEK_API_KEY before running.");
  process.exit(1);
}

/** @typedef {{ id: string, model: string, stream: boolean, prompt: string, suffix: string, note: string }} Case */

function clip(text, n = 220) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= n ? flat : `${flat.slice(0, n)}…`;
}

function estimateChars(s) {
  return [...s].length;
}

async function loadFixture() {
  return readFile(join(__dirname, "fixtures/auth-service.ts"), "utf8");
}

function holeInFixture(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) {
    throw new Error(`fixture start missing: ${startMarker}`);
  }
  const cut = start + startMarker.length;
  const end = source.indexOf(endMarker, cut);
  if (end < 0) {
    throw new Error(`fixture end missing: ${endMarker}`);
  }
  return {
    prompt: source.slice(0, cut),
    suffix: source.slice(end),
    removed: source.slice(cut, end),
  };
}

async function buildCases() {
  const source = await loadFixture();
  const hashHole = holeInFixture(
    source,
    "function hashPassword(password: string, salt: string): string {\n",
    "\n}",
  );
  const authHole = holeInFixture(
    source,
    "export function authenticate(email: string, password: string): Session {\n",
    "\n  const session: Session = {",
  );

  const fibPrompt = "def fib(a):\n";
  const fibSuffix = "    return fib(a-1) + fib(a-2)\n";

  const currentLineOnly = {
    prompt: "  const incoming = Buffer.from(",
    suffix: hashHole.suffix,
  };

  /** @type {Case[]} */
  const cases = [
    {
      id: "fib-flash-nostream",
      model: "deepseek-v4-flash",
      stream: false,
      prompt: fibPrompt,
      suffix: fibSuffix,
      note: "官网斐波那契样例，非流式",
    },
    {
      id: "fib-flash-stream-1",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: fibPrompt,
      suffix: fibSuffix,
      note: "官网样例流式 #1（冷）",
    },
    {
      id: "fib-flash-stream-2",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: fibPrompt,
      suffix: fibSuffix,
      note: "官网样例流式 #2（看 cache）",
    },
    {
      id: "fib-flash-stream-3",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: fibPrompt,
      suffix: fibSuffix,
      note: "官网样例流式 #3（看 cache）",
    },
    {
      id: "ts-hash-large-flash",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: hashHole.prompt,
      suffix: hashHole.suffix,
      note: "真实 TS：补全 hashPassword 函数体，整文件作 prefix",
    },
    {
      id: "ts-hash-tiny-flash",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: currentLineOnly.prompt,
      suffix: currentLineOnly.suffix,
      note: "对照：同一洞但 prefix 只有当前半行",
    },
    {
      id: "ts-auth-large-flash",
      model: "deepseek-v4-flash",
      stream: true,
      prompt: authHole.prompt,
      suffix: authHole.suffix,
      note: "真实 TS：补全 authenticate 中段",
    },
    {
      id: "fib-pro-stream",
      model: "deepseek-v4-pro",
      stream: true,
      prompt: fibPrompt,
      suffix: fibSuffix,
      note: "Pro 对照官网样例",
    },
    {
      id: "ts-hash-large-pro",
      model: "deepseek-v4-pro",
      stream: true,
      prompt: hashHole.prompt,
      suffix: hashHole.suffix,
      note: "Pro 对照真实 TS hashPassword",
    },
  ];

  return { cases, hashHole, authHole };
}

/**
 * @param {Case} c
 */
async function runCase(c) {
  const body = {
    model: c.model,
    prompt: c.prompt,
    suffix: c.suffix,
    max_tokens: MAX_TOKENS,
    temperature: TEMPERATURE,
    stream: c.stream,
  };
  if (c.stream) {
    body.stream_options = { include_usage: true };
  }

  const started = performance.now();
  const ac = new AbortController();
  const killer = setTimeout(() => ac.abort(), TIMEOUT_MS);

  let httpStatus = 0;
  let ttftMs = null;
  let text = "";
  let finishReason = "";
  let usage = null;
  let error = null;
  let rawFirst = "";

  try {
    const res = await fetch(`${API_BASE}/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    httpStatus = res.status;

    if (!res.ok) {
      const errText = await res.text();
      error = clip(errText, 400);
    } else if (!c.stream) {
      const json = await res.json();
      text = json?.choices?.[0]?.text ?? "";
      finishReason = json?.choices?.[0]?.finish_reason ?? "";
      usage = json?.usage ?? null;
      ttftMs = Math.round(performance.now() - started);
      rawFirst = text.slice(0, 80);
    } else {
      if (!res.body) {
        error = "empty stream body";
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === "[DONE]") continue;
            let chunk;
            try {
              chunk = JSON.parse(payload);
            } catch {
              continue;
            }
            if (chunk.usage) usage = chunk.usage;
            const delta = chunk?.choices?.[0]?.text ?? "";
            const reason = chunk?.choices?.[0]?.finish_reason;
            if (reason) finishReason = reason;
            if (delta) {
              if (ttftMs === null) {
                ttftMs = Math.round(performance.now() - started);
                rawFirst = delta;
              }
              text += delta;
            }
          }
        }
      }
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(killer);
  }

  const totalMs = Math.round(performance.now() - started);
  return {
    id: c.id,
    note: c.note,
    model: c.model,
    stream: c.stream,
    httpStatus,
    totalMs,
    ttftMs,
    promptChars: estimateChars(c.prompt),
    suffixChars: estimateChars(c.suffix),
    outputChars: estimateChars(text),
    finishReason,
    usage,
    error,
    outputPreview: clip(text, 280),
    firstChunkPreview: clip(rawFirst, 80),
  };
}

function printTable(rows) {
  const cols = [
    ["id", (r) => r.id],
    ["ms", (r) => String(r.totalMs)],
    ["ttft", (r) => (r.ttftMs == null ? "-" : String(r.ttftMs))],
    ["in", (r) => String(r.usage?.prompt_tokens ?? "-")],
    ["hit", (r) => String(r.usage?.prompt_cache_hit_tokens ?? "-")],
    ["out", (r) => String(r.usage?.completion_tokens ?? "-")],
    ["ok", (r) => (r.error ? "ERR" : String(r.httpStatus))],
  ];
  const widths = cols.map((col) =>
    Math.max(col[0].length, ...rows.map((r) => col[1](r).length)),
  );
  const line = (cells) =>
    cells.map((cell, i) => cell.padEnd(widths[i])).join("  ");
  console.log(line(cols.map((c) => c[0])));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of rows) {
    console.log(line(cols.map((c) => c[1](row))));
  }
}

const { cases } = await buildCases();
const results = [];
for (const c of cases) {
  process.stderr.write(`running ${c.id}...\n`);
  const row = await runCase(c);
  results.push(row);
  if (c.id === "fib-flash-stream-1") {
    await new Promise((r) => setTimeout(r, 400));
  }
}

const outDir = join(__dirname, "out");
await mkdir(outDir, { recursive: true });
const report = {
  at: new Date().toISOString(),
  apiBase: API_BASE,
  maxTokens: MAX_TOKENS,
  temperature: TEMPERATURE,
  results,
};
const outPath = join(outDir, "report.json");
await writeFile(outPath, JSON.stringify(report, null, 2));

console.log("");
printTable(results);
console.log("");
for (const row of results) {
  console.log(`# ${row.id}`);
  console.log(`  ${row.note}`);
  if (row.error) console.log(`  error: ${row.error}`);
  else console.log(`  out: ${row.outputPreview || "(empty)"}`);
}
console.log(`\nwrote ${outPath}`);
