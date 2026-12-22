/** One page of a poster row; also what the home page preloads. */
export const rowPageUrl = (
  { url, extraParams }: { url: string; extraParams?: string },
  page: number
): string => `${url}?page=${page}${extraParams ? `&${extraParams}` : ''}`;
