import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { filterCatalog, type CompactTitle } from "../src/catalog.ts";
import { crawlGenre } from "../src/crawl.ts";
import { diffSnapshots, mergeGenres } from "../src/diff.ts";
import { escapeHtml, renderSite, thumbUrl } from "../src/render.ts";
import type { Genre, Snapshot, Title } from "../src/types.ts";
import {
  fetchTitleMeta,
  graphqlRequest,
  normalizeTitle,
  parseTitleMeta,
  type RawTitle,
} from "../src/unext.ts";

function title(id: string, name = id): Title {
  return {
    id,
    title: name,
    thumbnail: `https://imgc.nxtv.jp/img/info/tit/${id}.png`,
    genres: ["アニメ"],
    productionYear: 2024,
    publicStartDate: "2024-01-01T00:00:00.000Z",
    metaFetched: true,
  };
}

test("normalizeTitle keeps only subtitle-track titles with a valid SID", () => {
  const kept = normalizeTitle(
    {
      id: "SID0000001",
      titleName: " 作品名 ",
      thumbnail: { standard: "imgc.nxtv.jp/img/info/tit/a.png?x=1" },
      hasSubtitleTrack: true,
    },
    "アニメ",
  );
  assert.deepEqual(kept, {
    id: "SID0000001",
    title: "作品名",
    thumbnail: "https://imgc.nxtv.jp/img/info/tit/a.png",
    genres: ["アニメ"],
    productionYear: null,
    publicStartDate: null,
    metaFetched: false,
  });

  assert.equal(
    normalizeTitle(
      { id: "SID0000002", titleName: "no track", hasSubtitleTrack: false },
      "アニメ",
    ),
    null,
  );
  assert.equal(
    normalizeTitle(
      { id: "bad-id", titleName: "bad id", hasSubtitleTrack: true },
      "アニメ",
    ),
    null,
  );
});

test("graphqlRequest retries a rate-limited response", async () => {
  const responses = [
    new Response("blocked", { status: 403, headers: { "retry-after": "0" } }),
    new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }),
  ];
  let calls = 0;
  const fakeFetch: typeof fetch = async () => responses[calls++]!;

  const data = await graphqlRequest<{ ok: boolean }>("Test", {}, "hash", fakeFetch);

  assert.equal(calls, 2);
  assert.deepEqual(data, { ok: true });
});

test("fetchTitleMeta parses production year and public start date", async () => {
  const fakeFetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("operationName"), "cosmo_getVideoTitle");
    return new Response(
      JSON.stringify({
        data: {
          webfront_title_stage: {
            productionYear: "2026",
            publicStartDate: "2026-08-12T03:00:00.000Z",
          },
        },
      }),
      { status: 200 },
    );
  };

  const meta = await fetchTitleMeta("SID0312128", fakeFetch);
  assert.deepEqual(meta, {
    productionYear: 2026,
    publicStartDate: "2026-08-12T03:00:00.000Z",
  });
  assert.deepEqual(parseTitleMeta({ productionYear: "bad", publicStartDate: "bad" }), {
    productionYear: null,
    publicStartDate: null,
  });
});

test("filterCatalog filters genres and sorts by year and public start", () => {
  const rows: CompactTitle[] = [
    ["SID1", "B", "", ["邦画"], 2020, Date.parse("2024-01-01T00:00:00Z")],
    ["SID2", "A", "", ["アニメ"], 2024, Date.parse("2023-01-01T00:00:00Z")],
    ["SID3", "C", "", ["アニメ", "邦画"], null, null],
    ["SID4", "D", "", ["国内ドラマ"], 2022, Date.parse("2025-01-01T00:00:00Z")],
  ];

  assert.deepEqual(
    filterCatalog(rows, { genre: "アニメ" }).map((row) => row[0]),
    ["SID2", "SID3"],
  );
  assert.deepEqual(
    filterCatalog(rows, { sort: "year-desc" }).map((row) => row[0]),
    ["SID2", "SID4", "SID1", "SID3"],
  );
  assert.deepEqual(
    filterCatalog(rows, { sort: "year-asc" }).map((row) => row[0]),
    ["SID1", "SID4", "SID2", "SID3"],
  );
  assert.deepEqual(
    filterCatalog(rows, { sort: "public-desc" }).map((row) => row[0]),
    ["SID4", "SID1", "SID2", "SID3"],
  );
  assert.deepEqual(
    filterCatalog(rows, { sort: "public-asc" }).map((row) => row[0]),
    ["SID2", "SID1", "SID4", "SID3"],
  );
  assert.deepEqual(
    filterCatalog(rows, { query: "sid4" }).map((row) => row[0]),
    ["SID4"],
  );
});

test("diffSnapshots reports added, removed and changed titles", () => {
  const previous: Snapshot = {
    version: 1,
    updatedAt: "2026-12-18T00:00:00.000Z",
    cursors: {},
    titles: [title("SID1", "old"), title("SID2", "same"), title("SID3", "gone")],
  };
  const next: Snapshot = {
    version: 1,
    updatedAt: "2026-12-19T00:00:00.000Z",
    cursors: {},
    titles: [title("SID1", "new"), title("SID2", "same"), title("SID4", "added")],
  };
  const diff = diffSnapshots(previous, next, "2026-12-19");
  assert.ok(diff);
  assert.deepEqual(diff.added.map((item) => item.id), ["SID4"]);
  assert.deepEqual(diff.removed.map((item) => item.id), ["SID3"]);
  assert.deepEqual(diff.changed.map((item) => item.id), ["SID1"]);
  assert.equal(diffSnapshots(previous, previous, "2026-12-19"), null);
  assert.equal(diffSnapshots(null, next, "2026-12-19"), null);
  assert.deepEqual(mergeGenres(["b", "a"], ["a", "c"]), ["a", "b", "c"]);
});

test("crawlGenre stops at a previous cursor during incremental sync", async () => {
  const genre: Genre = { code: "MNU1", name: "アニメ", tagId: "TAG1" };
  const pages: Record<number, RawTitle[]> = {
    1: [
      { id: "SID3", titleName: "new", hasSubtitleTrack: true },
      { id: "SID2", titleName: "old", hasSubtitleTrack: false },
    ],
    2: [{ id: "SID1", titleName: "older", hasSubtitleTrack: true }],
  };
  const fetched: number[] = [];
  const fetchPage = async (_code: string, page: number) => {
    fetched.push(page);
    return { titles: pages[page] ?? [], pages: 2 };
  };

  const incremental = await crawlGenre(genre, {
    full: false,
    cursorIds: new Set(["SID2"]),
    fetchPage,
    delayMs: 0,
  });
  assert.deepEqual(fetched, [1]);
  assert.deepEqual(incremental.titles.map((item) => item.id), ["SID3"]);
  assert.deepEqual(incremental.firstPageIds, ["SID3", "SID2"]);

  const full = await crawlGenre(genre, {
    full: true,
    cursorIds: new Set(["SID2"]),
    fetchPage,
    delayMs: 0,
  });
  assert.deepEqual(fetched, [1, 1, 2]);
  assert.deepEqual(full.titles.map((item) => item.id), ["SID3", "SID1"]);
});

test("renderSite escapes titles and writes paginated pages and index", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "unext-catalog-"));
  try {
    const snapshot: Snapshot = {
      version: 1,
      updatedAt: "2026-12-19T02:00:00.000Z",
      cursors: {},
      titles: [
        title("SID2", "A & B <x>"),
        { ...title("SID1", "No image"), thumbnail: "" },
      ],
    };
    const result = await renderSite(
      snapshot,
      outDir,
      "/catalog/",
      { css: "body{}", js: "console.log(1)" },
      { pageSize: 1 },
    );
    assert.deepEqual(result, { pages: 2, total: 2, pageSize: 1 });

    const index = await readFile(join(outDir, "index.html"), "utf8");
    assert.match(index, /A &amp; B &lt;x&gt;/);
    assert.match(index, /https:\/\/video\.unext\.jp\/title\/SID2/);
    assert.match(index, /href="\/catalog\/page\/2\/"/);
    assert.match(index, /\/catalog\/assets\/style\.css/);
    assert.match(index, /<select id="genre">/);
    assert.match(index, /<option value="アニメ">アニメ<\/option>/);
    assert.match(index, /<option value="year-desc">/);
    assert.match(index, /<option value="public-desc">/);

    const page2 = await readFile(join(outDir, "page", "2", "index.html"), "utf8");
    assert.match(page2, /No image/);
    assert.match(page2, /href="\/catalog\/"/);
    assert.doesNotMatch(page2, /<img /);

    const data = JSON.parse(await readFile(join(outDir, "data", "titles.json"), "utf8"));
    assert.equal(data.length, 2);
    assert.equal(data[0][0], "SID2");
    assert.match(data[0][2], /p=W200/);
    assert.deepEqual(data[0][3], ["アニメ"]);
    assert.equal(data[0][4], 2024);
    assert.equal(data[0][5], Date.parse("2024-01-01T00:00:00.000Z"));
    assert.equal(escapeHtml(`'\"<>`), "&#39;&quot;&lt;&gt;");
    assert.equal(thumbUrl("https://x/y.png"), "https://x/y.png?f=avif&q=M&p=W200");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
