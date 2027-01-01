import { DbAwareColumn, resolveDbType } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type DirectSongStatus = 'searching' | 'downloading' | 'done';

/**
 * A playlist song Lidarr has nowhere to put, downloaded from Soulseek and saved
 * into the music library by Seerr itself (lib/music/directSongs). One row per
 * song, however many playlists have it.
 */
@Entity()
class DirectSong {
  @PrimaryGeneratedColumn()
  public id: number;

  /** Its title, artist and length, to know it again. */
  @Column({ type: 'varchar' })
  @Index({ unique: true })
  public key: string;

  @Column({ type: 'varchar' })
  public title: string;

  @Column({ type: 'varchar' })
  public artistName: string;

  /** Milliseconds: what tells it from other versions. */
  @Column({ type: 'int' })
  public length: number;

  /** Its album and place on it, when a store lists them. */
  @Column({ type: 'varchar', nullable: true })
  public albumTitle: string | null;

  @Column({ type: 'int', nullable: true })
  public trackNumber: number | null;

  /** The artist as a store has them, without who else is on the song. */
  @Column({ type: 'varchar', nullable: true })
  public mainArtist: string | null;

  /** Who it counts for. */
  @Column({ type: 'int' })
  @Index()
  public userId: number;

  @Column({ type: 'varchar', default: 'searching' })
  public status: DirectSongStatus;

  /** Whole percent of its download. */
  @Column({ type: 'int', nullable: true })
  public percent: number | null;

  /** Searches that found nothing, since it was last asked for. */
  @Column({ type: 'int', default: 0 })
  public searches: number;

  @DbAwareColumn({ type: 'datetime', nullable: true })
  public searchAgainAt: Date | null;

  /** The sharer's file being downloaded, and where slskd puts it. */
  @Column({ type: 'simple-json', nullable: true })
  public download: {
    username: string;
    path: string;
    size: number;
    folder: string;
    batch: string;
  } | null;

  /** Sharers whose file didn't come or wasn't right. */
  @Column({ type: 'simple-json', default: '[]' })
  public tried: string[];

  /** Where it was saved. */
  @Column({ type: 'varchar', nullable: true })
  public savedPath: string | null;

  @DbAwareColumn({ type: 'datetime', nullable: true })
  public startedAt: Date | null;

  @DbAwareColumn({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  public createdAt: Date;

  @UpdateDateColumn({
    type: resolveDbType('datetime'),
    default: () => 'CURRENT_TIMESTAMP',
  })
  public updatedAt: Date;

  constructor(init?: Partial<DirectSong>) {
    Object.assign(this, init);
  }
}

export default DirectSong;
