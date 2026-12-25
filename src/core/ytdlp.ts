/** The only module that runs yt-dlp. It knows no provider: a provider asks it. */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Span } from "./clip.ts";
import { DISK_FULL, Failure } from "./failure.ts";
import { ffmpegPath } from "./ffmpeg.ts";
import { run, withTempFolder } from "./process.ts";
import { withLocalProxy } from "./proxy.ts";
import { dataDir } from "./storage.ts";
import { type Cue, parseSubtitles } from "./subtitles.ts";
import { ytDlpPath } from "./ytdlp-binary.ts";

const LIST_MAX = 1500; // newest entries of one source

/** The parts of yt-dlp's JSON that are read here. */
export interface YtDlpInfo {
  id: string;
  url?: string;
  webpage_url?: string;
  extractor?: string;
  extractor_key?: string;
  ie_key?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  playlist_channel?: string;
  duration?: number;
  language?: string;
  formats?: { height?: number }[];
  /** Tracks that came with the video, by language. */
  subtitles?: Record<string, unknown>;
  /** What the site itself heard, by language. */
  automatic_captions?: Record<string, unknown>;
  entries?: (YtDlpInfo | null)[];
}

export class YtDlpClient {
  private readonly options: string[];

  /** `options` are those a person gave after `--`: a login, a proxy. */
  constructor(options: string[] = []) {
    if (options[0] && !options[0].startsWith("-"))
      throw new Failure("usage", `not a yt-dlp option: ${options[0]}`, "put the url before --");
    this.options = options;
  }

  /** What is at `target`: the entries of a list, or one video. */
  list(target: string): Promise<YtDlpInfo> {
    return this.fetchInfo(["--flat-playlist", "--playlist-end", `${LIST_MAX}`, target]);
  }

  /** Everything yt-dlp knows about the video at `url`, or no more than that it is a list. */
  getVideoInfo(url: string): Promise<YtDlpInfo> {
    return this.fetchInfo(["--no-playlist", "--flat-playlist", "--playlist-end", "1", url]);
  }

  /** The track `key` of a video, from its `subtitles` or its `automatic_captions`. */
  readTrack(info: YtDlpInfo, kind: "subtitles" | "automatic_captions", key: string): Promise<Cue[]> {
    return withTempFolder(dataDir(), async (folder) => {
      const write = kind === "subtitles" ? "--write-subs" : "--write-auto-subs";
      const pattern = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // json3 has YouTube's rolling captions without their repeats
      const wanted = [write, "--sub-langs", pattern, "--sub-format", "json3/vtt/srt", "--skip-download"];
      await this.runOn(info, folder, [...wanted, "-o", join(folder, "text.%(ext)s")]);
      const file = readdirSync(folder).find((name) => /^text\..*(json3|vtt|srt)$/.test(name));
      if (!file) return [];
      const text = readFileSync(join(folder, file), "utf8");
      return removeNoise(file.endsWith("json3") ? parseJson3(text) : parseSubtitles(text));
    });
  }

  /** Downloads the video, or only `span` of it, into `folder`, at most `height` high. */
  async download(info: YtDlpInfo, folder: string, height: number, span?: Span): Promise<string> {
    const low = `[height<=${height}]`;
    const format = `bv*${low}[ext=mp4]+ba[ext=m4a]/b${low}[ext=mp4]/bv*${low}+ba/b${low}/b`;
    const args = ["-f", format, "--merge-output-format", "mp4", "--force-overwrites"];
    args.push("-o", join(folder, "video.%(ext)s"));
    // At one height a plain file comes before an m3u8 stream, whose sections can lose their picture.
    args.push("-S", "res,proto,vcodec:h264");
    if (span) args.push("--download-sections", `*${span[0]}-${span[1]}`, "--force-keyframes-at-cuts");
    args.push("--no-simulate", "--print", "after_move:filepath");
    // yt-dlp leaves a section to ffmpeg, which then reads from the site itself
    const printed = await (span
      ? withLocalProxy((env) => this.runOn(info, folder, args, env))
      : this.runOn(info, folder, args));
    const file = printed.trim().split("\n").at(-1);
    if (!file) throw new Failure("clip", "yt-dlp fetched no file");
    return file;
  }

  /** Downloads every part that the playlist `file` names, one after another in one file. */
  async downloadPlaylist(file: string, folder: string): Promise<string> {
    const stream = join(folder, "stream.ts");
    const whole = ["--abort-on-unavailable-fragments", "--fixup", "never", "--concurrent-fragments", "4"];
    await this.run(["--enable-file-urls", ...whole, "--force-overwrites", "-o", stream, pathToFileURL(file).href]);
    return stream;
  }

  private async fetchInfo(args: string[]): Promise<YtDlpInfo> {
    const printed = await this.run(["-J", ...args]);
    try {
      const info = JSON.parse(printed) as YtDlpInfo | null;
      if (info) return info;
    } catch {
      // more than one answer, or none
    }
    throw new Failure("clip", `nothing found at ${args.at(-1)}`);
  }

  /** Runs yt-dlp on a video it already looked up, which saves asking the site again. */
  private runOn(info: YtDlpInfo, folder: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
    const file = join(folder, "info.json");
    writeFileSync(file, JSON.stringify(info));
    return this.run(["--load-info-json", file, ...args], env);
  }

  /** What yt-dlp prints. Its messages go to stderr: stdout carries only the reply. */
  private async run(args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<string> {
    const program = await ytDlpPath();
    // The person's own yt-dlp settings could change what is printed; their plugins still load.
    const always = ["--ignore-config", "--no-progress", "--color", "never"];
    const tools = ["--ffmpeg-location", await ffmpegPath(), "--js-runtimes", `node:${process.execPath}`];
    return withTempFolder(dataDir("bin"), async (folder) => {
      // The binary unpacks itself into the temporary folder, and leaves that behind when it is stopped.
      const env = { ...process.env, ...extraEnv, TMPDIR: folder, TEMP: folder, TMP: folder };
      const onMessage = (text: string) => void process.stderr.write(text);
      const done = await run(program, [...always, ...tools, ...this.options, ...args], { env, onMessage });
      if (done.code) throw toFailure(done.err, done.code);
      return done.out.toString("utf8");
    });
  }
}

/** The cues without what nobody says: `[Music]`, and `>>` where the speaker changes. */
function removeNoise(cues: Cue[]): Cue[] {
  const clean = (text: string) =>
    text
      .replace(/\[[^\]]*\]|>>+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  return cues.map((cue) => ({ ...cue, text: clean(cue.text) })).filter((cue) => cue.text);
}

interface Json3 {
  events?: { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }[];
}

function parseJson3(text: string): Cue[] {
  return ((JSON.parse(text) as Json3).events ?? []).map((event) => {
    const start = (event.tStartMs ?? 0) / 1000;
    const said = (event.segs ?? []).map((segment) => segment.utf8 ?? "").join("");
    return { start, end: start + (event.dDurationMs ?? 0) / 1000, text: said };
  });
}

const SETUP: [RegExp, string][] = [
  [/ffmpeg is not installed|ffmpeg exited with code -/i, "install ffmpeg"],
  [/not a bot|HTTP Error 429/i, "the site limits this machine: wait a few hours; do not retry in a loop"],
  [DISK_FULL, "free some disk space"],
  [/name resolution|Failed to resolve|getaddrinfo|unreachable|Connection refused|timed out/i, "check the network"],
];

/** What yt-dlp said, as what to do about it. */
function toFailure(said: string, code: number): Failure {
  const lines = said.trim().split("\n");
  const line = lines.findLast((text) => /error:/i.test(text)) ?? lines.at(-1) ?? "";
  const message = line.replace(/^ERROR: /, "") || "yt-dlp failed";
  if (code === 2) return new Failure("usage", message, "check the options after --");
  const setup = SETUP.find(([pattern]) => pattern.test(said));
  if (setup) return new Failure("setup", message, setup[1]);
  if (/Unsupported URL|is not a valid URL/.test(message))
    return new Failure("usage", message, "no provider knows this site; see 'Adding a site' in the README");
  return new Failure("clip", message);
}
