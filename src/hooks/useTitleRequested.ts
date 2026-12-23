import { MARKERS_KEY } from '@app/hooks/useMediaMarkers';
import { announceTitleChanged } from '@app/hooks/useTitleChanged';
import { useCallback } from 'react';
import { useSWRConfig } from 'swr';

/** Tells every list on the page that a title was requested. */
const useTitleRequested = () => {
  const { mutate } = useSWRConfig();

  return useCallback(
    (tmdbId: number, mediaType: string) => {
      // The status comes from these responses, so without a refresh the next
      // render shows the title as unrequested again.
      mutate(
        (key: unknown) =>
          typeof key === 'string' &&
          (key.startsWith('/api/v1/discover') ||
            key.startsWith('/api/v1/search') ||
            key.startsWith('/api/v1/media'))
      );
      mutate(MARKERS_KEY);
      // Paged rows aren't covered by the refresh above.
      if (mediaType === 'movie' || mediaType === 'tv') {
        announceTitleChanged({ tmdbId, mediaType });
      }
    },
    [mutate]
  );
};

export default useTitleRequested;
