/** Where filmbox keeps what it knows and what it fetches: the user's data folder, or `FILMBOX_HOME`. */

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** A folder in filmbox's data folder, made when it is missing. */
export function dataDir(...parts: string[]): string {
  const custom = process.env.FILMBOX_HOME;
  const folder = join(custom ? resolve(custom) : join(userDataDir(), "filmbox"), ...parts);
  mkdirSync(folder, { recursive: true });
  return folder;
}

function userDataDir(): string {
  if (process.platform === "win32") return process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support");
  return process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
}

/** Writes `file` in one step, so that a run that is stopped leaves no half of it. */
export function writeWhole(file: string, bytes: Buffer, mode?: number): void {
  writeFileSync(`${file}.new`, bytes, { mode });
  renameSync(`${file}.new`, file);
}
