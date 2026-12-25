/** The yt-dlp program: the one on PATH, else the official binary, which needs no Python. */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { Failure } from "./failure.ts";
import { fetchBytes } from "./http.ts";
import { findOnPath } from "./process.ts";
import { dataDir, writeWhole } from "./storage.ts";

const RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
const FRESH = 14 * 24 * 3600 * 1000; // sites change often: a binary of our own is fetched again after two weeks

const ASSETS: Record<string, string> = {
  "linux x64": "yt-dlp_linux",
  "linux arm64": "yt-dlp_linux_aarch64",
  "darwin x64": "yt-dlp_macos",
  "darwin arm64": "yt-dlp_macos",
  "win32 x64": "yt-dlp.exe",
  "win32 arm64": "yt-dlp_arm64.exe",
};

let ready: Promise<string> | undefined;

export function ytDlpPath(): Promise<string> {
  ready ??= Promise.resolve(findOnPath("yt-dlp") ?? installBinary());
  return ready;
}

async function installBinary(): Promise<string> {
  const file = join(dataDir("bin"), process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  const fetchedAt = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (fetchedAt && Date.now() - fetchedAt < FRESH) return file;
  const asset = ASSETS[`${process.platform} ${process.arch}`];
  if (!asset) throw new Failure("setup", `no yt-dlp binary for ${process.platform} ${process.arch}`, "install yt-dlp");
  console.error("fetching yt-dlp (about 40 MB)");
  try {
    const [bytes, sums] = await Promise.all([
      fetchBytes(RELEASE + asset, "yt-dlp"),
      fetchBytes(`${RELEASE}SHA2-256SUMS`, "yt-dlp's checksum"),
    ]);
    const sum = createHash("sha256").update(bytes).digest("hex");
    if (!sums.toString("utf8").split("\n").includes(`${sum}  ${asset}`))
      throw new Failure("setup", "yt-dlp arrived with a wrong checksum", "check the network");
    writeWhole(file, bytes, 0o755);
  } catch (error) {
    if (!fetchedAt) throw error;
    console.error(`keeping the old yt-dlp: ${(error as Error).message}`);
  }
  return file;
}
