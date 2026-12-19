import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { CompactTitle } from "./catalog.ts";
import type { Snapshot, Title } from "./types.ts";

export const DEFAULT_PAGE_SIZE = 48;

export type SiteAssets = {
  css: string;
  js: string;
};

export type RenderSiteOptions = {
  pageSize?: number;
};

export function thumbUrl(thumbnail: string): string {
  if (!thumbnail) {
    return "";
  }
  const separator = thumbnail.includes("?") ? "&" : "?";
  return `${thumbnail}${separator}f=avif&q=M&p=W200`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

function normalizeBasePath(basePath: string): string {
  if (!basePath || basePath === "/") {
    return "/";
  }
  return `/${basePath.replace(/^\/+|\/+$/g, "")}/`;
}

function cardHtml(title: Title): string {
  const thumbnail = thumbUrl(title.thumbnail);
  const media = thumbnail
    ? `<img src="${escapeHtml(thumbnail)}" alt="${escapeHtml(title.title)}" loading="lazy">`
    : "";
  return (
    `<a class="card" href="https://video.unext.jp/title/${escapeHtml(title.id)}"` +
    ` target="_blank" rel="noopener noreferrer" title="${escapeHtml(title.id)}">` +
    `<div class="cover">${media}</div>` +
    `<h2 class="card-title">${escapeHtml(title.title)}</h2>` +
    `</a>`
  );
}

export function renderPageHtml(
  snapshot: Snapshot,
  options: {
    page: number;
    totalPages: number;
    pageSize: number;
    basePath: string;
  },
): string {
  const basePath = normalizeBasePath(options.basePath);
  const { page, totalPages, pageSize } = options;
  const total = snapshot.titles.length;
  const start = (page - 1) * pageSize;
  const slice = snapshot.titles.slice(start, start + pageSize);
  const updatedDate = snapshot.updatedAt.slice(0, 10);
  const updatedLabel = `${escapeHtml(updatedDate)} 更新`;
  const pageHref = (target: number) =>
    target <= 1 ? basePath : `${basePath}page/${target}/`;
  const pageTitle = page === 1 ? "字幕作品" : `字幕作品 · 第 ${page} 页`;
  const genres = [...new Set(snapshot.titles.flatMap((title) => title.genres))].sort(
    (left, right) => left.localeCompare(right, "ja"),
  );
  const genreOptions = genres
    .map(
      (genre) =>
        `<option value="${escapeHtml(genre)}">${escapeHtml(genre)}</option>`,
    )
    .join("");

  const cards = slice.map(cardHtml).join("");
  const pager =
    totalPages > 1
      ? `<nav class="pager" id="pager" aria-label="分页">` +
        `<a class="pager-link" id="prev" href="${escapeHtml(pageHref(page - 1))}"` +
        `${page <= 1 ? " hidden" : ""}>` +
        `上一页</a>` +
        `<span class="pager-info" id="page-info">${page} / ${totalPages}</span>` +
        `<a class="pager-link" id="next" href="${escapeHtml(pageHref(page + 1))}"` +
        `${page >= totalPages ? " hidden" : ""}>` +
        `下一页</a>` +
        `</nav>`
      : `<nav class="pager" id="pager" aria-label="分页" hidden>` +
        `<a class="pager-link" id="prev" href="${escapeHtml(basePath)}" hidden>上一页</a>` +
        `<span class="pager-info" id="page-info">1 / 1</span>` +
        `<a class="pager-link" id="next" href="${escapeHtml(basePath)}" hidden>下一页</a>` +
        `</nav>`;

  const config = safeJson({ basePath, pageSize });

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="stylesheet" href="${escapeHtml(basePath)}assets/style.css">
</head>
<body>
  <main class="page">
    <header class="page-header">
      <div>
        <h1><a class="home-link" href="${escapeHtml(basePath)}">字幕作品</a></h1>
        <p class="meta"><span id="visible-count">${total}</span> 部 · ${updatedLabel}</p>
      </div>
      <div class="controls" role="search">
        <label class="field">
          <span>搜索</span>
          <input id="search" type="search" placeholder="标题或 SID" autocomplete="off">
        </label>
        <label class="field">
          <span>分类</span>
          <select id="genre">
            <option value="all">全部</option>${genreOptions}
          </select>
        </label>
        <label class="field">
          <span>排序</span>
          <select id="sort">
            <option value="default">默认顺序</option>
            <option value="public-desc">上架：新 → 旧</option>
            <option value="public-asc">上架：旧 → 新</option>
            <option value="year-desc">作品年份：新 → 旧</option>
            <option value="year-asc">作品年份：旧 → 新</option>
            <option value="title-asc">标题 A → Z</option>
            <option value="title-desc">标题 Z → A</option>
            <option value="id-asc">SID 升序</option>
          </select>
        </label>
      </div>
    </header>
    <section class="grid" id="grid" aria-label="作品列表">${cards}</section>
    <p class="empty" id="empty" hidden>没有匹配的作品</p>
    ${pager}
  </main>
  <script>window.__CATALOG_CONFIG__=${config};</script>
  <script src="${escapeHtml(basePath)}assets/app.js" defer></script>
</body>
</html>
`;
}

export async function renderSite(
  snapshot: Snapshot,
  outDir: string,
  basePath: string,
  assets: SiteAssets,
  options: RenderSiteOptions = {},
): Promise<{ pages: number; total: number; pageSize: number }> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const base = normalizeBasePath(basePath);
  const target = resolve(outDir);
  if (target === resolve(process.cwd()) || target === resolve("/")) {
    throw new Error(`refusing to clear unsafe output directory: ${target}`);
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(join(target, "assets"), { recursive: true });
  await mkdir(join(target, "data"), { recursive: true });

  const total = snapshot.titles.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  for (let page = 1; page <= totalPages; page += 1) {
    const html = renderPageHtml(snapshot, { page, totalPages, pageSize, basePath: base });
    const file =
      page === 1
        ? join(target, "index.html")
        : join(target, "page", String(page), "index.html");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
  }

  const index: CompactTitle[] = snapshot.titles.map((title) => {
    const publicStart = title.publicStartDate ? Date.parse(title.publicStartDate) : Number.NaN;
    return [
      title.id,
      title.title,
      thumbUrl(title.thumbnail),
      title.genres,
      title.productionYear,
      Number.isFinite(publicStart) ? publicStart : null,
    ];
  });
  await writeFile(join(target, "data", "titles.json"), JSON.stringify(index));
  await writeFile(join(target, "assets", "style.css"), assets.css);
  await writeFile(join(target, "assets", "app.js"), assets.js);

  return { pages: totalPages, total, pageSize };
}
