import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");

// 1. Build fresh production bundle
execFileSync(process.execPath, [path.join(root, "tools/build.mjs")], { cwd: root, stdio: "inherit" });

// 2. Read origin remote URL from main repo
const remoteUrl = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" }).trim();
if (!remoteUrl) throw new Error("ไม่พบ origin remote URL");

// 3. Stage dist/ inside an isolated temp git repo and force-push orphan gh-pages branch
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ms-pro-2026-pages-"));
try {
  fs.cpSync(distDir, tmp, { recursive: true });
  const run = (args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: tmp, stdio: "inherit" });
  run(["init", "-b", "gh-pages"]);
  run(["add", "-f", "."]);
  run(["commit", "-m", `deploy: GitHub Pages (${new Date().toISOString()})`]);
  run(["remote", "add", "origin", remoteUrl]);
  run(["push", "-f", "origin", "gh-pages"]);
  console.log("\n=== Pushed dist/ to origin/gh-pages ===");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
