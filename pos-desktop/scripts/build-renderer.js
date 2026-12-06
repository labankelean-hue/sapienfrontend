/**
 * Builds the renderer bundle (shared SPA) and stages it into ./renderer so
 * electron-builder can pack it. The desktop build does not need VITE_API_URL —
 * the renderer talks to the embedded API on the same origin.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
const outDir = path.resolve(__dirname, "..", "renderer");
const distSpa = path.join(root, "dist-spa");

function run(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
    shell: true,
  });
  if (r.status !== 0) {
    console.error(`Command failed: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

console.log("[renderer] building SPA bundle…");
run("npx", ["vite", "build", "--config", "vite.spa.config.ts"], root);

if (!fs.existsSync(path.join(distSpa, "index.html"))) {
  console.error("[renderer] dist-spa/index.html missing — build did not produce output");
  process.exit(1);
}

console.log("[renderer] staging into pos-desktop/renderer…");
fs.rmSync(outDir, { recursive: true, force: true });
fs.cpSync(distSpa, outDir, { recursive: true });
console.log("[renderer] done →", outDir);
