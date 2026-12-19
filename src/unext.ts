import type { Genre, Title } from "./types.ts";

const GRAPHQL_ORIGIN = "https://cc.unext.jp/";
const SITE_ORIGIN = "https://video.unext.jp/";
const CLIENT_VERSION = "v133.2-prod-4d6a6e4";

const CATEGORY_HASH =
  "95f198fd95eaefd8b5928aa87ba660514eb3d804a3fdd0333d2b486a44dc9630";
const GENRE_HASH =
  "9a11a09c462c9b564ae4af2cccae044262ccb3ad8a2ca4ac00390b45bae90adf";
const TITLE_HASH =
  "33defdf169a4635dc86934f249d86581f51386cc18edef137d0b3f294b86dd5d";

const TARGET_TAG_IDS = new Set([
  "TAG0000000236",
  "TAG0000000238",
  "TAG0000000240",
]);

const GENRE_FALLBACK: { tagId: string; name: string }[] = [
  { tagId: "TAG0000000236", name: "アニメ" },
  { tagId: "TAG0000000238", name: "邦画" },
  { tagId: "TAG0000000240", name: "国内ドラマ" },
];

export type RawTitle = {
  id?: unknown;
  titleName?: unknown;
  thumbnail?: { standard?: unknown } | null;
  hasSubtitleTrack?: unknown;
};

type GraphqlResponse<T> = {
  data?: T;
  errors?: { message?: string }[];
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function graphqlRequest<T>(
  operation: string,
  variables: Record<string, unknown>,
  hash: string,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const url = new URL(GRAPHQL_ORIGIN);
  url.searchParams.set("operationName", operation);
  url.searchParams.set("variables", JSON.stringify(variables));
  url.searchParams.set(
    "extensions",
    JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } }),
  );

  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          "apollographql-client-name": "cosmo",
          "apollographql-client-version": CLIENT_VERSION,
          "content-type": "application/json",
          "x-apollo-operation-name": operation,
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      lastError = error;
      if (attempt < 4) {
        await sleep(400 * 2 ** (attempt - 1));
      }
      continue;
    }
    if (!response.ok) {
      const body = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 240);
      lastError = new Error(
        `${operation} -> HTTP ${response.status}${body ? `: ${body}` : ""}`,
      );
      if (attempt === 4 || (response.status !== 403 && response.status !== 429 && response.status < 500)) {
        break;
      }
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter >= 0
          ? retryAfter * 1000
          : response.status === 403 || response.status === 429
            ? 60_000
            : 400 * 2 ** (attempt - 1);
      await sleep(waitMs);
      continue;
    }
    try {
      const json = (await response.json()) as GraphqlResponse<T>;
      if (json.errors?.length) {
        throw new Error(`${operation}: ${json.errors[0]?.message ?? "GraphQL error"}`);
      }
      if (!json.data) {
        throw new Error(`${operation}: empty response`);
      }
      return json.data;
    } catch (error) {
      lastError = error;
      if (attempt < 4) {
        await sleep(400 * 2 ** (attempt - 1));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchGenreTags(
  fetchImpl: typeof fetch,
): Promise<{ tagId: string; name: string }[]> {
  try {
    const response = await fetchImpl(SITE_ORIGIN, {
      headers: { accept: "text/html", "user-agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error(`home -> HTTP ${response.status}`);
    }
    const html = await response.text();
    const match = html.match(
      /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
    );
    if (!match?.[1]) {
      throw new Error("missing __NEXT_DATA__");
    }
    const parsed = JSON.parse(match[1]) as {
      props?: { apolloState?: Record<string, unknown> };
    };
    const state = parsed.props?.apolloState ?? {};
    const tags: { tagId: string; name: string }[] = [];
    const seen = new Set<string>();

    for (const groupId of ["VIDEO", "SPORTS", "SEMIADULT"]) {
      const group = state[`LeanbackGenreMenuGroup:${groupId}`] as
        | { genres?: { __ref?: string }[] }
        | undefined;
      for (const ref of group?.genres ?? []) {
        const menu = state[ref.__ref ?? ""] as
          | { id?: unknown; name?: unknown }
          | undefined;
        if (
          typeof menu?.id !== "string" ||
          !TARGET_TAG_IDS.has(menu.id) ||
          seen.has(menu.id)
        ) {
          continue;
        }
        seen.add(menu.id);
        tags.push({
          tagId: menu.id,
          name: typeof menu.name === "string" ? menu.name : menu.id,
        });
      }
    }

    if (tags.length === TARGET_TAG_IDS.size) {
      return tags;
    }
  } catch {
    // Fall back to the last known genre list when the SSR payload changes.
  }
  return GENRE_FALLBACK;
}

export async function discoverGenres(
  fetchImpl: typeof fetch = fetch,
): Promise<Genre[]> {
  const tags = await fetchGenreTags(fetchImpl);
  const genres: Genre[] = [];

  for (const tag of tags) {
    const data = await graphqlRequest<{
      searchGenreMenuByGenreId?: { id?: unknown };
    }>(
      "cosmo_getGenreData",
      {
        deviceType: "700",
        searchGenreTypeCode: "LNBK_GNR",
        genreCode: tag.tagId,
      },
      GENRE_HASH,
      fetchImpl,
    );
    const code = data.searchGenreMenuByGenreId?.id;
    if (typeof code === "string" && /^MNU\d+$/.test(code)) {
      genres.push({ code, name: tag.name, tagId: tag.tagId });
    }
    await sleep(60);
  }

  const unique = new Map(genres.map((genre) => [genre.code, genre]));
  if (unique.size === 0) {
    throw new Error("no genres discovered");
  }
  return [...unique.values()];
}

export async function fetchCategoryPage(
  categoryCode: string,
  page: number,
  sortOrder: "PUBLIC_START_DESC" | "ALPHA_ASC",
  fetchImpl: typeof fetch = fetch,
): Promise<{ titles: RawTitle[]; pages: number }> {
  const data = await graphqlRequest<{
    webfront_searchVideo?: {
      pageInfo?: { pages?: unknown };
      titles?: RawTitle[];
    };
  }>(
    "cosmo_VideoCategory",
    { categoryCode, filterSaleType: null, sortOrder, page },
    CATEGORY_HASH,
    fetchImpl,
  );
  const result = data.webfront_searchVideo;
  if (!result) {
    throw new Error(`cosmo_VideoCategory: missing result for ${categoryCode} page ${page}`);
  }
  return {
    titles: Array.isArray(result.titles) ? result.titles : [],
    pages: typeof result.pageInfo?.pages === "number" ? result.pageInfo.pages : 0,
  };
}

export function parseTitleMeta(raw: {
  productionYear?: unknown;
  publicStartDate?: unknown;
}): Pick<Title, "productionYear" | "publicStartDate"> {
  const yearRaw =
    typeof raw.productionYear === "number"
      ? raw.productionYear
      : Number.parseInt(String(raw.productionYear ?? ""), 10);
  const productionYear =
    Number.isInteger(yearRaw) && yearRaw >= 1800 && yearRaw <= 3000 ? yearRaw : null;

  const dateRaw = typeof raw.publicStartDate === "string" ? raw.publicStartDate.trim() : "";
  const dateMs = Date.parse(dateRaw);
  const publicStartDate = Number.isFinite(dateMs) ? new Date(dateMs).toISOString() : null;

  return { productionYear, publicStartDate };
}

export async function fetchTitleMeta(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Pick<Title, "productionYear" | "publicStartDate">> {
  const data = await graphqlRequest<{
    webfront_title_stage?: {
      productionYear?: unknown;
      publicStartDate?: unknown;
    };
  }>("cosmo_getVideoTitle", { code: id }, TITLE_HASH, fetchImpl);
  return parseTitleMeta(data.webfront_title_stage ?? {});
}

export function normalizeTitle(raw: RawTitle, genreName: string): Title | null {
  if (raw.hasSubtitleTrack !== true) {
    return null;
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!/^SID\d+$/.test(id)) {
    return null;
  }
  const title = typeof raw.titleName === "string" ? raw.titleName.trim() : "";
  if (!title) {
    return null;
  }

  let thumbnail = "";
  const standard = raw.thumbnail?.standard;
  if (typeof standard === "string" && standard.trim()) {
    const trimmed = standard.trim();
    const candidate = trimmed.startsWith("//")
      ? `https:${trimmed}`
      : /^https?:\/\//.test(trimmed)
        ? trimmed
        : `https://${trimmed}`;
    try {
      const url = new URL(candidate);
      thumbnail = `${url.protocol}//${url.host}${url.pathname}`;
    } catch {
      thumbnail = "";
    }
  }

  return {
    id,
    title,
    thumbnail,
    genres: [genreName],
    productionYear: null,
    publicStartDate: null,
    metaFetched: false,
  };
}
