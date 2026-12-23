import { FreshAnswers } from '@app/utils/freshAnswers';
import axios from 'axios';

/** The answers of the pages this tab has opened. */
export const pageAnswers = new FreshAnswers((url) =>
  axios.get(url).then((res) => res.data)
);

const here = () => window.location.pathname + window.location.search;

/** How the whole app reads its data (swr's fetcher). */
export const readForPage = (url: string): Promise<unknown> =>
  typeof window === 'undefined'
    ? axios.get(url).then((res) => res.data)
    : pageAnswers.readFor(here(), url);

if (typeof window !== 'undefined') {
  axios.interceptors.request.use((config) => {
    if (config.method && !/^(get|head)$/i.test(config.method)) {
      pageAnswers.changed();
    }
    return config;
  });
  axios.interceptors.response.use((response) => {
    // Again once it is done: a read in between may have missed it.
    if (!/^(get|head)$/i.test(response.config.method ?? 'get')) {
      pageAnswers.changed();
    }
    return response;
  });
}
