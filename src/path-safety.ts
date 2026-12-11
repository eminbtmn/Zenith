import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

export class ForbiddenPathError extends Error {}

export function getSafeCanonicalRoot(rootDir: string): string {
  const realRoot = realpathSync(path.resolve(rootDir));
  return realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
}

export function isInsideCanonicalRoot(candidatePath: string, safeCanonicalRoot: string): boolean {
  if (process.platform === "win32") {
    return candidatePath.toLowerCase().startsWith(safeCanonicalRoot.toLowerCase());
  }
  return candidatePath.startsWith(safeCanonicalRoot);
}

/**
 * Walks path segments between rootDir and targetPath, rejecting any symbolic link with ForbiddenPathError.
 */
export function assertNoSymlinkInChain(
  targetPath: string,
  rootDir: string,
  options?: { allowMissingLeaf?: boolean },
): void {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);

  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink()) {
    throw new ForbiddenPathError("Forbidden: root directory cannot be a symbolic link");
  }

  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (!relative || relative === ".") {
    return;
  }
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new ForbiddenPathError("Forbidden: path escapes root directory");
  }

  const segments = relative.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  const safeRoot = getSafeCanonicalRoot(resolvedRoot);

  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    const isLast = i === segments.length - 1;
    try {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        throw new ForbiddenPathError(`Forbidden: symbolic link not allowed (${segments[i]})`);
      }
      const realSegment = realpathSync(cursor);
      if (!isInsideCanonicalRoot(realSegment, safeRoot)) {
        throw new ForbiddenPathError(`Forbidden: junction or link escapes root (${segments[i]})`);
      }
    } catch (error) {
      if (error instanceof ForbiddenPathError) {
        throw error;
      }
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" && isLast && options?.allowMissingLeaf) {
        return;
      }
      throw error;
    }
  }
}

/**
 * Resolves the canonical target path inside rootDir while strictly rejecting symlinks and path escapes.
 */
export function assertCanonicalPathInsideRoot(
  candidatePath: string,
  rootDir: string,
  options?: { mustExist?: boolean },
): string {
  const safeRoot = getSafeCanonicalRoot(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);

  assertNoSymlinkInChain(resolvedCandidate, rootDir, {
    allowMissingLeaf: !options?.mustExist,
  });

  if (options?.mustExist) {
    const stat = lstatSync(resolvedCandidate);
    if (stat.isSymbolicLink()) {
      throw new ForbiddenPathError("Forbidden: symbolic link attachment rejected");
    }
    const realTarget = realpathSync(resolvedCandidate);
    if (!isInsideCanonicalRoot(realTarget, safeRoot)) {
      throw new ForbiddenPathError("Forbidden: path escapes safe root directory");
    }
    return realTarget;
  }

  const parentDir = path.dirname(resolvedCandidate);
  const realParent = realpathSync(parentDir);
  const realTarget = path.join(realParent, path.basename(resolvedCandidate));
  if (!isInsideCanonicalRoot(realTarget, safeRoot)) {
    throw new ForbiddenPathError("Forbidden: path escapes safe root directory");
  }
  return realTarget;
}
