import { appendFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { crawlAll } from "./crawl.ts";
import { diffSnapshots } from "./diff.ts";
import { renderSite, type SiteAssets } from "./render.ts";
import type { Diff, Snapshot, Title } from "./types.ts";
import { discoverGenres, fetchTitleMeta } from "./unext.ts";

const META_DELAY_MS = 1200;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function normalizeBasePath(value: string | undefined): string {
  if (!value || value.trim() === "" || value.trim() === "/") {
    return "/";
  }
  return `/${value.trim().replace(/^\/+|\/+$/g, "")}/`;
}

function tokyoDate(date: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(date);
}

async function readSnapshot(file: string): Promise<Snapshot | null> {
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      version?: unknown;
      updatedAt?: unknown;
      cursors?: unknown;
      titles?: Partial<Title>[];
    };
    if (raw.version !== 1 || !Array.isArray(raw.titles)) {
      throw new Error(`invalid snapshot format: ${file}`);
    }
    const titles: Title[] = raw.titles
      .map((title) => ({
        id: typeof title.id === "string" ? title.id : "",
        title: typeof title.title === "string" ? title.title : "",
        thumbnail: typeof title.thumbnail === "string" ? title.thumbnail : "",
        genres: Array.isArray(title.genres)
          ? title.genres.filter((genre): genre is string => typeof genre === "string")
          : [],
        productionYear: typeof title.productionYear === "number" ? title.productionYear : null,
        publicStartDate: typeof title.publicStartDate === "string" ? title.publicStartDate : null,
        metaFetched: title.metaFetched === true,
      }))
      .filter((title) => title.id && title.title);
    return {
      version: 1,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
      cursors:
        raw.cursors && typeof raw.cursors === "object"
          ? (raw.cursors as Record<string, string[]>)
          : {},
      titles,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function writeSnapshotAtomic(file: string, snapshot: Snapshot): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, `${JSON.stringify(snapshot, null, 2)}\n`);
  await rename(temp, file);
}

async function applyMetadata(titles: Title[], previous: Snapshot | null): Promise<void> {
  const previousById = new Map((previous?.titles ?? []).map((title) => [title.id, title]));
  let fetched = 0;
  for (const title of titles) {
    const old = previousById.get(title.id);
    if (old?.metaFetched) {
      title.productionYear = old.productionYear;
      title.publicStartDate = old.publicStartDate;
      title.metaFetched = true;
      continue;
    }
    if (title.metaFetched) {
      continue;
    }
    if (fetched > 0) {
      await sleep(META_DELAY_MS);
    }
    fetched += 1;
    try {
      const meta = await fetchTitleMeta(title.id);
      title.productionYear = meta.productionYear;
      title.publicStartDate = meta.publicStartDate;
      title.metaFetched = true;
    } catch (error) {
      console.error(
        `metadata ${title.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function metadataChanged(previous: Snapshot | null, titles: Title[]): boolean {
  if (!previous) {
    return false;
  }
  const previousById = new Map(previous.titles.map((title) => [title.id, title]));
  return titles.some((title) => {
    const before = previousById.get(title.id);
    return (
      before !== undefined &&
      (before.productionYear !== title.productionYear ||
        before.publicStartDate !== title.publicStartDate ||
        before.metaFetched !== title.metaFetched)
    );
  });
}

function setOutput(key: string, value: string): void {
  const file = process.env.GITHUB_OUTPUT;
  if (file) {
    appendFileSync(file, `${key}=${value}\n`);
  }
}

async function main(): Promise<void> {
  const snapshotFile = resolve(process.env.SNAPSHOT_FILE ?? "data/snapshot.json");
  const outDir = resolve(process.env.OUT_DIR ?? "dist");
  const changeDir = resolve(process.env.CHANGE_DIR ?? "data/changes");
  const basePath = normalizeBasePath(process.env.BASE_PATH);
  const forceFull = ["1", "true"].includes((process.env.FULL_SYNC ?? "").toLowerCase());
  const maxPagesRaw = Number(process.env.MAX_PAGES_PER_GENRE ?? "");
  const maxPagesPerGenre =
    Number.isInteger(maxPagesRaw) && maxPagesRaw > 0 ? maxPagesRaw : undefined;
  const concurrencyRaw = Number(process.env.CONCURRENCY ?? "");
  const concurrency = Number.isInteger(concurrencyRaw) && concurrencyRaw > 0 ? concurrencyRaw : 1;

  const previous = await readSnapshot(snapshotFile);
  const full = forceFull || !previous;
  const genres = await discoverGenres();
  const crawled = await crawlAll(genres, {
    full,
    previous,
    maxPagesPerGenre,
    concurrency,
    delayMs: 1200,
  });

  if (!maxPagesPerGenre && crawled.titles.length === 0) {
    throw new Error("crawl returned zero titles; refusing to write an empty snapshot");
  }
  if (
    full &&
    previous &&
    previous.titles.length > 0 &&
    crawled.titles.length < previous.titles.length * 0.8 &&
    process.env.ALLOW_SHRINK !== "1"
  ) {
    throw new Error(
      `refusing to shrink snapshot from ${previous.titles.length} ` +
        `to ${crawled.titles.length} titles`,
    );
  }
  await applyMetadata(crawled.titles, previous);

  const now = new Date();
  const next: Snapshot = {
    version: 1,
    updatedAt: previous?.updatedAt ?? now.toISOString(),
    cursors: crawled.cursors,
    titles: crawled.titles,
  };
  const diff = diffSnapshots(previous, next, tokyoDate(now));
  const baseline = !previous;
  const changed = baseline || diff !== null || metadataChanged(previous, next.titles);

  if (changed) {
    next.updatedAt = now.toISOString();
    await writeSnapshotAtomic(snapshotFile, next);
    if (diff) {
      await mkdir(changeDir, { recursive: true });
      const changeFile = join(changeDir, `${diff.date}.json`);
      const record: Diff = diff;
      await writeFile(changeFile, `${JSON.stringify(record, null, 2)}\n`);
    }
  }

  const assets: SiteAssets = {
    css: await readFile(resolve("src/site/style.css"), "utf8"),
    js: await readFile(resolve("build/client.js"), "utf8"),
  };
  const siteSnapshot: Snapshot = changed ? next : (previous ?? next);
  const rendered = await renderSite(siteSnapshot, outDir, basePath, assets);

  setOutput("changed", changed ? "true" : "false");
  setOutput("baseline", baseline ? "true" : "false");
  console.log(
    JSON.stringify({
      genres: genres.length,
      titles: siteSnapshot.titles.length,
      added: diff?.added.length ?? 0,
      removed: diff?.removed.length ?? 0,
      changed: diff?.changed.length ?? 0,
      pages: rendered.pages,
      baseline,
      snapshotChanged: changed,
    }),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
