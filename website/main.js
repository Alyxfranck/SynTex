const REPO = "Alyxfranck/SynTex";
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;

const SCREENSHOTS = {
  split: {
    src: "./assets/screenshot-split.png",
    alt: "SynTex showing a PDF document and Markdown editor side by side",
  },
  pdf: {
    src: "./assets/screenshot-pdf.png",
    alt: "SynTex PDF workspace with bookmarks and dark mode",
  },
};

function detectOs() {
  const ua = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (ua.includes("win")) return "windows";
  if (ua.includes("mac")) return "macos";
  if (ua.includes("linux") || ua.includes("x11")) return "linux";
  return "unknown";
}

function formatSize(bytes) {
  if (!bytes || Number.isNaN(bytes)) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function classifyAsset(asset) {
  const name = asset.name.toLowerCase();
  if (name.endsWith(".exe")) return { os: "windows", label: "Windows Installer (.exe)", priority: 1 };
  if (name.endsWith(".msi")) return { os: "windows", label: "Windows MSI (.msi)", priority: 2 };
  if (name.endsWith(".dmg")) {
    const isArm = name.includes("aarch64") || name.includes("arm64");
    const isIntel = name.includes("x64") || name.includes("x86_64");
    const label = isArm
      ? "macOS Apple Silicon (.dmg)"
      : isIntel
        ? "macOS Intel (.dmg)"
        : "macOS Installer (.dmg)";
    return { os: "macos", label, priority: isArm ? 1 : 2 };
  }
  if (name.endsWith(".appimage")) return { os: "linux", label: "Linux AppImage (.AppImage)", priority: 1 };
  if (name.endsWith(".deb")) return { os: "linux", label: "Debian / Ubuntu (.deb)", priority: 2 };
  if (name.endsWith(".rpm")) return { os: "linux", label: "Fedora / RHEL (.rpm)", priority: 3 };
  return null;
}

function renderLinks(containerId, items) {
  const container = document.getElementById(containerId);
  if (!container || items.length === 0) return;
  container.replaceChildren();
  for (const item of items) {
    const link = document.createElement("a");
    link.className = "download-link";
    link.href = item.url;

    const label = document.createElement("span");
    label.textContent = item.label;

    const size = document.createElement("small");
    size.textContent = formatSize(item.size);

    link.append(label, size);
    container.append(link);
  }
}

function setupShowcaseTabs() {
  const image = document.getElementById("showcase-image");
  const tabs = document.querySelectorAll(".showcase-tab");
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const key = tab.getAttribute("data-shot");
      const shot = key ? SCREENSHOTS[key] : null;
      if (!shot || !image) return;
      image.setAttribute("src", shot.src);
      image.setAttribute("alt", shot.alt);
      for (const other of tabs) {
        const active = other === tab;
        other.classList.toggle("active", active);
        other.setAttribute("aria-selected", String(active));
      }
    });
  }
}

async function loadLatestRelease() {
  const os = detectOs();
  const badge = document.getElementById("release-badge");
  const status = document.getElementById("release-status");
  const primaryButton = document.getElementById("primary-download");
  const primaryLabel = document.getElementById("primary-download-label");
  const primaryMeta = document.getElementById("primary-download-meta");

  const card = document.querySelector(`.download-card[data-os="${os}"]`);
  if (card) card.classList.add("recommended");

  try {
    const response = await fetch(LATEST_RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const release = await response.json();
    const version = release.tag_name || release.name || "Latest";

    const grouped = { windows: [], macos: [], linux: [] };
    for (const asset of release.assets || []) {
      const info = classifyAsset(asset);
      if (!info) continue;
      grouped[info.os].push({
        label: info.label,
        url: asset.browser_download_url,
        size: asset.size,
        priority: info.priority,
      });
    }

    for (const key of Object.keys(grouped)) {
      grouped[key].sort((a, b) => a.priority - b.priority);
    }

    renderLinks("downloads-windows", grouped.windows);
    renderLinks("downloads-macos", grouped.macos);
    renderLinks("downloads-linux", grouped.linux);

    if (badge) badge.textContent = `${version} · Windows, macOS & Linux`;
    if (status) status.textContent = `Latest version: ${version}`;

    const best = grouped[os]?.[0];
    if (best && primaryButton && primaryLabel) {
      primaryButton.setAttribute("href", best.url);
      primaryLabel.textContent = `Download for ${os === "macos" ? "macOS" : os === "windows" ? "Windows" : "Linux"}`;
      if (primaryMeta) {
        primaryMeta.textContent = `${version} · ${best.label} (${formatSize(best.size)})`;
      }
    } else if (primaryButton) {
      primaryButton.setAttribute("href", release.html_url || RELEASES_PAGE);
    }
  } catch {
    if (status) {
      status.textContent = "Releases will appear here automatically once the first version is published on GitHub.";
    }
    if (primaryButton) primaryButton.setAttribute("href", RELEASES_PAGE);
  }
}

setupShowcaseTabs();
void loadLatestRelease();
