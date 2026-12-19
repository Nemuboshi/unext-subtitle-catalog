type CompactTitle = [id: string, title: string, thumb: string];
type CatalogConfig = { basePath: string; pageSize: number };

const config =
  (window as Window & { __CATALOG_CONFIG__?: CatalogConfig }).__CATALOG_CONFIG__ ?? {
    basePath: "/",
    pageSize: 48,
  };
const grid = document.getElementById("grid") as HTMLElement | null;
const search = document.getElementById("search") as HTMLInputElement | null;
const sort = document.getElementById("sort") as HTMLSelectElement | null;
const visibleCount = document.getElementById("visible-count");
const empty = document.getElementById("empty");
const pager = document.getElementById("pager");
const prev = document.getElementById("prev") as HTMLAnchorElement | null;
const next = document.getElementById("next") as HTMLAnchorElement | null;
const pageInfo = document.getElementById("page-info");

if (grid && search && sort && visibleCount && empty && pager && prev && next && pageInfo) {
  let index: CompactTitle[] | null = null;
  let loading: Promise<CompactTitle[]> | null = null;
  let clientMode = false;
  let resultPage = 1;
  let results: CompactTitle[] = [];
  let requestSeq = 0;

  async function loadIndex(): Promise<CompactTitle[]> {
    if (index) return index;
    if (!loading) {
      loading = fetch(`${config.basePath}data/titles.json`)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json() as Promise<CompactTitle[]>;
        })
        .then((data) => {
          index = data;
          return data;
        });
    }
    return loading;
  }

  function filterAndSort(data: CompactTitle[]): CompactTitle[] {
    const query = search!.value.trim().toLowerCase();
    const list = query
      ? data.filter(
          ([id, title]) =>
            title.toLowerCase().includes(query) || id.toLowerCase().includes(query),
        )
      : [...data];
    const mode = sort!.value;
    if (mode === "title-asc") {
      list.sort((left, right) => left[1].localeCompare(right[1], "ja"));
    } else if (mode === "title-desc") {
      list.sort((left, right) => right[1].localeCompare(left[1], "ja"));
    } else if (mode === "id-asc") {
      list.sort((left, right) => left[0].localeCompare(right[0]));
    }
    return list;
  }

  function renderResults(): void {
    const total = results.length;
    const totalPages = Math.max(1, Math.ceil(total / config.pageSize));
    resultPage = Math.min(Math.max(1, resultPage), totalPages);
    const start = (resultPage - 1) * config.pageSize;
    const slice = results.slice(start, start + config.pageSize);

    visibleCount!.textContent = String(total);
    empty!.hidden = total > 0;
    empty!.textContent = "没有匹配的作品";
    grid!.innerHTML = "";

    for (const [id, title, thumb] of slice) {
      const link = document.createElement("a");
      link.className = "card";
      link.href = `https://video.unext.jp/title/${id}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = id;

      const cover = document.createElement("div");
      cover.className = "cover";
      if (thumb) {
        const img = document.createElement("img");
        img.src = thumb;
        img.alt = title;
        img.loading = "lazy";
        cover.appendChild(img);
      }

      const heading = document.createElement("h2");
      heading.className = "card-title";
      heading.textContent = title;

      link.append(cover, heading);
      grid!.appendChild(link);
    }

    pager!.hidden = total === 0 || totalPages <= 1;
    prev!.hidden = resultPage <= 1;
    next!.hidden = resultPage >= totalPages;
    pageInfo!.textContent = `${resultPage} / ${totalPages}`;
  }

  function applyClient(): void {
    clientMode = true;
    const seq = ++requestSeq;
    loadIndex()
      .then((data) => {
        if (seq !== requestSeq) return;
        results = filterAndSort(data);
        resultPage = 1;
        renderResults();
      })
      .catch(() => {
        if (seq !== requestSeq) return;
        grid!.innerHTML = "";
        visibleCount!.textContent = "0";
        empty!.hidden = false;
        empty!.textContent = "加载失败";
        pager!.hidden = true;
      });
  }

  search.addEventListener("input", applyClient);
  sort.addEventListener("change", applyClient);

  prev.addEventListener("click", (event) => {
    if (!clientMode) return;
    event.preventDefault();
    resultPage -= 1;
    renderResults();
    window.scrollTo({ top: 0 });
  });
  next.addEventListener("click", (event) => {
    if (!clientMode) return;
    event.preventDefault();
    resultPage += 1;
    renderResults();
    window.scrollTo({ top: 0 });
  });
}
