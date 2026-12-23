import { MediaStatus } from '@server/constants/media';
import type { PlaylistRequestGroup } from '@server/interfaces/api/requestInterfaces';

/**
 * A playlist's combined status pill: available, partly available, processing,
 * pending, or, once nothing else can arrive, declined or failed.
 */
export const playlistStatus = (
  group: Pick<
    PlaylistRequestGroup,
    | 'here'
    | 'onTheWay'
    | 'approval'
    | 'waiting'
    | 'failed'
    | 'declined'
    | 'unmatched'
  >
): MediaStatus | 'failed' | 'declined' => {
  if (group.here > 0) {
    return group.onTheWay + group.approval + group.waiting > 0
      ? MediaStatus.PARTIALLY_AVAILABLE
      : MediaStatus.AVAILABLE;
  }
  if (group.onTheWay > 0) return MediaStatus.PROCESSING;
  if (group.approval > 0 || group.waiting > 0) return MediaStatus.PENDING;
  if (group.failed > 0) return 'failed';
  if (group.declined > 0) return 'declined';
  return group.unmatched > 0 ? 'failed' : MediaStatus.PENDING;
};
