import type Media from '@server/entity/Media';
import type { User } from '@server/entity/User';
import type { PaginatedResponse } from './common';
import type { ListedTitle } from './titlesInterfaces';

export interface MediaResultsResponse extends PaginatedResponse {
  results: Media[];
  /** With titles=true: what cards show of the results. */
  titles?: ListedTitle[];
}

export interface MediaWatchDataResponse {
  data?: {
    users: User[];
    playCount: number;
    playCount7Days: number;
    playCount30Days: number;
  };
  data4k?: {
    users: User[];
    playCount: number;
    playCount7Days: number;
    playCount30Days: number;
  };
}
