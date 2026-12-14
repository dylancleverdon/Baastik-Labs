// Builds the web version into dist/: game.js + index.html, plus a single-file
// dist/afterimage.html (everything inlined) for quick sharing and playtests.
// `--serve` starts a local dev server with rebuild on change.
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const serve = process.argv.includes("--serve");
mkdirSync("dist", { recursive: true });
const opts = { entryPoints: ["src/platform/web/main.ts"], bundle: true, format: "iife", target: "es2020", outfile: "dist/game.js", minify: !serve, sourcemap: serve };

cpSync("index.html", "dist/index.html");
if (existsSync("music")) cpSync("music", "dist/music", { recursive: true });

if (serve) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: "dist", port: 8000 });
  console.log(`Afterimage dev server: http://localhost:${port}`);
} else {
  await esbuild.build(opts);
  const js = readFileSync("dist/game.js", "utf8").replace(/<\/script/g, "<\\/script");
  const html = readFileSync("index.html", "utf8").replace('<script src="game.js"></script>', () => `<script>${js}</script>`);
  writeFileSync("dist/afterimage.html", html);
  console.log("built dist/index.html, dist/game.js, dist/afterimage.html");
}
