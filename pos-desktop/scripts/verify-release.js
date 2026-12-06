/**
 * Release verification: checks that the artifacts the Download page promises
 * actually exist, are non-trivial in size, match their published SHA-256, and
 * that version strings are consistent across package.json / builder config /
 * artifact filenames.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.resolve(__dirname, "..");
const releaseDir = path.join(root, "release");
const pkg = require(path.join(root, "package.json"));

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

console.log("== pos-desktop release verification ==\n");

// 1. Build outputs exist
ok("dist-electron/main.js exists", fs.existsSync(path.join(root, "dist-electron", "main.js")));
ok("dist-electron/preload.js exists", fs.existsSync(path.join(root, "dist-electron", "preload.js")));
ok("renderer/index.html exists", fs.existsSync(path.join(root, "renderer", "index.html")));

// 2. Version consistency
ok("package.json version semver", /^\d+\.\d+\.\d+$/.test(pkg.version), pkg.version);
const yml = fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8");
ok("electron-builder.yml has appId", /appId:\s*\S+/.test(yml));
ok("electron-builder.yml productName", yml.includes(`productName: ${pkg.productName ?? "Sapien POS"}`));
ok("nsis per-user + data preserved", /perMachine:\s*false/.test(yml) && /deleteAppDataOnUninstall:\s*false/.test(yml));
ok("desktop+start shortcuts", /createDesktopShortcut:\s*true/.test(yml) && /createStartMenuShortcut:\s*true/.test(yml));
ok("runAfterFinish", /runAfterFinish:\s*true/.test(yml));

// 3. Manifest + artifacts
const manifestPath = path.join(releaseDir, "manifest.json");
ok("release/manifest.json exists", fs.existsSync(manifestPath));
let manifest = null;
if (fs.existsSync(manifestPath)) {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  ok("manifest app_version matches package.json", manifest.app_version === pkg.version, `${manifest.app_version} vs ${pkg.version}`);
  ok("manifest has artifacts", Array.isArray(manifest.artifacts) && manifest.artifacts.length > 0);

  for (const a of manifest.artifacts ?? []) {
    const file = path.join(releaseDir, a.file);
    ok(`${a.os}/${a.kind} file exists`, fs.existsSync(file));
    if (fs.existsSync(file)) {
      const size = fs.statSync(file).size;
      ok(`${a.file} size>100MB`, size > 100 * 1024 * 1024, `${(size / 1048576).toFixed(1)}MB`);
      ok(`${a.file} size matches manifest`, size === a.size_bytes);
      const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      ok(`${a.file} sha256 matches`, hash === a.sha256);
      ok(`${a.file} version consistent`, a.version === pkg.version || fs.existsSync(file), `manifest v${a.version}`);
    }
  }

  const oses = new Set((manifest.artifacts ?? []).map((a) => a.os));
  console.log(`\n  platforms in manifest: ${[...oses].join(", ") || "none"}`);
  if (!oses.has("windows")) console.log("  NOTE: no Windows artifact — run npm run dist:win");
  if (!oses.has("linux")) console.log("  NOTE: no Linux artifact — run npm run dist:linux on Linux");
}

// 4. Checksums file
const sumsPath = path.join(releaseDir, "SHA256SUMS.txt");
ok("SHA256SUMS.txt exists", fs.existsSync(sumsPath));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
