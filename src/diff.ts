import type { Diff, Snapshot, Title } from "./types.ts";

export function mergeGenres(left: string[], right: string[]): string[] {
  return [...new Set([...left, ...right])].sort();
}

function sameTitle(left: Title, right: Title): boolean {
  return (
    left.title === right.title &&
    left.thumbnail === right.thumbnail &&
    left.genres.join("\u0000") === right.genres.join("\u0000")
  );
}

export function diffSnapshots(
  previous: Snapshot | null,
  next: Snapshot,
  date: string,
): Diff | null {
  if (!previous) {
    return null;
  }
  const previousById = new Map(previous.titles.map((title) => [title.id, title]));
  const nextById = new Map(next.titles.map((title) => [title.id, title]));
  const added: Title[] = [];
  const removed: Title[] = [];
  const changed: Diff["changed"] = [];

  for (const title of next.titles) {
    const before = previousById.get(title.id);
    if (!before) {
      added.push(title);
    } else if (!sameTitle(before, title)) {
      changed.push({ id: title.id, before, after: title });
    }
  }
  for (const title of previous.titles) {
    if (!nextById.has(title.id)) {
      removed.push(title);
    }
  }

  if (added.length === 0 && removed.length === 0 && changed.length === 0) {
    return null;
  }
  return { date, added, removed, changed };
}
