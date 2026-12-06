/**
 * Generates release/manifest.json + release/SHA256SUMS.txt from the built
 * artifacts. The web "Download" page fetches this manifest to render correct
 * per-OS download buttons with size, version and checksum.
 *
 * Artifact discovery is extension-based so it works for NSIS (.exe),
 * AppImage and .deb outputs produced by electron-builder.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const releaseDir = path.resolve(__dirname, "..", "release");
const pkg = require("../package.json");

const KIND_MAP = [
  { match: /Setup-.*\.exe$/i, os: "windows", kind: "nsis", label: "Windows installer (.exe)", ext: ".exe" },
  { match: /AppImage$/i, os: "linux", kind: "appimage", label: "Linux AppImage", ext: ".AppImage" },
  { match: /\.deb$/i, os: "linux", kind: "deb", label: "Linux package (.deb)", ext: ".deb" },
];

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function versionOf(file) {
  const m = path.basename(file).match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : pkg.version;
}

const artifacts = [];
const sums = [];

for (const f of fs.readdirSync(releaseDir)) {
  const full = path.join(releaseDir, f);
  if (!fs.statSync(full).isFile()) continue;
  const kind = KIND_MAP.find((k) => k.match.test(f));
  if (!kind) continue;
  const size = fs.statSync(full).size;
  const hash = sha256(full);
  sums.push(`${hash}  ${f}`);
  artifacts.push({
    os: kind.os,
    kind: kind.kind,
    label: kind.label,
    file: f,
    size_bytes: size,
    sha256: hash,
    version: versionOf(full),
    available: size > 1024 * 100, // installers are ~100MB; anything smaller is truncated
  });
}

// Keep only the newest version per (os, kind) — older installers stay on disk
// for archive but the manifest points users at the current release.
const best = new Map();
for (const a of artifacts) {
  const key = `${a.os}:${a.kind}`;
  const cur = best.get(key);
  if (!cur || a.version.localeCompare(cur.version, undefined, { numeric: true }) > 0) best.set(key, a);
}
const latest = [...best.values()].sort((a, b) => a.os.localeCompare(b.os) || a.kind.localeCompare(b.kind));

const manifest = {
  product: "Sapien POS",
  generated_at: new Date().toISOString(),
  app_version: pkg.version,
  artifacts: latest,
};

fs.writeFileSync(path.join(releaseDir, "manifest.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), sums.join("\n") + "\n");

console.log("[release] manifest.json written:");
for (const a of latest) {
  console.log(`  ${a.os}/${a.kind}: ${a.file} (${(a.size_bytes / 1048576).toFixed(1)} MB, v${a.version}, sha256:${a.sha256.slice(0, 12)}…)`);
}
