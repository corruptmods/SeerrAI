import { dropOldAnswers } from '@app/utils/freshAnswers';
import { useRouter } from 'next/router';
import { useEffect } from 'react';
import { useSWRConfig } from 'swr';

/** Lets go of out-of-date answers as each page opens (see utils/freshAnswers). */
const FreshAnswers = () => {
  const { events } = useRouter();
  const { cache } = useSWRConfig();
  useEffect(() => {
    // The next page is loaded and about to show.
    const beforeShown = () => dropOldAnswers(cache as Map<string, unknown>);
    events.on('beforeHistoryChange', beforeShown);
    return () => events.off('beforeHistoryChange', beforeShown);
  }, [events, cache]);
  return null;
};

export default FreshAnswers;
