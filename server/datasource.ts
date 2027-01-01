import AgentRun from '@server/entity/AgentRun';
import AiSpend from '@server/entity/AiSpend';
import AiUsage from '@server/entity/AiUsage';
import AlbumRequest from '@server/entity/AlbumRequest';
import AutoFixMark from '@server/entity/AutoFixMark';
import BackfillCandidate from '@server/entity/BackfillCandidate';
import BackfillJob from '@server/entity/BackfillJob';
import BackfillSeries from '@server/entity/BackfillSeries';
import { Blocklist } from '@server/entity/Blocklist';
import CatchNewShow from '@server/entity/CatchNewShow';
import DirectSong from '@server/entity/DirectSong';
import DiscordApprovalMessage from '@server/entity/DiscordApprovalMessage';
import DiscoverSlider from '@server/entity/DiscoverSlider';
import DownloadCheck from '@server/entity/DownloadCheck';
import Episode from '@server/entity/Episode';
import EpisodeRequest from '@server/entity/EpisodeRequest';
import FutureSeasonSubscription from '@server/entity/FutureSeasonSubscription';
import Issue from '@server/entity/Issue';
import IssueComment from '@server/entity/IssueComment';
import LibraryAccessChange from '@server/entity/LibraryAccessChange';
import { MatchProblem, MatchWatch } from '@server/entity/MatchWatch';
import Media from '@server/entity/Media';
import MediaDeletion from '@server/entity/MediaDeletion';
import MediaEvent from '@server/entity/MediaEvent';
import MediaLibraryItem from '@server/entity/MediaLibraryItem';
import {
  MediaList,
  MediaListItem,
  MediaListMember,
  MediaListSong,
  MediaListWatchSuggestion,
} from '@server/entity/MediaList';
import { MediaRequest } from '@server/entity/MediaRequest';
import { MediaRequestWatcher } from '@server/entity/MediaRequestWatcher';
import MusicAlbum from '@server/entity/MusicAlbum';
import MusicMetadata from '@server/entity/MusicMetadata';
import { NotificationDelivery } from '@server/entity/NotificationDelivery';
import OidcLink from '@server/entity/OidcLink';
import OverrideRule from '@server/entity/OverrideRule';
import PlexListFollow from '@server/entity/PlexListFollow';
import QualityApply from '@server/entity/QualityApply';
import QualityGrabNote from '@server/entity/QualityGrabNote';
import QualityManaged from '@server/entity/QualityManaged';
import QualityStepDown from '@server/entity/QualityStepDown';
import RemovedPlexAccount from '@server/entity/RemovedPlexAccount';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { Session } from '@server/entity/Session';
import SiloEpisode from '@server/entity/SiloEpisode';
import SiloPlay from '@server/entity/SiloPlay';
import SongFetch from '@server/entity/SongFetch';
import SongRequest from '@server/entity/SongRequest';
import UsedActionToken from '@server/entity/UsedActionToken';
import { User } from '@server/entity/User';
import UserApiKey from '@server/entity/UserApiKey';
import UserPasskey from '@server/entity/UserPasskey';
import { UserPushSubscription } from '@server/entity/UserPushSubscription';
import { UserSettings } from '@server/entity/UserSettings';
import { Watchlist } from '@server/entity/Watchlist';
import { WatchlistSyncEntry } from '@server/entity/WatchlistSyncEntry';
import { WatchlistSyncEntrySeason } from '@server/entity/WatchlistSyncEntrySeason';
import { IssueCommentSubscriber } from '@server/subscriber/IssueCommentSubscriber';
import { IssueSubscriber } from '@server/subscriber/IssueSubscriber';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { MediaSubscriber } from '@server/subscriber/MediaSubscriber';
import { OverrideRuleSubscriber } from '@server/subscriber/OverrideRuleSubscriber';
import { UserSubscriber } from '@server/subscriber/UserSubscriber';
import { isPgsql } from '@server/utils/dbType';
import fs from 'fs';
import type { TlsOptions } from 'tls';
import type { DataSourceOptions, EntityTarget, Repository } from 'typeorm';
import { DataSource } from 'typeorm';

const DB_SSL_PREFIX = 'DB_SSL_';

const entities = [
  AgentRun,
  AiSpend,
  AiUsage,
  AlbumRequest,
  AutoFixMark,
  BackfillCandidate,
  BackfillJob,
  BackfillSeries,
  CatchNewShow,
  Blocklist,
  DiscordApprovalMessage,
  DiscoverSlider,
  DownloadCheck,
  Issue,
  IssueComment,
  Episode,
  EpisodeRequest,
  FutureSeasonSubscription,
  MatchProblem,
  MatchWatch,
  Media,
  MediaDeletion,
  MediaEvent,
  MediaLibraryItem,
  MediaList,
  MediaListItem,
  MediaListSong,
  MediaListMember,
  MediaListWatchSuggestion,
  MediaRequest,
  MediaRequestWatcher,
  LibraryAccessChange,
  MusicAlbum,
  MusicMetadata,
  NotificationDelivery,
  OidcLink,
  OverrideRule,
  PlexListFollow,
  QualityApply,
  QualityGrabNote,
  QualityManaged,
  QualityStepDown,
  RemovedPlexAccount,
  Season,
  SeasonRequest,
  Session,
  DirectSong,
  SongFetch,
  SiloEpisode,
  SiloPlay,
  SongRequest,
  UsedActionToken,
  User,
  UserApiKey,
  UserPasskey,
  UserPushSubscription,
  UserSettings,
  Watchlist,
  WatchlistSyncEntry,
  WatchlistSyncEntrySeason,
];

const subscribers = [
  IssueCommentSubscriber,
  IssueSubscriber,
  MediaRequestSubscriber,
  MediaSubscriber,
  OverrideRuleSubscriber,
  UserSubscriber,
];

function boolFromEnv(envVar: string, defaultVal = false) {
  if (process.env[envVar]) {
    return process.env[envVar]?.toLowerCase() === 'true';
  }
  return defaultVal;
}

function intFromEnv(envVar: string, defaultVal?: number): number | undefined {
  const val = process.env[envVar];
  if (val) {
    const parsed = parseInt(val, 10);
    return isNaN(parsed) ? defaultVal : parsed;
  }
  return defaultVal;
}

function stringOrReadFileFromEnv(envVar: string): Buffer | string | undefined {
  if (process.env[envVar]) {
    return process.env[envVar];
  }
  const filePath = process.env[`${envVar}_FILE`];
  if (filePath) {
    return fs.readFileSync(filePath);
  }
  return undefined;
}

function buildSslConfig(): TlsOptions | undefined {
  if (process.env.DB_USE_SSL?.toLowerCase() !== 'true') {
    return undefined;
  }
  return {
    rejectUnauthorized: boolFromEnv(
      `${DB_SSL_PREFIX}REJECT_UNAUTHORIZED`,
      true
    ),
    ca: stringOrReadFileFromEnv(`${DB_SSL_PREFIX}CA`),
    key: stringOrReadFileFromEnv(`${DB_SSL_PREFIX}KEY`),
    cert: stringOrReadFileFromEnv(`${DB_SSL_PREFIX}CERT`),
  };
}

const testConfig: DataSourceOptions = {
  type: 'better-sqlite3',
  database: ':memory:',
  synchronize: true,
  dropSchema: true,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  entities,
  migrations: ['server/migration/sqlite/**/*.ts'],
  subscribers,
};

const devConfig: DataSourceOptions = {
  type: 'better-sqlite3',
  database: process.env.CONFIG_DIRECTORY
    ? `${process.env.CONFIG_DIRECTORY}/db/db.sqlite3`
    : 'config/db/db.sqlite3',
  synchronize: true,
  migrationsRun: false,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  enableWAL: true,
  entities,
  migrations: ['server/migration/sqlite/**/*.ts'],
  subscribers,
};

const prodConfig: DataSourceOptions = {
  type: 'better-sqlite3',
  database: process.env.CONFIG_DIRECTORY
    ? `${process.env.CONFIG_DIRECTORY}/db/db.sqlite3`
    : 'config/db/db.sqlite3',
  synchronize: false,
  migrationsRun: false,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  enableWAL: true,
  entities,
  migrations: ['dist/migration/sqlite/**/*.js'],
  subscribers,
};

const postgresDevConfig: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_SOCKET_PATH || process.env.DB_HOST,
  port: process.env.DB_SOCKET_PATH
    ? undefined
    : parseInt(process.env.DB_PORT ?? '5432'),
  username: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME ?? 'seerr',
  ssl: buildSslConfig(),
  poolSize: intFromEnv('DB_POOL_SIZE', 25),
  // Bound pool acquisition waits so exhaustion errors instead of hanging
  // silently.
  connectTimeoutMS: intFromEnv('DB_CONNECT_TIMEOUT_MS', 30000),
  synchronize: false,
  migrationsRun: true,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  entities,
  migrations: ['server/migration/postgres/**/*.ts'],
  subscribers,
};

const postgresProdConfig: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_SOCKET_PATH || process.env.DB_HOST,
  port: process.env.DB_SOCKET_PATH
    ? undefined
    : parseInt(process.env.DB_PORT ?? '5432'),
  username: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME ?? 'seerr',
  ssl: buildSslConfig(),
  poolSize: intFromEnv('DB_POOL_SIZE', 25),
  // Bound pool acquisition waits so exhaustion errors instead of hanging
  // silently.
  connectTimeoutMS: intFromEnv('DB_CONNECT_TIMEOUT_MS', 30000),
  synchronize: false,
  migrationsRun: false,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  entities,
  migrations: ['dist/migration/postgres/**/*.js'],
  subscribers,
};

// Opt-in: DB_TYPE=postgres runs the suite against a real Postgres instead of
// in-memory SQLite, since production runs Postgres and SQLite-only tests missed
// Postgres-specific bugs. Point DB_HOST etc. at a disposable database: the
// schema is dropped every run.
const postgresTestConfig: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: parseInt(process.env.DB_PORT ?? '5432'),
  username: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME ?? 'seerr_test',
  // No idle reaping. The pool expires idle connections with setTimeout and
  // cancels it on checkout with clearTimeout; a test faking timers can check
  // out with the fake clearTimeout, leaving the real timer to close the
  // connection mid-test ten seconds later. Idle connections instead just don't
  // hold the process open.
  extra: { idleTimeoutMillis: 0, allowExitOnIdle: true },
  synchronize: true,
  dropSchema: true,
  logging: boolFromEnv('DB_LOG_QUERIES'),
  entities,
  migrations: ['server/migration/postgres/**/*.ts'],
  subscribers,
};

// TypeORM 1 throws on a null or undefined value in find and write criteria;
// 0.3 skipped such a condition, which callers rely on (e.g. an optional filter
// left undefined). Kept as it was.
const invalidWhereValuesBehavior = {
  null: 'ignore',
  undefined: 'ignore',
} as const;

function getDataSource(): DataSourceOptions {
  if (process.env.NODE_ENV === 'test') {
    return isPgsql ? postgresTestConfig : testConfig;
  } else if (process.env.NODE_ENV === 'production') {
    return isPgsql ? postgresProdConfig : prodConfig;
  } else {
    return isPgsql ? postgresDevConfig : devConfig;
  }
}

const dataSource = new DataSource({
  ...getDataSource(),
  invalidWhereValuesBehavior,
});

export const getRepository = <Entity extends object>(
  target: EntityTarget<Entity>
): Repository<Entity> => {
  return dataSource.getRepository(target);
};

export default dataSource;
