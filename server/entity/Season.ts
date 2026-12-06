import { MediaStatus } from '@server/constants/media';
import { DbAwareColumn, resolveDbType } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  Index,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import Episode from './Episode';
import Media from './Media';

@Entity()
class Season {
  @PrimaryGeneratedColumn()
  public id: number;

  @Column()
  public seasonNumber: number;

  @Column({ type: 'int', default: MediaStatus.UNKNOWN })
  public status: MediaStatus;

  @Column({ type: 'int', default: MediaStatus.UNKNOWN })
  public status4k: MediaStatus;

  @ManyToOne(() => Media, (media) => media.seasons, {
    onDelete: 'CASCADE',
  })
  @Index()
  public media: Promise<Media>;

  @OneToMany(() => Episode, (episode: Episode) => episode.season, {
    cascade: true,
  })
  public episodes?: Episode[];

  /**
   * When the availability sync first found this season of each version
   * missing everywhere while the show is still there, until a later sync
   * confirms it (lib/availabilitySync). Null otherwise. Apart from the
   * show's own mark, so a season's wait never counts for the whole show.
   */
  @DbAwareColumn({ type: 'datetime', nullable: true })
  public missingSince?: Date | null;

  @DbAwareColumn({ type: 'datetime', nullable: true })
  public missingSince4k?: Date | null;

  @DbAwareColumn({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  public createdAt: Date;

  @UpdateDateColumn({
    type: resolveDbType('datetime'),
    default: () => 'CURRENT_TIMESTAMP',
  })
  public updatedAt: Date;

  constructor(init?: Partial<Season>) {
    Object.assign(this, init);
  }
}

export default Season;
