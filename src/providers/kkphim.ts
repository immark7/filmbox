/** KKPhim, which replies call `streamline`: films and series in 1080p with Vietnamese subtitles on the picture.
 *
 *    https://kkphim.com/phim/<film>            a film or series
 *    https://kkphim.com/phim/<film>/<episode>  `tap-01`, or `full` for a film */

import { z } from "zod";
import type { ListedClip } from "../core/clip.ts";
import { Failure } from "../core/failure.ts";
import { fetchJson } from "../core/http.ts";
import type { YtDlpClient } from "../core/ytdlp.ts";
import { notOneVideo, type Provider } from "./provider.ts";
import { type StreamMetadata, streamSite } from "./utils/stream.ts";

const NAME = "streamline"; // in every reply: failures, clip ids
const API = "https://phimapi.com";
const PAGE = /^https?:\/\/(?:www\.)?kkphim\.com\/phim\/([\w-]+)(?:\/([\w-]+))?\/?(?:[?#]|$)/;

const SearchReply = z.object({
  data: z.object({
    items: z
      .array(
        z.object({
          name: z.string(),
          origin_name: z.string(),
          slug: z.string(),
          year: z.number(),
          episode_current: z.string(),
        }),
      )
      .nullish(),
  }),
});

const FilmReply = z.object({
  movie: z.object({ name: z.string() }),
  episodes: z.array(
    z.object({ server_data: z.array(z.object({ name: z.string(), slug: z.string(), link_m3u8: z.string() })) }),
  ),
});

interface Episode {
  slug: string;
  stream: string;
  clip: ListedClip;
}

export function kkphim(ytdlp: YtDlpClient): Provider<StreamMetadata> {
  const site = streamSite(ytdlp);
  return {
    name: NAME,
    owns: (target) => PAGE.test(target),

    async searchFilms(title, limit) {
      const query = new URLSearchParams({ keyword: title, limit: `${limit}` });
      const { data } = await fetchJson(`${API}/v1/api/tim-kiem?${query}`, SearchReply);
      return (data.items ?? []).map((film) => ({
        title: `${film.name} (${film.origin_name}, ${film.year}, ${film.episode_current})`,
        url: `https://kkphim.com/phim/${film.slug}`,
      }));
    },

    async listClips(target) {
      const { film, episode } = parsePage(target);
      const episodes = await fetchEpisodes(film);
      const listed = episode ? [pickEpisode(episodes, film, episode)] : episodes;
      return { clips: listed.map(({ clip }) => clip), growing: !episode };
    },

    async getMetadata(url) {
      const { film, episode } = parsePage(url);
      if (!episode) throw notOneVideo(url);
      const { stream, clip } = pickEpisode(await fetchEpisodes(film), film, episode);
      return site.readStream(stream, clip.title);
    },

    download: site.download,
  };
}

function parsePage(url: string): { film: string; episode: string | undefined } {
  const [, film = "", episode] = PAGE.exec(url) ?? [];
  return { film, episode };
}

async function fetchEpisodes(film: string): Promise<Episode[]> {
  const { movie, episodes } = await fetchJson(`${API}/phim/${film}`, FilmReply);
  return (episodes[0]?.server_data ?? []).map(({ name, slug, link_m3u8 }) => ({
    slug,
    stream: link_m3u8,
    clip: {
      id: `${NAME}-${film}-${slug}`,
      url: `https://kkphim.com/phim/${film}/${slug}`,
      title: `${movie.name} - ${name}`,
      channel: null,
      duration: null,
    },
  }));
}

function pickEpisode(episodes: Episode[], film: string, slug: string): Episode {
  const episode = episodes.find((one) => one.slug === slug);
  if (!episode?.stream) throw new Failure("clip", `${NAME} has no ${slug} of ${film}`);
  return episode;
}
