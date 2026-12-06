import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Download, MonitorSmartphone, Terminal, CheckCircle2, AlertTriangle, Copy, Check } from "lucide-react";
import { toast } from "sonner";
import {
  artifactUrl,
  detectOs,
  fetchManifestResult,
  formatSize,
  type DownloadArtifact,
  type DownloadsManifest,
} from "@/lib/downloads";

const LOGO_URL = "/sapien-logo.png";

const OS_LABEL: Record<string, string> = {
  windows: "Windows",
  linux: "Linux",
};

const KIND_ORDER = ["nsis", "appimage", "deb"];

export default function DownloadPage() {
  const os = useMemo(detectOs, []);
  const [manifest, setManifest] = useState<DownloadsManifest | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "unreachable">("loading");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchManifestResult().then((r) => {
      if (cancelled) return;
      if (r.status === "ok") {
        setManifest(r.manifest);
        setState("ready");
      } else {
        setState(r.status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const byOs = useMemo(() => {
    const map = new Map<string, DownloadArtifact[]>();
    for (const a of manifest?.artifacts ?? []) {
      const list = map.get(a.os) ?? [];
      list.push(a);
      map.set(a.os, list);
    }
    for (const list of map.values()) {
      list.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind));
    }
    return map;
  }, [manifest]);

  const copyHash = async (a: DownloadArtifact) => {
    try {
      await navigator.clipboard.writeText(a.sha256);
      setCopied(a.file);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error("Could not copy checksum");
    }
  };

  return (
    <div className="min-h-screen w-full px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="text-center mb-8">
          <img src={LOGO_URL} alt="Sapien Farmcare" className="w-24 h-24 object-contain mx-auto mb-3" />
          <h1 className="text-2xl font-bold">Sapien POS — Desktop app</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Install the offline-capable desktop POS on this computer. Works fully without internet;
            optional server sync keeps multiple devices in step.
          </p>
          {manifest && (
            <p className="text-xs text-muted-foreground mt-2">
              Version {manifest.app_version} · released {new Date(manifest.generated_at).toLocaleDateString()}
            </p>
          )}
        </motion.div>

        {state === "loading" && (
          <div className="neu p-8 text-center text-sm text-muted-foreground">Checking available downloads…</div>
        )}

        {state === "missing" && (
          <div className="neu p-8 text-center space-y-3">
            <AlertTriangle className="h-8 w-8 text-[color:var(--warning)] mx-auto" />
            <p className="text-sm font-medium">Desktop downloads are not published yet.</p>
            <p className="text-xs text-muted-foreground">
              The installers are built and verified but have not been uploaded to this site yet.
              Please contact support or check back shortly.
            </p>
            <Link to="/auth" className="inline-block text-xs text-primary underline">Back to sign in</Link>
          </div>
        )}

        {state === "unreachable" && (
          <div className="neu p-8 text-center space-y-3">
            <AlertTriangle className="h-8 w-8 text-[color:var(--warning)] mx-auto" />
            <p className="text-sm font-medium">Cannot reach the download server right now.</p>
            <p className="text-xs text-muted-foreground">
              The connection to this site timed out — this is usually temporary. Check your
              internet connection and try again in a few minutes. The installers are published
              at <span className="font-mono">/downloads/</span> once the site is reachable.
            </p>
            <button
              onClick={() => {
                setState("loading");
                fetchManifestResult().then((r) => {
                  if (r.status === "ok") {
                    setManifest(r.manifest);
                    setState("ready");
                  } else {
                    setState(r.status);
                  }
                });
              }}
              className="neu-pressable px-4 py-2 text-xs font-semibold"
            >
              Retry
            </button>
            <div><Link to="/auth" className="text-xs text-primary underline">Back to sign in</Link></div>
          </div>
        )}

        {state === "ready" && manifest && (
          <div className="space-y-6">
            {os !== "unknown" && os !== "macos" && byOs.has(os) && (
              <div className="neu p-3 text-xs flex items-center gap-2 text-[color:var(--success)]">
                <CheckCircle2 className="h-4 w-4" /> Recommended for your device ({OS_LABEL[os] ?? os})
              </div>
            )}

            {["windows", "linux"].map((osKey) => {
              const artifacts = byOs.get(osKey) ?? [];
              if (!artifacts.length) return null;
              return (
                <section key={osKey}>
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-3 flex items-center gap-2">
                    {osKey === "windows" ? <MonitorSmartphone className="h-4 w-4" /> : <Terminal className="h-4 w-4" />}
                    {OS_LABEL[osKey]}
                    {os === osKey && <span className="neu-primary text-primary-foreground text-[10px] px-2 py-0.5 rounded-full normal-case">Your device</span>}
                  </h2>
                  <div className="grid gap-3">
                    {artifacts.map((a) => (
                      <ArtifactCard key={a.file} artifact={a} copied={copied === a.file} onCopy={() => copyHash(a)} recommended={os === osKey} />
                    ))}
                  </div>
                </section>
              );
            })}

            {os === "macos" && (
              <div className="neu p-4 text-sm text-muted-foreground">
                A macOS build is not currently available. Please use the web app or a Windows/Linux machine.
              </div>
            )}

            <div className="neu p-4 text-xs text-muted-foreground space-y-2">
              <p className="font-medium text-foreground">Installation notes</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Windows: run the <span className="font-mono">.exe</span> installer, follow the wizard, choose install location if desired, and launch Sapien POS from the desktop or Start Menu shortcut.</li>
                <li>Linux: make the AppImage executable (<span className="font-mono">chmod +x</span>) and run it, or install the <span className="font-mono">.deb</span> with your package manager.</li>
                <li>The first launch creates a local database and asks you to create the administrator account — no internet needed.</li>
                <li>Your data is stored in your user profile, not the install folder, and is kept on uninstall.</li>
              </ul>
            </div>

            <p className="text-center text-xs text-muted-foreground">
              <Link to="/auth" className="text-primary underline">Back to sign in</Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function ArtifactCard({
  artifact: a,
  copied,
  onCopy,
  recommended,
}: {
  artifact: DownloadArtifact;
  copied: boolean;
  onCopy: () => void;
  recommended: boolean;
}) {
  return (
    <div className={`neu p-4 flex flex-col sm:flex-row sm:items-center gap-4 ${recommended ? "ring-1 ring-[color:var(--primary)]/40" : ""}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm">{a.label}</span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">v{a.version}</span>
          {recommended && <span className="neu-primary text-primary-foreground text-[10px] px-2 py-0.5 rounded-full">Recommended</span>}
        </div>
        <div className="text-xs text-muted-foreground mt-1 font-mono truncate">{a.file}</div>
        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
          <span>{formatSize(a.size_bytes)}</span>
          <span>·</span>
          <span className="font-mono">sha256 {a.sha256.slice(0, 16)}…</span>
          <button onClick={onCopy} className="neu-btn px-2 py-0.5 rounded text-[10px] flex items-center gap-1" title="Copy full checksum">
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <a
        href={artifactUrl(a)}
        download={a.file}
        className="neu-primary text-primary-foreground px-5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-center gap-2 shrink-0"
      >
        <Download className="h-4 w-4" /> Download
      </a>
    </div>
  );
}
