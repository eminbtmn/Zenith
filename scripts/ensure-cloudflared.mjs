import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, renameSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const ASSET_NAME = "cloudflared-windows-amd64.exe";
const LATEST_RELEASE_API = "https://api.github.com/repos/cloudflare/cloudflared/releases/latest";

function findExistingCloudflared(repoRoot) {
  const localPath = path.join(repoRoot, "cloudflared.exe");
  if (existsSync(localPath)) {
    return localPath;
  }

  const probe = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["cloudflared"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (probe.status === 0 && probe.stdout?.trim()) {
    return probe.stdout.trim().split(/\r?\n/)[0];
  }

  const homeFallback = path.join(os.homedir(), "cloudflared.exe");
  if (existsSync(homeFallback)) {
    return homeFallback;
  }

  return null;
}

function extractDigestFromAsset(asset) {
  const rawDigest = typeof asset?.digest === "string" ? asset.digest.trim() : "";
  const match = rawDigest.match(/^sha256:([a-fA-F0-9]{64})$/);
  return match ? match[1].toLowerCase() : null;
}

function extractDigestFromBody(body, assetName) {
  if (typeof body !== "string" || !body) return null;
  const escaped = assetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`${escaped}[^a-fA-F0-9]{1,40}([a-fA-F0-9]{64})`, "i"),
    new RegExp(`([a-fA-F0-9]{64})[^a-fA-F0-9]{1,40}${escaped}`, "i"),
  ];
  for (const re of patterns) {
    const m = body.match(re);
    if (m?.[1]) {
      return m[1].toLowerCase();
    }
  }
  return null;
}

async function fetchExpectedSha256() {
  const res = await fetch(LATEST_RELEASE_API, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Zenith-Launcher",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub release metadata request failed (HTTP ${res.status})`);
  }

  const release = await res.json();
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const targetAsset = assets.find((a) => a?.name === ASSET_NAME);
  if (!targetAsset) {
    throw new Error(`Release asset "${ASSET_NAME}" not found in latest cloudflared release.`);
  }

  const digest =
    extractDigestFromAsset(targetAsset) ||
    extractDigestFromBody(release?.body, ASSET_NAME);

  if (!digest) {
    throw new Error(
      `Could not verify official SHA256 digest for "${ASSET_NAME}" from GitHub release metadata. Refusing unverified download.`,
    );
  }

  const downloadUrl =
    typeof targetAsset.browser_download_url === "string" &&
    targetAsset.browser_download_url.startsWith("https://")
      ? targetAsset.browser_download_url
      : `https://github.com/cloudflare/cloudflared/releases/latest/download/${ASSET_NAME}`;

  return {
    tagName: typeof release?.tag_name === "string" ? release.tag_name : "latest",
    downloadUrl,
    expectedSha256: digest,
  };
}

async function downloadAndVerify(downloadUrl, tempPath, destPath, expectedSha256) {
  const response = await fetch(downloadUrl, {
    headers: { "User-Agent": "Zenith-Launcher" },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download cloudflared binary (HTTP ${response.status}).`);
  }

  const hash = createHash("sha256");
  const fileStream = createWriteStream(tempPath);

  await new Promise((resolve, reject) => {
    const nodeStream = Readable.fromWeb(response.body);
    nodeStream.on("data", (chunk) => {
      hash.update(chunk);
    });
    nodeStream.on("error", (err) => {
      fileStream.destroy();
      reject(err);
    });
    fileStream.on("error", reject);
    fileStream.on("finish", resolve);
    nodeStream.pipe(fileStream);
  });

  const actualSha256 = hash.digest("hex").toLowerCase();
  if (actualSha256 !== expectedSha256.toLowerCase()) {
    rmSync(tempPath, { force: true });
    throw new Error(
      `SHA256 verification failed!\n  Expected: ${expectedSha256}\n  Actual:   ${actualSha256}\nDeleted unverified temporary download.`,
    );
  }

  renameSync(tempPath, destPath);
  return actualSha256;
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");

  const existing = findExistingCloudflared(repoRoot);
  if (existing) {
    console.log(`[cloudflared] Found binary: ${existing}`);
    return;
  }

  const destPath = path.join(repoRoot, "cloudflared.exe");
  const tempPath = path.join(repoRoot, `cloudflared.exe.${process.pid}.tmp`);

  try {
    console.log("[cloudflared] Fetching official SHA256 checksum from GitHub Releases...");
    const { tagName, downloadUrl, expectedSha256 } = await fetchExpectedSha256();
    console.log(`[cloudflared] Downloading ${ASSET_NAME} (${tagName})...`);
    const verified = await downloadAndVerify(downloadUrl, tempPath, destPath, expectedSha256);
    console.log(`[cloudflared] SHA256 verified: ${verified}`);
    console.log(`[cloudflared] Saved to ${destPath}`);
  } catch (err) {
    rmSync(tempPath, { force: true });
    console.error(
      `[cloudflared] ERROR: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
}

main();
