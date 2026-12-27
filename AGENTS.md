# filmbox — Repo Rulebook

filmbox is a CLI on top of yt-dlp that finds the line a film character says and cuts its scene, for agents. The
commands are in `README.md` and `--help`; the agent workflow is `skills/filmbox/SKILL.md`.

## Layout

TypeScript, ESM, Node 24 or later; `tsc` builds `src/` into `dist/`. An import goes only down this list, and
`pnpm check` fails on one that goes up, or in a circle.

| Folder | Owns |
| --- | --- |
| `src/cli.ts` | The commands' arguments, the one JSON reply, exit codes. stdout is swapped for stderr while a command runs, so only the reply reaches it |
| `src/commands/` | One file per command: what it does, step by step. Knows no site |
| `src/readers/` | What is said in a video, whatever the site: `dialogue.ts` picks between `captions.ts`, `ocr.ts` and `speech.ts` |
| `src/providers/` | One file per site: everything it can do. `provider.ts` is the interface, `index.ts` the list. A provider never imports another |
| `src/providers/utils/` | What providers share, one file per way a site gives its videos: `ytdlp-site.ts`, `stream.ts`. Nothing else goes here |
| `src/core/` | What the rest stands on: the library, subtitles, failures, the data folder, and the only modules that run yt-dlp (`ytdlp.ts`) and ffmpeg (`ffmpeg.ts`) |

To add a site: a file in `src/providers/` and its name in `index.ts`. To add a command: a file in `src/commands/` and its
arguments in `src/cli.ts`. To add a way of reading: a file in `src/readers/` and its place in `dialogue.ts`.

## Rules

- **A name says what it does.** A function is a verb and its object (`listClips`, `measureDuration`); one word never means
  two things in the repository.
- **Check at the edge, once.** `commander` checks arguments, `zod` what a site's API answers. Code inside trusts its
  types.
- **The tool vouches for a clip; the caller judges taste.** A reply holds only what the caller acts on. A check on
  size, length or availability belongs here, never in a field for the caller to check.
- **An error code is an action.** `usage`, `clip`, `setup`, `bug`: a new code needs a new thing for the caller to do.
- **Only `search film`, `add` and `get` go online.** `search line` and `shots` never do, and start nothing slow by
  surprise.
- **A site is a provider.** What is particular to one site is in its file in `src/providers/` and nowhere else. The file
  names every function, its own or a shared one: no base class, no spread. Nothing for DRM.
- **The install stays light.** A new dependency replaces more code than it brings; speech is an optional peer. yt-dlp and
  ffmpeg are run, never wrapped in a package of someone else's.
- **Replies, options and file names are a contract.** A change goes in `CHANGELOG.md`. A change to
  the index tables raises `INDEX`; it is then rebuilt from `texts/`.
- **One skill, many agents.** `skills/filmbox/SKILL.md` is the only text for agents; a plugin manifest only describes
  it. A plugin does not install the program, so the skill says how.
- **Tests are for what goes wrong unseen**: playlists, subtitles, the library. They are in `test/`, need no network and run
  in `pnpm check`. Everything else is verified on real videos, a download from each provider included.

## Verify

```bash
pnpm install && pnpm format && pnpm check && pnpm build
pnpm try youtube "a film name"   # each provider: search, list, metadata, subtitles, download
pnpm try filmbox "a film name"
export FILMBOX_HOME=$(mktemp -d)
node dist/cli.js add "https://www.youtube.com/watch?v=8Iu1jpmNA7A" --lang vi   # its subtitles are in the picture
node dist/cli.js search line "me oi"
node dist/cli.js get 8Iu1jpmNA7A --from 0:01 --to 0:12 -o "$FILMBOX_HOME" --name s
node dist/cli.js shots "$FILMBOX_HOME/s.mp4"
```

Also fetch a section of a clip longer than five minutes: ffmpeg then reads from the site itself, which is where a
picture once went missing.

## Release

Raise `version` in `package.json`, `plugin.json` and `.claude-plugin/plugin.json` (CI fails when they differ), add it to
`CHANGELOG.md`, merge, then push the tag `v<version>`: `.github/workflows/release.yml` attaches the built package to a
GitHub release, which is what the README installs.
