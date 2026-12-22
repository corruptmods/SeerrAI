import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsLinkRow,
  SettingsPicker,
} from '@app/components/Common/SettingsCards';
import PermissionEdit, { LEVEL_MESSAGES } from '@app/components/PermissionEdit';
import type { Level } from '@app/components/PermissionEdit/levels';
import { exactLevelOf, withLevel } from '@app/components/PermissionEdit/levels';
import QuotaSelector from '@app/components/QuotaSelector';
import { SERVER_NAMES } from '@app/components/Settings/SettingsMediaServers/names';
import SingleSignOn from '@app/components/Settings/SettingsUsers/SingleSignOn';
import useLazyModule from '@app/hooks/useLazyModule';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type { MediaServerKind } from '@server/constants/server';
import type { MainSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';
import * as yup from 'yup';

const messages = defineMessages('components.Settings.SettingsUsers', {
  users: 'Users',
  description: 'Who can sign in, and what new people can do.',
  toastSettingsSuccess: 'User settings saved successfully!',
  toastSettingsFailure: 'Something went wrong while saving settings.',
  signingIn: 'Signing in',
  localLogin: 'Local accounts',
  localLoginTip: 'Email and password',
  mediaServerLoginTip: 'Sign in with a {mediaServerName} account',
  atLeastOneAuth: 'At least one authentication method must be selected.',
  newPlexLogin: 'New {mediaServerName} users',
  newPlexLoginTip:
    'People on your {mediaServerName} server can sign in without being added first',
  mediaServersLogin: 'Media servers',
  mediaServersLoginTip:
    'Sign in with an account on any connected media server. Set each server under Media Servers',
  newMediaServersLogin: 'New media server users',
  newMediaServersLoginTip:
    'People on your media servers can sign in without being added first',
  disabledMediaServerLoginWarning:
    'Users with no {applicationTitle} password can’t sign in without {mediaServerName}. They can set one in their profile or by password reset.',
  disabledMediaServersLoginWarning:
    'Users with no {applicationTitle} password can’t sign in without a media server. They can set one in their profile or by password reset.',
  defaultPermissions: 'New people start as',
  custom: 'Custom',
  customDescription: 'Choose each permission',
  limits: 'Limits',
  limitsTip: 'For everyone without a limit of their own.',
  movieRequestLimitLabel: 'Global Movie Request Limit',
  tvRequestLimitLabel: 'Global Series Request Limit',
  musicRequestLimitLabel: 'Global Album Request Limit',
  overQuotaRequests: 'Over the limit',
  overQuotaRequestsTip:
    'People can still ask; an admin decides. Never approved automatically, and marked as over the limit',
  removedTitleRequests: 'Titles that were removed before',
  removedTitleRequestsTip:
    'Requests for them. Admins and request managers aren’t affected',
  'removedTitleRequests-off': 'Allowed as usual',
  'removedTitleRequests-approve': 'Wait for an admin',
  'removedTitleRequests-refuse': 'Refused',
  removedTitleTimes: 'After being removed',
  removedTitleTimesValue: '{count, plural, one {Once} other {# times}}',
  automatic: 'Automatic',
  autoImportPlexUsers: 'Add Plex users',
  autoImportPlexUsersTip:
    'Every hour, for everyone you share your Plex server with',
  removeUsersWithoutAccess: 'Remove people who lose access',
  removeUsersWithoutAccessTip:
    'Deletes the account and requests of anyone no longer on your media server, or switched off in Silo, once two hourly checks in a row miss them. Never an admin',
  defaultWatchlistSync: 'Request from new people’s watchlists',
  defaultWatchlistSyncTip:
    'On Plex or Trakt. They also need the “From watchlist” permission',
  watchlistSyncOff: 'Off',
  watchlistSyncBoth: 'Movies and series',
  personalApiKeys: 'Personal API keys',
  personalApiKeysTip:
    'People can make their own, for apps and scripts that act as them. Turning this off stops all existing keys',
  personalApiKeysWho: 'Who can make them',
  personalApiKeysManagers: 'Admins and people who can manage users',
  personalApiKeysEveryone: 'Everyone',
  importUsers: 'Import users',
  importUsersTip:
    'Give people on a connected media server an account, starting as chosen above.',
  importFrom: 'Import {mediaServerName} users',
  couldNotOpen:
    'That could not be opened. Check your connection and try again.',
});

const loadPlexImport = () => import('@app/components/UserList/PlexImportModal');
const loadJellyfinImport = () =>
  import('@app/components/UserList/JellyfinImportModal');

const DEFAULT_LEVELS = ['request', 'trusted', 'manager'] as const;

/** The watchlist choice for new people, over its two settings. */
const watchlistSyncOf = (movies: boolean, series: boolean) =>
  movies ? (series ? 'both' : 'movies') : series ? 'series' : 'off';

/*
 * Settings → Users: signing in, what new people start as, request limits,
 * and what happens by itself.
 */
const SettingsUsers = () => {
  const { addToast } = useToasts();
  const intl = useIntl();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<MainSettings>('/api/v1/settings/main');
  const settings = useSettings();
  // Music's quota, once there is music to request.
  const musicReady = settings.currentSettings.musicReady;
  const [importing, setImporting] = useState<MediaServerKind>();
  // Each default permission shown, though they may still match a level.
  const [customDefaults, setCustomDefaults] = useState(false);
  const couldNotOpen = () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    setImporting(undefined);
  };
  const plexImport = useLazyModule(
    loadPlexImport,
    importing === 'plex',
    couldNotOpen
  );
  const jellyfinImport = useLazyModule(
    loadJellyfinImport,
    !!importing && importing !== 'plex',
    couldNotOpen
  );

  const schema = yup
    .object()
    .shape({
      localLogin: yup.boolean(),
      mediaServerLogin: yup.boolean(),
    })
    .test({
      name: 'atLeastOneAuth',
      test: function (values) {
        const isValid = (
          ['localLogin', 'mediaServerLogin'] as (keyof typeof values)[]
        ).some((field) => !!values[field]);

        if (isValid) return true;
        return this.createError({
          path: 'localLogin | mediaServerLogin',
          message: intl.formatMessage(messages.atLeastOneAuth),
        });
      },
    });

  if (!data) {
    return error ? <ErrorPage statusCode={500} /> : <LoadingSpinner />;
  }

  // With one server connected the switches are named after it; with
  // several, they stand for them all.
  const servers = settings.currentSettings.mediaServers;
  const several = servers.length > 1;
  const mediaServerFormatValues = {
    mediaServerName: servers[0] ? SERVER_NAMES[servers[0].kind] : undefined,
  };
  const plexConnected = servers.some((server) => server.kind === 'plex');

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.users),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.users)}</h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      <div className="section">
        <Formik
          initialValues={{
            localLogin: data?.localLogin,
            mediaServerLogin: data?.mediaServerLogin,
            newPlexLogin: data?.newPlexLogin,
            autoImportPlexUsers: data?.autoImportPlexUsers ?? false,
            removeUsersWithoutAccess: data?.removeUsersWithoutAccess ?? false,
            personalApiKeys: data?.personalApiKeys ?? 'off',
            movieQuotaLimit: data?.defaultQuotas.movie.quotaLimit ?? 0,
            movieQuotaDays: data?.defaultQuotas.movie.quotaDays ?? 7,
            tvQuotaLimit: data?.defaultQuotas.tv.quotaLimit ?? 0,
            tvQuotaDays: data?.defaultQuotas.tv.quotaDays ?? 7,
            musicQuotaLimit: data?.defaultQuotas.music?.quotaLimit ?? 0,
            musicQuotaDays: data?.defaultQuotas.music?.quotaDays ?? 7,
            overQuotaRequests: data?.overQuotaRequests ?? false,
            removedTitleRequests: data?.removedTitleRequests ?? 'off',
            removedTitleTimes: data?.removedTitleTimes ?? 1,
            defaultPermissions: data?.defaultPermissions ?? 0,
            defaultWatchlistSyncMovies:
              data?.defaultWatchlistSyncMovies ?? false,
            defaultWatchlistSyncTv: data?.defaultWatchlistSyncTv ?? false,
          }}
          validationSchema={schema}
          enableReinitialize
          onSubmit={async (values) => {
            try {
              await axios.post('/api/v1/settings/main', {
                localLogin: values.localLogin,
                mediaServerLogin: values.mediaServerLogin,
                newPlexLogin: values.newPlexLogin,
                autoImportPlexUsers: values.autoImportPlexUsers,
                removeUsersWithoutAccess: values.removeUsersWithoutAccess,
                personalApiKeys: values.personalApiKeys,
                defaultQuotas: {
                  movie: {
                    quotaLimit: values.movieQuotaLimit,
                    quotaDays: values.movieQuotaDays,
                  },
                  tv: {
                    quotaLimit: values.tvQuotaLimit,
                    quotaDays: values.tvQuotaDays,
                  },
                  music: {
                    quotaLimit: values.musicQuotaLimit,
                    quotaDays: values.musicQuotaDays,
                  },
                },
                overQuotaRequests: values.overQuotaRequests,
                removedTitleRequests: values.removedTitleRequests,
                removedTitleTimes: Number(values.removedTitleTimes),
                defaultPermissions: values.defaultPermissions,
                defaultWatchlistSyncMovies: values.defaultWatchlistSyncMovies,
                defaultWatchlistSyncTv: values.defaultWatchlistSyncTv,
              });
              mutate('/api/v1/settings/public');

              addToast(intl.formatMessage(messages.toastSettingsSuccess), {
                autoDismiss: true,
                appearance: 'success',
              });
            } catch {
              addToast(intl.formatMessage(messages.toastSettingsFailure), {
                autoDismiss: true,
                appearance: 'error',
              });
            } finally {
              revalidate();
            }
          }}
        >
          {({ isSubmitting, isValid, values, errors, setFieldValue }) => {
            const switchRow = (
              id:
                | 'localLogin'
                | 'mediaServerLogin'
                | 'newPlexLogin'
                | 'autoImportPlexUsers'
                | 'removeUsersWithoutAccess'
                | 'overQuotaRequests',
              label: string,
              tip: string
            ) => (
              <div className="form-row">
                <label htmlFor={id} className="checkbox-label">
                  {label}
                  <span className="label-tip">{tip}</span>
                </label>
                <div className="form-input-area">
                  <Field
                    type="checkbox"
                    id={id}
                    name={id}
                    onChange={() => setFieldValue(id, !values[id])}
                  />
                </div>
              </div>
            );
            const defaultLevel = exactLevelOf(values.defaultPermissions);
            const shownDefault = customDefaults
              ? 'custom'
              : (defaultLevel ?? 'custom');

            return (
              <Form className="section">
                <SettingsGroup title={intl.formatMessage(messages.signingIn)}>
                  {switchRow(
                    'localLogin',
                    intl.formatMessage(messages.localLogin),
                    intl.formatMessage(messages.localLoginTip)
                  )}
                  {switchRow(
                    'mediaServerLogin',
                    several || !servers[0]
                      ? intl.formatMessage(messages.mediaServersLogin)
                      : SERVER_NAMES[servers[0].kind],
                    several || !servers[0]
                      ? intl.formatMessage(messages.mediaServersLoginTip)
                      : intl.formatMessage(
                          messages.mediaServerLoginTip,
                          mediaServerFormatValues
                        )
                  )}
                  {'localLogin | mediaServerLogin' in errors ? (
                    <div className="px-4 py-3 text-danger-text" role="alert">
                      {errors['localLogin | mediaServerLogin'] as string}
                    </div>
                  ) : (
                    !values.mediaServerLogin && (
                      <div className="px-4 pt-4">
                        <Alert
                          title={intl.formatMessage(
                            several || !servers[0]
                              ? messages.disabledMediaServersLoginWarning
                              : messages.disabledMediaServerLoginWarning,
                            {
                              applicationTitle:
                                settings.currentSettings.applicationTitle,
                              ...mediaServerFormatValues,
                            }
                          )}
                          type="warning"
                        />
                      </div>
                    )
                  )}
                  {switchRow(
                    'newPlexLogin',
                    intl.formatMessage(
                      several || !servers[0]
                        ? messages.newMediaServersLogin
                        : messages.newPlexLogin,
                      mediaServerFormatValues
                    ),
                    intl.formatMessage(
                      several || !servers[0]
                        ? messages.newMediaServersLoginTip
                        : messages.newPlexLoginTip,
                      mediaServerFormatValues
                    )
                  )}
                  <SingleSignOn />
                </SettingsGroup>

                <section className="settings-group">
                  <div className="settings-group-header">
                    <h4 className="settings-group-title">
                      {intl.formatMessage(messages.defaultPermissions)}
                    </h4>
                  </div>
                  <SettingsPicker
                    label={intl.formatMessage(messages.defaultPermissions)}
                    choices={[
                      ...DEFAULT_LEVELS,
                      // Never offered here, but shown if it is the setting.
                      ...(defaultLevel === 'admin' ? ['admin' as const] : []),
                    ]
                      .map((level) => ({
                        value: level as Level | 'custom',
                        label: intl.formatMessage(LEVEL_MESSAGES[level].label),
                        description: intl.formatMessage(
                          LEVEL_MESSAGES[level].description
                        ),
                      }))
                      .concat({
                        value: 'custom',
                        label: intl.formatMessage(messages.custom),
                        description: intl.formatMessage(
                          messages.customDescription
                        ),
                      })}
                    value={shownDefault}
                    onChange={(choice) => {
                      setCustomDefaults(choice === 'custom');
                      if (choice !== 'custom') {
                        setFieldValue(
                          'defaultPermissions',
                          withLevel(0, choice)
                        );
                      }
                    }}
                  />
                  {shownDefault === 'custom' && (
                    <PermissionEdit
                      withoutLevels
                      currentPermission={values.defaultPermissions}
                      onUpdate={(newPermissions) => {
                        // Stays open if this happens to match a level.
                        setCustomDefaults(true);
                        setFieldValue('defaultPermissions', newPermissions);
                      }}
                    />
                  )}
                </section>

                <SettingsGroup
                  title={intl.formatMessage(messages.limits)}
                  description={intl.formatMessage(messages.limitsTip)}
                >
                  <div className="form-row">
                    <label htmlFor="movieQuotaLimit" className="text-label">
                      {intl.formatMessage(globalMessages.movies)}
                    </label>
                    <div className="form-input-area">
                      <QuotaSelector
                        label={intl.formatMessage(
                          messages.movieRequestLimitLabel
                        )}
                        onChange={setFieldValue}
                        dayFieldName="movieQuotaDays"
                        limitFieldName="movieQuotaLimit"
                        mediaType="movie"
                        defaultDays={values.movieQuotaDays}
                        defaultLimit={values.movieQuotaLimit}
                      />
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="tvQuotaLimit" className="text-label">
                      {intl.formatMessage(globalMessages.tvshows)}
                    </label>
                    <div className="form-input-area">
                      <QuotaSelector
                        label={intl.formatMessage(messages.tvRequestLimitLabel)}
                        onChange={setFieldValue}
                        dayFieldName="tvQuotaDays"
                        limitFieldName="tvQuotaLimit"
                        mediaType="tv"
                        defaultDays={values.tvQuotaDays}
                        defaultLimit={values.tvQuotaLimit}
                      />
                    </div>
                  </div>
                  {musicReady && (
                    <div className="form-row">
                      <label htmlFor="musicQuotaLimit" className="text-label">
                        {intl.formatMessage(globalMessages.music)}
                      </label>
                      <div className="form-input-area">
                        <QuotaSelector
                          label={intl.formatMessage(
                            messages.musicRequestLimitLabel
                          )}
                          onChange={setFieldValue}
                          dayFieldName="musicQuotaDays"
                          limitFieldName="musicQuotaLimit"
                          mediaType="music"
                          defaultDays={values.musicQuotaDays}
                          defaultLimit={values.musicQuotaLimit}
                        />
                      </div>
                    </div>
                  )}
                  {switchRow(
                    'overQuotaRequests',
                    intl.formatMessage(messages.overQuotaRequests),
                    intl.formatMessage(messages.overQuotaRequestsTip)
                  )}
                  <div className="form-row">
                    <label
                      htmlFor="removedTitleRequests"
                      className="text-label"
                    >
                      {intl.formatMessage(messages.removedTitleRequests)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.removedTitleRequestsTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          as="select"
                          id="removedTitleRequests"
                          name="removedTitleRequests"
                        >
                          {(['off', 'approve', 'refuse'] as const).map(
                            (rule) => (
                              <option key={rule} value={rule}>
                                {intl.formatMessage(
                                  messages[`removedTitleRequests-${rule}`]
                                )}
                              </option>
                            )
                          )}
                        </Field>
                      </div>
                    </div>
                  </div>
                  {values.removedTitleRequests !== 'off' && (
                    <div className="form-row">
                      <label htmlFor="removedTitleTimes" className="text-label">
                        {intl.formatMessage(messages.removedTitleTimes)}
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <Field
                            as="select"
                            id="removedTitleTimes"
                            name="removedTitleTimes"
                          >
                            {[1, 2, 3, 4, 5].map((count) => (
                              <option key={count} value={count}>
                                {intl.formatMessage(
                                  messages.removedTitleTimesValue,
                                  { count }
                                )}
                              </option>
                            ))}
                          </Field>
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsGroup>

                <SettingsGroup title={intl.formatMessage(messages.automatic)}>
                  {plexConnected &&
                    switchRow(
                      'autoImportPlexUsers',
                      intl.formatMessage(messages.autoImportPlexUsers),
                      intl.formatMessage(messages.autoImportPlexUsersTip)
                    )}
                  {switchRow(
                    'removeUsersWithoutAccess',
                    intl.formatMessage(messages.removeUsersWithoutAccess),
                    intl.formatMessage(messages.removeUsersWithoutAccessTip)
                  )}
                  <div className="form-row">
                    <label
                      htmlFor="defaultWatchlistSync"
                      className="text-label"
                    >
                      {intl.formatMessage(messages.defaultWatchlistSync)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.defaultWatchlistSyncTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <select
                          id="defaultWatchlistSync"
                          value={watchlistSyncOf(
                            values.defaultWatchlistSyncMovies,
                            values.defaultWatchlistSyncTv
                          )}
                          onChange={(e) => {
                            const choice = e.target.value;
                            setFieldValue(
                              'defaultWatchlistSyncMovies',
                              choice === 'movies' || choice === 'both'
                            );
                            setFieldValue(
                              'defaultWatchlistSyncTv',
                              choice === 'series' || choice === 'both'
                            );
                          }}
                        >
                          <option value="off">
                            {intl.formatMessage(messages.watchlistSyncOff)}
                          </option>
                          <option value="movies">
                            {intl.formatMessage(globalMessages.movies)}
                          </option>
                          <option value="series">
                            {intl.formatMessage(globalMessages.tvshows)}
                          </option>
                          <option value="both">
                            {intl.formatMessage(messages.watchlistSyncBoth)}
                          </option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="personalApiKeys" className="checkbox-label">
                      {intl.formatMessage(messages.personalApiKeys)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.personalApiKeysTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <input
                        type="checkbox"
                        id="personalApiKeys"
                        checked={values.personalApiKeys !== 'off'}
                        onChange={() =>
                          // Turned on, it starts with the narrower choice.
                          setFieldValue(
                            'personalApiKeys',
                            values.personalApiKeys === 'off'
                              ? 'managers'
                              : 'off'
                          )
                        }
                      />
                    </div>
                  </div>
                  {values.personalApiKeys !== 'off' && (
                    <div className="form-row">
                      <label
                        htmlFor="personalApiKeysWho"
                        className="text-label"
                      >
                        {intl.formatMessage(messages.personalApiKeysWho)}
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <Field
                            as="select"
                            id="personalApiKeysWho"
                            name="personalApiKeys"
                          >
                            <option value="managers">
                              {intl.formatMessage(
                                messages.personalApiKeysManagers
                              )}
                            </option>
                            <option value="everyone">
                              {intl.formatMessage(
                                messages.personalApiKeysEveryone
                              )}
                            </option>
                          </Field>
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsGroup>

                {servers.length > 0 && (
                  <SettingsGroup
                    title={intl.formatMessage(messages.importUsers)}
                    description={intl.formatMessage(messages.importUsersTip)}
                  >
                    {servers.map((server) => (
                      <SettingsLinkRow
                        key={server.kind}
                        title={intl.formatMessage(messages.importFrom, {
                          mediaServerName: SERVER_NAMES[server.kind],
                        })}
                        onClick={() => setImporting(server.kind)}
                      />
                    ))}
                  </SettingsGroup>
                )}
                <SaveBar>
                  <div className="flex justify-end">
                    <span className="ml-3 inline-flex rounded-md shadow-xs">
                      <Button
                        buttonType="primary"
                        type="submit"
                        disabled={isSubmitting || !isValid}
                      >
                        <ArrowDownOnSquareIcon />
                        <span>
                          {isSubmitting
                            ? intl.formatMessage(globalMessages.saving)
                            : intl.formatMessage(globalMessages.save)}
                        </span>
                      </Button>
                    </span>
                  </div>
                </SaveBar>
              </Form>
            );
          }}
        </Formik>
      </div>
      <Transition
        as="div"
        show={!!importing}
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
      >
        {importing === 'plex' && plexImport && (
          <plexImport.default
            onCancel={() => setImporting(undefined)}
            onComplete={() => setImporting(undefined)}
          />
        )}
        {importing && importing !== 'plex' && jellyfinImport && (
          <jellyfinImport.default
            kind={importing}
            onCancel={() => setImporting(undefined)}
            onComplete={() => setImporting(undefined)}
          />
        )}
      </Transition>
    </>
  );
};

export default SettingsUsers;
