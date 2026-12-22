import type { Session } from '@server/entity/Session';
import { sessionTtlSeconds } from '@server/lib/signIn';
import logger from '@server/logger';
import type { SessionData } from 'express-session';
import { Store } from 'express-session';
import type { Repository } from 'typeorm';
import { IsNull } from 'typeorm';

/**
 * Longest a session's stored expiry may go without renewing: a tenth of its
 * lifetime, at most five minutes. Renewing it on every request was a database
 * write per API call.
 */
export const renewEvery = (ttlSeconds: number): number =>
  Math.min(5 * 60, Math.floor(ttlSeconds / 10)) * 1000;

/** Sessions remembered at once; the oldest are forgotten (and renewed). */
const MAX_REMEMBERED = 10_000;

/** Expired sessions deleted with each one saved. */
const CLEANUP_LIMIT = 2;

/** When a session's expiry was last written, and for which lifetime. */
interface Written {
  at: number;
  ttl: number;
}

/**
 * Session store backed by the database via TypeORM. A failed query fails its
 * own request only; the next one tries the database again.
 */
class DatabaseSessionStore extends Store {
  /** A session missing here is simply renewed. */
  private readonly written = new Map<string, Written>();

  public constructor(private readonly repository: Repository<Session>) {
    super();
  }

  public get(
    sid: string,
    callback: (error?: unknown, session?: SessionData | null) => void
  ): void {
    this.answer(
      this.repository
        .createQueryBuilder('session')
        .where('session.id = :sid', { sid })
        .andWhere('session.expiredAt > :now', { now: Date.now() })
        .getOne()
        .then((found) => (found ? JSON.parse(found.json) : undefined)),
      callback
    );
  }

  public set(
    sid: string,
    session: SessionData,
    callback?: (error?: unknown) => void
  ): void {
    const entry = this.entryFor(session);
    this.answer(
      this.write(sid, session, entry).then(
        () => this.remember(sid, entry),
        (error) => {
          this.written.delete(sid);
          throw error;
        }
      ),
      callback
    );
  }

  public touch(
    sid: string,
    session: SessionData,
    callback?: (error?: unknown) => void
  ): void {
    const entry = this.entryFor(session);
    const last = this.written.get(sid);
    if (
      last &&
      last.ttl === entry.ttl &&
      entry.at - last.at < renewEvery(entry.ttl)
    ) {
      callback?.();
      return;
    }
    // Remembered before the write finishes, so a burst of requests writes once.
    this.remember(sid, entry);
    this.answer(
      this.repository
        .createQueryBuilder()
        .update()
        .set({ expiredAt: this.expiryOf(entry) })
        .where('id = :sid', { sid })
        .execute()
        .then(
          () => undefined,
          (error) => {
            if (this.written.get(sid) === entry) {
              this.written.delete(sid);
            }
            throw error;
          }
        ),
      callback
    );
  }

  public destroy(sid: string, callback?: (error?: unknown) => void): void {
    this.written.delete(sid);
    this.answer(
      this.repository.softDelete({ id: sid }).then(() => undefined),
      callback
    );
  }

  /**
   * An ended session keeps its row until it expires, and is never written
   * again: a request still under way when someone signs out can't bring it
   * back.
   */
  private async write(
    sid: string,
    session: SessionData,
    entry: Written
  ): Promise<void> {
    const values = {
      json: JSON.stringify(session),
      expiredAt: this.expiryOf(entry),
    };
    await this.cleanUp();
    if (
      await this.repository.exists({ where: { id: sid }, withDeleted: true })
    ) {
      await this.repository.update({ id: sid, destroyedAt: IsNull() }, values);
    } else {
      await this.repository.insert({ id: sid, ...values });
    }
  }

  private async cleanUp(): Promise<void> {
    const expired = this.repository
      .createQueryBuilder('session')
      .withDeleted()
      .select('session.id')
      .where(`session.expiredAt <= ${Date.now()}`)
      .limit(CLEANUP_LIMIT);
    await this.repository
      .createQueryBuilder()
      .delete()
      .where(`id IN (${expired.getQuery()})`)
      .execute();
  }

  // Signed-out sessions only hold a passkey challenge: they need minutes, not
  // a month, and anyone can create them.
  private entryFor(session: SessionData): Written {
    return { at: Date.now(), ttl: sessionTtlSeconds(session) };
  }

  /**
   * The lifetime plus the renewal gap, so a session used just after a skipped
   * renewal still lasts its full lifetime from that use.
   */
  private expiryOf({ at, ttl }: Written): number {
    return at + ttl * 1000 + renewEvery(ttl);
  }

  private remember(sid: string, entry: Written): void {
    this.written.delete(sid);
    if (this.written.size >= MAX_REMEMBERED) {
      this.written.delete(this.written.keys().next().value as string);
    }
    this.written.set(sid, entry);
  }

  private answer<T>(
    query: Promise<T>,
    callback?: (error?: unknown, value?: T) => void
  ): void {
    query.then(
      (value) => callback?.(undefined, value),
      (error) => {
        logger.error('Session store query failed', {
          label: 'Server',
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        callback?.(error);
      }
    );
  }
}

export const sessionStoreFor = (repository: Repository<Session>): Store =>
  new DatabaseSessionStore(repository);
