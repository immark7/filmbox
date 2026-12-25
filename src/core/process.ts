/** Running other programs, and leaving nothing behind when filmbox stops. */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";

const children = new Set<ChildProcess>();
const folders = new Set<string>();

const GROUPS = process.platform !== "win32"; // a child leads its own group, so that what it started stops with it

process.on("exit", () => {
  for (const child of children) killTree(child);
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(130));

function killTree(child: ChildProcess): void {
  try {
    if (GROUPS && child.pid) process.kill(-child.pid, "SIGKILL");
    else child.kill();
  } catch {
    // it has just ended by itself
  }
}

interface Done {
  code: number;
  out: Buffer;
  err: string;
}

interface RunOptions {
  env?: NodeJS.ProcessEnv;
  /** Gets the output as it comes; `out` is then empty. */
  onData?: (chunk: Buffer) => void | Promise<void>;
  /** Gets the messages as they come. */
  onMessage?: (text: string) => void;
}

export async function run(program: string, args: string[], options: RunOptions = {}): Promise<Done> {
  const env = options.env ?? process.env;
  const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env, detached: GROUPS });
  children.add(child);
  const ended = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  ended.catch(() => {}); // it is awaited below, after the output
  let err = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    err += text;
    options.onMessage?.(text);
  });
  const out: Buffer[] = [];
  try {
    for await (const chunk of child.stdout) {
      if (options.onData) await options.onData(chunk);
      else out.push(chunk);
    }
    return { code: await ended, out: Buffer.concat(out), err };
  } finally {
    children.delete(child);
  }
}

/** Where `program` is, when it is installed. */
export function findOnPath(program: string): string | undefined {
  const name = process.platform === "win32" ? `${program}.exe` : program;
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .map((folder) => join(folder, name))
    .find(existsSync);
}

/** Gives `work` a new folder in `parent`, removed when it ends. */
export async function withTempFolder<T>(parent: string, work: (folder: string) => Promise<T>): Promise<T> {
  const folder = mkdtempSync(join(parent, ".filmbox-"));
  folders.add(folder);
  try {
    return await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    folders.delete(folder);
  }
}
