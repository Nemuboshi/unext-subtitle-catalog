# unext-subtitle-catalog

U-NEXT 公开 GraphQL 分类接口中带字幕轨（`hasSubtitleTrack`）作品的静态目录，范围为动画、日本电影、日本电视剧三个分类。

GitHub Actions 每天做增量抓取，每周做一次全量校准，生成静态页并部署到 GitHub Pages。当前快照存在滚动 Release `data-latest` 的 `snapshot.json` 附件里，差分记录提交到 `data/changes/YYYY-MM-DD.json`。

## 本地检查

```bash
npm ci
npm run typecheck
npm test
```

本地快速预览（最多抓每个分类 2 页，结果写到 `.tmp/`）：

```bash
$env:OUT_DIR=".tmp/dist"; $env:SNAPSHOT_FILE=".tmp/snapshot.json"; $env:MAX_PAGES_PER_GENRE="2"; $env:BASE_PATH="/"; npm run sync
```
