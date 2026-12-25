// Downloads the Tectonic LaTeX engine that SynTex uses to compile .tex files,
// from official tectonic-typesetting/tectonic GitHub Releases. The version and
// SHA-256 of every archive are pinned here so tampered downloads are rejected.
//
//   pnpm fetch:tectonic
//
// The binary is written to src-tauri/resources/ (ignored by git).

import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const VERSION = "tectonic@0.17.0";

const PLATFORMS = {
  "win32-x64": {
    asset: "tectonic-0.17.0-x86_64-pc-windows-msvc.zip",
    from: "tectonic.exe",
    to: "tectonic.exe",
    sha256: "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f",
  },
  // Runs cleanly on Windows 11 ARM64 via Prism emulation.
  "win32-arm64": {
    asset: "tectonic-0.17.0-x86_64-pc-windows-msvc.zip",
    from: "tectonic.exe",
    to: "tectonic.exe",
    sha256: "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f",
  },
  "darwin-arm64": {
    asset: "tectonic-0.17.0-aarch64-apple-darwin.tar.gz",
    from: "tectonic",
    to: "tectonic",
    sha256: "a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667",
  },
  "darwin-x64": {
    asset: "tectonic-0.17.0-x86_64-apple-darwin.tar.gz",
    from: "tectonic",
    to: "tectonic",
    sha256: "7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80",
  },
  // Statically linked musl build works across Linux distros regardless of glibc/libicu versions.
  "linux-x64": {
    asset: "tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz",
    from: "tectonic",
    to: "tectonic",
    sha256: "8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7",
  },
  "linux-arm64": {
    asset: "tectonic-0.17.0-aarch64-unknown-linux-musl.tar.gz",
    from: "tectonic",
    to: "tectonic",
    sha256: "b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8",
  },
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const resources = join(root, "src-tauri", "resources");
const versionFile = join(resources, "tectonic.version");

function fail(message) {
  console.error(`fetch-tectonic: ${message}`);
  process.exit(1);
}

function resolveTargetPlatform() {
  const raw = (process.env.TAURI_ENV_PLATFORM || process.platform).toLowerCase();
  if (raw === "windows" || raw === "win32") return "win32";
  if (raw === "macos" || raw === "darwin") return "darwin";
  if (raw === "linux") return "linux";
  return raw;
}

function resolveTargetArch() {
  const raw = (process.env.TAURI_ENV_ARCH || process.arch).toLowerCase();
  if (raw === "x86_64" || raw === "x64" || raw === "amd64") return "x64";
  if (raw === "aarch64" || raw === "arm64") return "arm64";
  return raw;
}

const targetPlatform = resolveTargetPlatform();
const key = `${targetPlatform}-${resolveTargetArch()}`;
const platform = PLATFORMS[key];
if (!platform) fail(`no Tectonic build is pinned for ${key}. Supported: ${Object.keys(PLATFORMS).join(", ")}.`);

const targetPath = join(resources, platform.to);
const upToDate = existsSync(targetPath)
  && existsSync(versionFile)
  && readFileSync(versionFile, "utf8").trim() === `${VERSION} ${key}`;
if (upToDate) {
  console.log(`fetch-tectonic: ${platform.to} (${VERSION}) is already in place.`);
  process.exit(0);
}

const url = `https://github.com/tectonic-typesetting/tectonic/releases/download/${encodeURIComponent(VERSION)}/${platform.asset}`;
console.log(`fetch-tectonic: downloading ${url}`);
const response = await fetch(url);
if (!response.ok) fail(`download failed (${response.status} ${response.statusText}).`);
const archive = Buffer.from(await response.arrayBuffer());

const actual = createHash("sha256").update(archive).digest("hex");
if (actual !== platform.sha256) fail(`checksum mismatch for ${platform.asset}: expected ${platform.sha256}, got ${actual}.`);

const work = mkdtempSync(join(tmpdir(), "tectonic-"));
try {
  const file = join(work, platform.asset);
  writeFileSync(file, archive);
  const extract = platform.asset.endsWith(".zip") && process.platform === "win32"
    ? spawnSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${file.replace(/'/g, "''")}' -DestinationPath '${work.replace(/'/g, "''")}' -Force`], { stdio: "inherit" })
    : spawnSync("tar", [platform.asset.endsWith(".zip") ? "-xf" : "-xzf", platform.asset], { cwd: work, stdio: "inherit" });
  if (extract.status !== 0) fail("could not unpack the archive.");

  mkdirSync(resources, { recursive: true });
  cpSync(join(work, platform.from), targetPath);
  if (targetPlatform !== "win32" && process.platform !== "win32") chmodSync(targetPath, 0o755);

  writeFileSync(versionFile, `${VERSION} ${key}\n`);
  console.log(`fetch-tectonic: installed ${platform.to} (${VERSION}) in src-tauri/resources.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
