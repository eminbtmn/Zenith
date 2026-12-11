import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const explicitArg = process.argv[2]?.trim();

  const candidates = explicitArg
    ? [path.resolve(explicitArg)]
    : [
        path.join(repoRoot, "android-remote", "app", "build", "outputs", "apk", "release", "app-release.apk"),
        path.join(repoRoot, "android-remote", "app", "build", "outputs", "apk", "release", "app-release-unsigned.apk"),
      ];

  const target = candidates.find((p) => existsSync(p));
  if (!target) {
    console.error("[checksum:apk] Release APK not found. Checked:");
    for (const candidate of candidates) {
      console.error(`  - ${candidate}`);
    }
    console.error("Build the APK first (./gradlew :app:assembleRelease) or pass an APK path argument.");
    process.exit(1);
  }

  const digest = await sha256File(target);
  console.log(`${digest}  Zenith.apk`);
  console.error(`[checksum:apk] Computed SHA256 for ${path.basename(target)}`);
}

main().catch((err) => {
  console.error("[checksum:apk] Failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
