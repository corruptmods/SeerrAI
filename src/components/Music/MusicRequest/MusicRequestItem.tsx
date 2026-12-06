import Spinner from '@app/assets/spinner.svg';
import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import ConfirmButton from '@app/components/Common/ConfirmButton';
import DeclineReason from '@app/components/DeclineReason';
import DeclineRequestModal from '@app/components/DeclineRequestModal';
import MusicImage from '@app/components/Music/MusicImage';
import {
  AlbumsField,
  MusicRequestBadge,
  SongsField,
  musicRequestFallback,
  musicRequestHref,
  musicRequestImage,
  musicRequestTitle,
  useMusicRequest,
} from '@app/components/Music/MusicRequest/shared';
import { artistImageUrl } from '@app/components/Music/musicHelpers';
import OverQuotaBadge from '@app/components/OverQuotaBadge';
import RequestModal from '@app/components/RequestModal';
import RequestServerIssue from '@app/components/RequestServerIssue';
import useNearScreen, { NearScreen, bothRefs } from '@app/hooks/useNearScreen';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowPathIcon,
  CheckIcon,
  PencilIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/solid';
import { MediaRequestStatus } from '@server/constants/media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { NonFunctionProperties } from '@server/interfaces/api/common';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useInView } from 'react-intersection-observer';
import { FormattedRelativeTime, useIntl } from 'react-intl';

const messages = defineMessages('components.Music.MusicRequestItem', {
  requested: 'Requested',
  modified: 'Modified',
  modifieduserdate: '{date} by {user}',
  editrequest: 'Edit Request',
  deleterequest: 'Delete Request',
  cancelRequest: 'Cancel Request',
});

const since = (date: Date | string) => (
  <FormattedRelativeTime
    value={Math.floor((new Date(date).getTime() - Date.now()) / 1000)}
    updateIntervalInSeconds={1}
    numeric="auto"
  />
);

const Person = ({
  person,
}: {
  person: { id: number; avatar: string; displayName: string };
}) => (
  <Link
    href={`/users/${person.id}`}
    className="group flex min-w-0 items-center xl:truncate"
  >
    <span className="avatar-sm ml-1.5">
      <CachedImage
        type="avatar"
        src={person.avatar}
        alt=""
        className="avatar-sm object-cover"
        width={20}
        height={20}
      />
    </span>
    <span className="min-w-0 text-sm font-semibold wrap-break-word group-hover:text-strong group-hover:underline xl:truncate">
      {person.displayName}
    </span>
  </Link>
);

interface MusicRequestItemProps {
  request: NonFunctionProperties<MediaRequest>;
  revalidateList: () => void;
}

/** A music request row on the Requests page. */
const MusicRequestItem = ({
  request,
  revalidateList,
}: MusicRequestItemProps) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  // In view: refresh the request. Near the screen: preload its picture.
  const { ref: viewRef, inView } = useInView();
  const { ref: nearRef, nearness } = useNearScreen();
  const ref = useMemo(() => bothRefs(viewRef, nearRef), [viewRef, nearRef]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [noBackdrop, setNoBackdrop] = useState(false);
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const {
    requestData,
    revalidate,
    approve,
    retry,
    remove,
    isApproving,
    isRetrying,
  } = useMusicRequest(request, inView);

  const title = musicRequestTitle(requestData, intl);
  const href = musicRequestHref(requestData);
  const artistId = requestData.media?.foreignId;
  const cover = musicRequestImage(requestData);
  const pending = requestData.status === MediaRequestStatus.PENDING;
  const manages = hasPermission(Permission.MANAGE_REQUESTS);
  const isOwner = requestData.requestedBy?.id === user?.id;
  const seesOthers = hasPermission(
    [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
    { type: 'or' }
  );

  return (
    <>
      {requestData.media?.foreignId && (
        <RequestModal
          type="music"
          show={showEditModal}
          artistMbid={requestData.media.foreignId}
          editRequest={requestData}
          onCancel={() => setShowEditModal(false)}
          onComplete={() => {
            revalidateList();
            setShowEditModal(false);
          }}
        />
      )}
      <DeclineRequestModal
        show={showDeclineModal}
        requests={[requestData]}
        subTitle={title}
        onCancel={() => setShowDeclineModal(false)}
        onComplete={() => {
          setShowDeclineModal(false);
          revalidate();
          revalidateList();
        }}
      />
      <div
        className="relative flex w-full flex-col justify-between overflow-hidden rounded-xl bg-gray-800 py-2 text-gray-400 shadow-md ring-1 ring-gray-700 xl:h-28 xl:flex-row"
        ref={ref}
      >
        {/* The artist's wide picture behind, as for a film; the cover,
            blurred, for an artist without one. */}
        {(artistId || cover) && (
          <div
            className="absolute inset-0 z-0 w-full overflow-hidden xl:w-2/3"
            aria-hidden
          >
            <NearScreen.Provider value={nearness}>
              {artistId && !noBackdrop ? (
                <MusicImage
                  src={artistImageUrl(artistId, 'backdrop')}
                  fallback="none"
                  sizes="(min-width: 1280px) 66vw, 100vw"
                  onMissing={() => setNoBackdrop(true)}
                />
              ) : (
                <div className="absolute inset-0 scale-110 blur-md">
                  <MusicImage
                    src={cover}
                    fallback="none"
                    sizes="(min-width: 1280px) 66vw, 100vw"
                  />
                </div>
              )}
            </NearScreen.Provider>
            <div className="row-backdrop-fade absolute inset-y-0 -right-px left-0" />
          </div>
        )}
        <div className="relative flex w-full flex-col justify-between overflow-hidden sm:flex-row">
          <div className="relative z-10 flex w-full items-center overflow-hidden pr-4 pl-4 sm:pr-0 xl:w-7/12 2xl:w-2/3">
            <Link
              href={href}
              className="relative w-12 shrink-0 overflow-hidden rounded-md"
              tabIndex={-1}
              aria-hidden
            >
              <div
                className="relative w-full"
                style={{ paddingBottom: '100%' }}
              >
                <NearScreen.Provider value={nearness}>
                  <MusicImage
                    src={cover}
                    fallback={musicRequestFallback(requestData)}
                    sizes="3rem"
                  />
                </NearScreen.Provider>
              </div>
            </Link>
            <div className="flex flex-col justify-center overflow-hidden pl-2 xl:pl-4">
              <div className="pt-0.5 text-xs font-medium text-strong sm:pt-1">
                {intl.formatMessage(globalMessages.music)}
              </div>
              <Link
                href={href}
                className="mr-2 min-w-0 text-lg font-bold wrap-break-word text-strong hover:underline xl:truncate xl:text-xl"
              >
                {title}
              </Link>
              <AlbumsField request={requestData} />
              <SongsField request={requestData} />
            </div>
          </div>
          <div className="z-10 mt-4 ml-4 flex w-full flex-col justify-center gap-1 overflow-hidden pr-4 text-sm sm:mt-0 sm:ml-2 xl:flex-1 xl:pr-0">
            <div className="card-field">
              <span className="card-field-name">
                {intl.formatMessage(globalMessages.status)}
              </span>
              <MusicRequestBadge request={requestData} />
              <OverQuotaBadge request={requestData} className="ml-2" />
            </div>
            {requestData.status === MediaRequestStatus.DECLINED &&
              requestData.declineReason && (
                <DeclineReason
                  reason={requestData.declineReason}
                  className="py-0.5 sm:py-1"
                />
              )}
            <RequestServerIssue request={requestData} className="py-0.5" />
            <div className="card-field">
              <span className="card-field-name">
                {intl.formatMessage(messages.requested)}
              </span>
              <span className="flex min-w-0 flex-wrap text-sm text-gray-300 xl:flex-nowrap xl:truncate">
                {seesOthers && requestData.requestedBy
                  ? intl.formatMessage(messages.modifieduserdate, {
                      date: since(requestData.createdAt),
                      user: <Person person={requestData.requestedBy} />,
                    })
                  : since(requestData.createdAt)}
              </span>
            </div>
            {requestData.modifiedBy && (
              <div className="card-field">
                <span className="card-field-name">
                  {intl.formatMessage(messages.modified)}
                </span>
                <span className="flex min-w-0 flex-wrap text-sm text-gray-300 xl:flex-nowrap xl:truncate">
                  {intl.formatMessage(messages.modifieduserdate, {
                    date: since(requestData.updatedAt),
                    user: <Person person={requestData.modifiedBy} />,
                  })}
                </span>
              </div>
            )}
          </div>
        </div>
        <div className="z-10 space-y-2 mt-4 flex w-full flex-col justify-center pr-4 pl-4 xl:mt-0 xl:w-96 xl:items-end xl:pl-0">
          {/* Retry, or edit (Lidarr, profile, folder) first; side by side
              like Approve and Decline. */}
          {requestData.status === MediaRequestStatus.FAILED && manages && (
            <div className="space-x-2 flex w-full flex-row">
              <span className="w-full">
                <Button
                  className="w-full"
                  buttonType="primary"
                  disabled={isRetrying}
                  onClick={() => retry()}
                >
                  <ArrowPathIcon
                    className={isRetrying ? 'animate-spin' : ''}
                    style={{ animationDirection: 'reverse' }}
                  />
                  <span>
                    {intl.formatMessage(
                      isRetrying
                        ? globalMessages.retrying
                        : globalMessages.retry
                    )}
                  </span>
                </Button>
              </span>
              <span className="w-full">
                <Button
                  className="w-full"
                  buttonType="default"
                  disabled={isRetrying}
                  onClick={() => setShowEditModal(true)}
                >
                  <PencilIcon />
                  <span>{intl.formatMessage(globalMessages.edit)}</span>
                </Button>
              </span>
            </div>
          )}
          {!pending && manages && (
            <ConfirmButton
              onClick={async () => {
                await remove();
                revalidateList();
              }}
              confirmText={intl.formatMessage(globalMessages.areyousure)}
              className="w-full"
            >
              <TrashIcon />
              <span>{intl.formatMessage(messages.deleterequest)}</span>
            </ConfirmButton>
          )}
          {pending && manages && (
            <div className="space-x-2 flex w-full flex-row">
              <span className="w-full">
                <Button
                  className="w-full"
                  buttonType="success"
                  onClick={async () => {
                    await approve();
                    revalidateList();
                  }}
                  disabled={isApproving}
                >
                  {isApproving ? <Spinner /> : <CheckIcon />}
                  <span>{intl.formatMessage(globalMessages.approve)}</span>
                </Button>
              </span>
              <span className="w-full">
                <Button
                  className="w-full"
                  buttonType="danger"
                  onClick={() => setShowDeclineModal(true)}
                  disabled={isApproving}
                >
                  <XMarkIcon />
                  <span>{intl.formatMessage(globalMessages.decline)}</span>
                </Button>
              </span>
            </div>
          )}
          {pending && (manages || isOwner) && (
            <span className="w-full">
              <Button
                className="w-full"
                buttonType="primary"
                onClick={() => setShowEditModal(true)}
                disabled={isApproving}
              >
                <PencilIcon />
                <span>{intl.formatMessage(messages.editrequest)}</span>
              </Button>
            </span>
          )}
          {pending && !manages && isOwner && (
            <ConfirmButton
              onClick={async () => {
                await remove();
                revalidateList();
              }}
              confirmText={intl.formatMessage(globalMessages.areyousure)}
              className="w-full"
            >
              <XMarkIcon />
              <span>{intl.formatMessage(messages.cancelRequest)}</span>
            </ConfirmButton>
          )}
        </div>
      </div>
    </>
  );
};

export default MusicRequestItem;
