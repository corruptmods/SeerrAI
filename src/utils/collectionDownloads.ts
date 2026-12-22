import type { Collection } from '@server/models/Collection';

type Part = Collection['parts'][number];

const downloadsOf = (
  parts: Part[] | undefined,
  key: 'downloadStatus' | 'downloadStatus4k'
) =>
  parts?.flatMap((part) =>
    (part.mediaInfo?.[key] ?? []).map((item) => ({ item, title: part.title }))
  );

/** A collection's downloads, and the film each belongs to in the same order. */
export const collectionDownloads = (parts: Part[] | undefined) => {
  const standard = downloadsOf(parts, 'downloadStatus');
  const in4k = downloadsOf(parts, 'downloadStatus4k');
  return {
    downloadStatus: standard?.map(({ item }) => item),
    downloadStatus4k: in4k?.map(({ item }) => item),
    titles: standard?.map(({ title }) => title),
    titles4k: in4k?.map(({ title }) => title),
  };
};
