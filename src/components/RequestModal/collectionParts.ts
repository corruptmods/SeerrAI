import { MediaStatus } from '@server/constants/media';

interface Part {
  id: number;
  mediaInfo?: { status: MediaStatus; status4k: MediaStatus };
}

const TAKEN = [
  MediaStatus.PENDING,
  MediaStatus.PROCESSING,
  MediaStatus.PARTIALLY_AVAILABLE,
  MediaStatus.AVAILABLE,
];

/** Movies in a collection that are already requested or available. */
export const takenParts = (parts: Part[], is4k: boolean): number[] =>
  parts
    .filter(
      ({ mediaInfo }) =>
        mediaInfo && TAKEN.includes(mediaInfo[is4k ? 'status4k' : 'status'])
    )
    .map((part) => part.id);
