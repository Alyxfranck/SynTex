// Downloads the PDFium library that SynTex uses to read PDFs, from the official
// pdfium-binaries releases. The version and the SHA-256 of every archive are
// pinned here, so a changed or tampered download is rejected.
//
//   pnpm fetch:pdfium
//
// The library is written to src-tauri/resources/ (ignored by git). To update
// PDFium, change VERSION and the hashes below (and PDFium's feature in Cargo.toml).

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const VERSION = "chromium/8179";

const PLATFORMS = {
  "win32-x64": { asset: "pdfium-win-x64.tgz", from: "bin/pdfium.dll", to: "pdfium.dll", sha256: "836a77c9053f624839c66010cddea7b675628a36b8831d2330178bb169d241b6" },
  "win32-arm64": { asset: "pdfium-win-arm64.tgz", from: "bin/pdfium.dll", to: "pdfium.dll", sha256: "9c659bf0cd9bdefcbf7ec0e4b1675c2961e0fdfd4ce097b411efd9742832fe06" },
  "linux-x64": { asset: "pdfium-linux-x64.tgz", from: "lib/libpdfium.so", to: "libpdfium.so", sha256: "b4766a6bf2856efbcc6c3cc7d6ae9022bdc6bb36ddc1acdd92d1f1873f773f4b" },
  "linux-arm64": { asset: "pdfium-linux-arm64.tgz", from: "lib/libpdfium.so", to: "libpdfium.so", sha256: "18bb6d568257b28d14f6c3b8bfb48caf73d4615b319ca4d43b424c2a03431d9f" },
  "darwin-x64": { asset: "pdfium-mac-x64.tgz", from: "lib/libpdfium.dylib", to: "libpdfium.dylib", sha256: "b29bbfe37efcad5b443fa3556c0485ec96fc1992d5b19d84df49d48fbed1d0d2" },
  "darwin-arm64": { asset: "pdfium-mac-arm64.tgz", from: "lib/libpdfium.dylib", to: "libpdfium.dylib", sha256: "44b7c6f55dd33454d0909728bd0adf6c86a8e141b36f07a6b6f50e228e1dfb46" },
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const resources = join(root, "src-tauri", "resources");
const licenses = join(resources, "pdfium-licenses");
const versionFile = join(resources, "pdfium.version");

function fail(message) {
  console.error(`fetch-pdfium: ${message}`);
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

const key = `${resolveTargetPlatform()}-${resolveTargetArch()}`;
const platform = PLATFORMS[key];
if (!platform) fail(`no PDFium build is pinned for ${key}. Supported: ${Object.keys(PLATFORMS).join(", ")}.`);

const upToDate = existsSync(join(resources, platform.to))
  && existsSync(licenses)
  && existsSync(versionFile)
  && readFileSync(versionFile, "utf8").trim() === `${VERSION} ${key}`;
if (upToDate) {
  console.log(`fetch-pdfium: ${platform.to} (${VERSION}) is already in place.`);
  process.exit(0);
}

const url = `https://github.com/bblanchon/pdfium-binaries/releases/download/${encodeURIComponent(VERSION)}/${platform.asset}`;
console.log(`fetch-pdfium: downloading ${url}`);
const response = await fetch(url);
if (!response.ok) fail(`download failed (${response.status} ${response.statusText}).`);
const archive = Buffer.from(await response.arrayBuffer());

const actual = createHash("sha256").update(archive).digest("hex");
if (actual !== platform.sha256) fail(`checksum mismatch for ${platform.asset}: expected ${platform.sha256}, got ${actual}.`);

const work = mkdtempSync(join(tmpdir(), "pdfium-"));
try {
  const file = join(work, platform.asset);
  writeFileSync(file, archive);
  // Relative archive name + cwd: an absolute Windows path (C:\...) makes
  // tar treat the drive letter as a remote host and fail.
  const extract = spawnSync("tar", ["-xzf", platform.asset], { cwd: work, stdio: "inherit" });
  if (extract.status !== 0) fail("could not unpack the archive (is `tar` installed?).");

  mkdirSync(resources, { recursive: true });
  cpSync(join(work, platform.from), join(resources, platform.to));

  // Ship the license of PDFium and of its bundled components next to the library.
  rmSync(licenses, { recursive: true, force: true });
  mkdirSync(licenses, { recursive: true });
  cpSync(join(work, "LICENSE"), join(licenses, "PDFIUM-LICENSE.txt"));
  const thirdParty = join(work, "licenses");
  if (existsSync(thirdParty)) {
    for (const name of readdirSync(thirdParty)) cpSync(join(thirdParty, name), join(licenses, name));
  }
  writeFileSync(versionFile, `${VERSION} ${key}\n`);
  console.log(`fetch-pdfium: installed ${platform.to} (${VERSION}) in src-tauri/resources.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
