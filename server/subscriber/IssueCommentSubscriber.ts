import TheMovieDb from '@server/api/themoviedb';
import { MediaType } from '@server/constants/media';
import IssueComment from '@server/entity/IssueComment';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import notificationManager, { Notification } from '@server/lib/notifications';
import { issueEvent } from '@server/lib/notifications/eventTitles';
import { Permission } from '@server/lib/permissions';
import logger from '@server/logger';
import { sortBy } from 'lodash';
import type {
  EntityManager,
  EntitySubscriberInterface,
  InsertEvent,
} from 'typeorm';
import { EventSubscriber } from 'typeorm';

@EventSubscriber()
export class IssueCommentSubscriber implements EntitySubscriberInterface<IssueComment> {
  public listenTo(): typeof IssueComment {
    return IssueComment;
  }

  private async sendIssueCommentNotification(
    manager: EntityManager,
    entity: IssueComment
  ) {
    let title: string;
    let image: string | undefined;
    const tmdb = new TheMovieDb();

    try {
      const issue = (
        await manager.getRepository(IssueComment).findOneOrFail({
          where: { id: entity.id },
          relations: { issue: { createdBy: true } },
        })
      ).issue;

      const createdBy = await manager.getRepository(User).findOneOrFail({
        where: { id: issue.createdBy.id },
      });

      const media = await manager.getRepository(Media).findOneOrFail({
        where: { id: issue.media.id },
      });

      if (media.mediaType === MediaType.MOVIE) {
        const movie = await tmdb.getMovie({ movieId: media.tmdbId });

        title = `${movie.title}${
          movie.release_date ? ` (${movie.release_date.slice(0, 4)})` : ''
        }`;
        image = movie.poster_path
          ? `https://image.tmdb.org/t/p/w600_and_h900_bestv2${movie.poster_path}`
          : undefined;
      } else if (media.mediaType === MediaType.MUSIC) {
        // An artist is not on TMDB; the row has the name.
        title = media.foreignTitle || 'Music';
      } else {
        const tvshow = await tmdb.getTvShow({ tvId: media.tmdbId });

        title = `${tvshow.name}${
          tvshow.first_air_date ? ` (${tvshow.first_air_date.slice(0, 4)})` : ''
        }`;
        image = tvshow.poster_path
          ? `https://image.tmdb.org/t/p/w600_and_h900_bestv2${tvshow.poster_path}`
          : undefined;
      }

      const [firstComment] = sortBy(issue.comments, 'id');

      if (entity.id !== firstComment.id) {
        // Notify all issue managers.
        notificationManager.sendNotification(Notification.ISSUE_COMMENT, {
          ...issueEvent(Notification.ISSUE_COMMENT, issue.issueType),
          subject: title,
          message: firstComment.message,
          comment: entity,
          issue,
          media,
          image,
          notifyAdmin: true,
          notifySystem: true,
          notifyUser:
            !createdBy.hasPermission(Permission.MANAGE_ISSUES) &&
            createdBy.id !== entity.user.id
              ? createdBy
              : undefined,
        });
      }
    } catch (e) {
      logger.error(
        'Something went wrong sending issue comment notification(s)',
        {
          label: 'Notifications',
          errorMessage: e.message,
          commentId: entity.id,
        }
      );
    }
  }

  public async afterInsert(event: InsertEvent<IssueComment>): Promise<void> {
    if (!event.entity) {
      return;
    }

    await this.sendIssueCommentNotification(event.manager, event.entity);
  }
}
