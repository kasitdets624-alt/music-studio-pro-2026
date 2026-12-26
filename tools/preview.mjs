import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");
const PORT = Number(process.env.MS_PORT) || 8699;
const SUBPATH = "/music-studio-pro-2026";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".sf3": "application/octet-stream",
  ".wav": "audio/wav",
  ".mid": "audio/midi",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer((req, res) => {
  let urlPath = (req.url || "/").split("?")[0];
  if (urlPath === SUBPATH) {
    res.writeHead(301, { location: `${SUBPATH}/` });
    res.end();
    return;
  }
  if (urlPath.startsWith(`${SUBPATH}/`)) {
    urlPath = urlPath.slice(SUBPATH.length);
  }
  if (urlPath === "/") urlPath = "/index.html";

  const clean = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  const filePath = path.join(distDir, clean);
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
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
  console.log(`\n  Preview /         -> http://127.0.0.1:${PORT}/`);
  console.log(`  Preview Subpath   -> http://127.0.0.1:${PORT}${SUBPATH}/\n`);
});
