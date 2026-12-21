import { resolveDbType } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/** A show's own choice for Catch New Episodes; null follows Settings. */
export type CatchNewMode = 'on' | 'off';

export type CatchNewStage =
  /** Sonarr is searched for it, or the agent takes it, when `nextAt` comes. */
  | 'waiting'
  /** Sonarr or Backfill is downloading it. */
  | 'downloading'
  /** The admin agent is looking for it. */
  | 'agent'
  /** It is in the library. */
  | 'done'
  /** Given up on; Backfill's own scans still follow it. */
  | 'stopped';

/** A newly aired episode Catch New Episodes follows. */
export interface CatchNewEpisode {
  /** Sonarr's episode id. */
  episodeId: number;
  /** "S03E07". */
  label: string;
  /** When it aired, ISO. */
  airedAt: string;
  stage: CatchNewStage;
  /** Sonarr searches made for it. */
  checks: number;
  /** When it is next looked at, ISO; null when nothing is due. */
  nextAt: string | null;
  /** What happened last, in plain words. */
  note: string;
  /** Times it was handed to the admin agent. */
  aiRounds: number;
  /** The agent's conversation for it, until learnt from. */
  runId?: number;
  /** Releases Sonarr was told to grab for it, by guid: never taken twice. */
  tried?: string[];
  /** Why it goes to the agent, when the agent couldn't take it yet. */
  handOver?: string;
  /** When the stage last changed, ISO. */
  changedAt: string;
}

/**
 * A Sonarr series Catch New Episodes knows of: its own choice, if any, and
 * the new episodes it is following. Kept apart from Backfill's rows, which
 * exist only for titles Backfill is after.
 */
@Entity()
@Unique(['serverId', 'arrId'])
export class CatchNewShow {
  @PrimaryGeneratedColumn()
  public id: number;

  /** The Sonarr server's id in Seerr's settings. */
  @Column()
  public serverId: number;

  /** The series' id in Sonarr. */
  @Column()
  public arrId: number;

  @Column({ type: 'varchar', nullable: true })
  public title: string | null;

  @Column({ type: 'varchar', nullable: true })
  public mode: CatchNewMode | null;

  @Column({ type: 'simple-json', default: '[]' })
  public episodes: CatchNewEpisode[];

  @UpdateDateColumn({ type: resolveDbType('datetime') })
  public updatedAt: Date;

  constructor(init?: Partial<CatchNewShow>) {
    Object.assign(this, init);
  }
}

export default CatchNewShow;
