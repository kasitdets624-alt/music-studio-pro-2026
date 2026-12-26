import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(distDir, "assets"), { recursive: true });

await esbuild.build({
  entryPoints: [
    path.join(root, "src/app.js"),
    path.join(root, "src/app.css"),
    path.join(root, "src/audio/stem-worker.js"),
  ],
  outbase: path.join(root, "src"),
  outdir: distDir,
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2020",
  charset: "utf8",
  logLevel: "info",
});

const buildId = Date.now().toString(36);
const html = fs
  .readFileSync(path.join(root, "src/index.html"), "utf8")
  .replace('./app.css"', `./app.css?v=${buildId}"`)
  .replace('./app.js"', `./app.js?v=${buildId}"`);
fs.writeFileSync(path.join(distDir, "index.html"), html, "utf8");
fs.copyFileSync(path.join(root, "assets/MuseScore_General.sf3"), path.join(distDir, "assets/MuseScore_General.sf3"));
fs.writeFileSync(path.join(distDir, ".nojekyll"), "");

console.log("\n=== Build complete (dist/) ===");
for (const rel of ["index.html", "app.js", "app.css", "audio/stem-worker.js", "assets/MuseScore_General.sf3", ".nojekyll"]) {
  const fp = path.join(distDir, rel);
  const sz = fs.statSync(fp).size;
  console.log(`  ${rel.padEnd(32)} ${(sz / 1024).toFixed(1)} KB`);
}
