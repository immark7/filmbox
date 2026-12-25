/** Video files on this machine. */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { Failure } from "../core/failure.ts";
import { cutSection, probe } from "../core/ffmpeg.ts";
import type { Metadata, Provider } from "./provider.ts";

interface FileMetadata extends Metadata {
  path: string;
}

export const file: Provider<FileMetadata> = {
  name: "file",
  owns: (target) => isFile(target) || !target.includes(":"),

  async listClips(target) {
    if (!isFile(target))
      throw new Failure("usage", `no such file: ${target}`, "a source is a url, 'ytsearch20:<words>' or a file");
    const url = resolve(target);
    const { duration } = await probe(url);
    const id = `file-${createHash("sha1").update(url).digest("hex").slice(0, 8)}`;
    return { clips: [{ id, url, title: titleOf(url), channel: null, duration }], growing: false };
  },

  async getMetadata(path) {
    if (!isFile(path)) throw new Failure("clip", `no such clip or file: ${path}`);
    const { duration, height } = await probe(path);
    return { title: titleOf(path), channel: null, duration, height, subtitles: [], path };
  },

  async download({ path }, folder, _height, span) {
    if (!span) return path;
    const section = join(folder, "section.mp4");
    await cutSection(path, section, span);
    return section;
  },
};

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function titleOf(path: string): string {
  return basename(path, extname(path));
}
