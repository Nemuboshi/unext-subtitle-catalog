export type Title = {
  id: string;
  title: string;
  thumbnail: string;
  genres: string[];
  productionYear: number | null;
  publicStartDate: string | null;
  metaFetched: boolean;
};

export type Snapshot = {
  version: 1;
  updatedAt: string;
  cursors: Record<string, string[]>;
  titles: Title[];
};

export type Diff = {
  date: string;
  added: Title[];
  removed: Title[];
  changed: { id: string; before: Title; after: Title }[];
};

export type Genre = {
  code: string;
  name: string;
  tagId: string;
};
