#!/usr/bin/env node
/** filmbox command line. Every command prints exactly one JSON object on stdout:
 *
 *    {"ok": true, "data": ...}
 *    {"ok": false, "error": {"code": "...", "message": "...", "hint": "..."}}
 *
 *  Everything else goes to stderr. Exit 0 on success, 2 on a usage error, 1 on any other. */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Command, CommanderError, InvalidArgumentError } from "commander";
import { type AddOptions, addSources } from "./commands/add.ts";
import { type GetOptions, getClip } from "./commands/get.ts";
import { searchFilms } from "./commands/search.ts";
import { listShots } from "./commands/shots.ts";
import { DISK_FULL, diskFailure, Failure } from "./core/failure.ts";
import { Library } from "./core/library.ts";
import { createProviders } from "./providers/index.ts";

const print = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr); // a library's print must not break the reply

const args = process.argv.slice(2);
const split = args.includes("--") ? args.indexOf("--") : args.length;
const ytDlpOptions = args.slice(split + 1);
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

let reply: unknown;

/** A command's work, whose result is the reply. */
function answer<A extends unknown[]>(work: (...args: A) => unknown) {
  return async (...args: A) => {
    reply = await work(...args);
  };
}

const program = new Command("filmbox")
  .description("Find the line a film character says and cut its scene. Every reply is one JSON object.")
  .version(version, "--version")
  .configureOutput({ writeOut: print, writeErr: () => {} })
  .configureHelp({ helpWidth: 110 })
  .exitOverride()
  .addHelpText(
    "after",
    "\nyt-dlp options, such as a login or a proxy, go after --: filmbox add <url> -- --proxy <url>",
  );

const OFFLINE = ["line", "shots"];
program.hook("preAction", (_, command) => {
  if (ytDlpOptions.length && OFFLINE.includes(command.name()))
    throw new Failure("usage", `'${command.name()}' takes no yt-dlp options after --`);
});

const search = program.command("search").description("find a film by its name, or a line by its words");

search
  .command("film")
  .description("find a film by its name on every provider; add a url it gives to read the film")
  .argument("<title...>")
  .option("--limit <n>", "most films of each provider", toCount, 5)
  .action(
    answer((title: string[], { limit }: { limit: number }) =>
      searchFilms(createProviders(ytDlpOptions), toWords(title), limit),
    ),
  );

search
  .command("line")
  .description("search what is said in every clip of the library, accents optional; offline")
  .argument("<words...>")
  .option("--limit <n>", "most lines", toCount, 20)
  .action(answer((words: string[], { limit }: { limit: number }) => new Library().searchLines(toWords(words), limit)));

program
  .command("add")
  .description("add clips to the library and read what is said in them; with no source, what is new in the saved ones")
  .argument("[source...]", "a channel, playlist, series or video url, 'ytsearch20:<words>', or a file")
  .option("--match <words>", "only clips whose title has one of these: 'break up, regret'", "")
  .option("--limit <n>", "most clips read in this run", toCount, 30)
  .option("--lang <code>", "subtitle language wanted", "en")
  .option("--long", "also read clips over 20 minutes without captions, and try again those skipped before", false)
  .action(
    answer((sources: string[], options: AddOptions) =>
      addSources(new Library(), createProviders(ytDlpOptions), sources, options),
    ),
  );

program
  .command("get")
  .description("fetch a clip, or a section of it, with its subtitles; times are seconds, m:ss or h:mm:ss")
  .argument("<clip>", "a clip of the library, a video url or a file")
  .option("-o, --out <folder>", "where to write", toPath, resolve("."))
  .option("--name <name>", "name of the files, without an ending", toName)
  .option("--from <time>", "start of the section")
  .option("--to <time>", "end of the section")
  .option("--lang <code>", "subtitle language wanted", "en")
  .option("--no-logo", "fill the logos burned into the picture; for a section of a whole film's file")
  .action(
    answer((clip: string, options: GetOptions) => getClip(new Library(), createProviders(ytDlpOptions), clip, options)),
  );

program
  .command("shots")
  .description("list a file's shots with what is said over each, and draw contact sheets")
  .argument("<file>", undefined, toPath)
  .action(answer(listShots));

function toCount(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new InvalidArgumentError("Give a whole number above 0.");
  return Number(value);
}

function toName(value: string): string {
  if (!/^[\p{L}\p{N}_-]+$/u.test(value)) throw new InvalidArgumentError("Use letters, digits, '_' and '-' only.");
  return value;
}

function toPath(value: string): string {
  return resolve(value);
}

function toWords(words: string[]): string {
  const text = words.join(" ").trim();
  if (!text) throw new Failure("usage", "give words to look for");
  return text;
}

function toFailure(error: unknown): Failure {
  if (error instanceof Failure) return error;
  if (error instanceof CommanderError) {
    const message = error.code === "commander.help" ? "no command" : error.message.replace(/^error: /, "");
    return new Failure("usage", message, "run: filmbox --help");
  }
  const { code = "", message } = error as NodeJS.ErrnoException;
  if (DISK_FULL.test(`${code} ${message}`)) return diskFailure(message);
  console.error(error);
  return new Failure("bug", String(error), "report it: https://github.com/immark7/filmbox/issues");
}

function finish(result: object, exitCode: number): void {
  print(`${JSON.stringify(result)}\n`, () => process.exit(exitCode));
}

try {
  await program.parseAsync(args.slice(0, split), { from: "user" });
  finish({ ok: true, data: reply }, 0);
} catch (error) {
  if (error instanceof CommanderError && error.exitCode === 0) process.exit(0); // --help or --version was printed
  const { code, message, hint } = toFailure(error);
  finish({ ok: false, error: { code, message, hint } }, code === "usage" ? 2 : 1);
}
