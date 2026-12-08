import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { canMoveDestinationAside, replaceInstalledFile } from "./replace-file";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kulala-replace-"));
  dirs.push(dir);
  return dir;
}

describe("canMoveDestinationAside", () => {
  test("accepts Windows locks on an existing executable", () => {
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      expect(canMoveDestinationAside("win32", Object.assign(new Error(code), { code }))).toBe(true);
    }
    expect(
      canMoveDestinationAside("linux", Object.assign(new Error("EPERM"), { code: "EPERM" })),
    ).toBe(false);
    expect(
      canMoveDestinationAside("win32", Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
    ).toBe(false);
  });
});

describe("replaceInstalledFile", () => {
  test("moves a new file into an empty destination", async () => {
    const dir = tempDir();
    const dest = path.join(dir, "kulala-core.exe");
    const from = `${dest}.download`;
    await fs.promises.writeFile(from, "new");
    await replaceInstalledFile(from, dest);
    expect(await fs.promises.readFile(dest, "utf8")).toBe("new");
    expect(fs.existsSync(from)).toBe(false);
  });

  test("moves the existing Windows binary aside when rename is denied", async () => {
    const dir = tempDir();
    const dest = path.join(dir, "kulala-core.exe");
    const from = `${dest}.download`;
    await fs.promises.writeFile(dest, "old");
    await fs.promises.writeFile(from, "new");
    await fs.promises.writeFile(`${dest}.111.old`, "stale");
    const original = fs.promises.rename.bind(fs.promises);
    fs.promises.rename = (async (src: fs.PathLike, dst: fs.PathLike) => {
      if (String(src) === from && String(dst) === dest && fs.existsSync(dest)) {
        throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
      }
      return original(src, dst);
    }) as typeof fs.promises.rename;
    try {
      await replaceInstalledFile(from, dest, "win32");
    } finally {
      fs.promises.rename = original;
    }
    expect(await fs.promises.readFile(dest, "utf8")).toBe("new");
    expect(fs.existsSync(from)).toBe(false);
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".old"))).toEqual([]);
  });
});
