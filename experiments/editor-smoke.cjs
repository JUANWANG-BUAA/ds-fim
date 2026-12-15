// Run only in a dedicated test profile with a synthetic credential and loopback endpoint.
const vscode = require("vscode");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
exports.run = async function () {
  const config = vscode.workspace.getConfiguration("dsFim");
  const base = config.inspect("apiBase")?.globalValue;
  assert.ok(process.env.DEEPSEEK_API_KEY === "sk-synthetic", "Requires the synthetic test credential");
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/beta$/.test(base), "Requires an isolated loopback profile");
  let requests = 0;
  const server = createServer((req, res) => {
    req.resume();
    if (req.url !== "/beta/completions" || req.headers.authorization !== "Bearer sk-synthetic")
      return res.writeHead(403).end();
    requests++;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end('data: {"choices":[{"text":"42;","finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  server.listen(Number(new URL(base).port), "127.0.0.1");
  await once(server, "listening");
  try {
    const extension = vscode.extensions.getExtension("ds-fim.ds-fim");
    await extension.activate();
    const run = (id, ...args) => vscode.commands.executeCommand(id, ...args);
    const doc = await vscode.workspace.openTextDocument({ language: "javascript", content: "const answer = " });
    const editor = await vscode.window.showTextDocument(doc);
    const end = doc.positionAt(doc.getText().length);
    editor.selection = new vscode.Selection(end, end);
    await run("editor.action.inlineSuggest.trigger");
    for (let i = 0; i < 50 && !requests; i++) await wait(100);
    assert.ok(requests > 0, "No request reached loopback");
    await wait(250);
    await run("editor.action.inlineSuggest.commit");
    await wait(250);
    assert.equal(doc.getText(), "const answer = 42;");
    const report = await run("dsFim.showFeedback");
    assert.equal(report.feedback.accepted, 1);
    assert.equal(report.metrics.characters, 3);
    await run("undo");
    await wait(200);
    const undo = await run("dsFim.showFeedback");
    assert.equal(undo.metrics.reverted, 1);
    console.log("Editor completion, confirmation and undo OK", JSON.stringify(undo));
  } finally {
    server.close();
    server.closeAllConnections();
  }
};
