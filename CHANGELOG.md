# Changelog

## 0.9.0

- **Added: filmbox is a plugin.** Claude Code installs its skill from this repository, and `plugin.json` describes it in
  the open Agent Plugins format. The program is still installed with npm; the skill now says how when it is missing.
- **Fixed: `get` on a file could replace the film itself** with its section, and delete its subtitles, when both had the
  same name in the same folder. It now stops before it writes anything and asks for another `--name` or `--out`.

## 0.8.1

- **Fixed: `get --no-logo` left a gray smudge** in bright scenes when the logo touches the top or bottom of the frame.

## 0.8.0

- **`get --no-logo`** fills the logos burned into a film, such as a channel's name in a corner. It takes a section of a
  whole film's file and writes `<name>.logo.jpg`, the picture before and after. It fails rather than guess when the
  video is under ten minutes, or when no logo stands out from the scenery.

## 0.7.1

- **Changed: replies call the KKPhim provider `filmbox`**, which was `streamline`, in `search film`, in errors and in its
  clips' ids. A film read from it before is read again under its new id.

## 0.7.0

- **Changed: sceneline is now `filmbox`**: the command, the package, the skill, the data folder and `FILMBOX_HOME`, which
  was `SCENELINE_HOME`. To keep a library, rename its folder, `~/.local/share/sceneline` on Linux, to `filmbox`. The
  entries below use the old name.

## 0.6.0

- **Changed: `search film` lists the films of `streamline` first**, then YouTube's; they were mixed. Each has its
  `provider`, so a film can be told from a video about it.

## 0.5.0

- **Changed: `sync` is now `add`**, with the same options and reply. Alone, it still reads what is new in the saved
  sources.

## 0.4.0

- **Changed: replies call the KKPhim provider `streamline`**, in `failed`, in errors and in its clips' ids. A film read
  from it before is read again under its new id.
- Changed: `sync <url>` of one video reads it whatever its height; below 720p it was skipped.
- Fixed: a first `sync` of several sources, on a machine without ffmpeg, fetched ffmpeg several times at once into the
  same file.
- Removed checks that were made twice, and fields that every provider had to fill in with nothing.

## 0.3.2

- Everything a site can do is now in one interface, `Provider`: search, list, metadata, subtitles and download. What
  sites share is in `src/providers/utils/`. Commands and replies are the same.
- Added for developers: `pnpm try <provider> <film name>` runs every function of one provider for real.

## 0.3.1

- Fixed: `get` crashed on a section of a video from KKPhim: ffmpeg-static's Linux build cannot read a named `.ts`
  stream unless it is kept from the system's character tables.
- Fixed: an advertisement put into a KKPhim film moved every time after it by its length. It is now left out, so the
  time of a line is where `get` finds it.
- Added tests for playlists, subtitles and the library, which `pnpm check` runs.

## 0.3.0

- **Changed: `find` is now `search line`.**
- Added `search film`: finds a film by its name on every provider.
- Added providers: one TypeScript file per site, in `src/providers/`. The first are YouTube and KKPhim.
- Added: `get` takes a file on disk that is not in the library.
- Added `sync --long`: also reads clips over 20 minutes that have no captions.
- Fixed: a clip with little dialogue could be taken for one without subtitles on the picture, and skipped. Read such a
  clip again with `sync <its url>`, or with `--long` for a whole source.
- Fixed: a result of a search that is a list, such as a series, ended the whole `sync`. It is now skipped.
- Changed: arguments are read by `commander`, so `--help` works on each command and argument errors are worded anew.
- Fixed: `sync` fetched videos into the system's temporary folder, which is often in memory and too small for a film.

## 0.2.3

- Fixed: a clip with subtitles in `--lang` on the picture was read from its captions in another language, so `find` did
  not find its lines. Captions in another language now come after the picture. Such a clip takes longer to read.

## 0.2.2

- Fixed: a disk that filled up while picture and sound were joined was reported as `clip`, and the good clip was dropped
  from the library. It is now `setup`.

## 0.2.1

- Fixed: `npm install -g` from GitHub failed, because npm does not install what the build needs there. Each release now
  carries the built package.

## 0.2.0

Rewritten in TypeScript: a library you search, and four commands, `sync`, `find`, `get`, `shots`. Not compatible with
0.1.

- Needs Node 24 or later, no longer Python. yt-dlp and ffmpeg are fetched when the machine has none.
- Added `sync` (channels, playlists, searches, videos, files) and `find` (every line said in them, offline).
- `get` fetches a clip by its id, checks that picture and sound are whole, and tries once more when they are not.
- Removed `ls` and `subs`; `--subs`, `--max-height` and `--force`; `v`, `cached` and counts in replies; `N.ocr.vtt`,
  `N.heard.vtt` (now `N.vtt`) and `N.shots.json`.
- Error codes are now `usage`, `clip`, `setup` and `bug`.
- Burned-in subtitles are read by Tesseract instead of EasyOCR, several times faster.
- Fixed: a section could arrive without its picture when the site offered an m3u8 stream; `shots` showed the text
  of an older video of the same name; English OCR turned "It" into "lt"; a full disk was reported as a bug.

## 0.1.0

- `ls`, `get`, `subs`, `shots`, each printing one JSON object (output contract `v` 1).
- `subs` reads a subtitle track, subtitles burned into the picture (EasyOCR), or speech (faster-whisper).
- Sources are yt-dlp extractors and plugins; yt-dlp options pass through after `--`.
