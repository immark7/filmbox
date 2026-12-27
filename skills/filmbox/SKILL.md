---
name: filmbox
description: Finds the line a film or series character says and cuts the scene it is in, with the filmbox CLI. Use when asked to find a movie or drama scene, a quote's moment or a line on a theme, to fetch a clip or a section of an online video, to list a video's shots, or to add a channel to the library. Not for DRM platforms (the Netflix or Disney+ apps), which cannot be fetched.
---

# filmbox

**`filmbox` is not found?** It needs Node 24 or later. Ask the person before you install it:
`npm install -g https://github.com/immark7/filmbox/releases/latest/download/filmbox.tgz`

Every command prints one JSON object. What `search line` returns can be fetched: do not check a clip's source or size.

1. **Search.** `filmbox search line "<words>"` covers every source at once. Try the theme in the film's own language too, and
   other words for the same feeling.
2. **Too few results?** Add clips, then search again:
   `filmbox add "ytsearch20:<film> <scene>" --lang <subtitle language>`, or a channel's url (saved, and refreshed by
   a bare `filmbox add`). `waiting` above 0 means another run reads more. A clip without captions in `--lang` takes a few
   minutes, so run a long `add` in the background.
3. **You know the film?** `filmbox search film "<title>"` finds it on every provider. One from `filmbox` is the
   whole film; one from `youtube` is often only a video about it. Check the title and the year, then
   `filmbox add <url> --match "<episode>" --long`, in the background: an hour of film without captions takes 7 to 23
   minutes to read.
4. **Fetch.** `filmbox get <clip> --from <at> --to <time> -o <dir> --name <slug>`, with a few seconds of margin before
   `at`. A logo in the picture: look for a copy without one first, since a filled logo leaves a soft patch. None? Fetch
   the whole film, then `filmbox get <its file> --from … --to … --no-logo`, and look at `<slug>.logo.jpg`.
5. **See it.** `filmbox shots <file>`, then read the list and look at the sheets.

Two things are yours to judge: the exact words, because automatic captions mishear (check the line on the scene before
you quote or translate it), and whether the picture suits the video.

On failure, `error.code` says what to do: `usage` correct the command; `clip` take the next result; `setup` stop and
tell the person, following `hint` (never retry a bot check in a loop); `bug` stop and report.

A new site is one file in `src/providers/`: see "Adding a site" in the README.
