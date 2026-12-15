const esbuild = require("esbuild");

const watch = process.argv.includes("--watch");
const release = process.argv.includes("--release");

async function main() {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    outfile: "dist/extension.js",
    external: ["vscode"],
    format: "cjs",
    platform: "node",
    target: "node20",
    minify: release,
    sourcemap: !release,
    sourcesContent: false,
    logLevel: "info",
  });

  if (watch) {
    await ctx.watch();
    return;
  }

  await ctx.rebuild();
  await ctx.dispose();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
