import * as esbuild from "esbuild";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.MS_PORT) || 8138;
const distDir = path.join(root, "dist");

fs.mkdirSync(distDir, { recursive: true });

const ctx = await esbuild.context({
  entryPoints: [
    path.join(root, "src/app.js"),
    path.join(root, "src/app.css"),
    path.join(root, "src/audio/stem-worker.js"),
  ],
  outbase: path.join(root, "src"),
  outdir: distDir,
  bundle: true,
  format: "esm",
  target: "es2020",
  sourcemap: true,
  charset: "utf8",
  logLevel: "info",
});

await ctx.watch();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".sf3": "application/octet-stream",
  ".wav": "audio/wav",
  ".mid": "audio/midi",
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  let filePath = null;
  if (urlPath === "/" || urlPath === "/index.html") {
    filePath = path.join(root, "src/index.html");
  } else if (urlPath === "/assets/MuseScore_General.sf3") {
    filePath = path.join(root, "assets/MuseScore_General.sf3");
  } else {
    const clean = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
    const cand = path.join(distDir, clean);
    if (cand.startsWith(distDir) && fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      filePath = cand;
    }
  }

  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    "content-type": MIME[ext] || "application/octet-stream",
    "content-length": stat.size,
    "cache-control": ext === ".sf3" ? "public, max-age=86400" : "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Music Studio Pro 2026 dev server: http://localhost:${PORT}/\n`);
});
