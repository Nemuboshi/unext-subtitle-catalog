import { mergeGenres } from "./diff.ts";
import { fetchCategoryPage, normalizeTitle } from "./unext.ts";
import type { Genre, Snapshot, Title } from "./types.ts";
import type { RawTitle as UnextRawTitle } from "./unext.ts";

type PageFetcher = (
  categoryCode: string,
  page: number,
  sortOrder: "PUBLIC_START_DESC" | "ALPHA_ASC",
) => Promise<{ titles: UnextRawTitle[]; pages: number }>;

export type CrawlOptions = {
  full: boolean;
  maxPagesPerGenre?: number;
  concurrency?: number;
  delayMs?: number;
  fetchPage?: PageFetcher;
  previous?: Snapshot | null;
};

export type GenreCrawlResult = {
  genre: Genre;
  titles: Title[];
  firstPageIds: string[];
  pagesFetched: number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function crawlGenre(
  genre: Genre,
  options: {
    full: boolean;
    cursorIds: Set<string>;
    maxPages?: number;
    delayMs?: number;
    fetchPage: PageFetcher;
  },
): Promise<GenreCrawlResult> {
  const titles: Title[] = [];
  const firstPageIds: string[] = [];
  let pagesFetched = 0;
  const hasCursor = !options.full && options.cursorIds.size > 0;
  // shortcut: relies on PUBLIC_START_DESC date order; weekly full sync covers ordering drift.
  const sortOrder: "PUBLIC_START_DESC" | "ALPHA_ASC" = "PUBLIC_START_DESC";

  for (let page = 1; ; page += 1) {
    if (options.maxPages && page > options.maxPages) {
      break;
    }
    const result = await options.fetchPage(genre.code, page, sortOrder);
    pagesFetched += 1;
    if (page === 1) {
      for (const raw of result.titles) {
        if (typeof raw.id === "string") {
          firstPageIds.push(raw.id);
        }
      }
    }
    if (result.titles.length === 0) {
      break;
    }
    for (const raw of result.titles) {
      const title = normalizeTitle(raw, genre.name);
      if (title) {
        titles.push(title);
      }
    }
    if (
      hasCursor &&
      result.titles.some(
        (raw) => typeof raw.id === "string" && options.cursorIds.has(raw.id),
      )
    ) {
      break;
    }
    if (result.pages > 0 && page >= result.pages) {
      break;
    }
    if (options.delayMs) {
      await sleep(options.delayMs);
    }
  }

  return { genre, titles, firstPageIds, pagesFetched };
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) {
        results[index] = await fn(item);
      }
    }
  });
  await Promise.all(workers);
  return results;
}

export async function crawlAll(
  genres: Genre[],
  options: CrawlOptions,
): Promise<{ titles: Title[]; cursors: Record<string, string[]> }> {
  const fetchPage: PageFetcher =
    options.fetchPage ?? ((code, page, sortOrder) => fetchCategoryPage(code, page, sortOrder));
  const previous = options.previous ?? null;
  const results = await mapLimit(
    genres,
    options.concurrency ?? 2,
    (genre) =>
      crawlGenre(genre, {
        full: options.full,
        cursorIds: new Set(previous?.cursors[genre.code] ?? []),
        maxPages: options.maxPagesPerGenre,
        delayMs: options.delayMs ?? 180,
        fetchPage,
      }),
  );

  const cursors: Record<string, string[]> = {};
  for (const result of results) {
    cursors[result.genre.code] = result.firstPageIds;
  }

  if (options.full || !previous) {
    const map = new Map<string, Title>();
    for (const result of results) {
      for (const title of result.titles) {
        const existing = map.get(title.id);
        if (existing) {
          existing.genres = mergeGenres(existing.genres, title.genres);
        } else {
          map.set(title.id, { ...title, genres: [...title.genres] });
        }
      }
    }
    return { titles: [...map.values()], cursors };
  }

  const map = new Map<string, Title>(
    previous.titles.map((title) => [title.id, { ...title, genres: [...title.genres] }]),
  );
  const newIds: string[] = [];
  for (const result of results) {
    for (const title of result.titles) {
      const existing = map.get(title.id);
      if (existing) {
        existing.title = title.title;
        existing.thumbnail = title.thumbnail;
        existing.genres = mergeGenres(existing.genres, title.genres);
      } else {
        map.set(title.id, { ...title, genres: [...title.genres] });
        newIds.push(title.id);
      }
    }
  }
  const newIdSet = new Set(newIds);
  const titles = [
    ...newIds.map((id) => map.get(id)).filter((title): title is Title => Boolean(title)),
    ...previous.titles
      .filter((title) => !newIdSet.has(title.id))
      .map((title) => map.get(title.id))
      .filter((title): title is Title => Boolean(title)),
  ];
  return { titles, cursors };
}
