# filmbox

Find the line a film character says, and cut the scene it is in.

## Install

Needs Node 24 or later.

```bash
npm install -g https://github.com/immark7/filmbox/releases/latest/download/filmbox.tgz
```

## How to use

Find where someone calls "mẹ ơi" (mum) in the drama *Welcome to Samdal-ri*:

```bash
# 1. Find the film
filmbox search film "Chào mừng đến Samdal-ri"

# 2. Read its Vietnamese subtitles into your library (slow, done once)
filmbox add "https://www.youtube.com/watch?v=8Iu1jpmNA7A" --lang vi

# 3. Find the line: it is in clip 8Iu1jpmNA7A, at 0:19
filmbox search line "mẹ ơi"

# 4. Cut the scene to me-oi.mp4
filmbox get 8Iu1jpmNA7A --from 0:17 --to 0:27 --name me-oi

# 5. See what is in the scene
filmbox shots me-oi.mp4
```

A logo is burned into the film? Fetch the whole film, then cut the scene from its file with `--no-logo`. Look at
`me-oi.logo.jpg` to see the picture before and after:

```bash
filmbox get 8Iu1jpmNA7A --name film
filmbox get film.mp4 --from 0:17 --to 0:27 --name me-oi --no-logo
```

## Project structure

```text
filmbox/
├── src/
│   ├── cli.ts            the commands, their options and the JSON reply
│   ├── commands/         what each command does, step by step
│   ├── readers/          how the words are read: captions, OCR, speech
│   ├── providers/        one file for each site
│   │   ├── provider.ts   what a site can do: the interface
│   │   ├── index.ts      the list of sites
│   │   └── utils/        what several sites share
│   └── core/             the library, subtitles, yt-dlp and ffmpeg
├── skills/filmbox/       a skill that teaches an AI agent to use filmbox
├── scripts/              `pnpm try`, which runs one provider for real
└── test/                 tests, which need no network
```

An import goes only one way, and `pnpm check` fails on one that does not:

```text
cli  ──►  commands  ──►  readers  ──►  providers  ──►  core
```

## Adding a site

Sites that [yt-dlp](https://github.com/yt-dlp/yt-dlp) knows work already. For another one, add a file to
`src/providers/` with the functions in [`provider.ts`](src/providers/provider.ts), and name it in
[`index.ts`](src/providers/index.ts). [`youtube.ts`](src/providers/youtube.ts) is a short example.

To work on the code, read [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
