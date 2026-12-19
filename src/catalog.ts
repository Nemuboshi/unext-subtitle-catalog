export type CompactTitle = [
  id: string,
  title: string,
  thumb: string,
  genres: string[],
  productionYear: number | null,
  publicStart: number | null,
];

export type CatalogQuery = {
  query?: string;
  genre?: string;
  sort?: string;
};

function compareNullable(left: number | null, right: number | null, direction: 1 | -1): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return (left - right) * direction;
}

export function filterCatalog(
  data: CompactTitle[],
  options: CatalogQuery = {},
): CompactTitle[] {
  const query = (options.query ?? "").trim().toLowerCase();
  const genre = options.genre ?? "all";
  const list = data.filter(([id, title, , genres]) => {
    if (genre !== "all" && !genres.includes(genre)) {
      return false;
    }
    return (
      !query || title.toLowerCase().includes(query) || id.toLowerCase().includes(query)
    );
  });

  const mode = options.sort ?? "default";
  if (mode === "title-asc") {
    list.sort((left, right) => left[1].localeCompare(right[1], "ja"));
  } else if (mode === "title-desc") {
    list.sort((left, right) => right[1].localeCompare(left[1], "ja"));
  } else if (mode === "id-asc") {
    list.sort((left, right) => left[0].localeCompare(right[0]));
  } else if (mode === "public-desc") {
    list.sort((left, right) => compareNullable(left[5], right[5], -1));
  } else if (mode === "public-asc") {
    list.sort((left, right) => compareNullable(left[5], right[5], 1));
  } else if (mode === "year-desc") {
    list.sort(
      (left, right) =>
        compareNullable(left[4], right[4], -1) ||
        compareNullable(left[5], right[5], -1),
    );
  } else if (mode === "year-asc") {
    list.sort(
      (left, right) =>
        compareNullable(left[4], right[4], 1) ||
        compareNullable(left[5], right[5], 1),
    );
  }
  return list;
}
