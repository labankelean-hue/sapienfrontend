import { describe, it, expect, vi, afterEach } from "vitest";
import { detectOs, formatSize, artifactUrl, type DownloadArtifact } from "./downloads";

function setUA(ua: string) {
  vi.stubGlobal("navigator", { userAgent: ua });
}

afterEach(() => vi.unstubAllGlobals());

describe("detectOs", () => {
  it("detects Windows", () => {
    setUA("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    expect(detectOs()).toBe("windows");
  });
  it("detects Linux", () => {
    setUA("Mozilla/5.0 (X11; Linux x86_64)");
    expect(detectOs()).toBe("linux");
  });
  it("does not misdetect Android as Linux desktop", () => {
    setUA("Mozilla/5.0 (Linux; Android 13)");
    expect(detectOs()).toBe("unknown");
  });
  it("detects macOS as unsupported", () => {
    setUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    expect(detectOs()).toBe("macos");
  });
});

describe("formatSize", () => {
  it("formats MB", () => {
    expect(formatSize(132601313)).toBe("126 MB");
    expect(formatSize(0)).toBe("—");
    expect(formatSize(-5)).toBe("—");
  });
});

describe("artifactUrl", () => {
  it("builds URL from artifact file", () => {
    const a = { file: "SapienPOS-Setup-1.0.1-x64.exe" } as DownloadArtifact;
    expect(artifactUrl(a)).toMatch(/\/downloads\/SapienPOS-Setup-1\.0\.1-x64\.exe$/);
  });
});
