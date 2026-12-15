// Builds the web version into dist/: game.js + index.html, plus a single-file
// dist/concrete.html (everything inlined) for quick sharing and playtests.
// `--serve` starts a local dev server with rebuild on change.
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const serve = process.argv.includes("--serve");
mkdirSync("dist", { recursive: true });
const GAME_VERSION = `${readFileSync("VERSION", "utf8").trim()}.${parseInt(process.env.CONCRETE_BUILD_NUMBER ?? "0", 10) || 0}`;
const opts = { define: { __GAME_VERSION__: JSON.stringify(GAME_VERSION) }, entryPoints: ["src/platform/web/main.ts"], bundle: true, format: "iife", target: "es2020", outfile: "dist/game.js", minify: !serve, sourcemap: serve };

cpSync("index.html", "dist/index.html");
if (existsSync("music")) cpSync("music", "dist/music", { recursive: true });

if (serve) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: "dist", port: 8000 });
  console.log(`Concrete dev server: http://localhost:${port}`);
} else {
  await esbuild.build(opts);
  const js = readFileSync("dist/game.js", "utf8").replace(/<\/script/g, "<\\/script");
  const html = readFileSync("index.html", "utf8").replace('<script src="game.js"></script>', () => `<script>${js}</script>`);
  writeFileSync("dist/concrete.html", html);
  // What the Mac and Android shells bundle: the single-file game, music and its build number.
  const build = parseInt(process.env.CONCRETE_BUILD_NUMBER ?? "0", 10) || 0;
  const version = `${readFileSync("VERSION", "utf8").trim()}.${build}`;
  mkdirSync("dist/app-game", { recursive: true });
  writeFileSync("dist/app-game/index.html", html);
  if (existsSync("music")) cpSync("music", "dist/app-game/music", { recursive: true });
  writeFileSync("dist/app-game/version.json", JSON.stringify({ build, version }));
  console.log("built dist/index.html, dist/game.js, dist/concrete.html");
}
