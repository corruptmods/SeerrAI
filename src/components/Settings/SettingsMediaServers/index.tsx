import EmbyLogo from '@app/assets/services/emby-icon-only.svg';
import JellyfinLogo from '@app/assets/services/jellyfin-icon.svg';
import PlexLogo from '@app/assets/services/plex.svg';
import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import PageTitle from '@app/components/Common/PageTitle';
import RowMenu from '@app/components/Common/RowMenu';
import {
  SettingsGroup,
  SettingsLinkRow,
  SettingsRow,
  SettingsTile,
  SettingsTiles,
} from '@app/components/Common/SettingsCards';
import SiloLogo from '@app/components/Common/SiloLogo';
import SlideCheckbox from '@app/components/Common/SlideCheckbox';
import ServiceState, {
  useServiceStates,
} from '@app/components/Settings/ServiceKind/ServiceState';
import Fade from '@app/components/Settings/SettingsMediaServers/Fade';
import LibrarySharing from '@app/components/Settings/SettingsMediaServers/LibrarySharing';
import { SERVER_NAMES } from '@app/components/Settings/SettingsMediaServers/names';
import useLazyModule, { preloadModule } from '@app/hooks/useLazyModule';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { hasPlexReturn } from '@app/utils/plexSameTab';
import { ArrowPathIcon, StarIcon, TrashIcon } from '@heroicons/react/24/solid';
import type { MediaServerKind } from '@server/constants/server';
import type {
  MediaServerRemovalImpact,
  MediaServerSummary,
} from '@server/interfaces/api/mediaServerInterfaces';
import axios from 'axios';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';

const messages = defineMessages('components.Settings.SettingsMediaServers', {
  mediaServers: 'Media Servers',
  mediaServersDescription:
    'Connect any mix of Plex, Jellyfin, Emby and Silo. A title is available if any of them has it.',
  primary: 'Primary',
  notConnected: 'Not connected',
  libraries:
    '{enabled, plural, =0 {No libraries enabled} one {# library enabled} other {# libraries enabled}}',
  lastScan: 'Last scanned {date}',
  neverScanned: 'Not scanned yet',
  allowSignIn: 'Allow sign-in with {server}',
  connected: 'Connected',
  signingIn: 'Signing in',
  availableToConnect: 'Available to connect',
  moreFor: 'More for {name}',
  connect: 'Connect',
  connectNamed: 'Connect {name}',
  makePrimary: 'Make Primary',
  remove: 'Remove',
  lastServer:
    'Seerr AI needs at least one media server: connect another before removing this one.',
  removeTitle: 'Remove {server}?',
  removeDescription:
    'Seerr AI stops scanning {server} and drops its Play links. Its settings are kept for a quick reconnect.',
  removePrimary: '{next} becomes the primary server.',
  removePasswordOnly:
    '{count, plural, one {# person} other {# people}} could then sign in only with a password.',
  removeNoSignIn:
    '{count, plural, one {# person} other {# people}} could then not sign in at all.',
  removeNobody: 'Everyone with an account on it can still sign in another way.',
  removeAccounts:
    "People's {server} accounts stay linked, and are used again if {server} is connected again.",
  removing: 'Removing',
  removed: '{server} was removed.',
  removeFailed: 'Something went wrong removing {server}.',
  primaryChanged: '{server} is now the primary server.',
  changeFailed: 'Something went wrong saving that.',
  signInFailedLast:
    'At least one way to sign in must stay on. Turn on password or another server’s sign-in first.',
  couldNotOpen:
    'That could not be opened. Check your connection and try again.',
  loadFailed: 'The media servers could not be loaded.',
});

const LOGOS: Record<
  MediaServerKind,
  React.FC<React.SVGProps<SVGSVGElement>>
> = {
  plex: PlexLogo,
  jellyfin: JellyfinLogo,
  emby: EmbyLogo,
  silo: SiloLogo,
};

const ENDPOINT = '/api/v1/settings/media-servers';

const loadConnect = () =>
  import('@app/components/Settings/SettingsMediaServers/ConnectModal');

const SettingsMediaServers = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { user } = useUser();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<MediaServerSummary[]>(ENDPOINT);
  const [connecting, setConnecting] = useState<MediaServerKind>();
  const [removing, setRemoving] = useState<MediaServerKind>();
  // Undefined while being counted; null when it could not be.
  const [impact, setImpact] = useState<MediaServerRemovalImpact | null>();
  const [busy, setBusy] = useState(false);

  useEffect(() => preloadModule(loadConnect), []);

  // Back from Plex sign-in in this tab (the window couldn't open): the Connect
  // dialog finishes connecting.
  useEffect(() => {
    if (hasPlexReturn('connect')) {
      setConnecting('plex');
    }
  }, []);

  const connectModule = useLazyModule(loadConnect, !!connecting, () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    setConnecting(undefined);
  });

  useEffect(() => {
    setImpact(undefined);
    if (!removing) return;
    let active = true;
    axios
      .get<MediaServerRemovalImpact>(`${ENDPOINT}/${removing}/removal`)
      .then((res) => active && setImpact(res.data))
      .catch(() => active && setImpact(null));
    return () => {
      active = false;
    };
  }, [removing]);

  /** Applies a changed list here and refreshes the public settings. */
  const changed = (list: MediaServerSummary[]) => {
    revalidate(list, { revalidate: false });
    mutate('/api/v1/settings/public');
  };

  const nameOf = (server: MediaServerSummary) => SERVER_NAMES[server.kind];

  const setSignIn = async (server: MediaServerSummary) => {
    try {
      const res = await axios.post<MediaServerSummary[]>(
        `${ENDPOINT}/${server.kind}/sign-in`,
        { signIn: !server.signIn }
      );
      changed(res.data);
    } catch (e) {
      addToast(
        intl.formatMessage(
          e?.response?.status === 400
            ? messages.signInFailedLast
            : messages.changeFailed
        ),
        { appearance: 'error', autoDismiss: true }
      );
    }
  };

  const makePrimary = async (server: MediaServerSummary) => {
    try {
      const res = await axios.post<MediaServerSummary[]>(
        `${ENDPOINT}/${server.kind}/primary`
      );
      changed(res.data);
      addToast(
        intl.formatMessage(messages.primaryChanged, {
          server: nameOf(server),
        }),
        { appearance: 'success', autoDismiss: true }
      );
    } catch {
      addToast(intl.formatMessage(messages.changeFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

  const remove = async () => {
    if (!removing) return;
    const server = SERVER_NAMES[removing];
    setBusy(true);
    try {
      const res = await axios.delete<MediaServerSummary[]>(
        `${ENDPOINT}/${removing}`
      );
      changed(res.data);
      addToast(intl.formatMessage(messages.removed, { server }), {
        appearance: 'success',
        autoDismiss: true,
      });
      setRemoving(undefined);
    } catch {
      addToast(intl.formatMessage(messages.removeFailed, { server }), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const connected = data?.filter((server) => server.connected) ?? [];
  const stateOf = useServiceStates(connected.map((server) => server.kind));

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  const signInServers = connected.filter(
    (server) => server.signInOffered !== false
  );
  const removingServer = data?.find((server) => server.kind === removing);
  const nextPrimary = removingServer?.primary
    ? data?.find((server) => server.connected && server.kind !== removing)
    : undefined;
  const connectingServer = data?.find((server) => server.kind === connecting);

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.mediaServers),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.mediaServers)}</h3>
        <p className="description">
          {intl.formatMessage(messages.mediaServersDescription)}
        </p>
      </div>
      <div className="section">
        {error && !data && (
          <Alert type="error" title={intl.formatMessage(messages.loadFailed)}>
            <Button buttonSize="sm" onClick={() => revalidate()}>
              <ArrowPathIcon />
              <span>{intl.formatMessage(globalMessages.retry)}</span>
            </Button>
          </Alert>
        )}
        {connected.length > 0 && (
          <SettingsGroup title={intl.formatMessage(messages.connected)}>
            {connected.map((server) => {
              const Logo = LOGOS[server.kind];
              const name = nameOf(server);
              return (
                <div key={server.kind} className="flex items-center pr-2">
                  <SettingsLinkRow
                    href={`/settings/${server.kind}`}
                    icon={
                      <Logo
                        aria-hidden="true"
                        className="service-logo settings-logo"
                      />
                    }
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{name}</span>
                        {server.primary && connected.length > 1 && (
                          <span className="rounded-full bg-field px-2 py-px text-xs font-normal text-gray-200">
                            {intl.formatMessage(messages.primary)}
                          </span>
                        )}
                      </span>
                    }
                    description={
                      <>
                        {[
                          server.name !== name ? server.name : '',
                          intl.formatMessage(messages.libraries, {
                            enabled: server.enabledLibraries,
                          }),
                          server.lastScan
                            ? intl.formatMessage(messages.lastScan, {
                                date: intl.formatDate(server.lastScan, {
                                  year: 'numeric',
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                }),
                              })
                            : intl.formatMessage(messages.neverScanned),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        <span className="mt-0.5 block sm:hidden">
                          <ServiceState state={stateOf(server.kind)} />
                        </span>
                      </>
                    }
                  >
                    <span className="hidden sm:block">
                      <ServiceState state={stateOf(server.kind)} />
                    </span>
                  </SettingsLinkRow>
                  <RowMenu
                    label={intl.formatMessage(messages.moreFor, { name })}
                    items={[
                      // Only a server people can sign in with can be primary.
                      ...(!server.primary && server.signInOffered !== false
                        ? [
                            {
                              key: 'primary',
                              label: intl.formatMessage(messages.makePrimary),
                              icon: <StarIcon />,
                              onClick: () => void makePrimary(server),
                            },
                          ]
                        : []),
                      {
                        key: 'remove',
                        label: intl.formatMessage(messages.remove),
                        icon: <TrashIcon />,
                        danger: true,
                        disabled: connected.length === 1,
                        description:
                          connected.length === 1
                            ? intl.formatMessage(messages.lastServer)
                            : undefined,
                        onClick: () => setRemoving(server.kind),
                      },
                    ]}
                  />
                </div>
              );
            })}
          </SettingsGroup>
        )}
        {signInServers.length > 0 && (
          <SettingsGroup title={intl.formatMessage(messages.signingIn)}>
            {signInServers.map((server) => {
              const label = intl.formatMessage(messages.allowSignIn, {
                server: nameOf(server),
              });
              return (
                <SettingsRow key={server.kind} title={label}>
                  <SlideCheckbox
                    checked={server.signIn}
                    label={label}
                    onClick={() => void setSignIn(server)}
                  />
                </SettingsRow>
              );
            })}
          </SettingsGroup>
        )}
        {!!data && connected.length < data.length && (
          <SettingsTiles
            title={intl.formatMessage(messages.availableToConnect)}
          >
            {data
              .filter((server) => !server.connected)
              .map((server) => {
                const Logo = LOGOS[server.kind];
                const name = nameOf(server);
                return (
                  <SettingsTile
                    key={server.kind}
                    icon={
                      <Logo
                        aria-hidden="true"
                        className="service-logo settings-logo"
                      />
                    }
                    title={name}
                    description={intl.formatMessage(messages.notConnected)}
                  >
                    <Button
                      buttonSize="sm"
                      buttonType="ghost"
                      aria-label={intl.formatMessage(messages.connectNamed, {
                        name,
                      })}
                      onClick={() => setConnecting(server.kind)}
                    >
                      {intl.formatMessage(messages.connect)}
                    </Button>
                  </SettingsTile>
                );
              })}
          </SettingsTiles>
        )}
      </div>

      {data?.some((server) => server.connected) && (
        <LibrarySharing
          servers={data
            // Silo's key may lack the scope to change its accounts.
            .filter(
              (server) =>
                server.connected &&
                !server.unavailable?.some(
                  (off) => off.feature === 'librarySharing'
                )
            )
            .map((server) => ({ kind: server.kind, name: nameOf(server) }))}
          notes={data.flatMap((server) =>
            server.connected
              ? (server.unavailable ?? [])
                  .filter((off) => off.feature === 'librarySharing')
                  .map((off) => off.reason)
              : []
          )}
        />
      )}

      <Fade show={!!removing}>
        {removingServer && (
          <Modal
            title={intl.formatMessage(messages.removeTitle, {
              server: nameOf(removingServer),
            })}
            onCancel={() => setRemoving(undefined)}
            onOk={() => remove()}
            okText={
              busy
                ? intl.formatMessage(messages.removing)
                : intl.formatMessage(messages.remove)
            }
            okButtonType="danger"
            okDisabled={busy || impact === undefined}
            loading={impact === undefined}
          >
            <p>
              {intl.formatMessage(messages.removeDescription, {
                server: nameOf(removingServer),
              })}
              {nextPrimary && (
                <>
                  {' '}
                  {intl.formatMessage(messages.removePrimary, {
                    next: nameOf(nextPrimary),
                  })}
                </>
              )}
            </p>
            {impact && (
              <div className="mt-4">
                {impact.passwordOnly || impact.noSignIn ? (
                  <Alert
                    type="warning"
                    title={[
                      impact.passwordOnly
                        ? intl.formatMessage(messages.removePasswordOnly, {
                            count: impact.passwordOnly,
                          })
                        : '',
                      impact.noSignIn
                        ? intl.formatMessage(messages.removeNoSignIn, {
                            count: impact.noSignIn,
                          })
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  />
                ) : (
                  <p>{intl.formatMessage(messages.removeNobody)}</p>
                )}
                <p className="mt-4 text-sm text-gray-400">
                  {intl.formatMessage(messages.removeAccounts, {
                    server: nameOf(removingServer),
                  })}
                </p>
              </div>
            )}
          </Modal>
        )}
      </Fade>

      <Fade show={!!connecting}>
        {connectModule && connectingServer && (
          <connectModule.default
            server={connectingServer}
            isOwner={user?.id === 1}
            onClose={() => {
              setConnecting(undefined);
              revalidate();
              mutate('/api/v1/settings/public');
            }}
          />
        )}
      </Fade>
    </>
  );
};

export default SettingsMediaServers;
