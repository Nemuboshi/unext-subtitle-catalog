# unext-subtitle-catalog

A static catalog of titles with subtitle tracks (`hasSubtitleTrack`) from U-NEXT's public GraphQL catalog API. Coverage is limited to anime, Japanese films, and Japanese TV dramas.

GitHub Actions runs an incremental crawl daily and a full reconciliation crawl weekly, builds the static site, and deploys it to GitHub Pages. The rolling snapshot is stored as `snapshot.json` on the `data-latest` release. Daily diffs are committed under `data/changes/YYYY-MM-DD.json`.

## Features

- Filter by category and search by title or SID.
- Sort by production year or public start date in either direction.
- Browse static cards with cover images and direct links to U-NEXT.

## Development

```bash
pnpm install
pnpm run typecheck
pnpm test
```

Run a quick local crawl with up to two pages per category:

```powershell
$env:OUT_DIR=".tmp/dist"
$env:SNAPSHOT_FILE=".tmp/snapshot.json"
$env:MAX_PAGES_PER_GENRE="2"
$env:BASE_PATH="/"
pnpm run sync
```
