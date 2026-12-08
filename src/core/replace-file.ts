import * as fs from "node:fs";
import * as path from "node:path";

// Windows denies replacing an existing executable, including one that is still
// running (EPERM on rename). A loaded image can be renamed, so move it aside
// and then move the download into place.
export async function replaceInstalledFile(
  from: string,
  to: string,
  platform = process.platform,
): Promise<void> {
  const error = await renameReplacing(from, to, platform);
  if (!error) return;
  if (!canMoveDestinationAside(platform, error) || !fs.existsSync(to)) {
    throw error;
  }
  await moveDestinationAside(from, to);
}

export function canMoveDestinationAside(platform: string, error: unknown): boolean {
  if (platform !== "win32") return false;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

async function renameReplacing(from: string, to: string, platform: string): Promise<unknown> {
  const attempts = platform === "win32" ? 3 : 1;
  let error: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return undefined;
    } catch (caught) {
      error = caught;
      if (!canMoveDestinationAside(platform, caught)) return caught;
      if (attempt + 1 < attempts) await delay(50 * (attempt + 1));
    }
  }
  return error;
}

async function moveDestinationAside(from: string, to: string): Promise<void> {
  const stale = `${to}.${process.pid}.${Date.now()}.old`;
  await fs.promises.rename(to, stale);
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    await fs.promises.rename(stale, to).catch(() => {});
    throw error;
  }
  await fs.promises.rm(stale, { force: true }).catch(() => {});
  await removeStaleCopies(to);
}

async function removeStaleCopies(dest: string): Promise<void> {
  const dir = path.dirname(dest);
  const prefix = `${path.basename(dest)}.`;
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return;
  }
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && name.endsWith(".old"))
      .map((name) => fs.promises.rm(path.join(dir, name), { force: true }).catch(() => {})),
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
