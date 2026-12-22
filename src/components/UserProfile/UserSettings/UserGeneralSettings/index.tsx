import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import { SettingsGroup } from '@app/components/Common/SettingsCards';
import LanguageSelector from '@app/components/LanguageSelector';
import { LEVEL_MESSAGES } from '@app/components/PermissionEdit';
import { levelOf } from '@app/components/PermissionEdit/levels';
import QuotaSelector from '@app/components/QuotaSelector';
import RegionSelector from '@app/components/RegionSelector';
import AccountTypeBadges from '@app/components/UserList/AccountTypeBadges';
import DefaultProfiles from '@app/components/UserProfile/UserSettings/UserGeneralSettings/DefaultProfiles';
import { availableLanguages } from '@app/context/LanguageContext';
import useLocale from '@app/hooks/useLocale';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import { Permission, UserType, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { connectedAccountServers } from '@app/utils/mediaServerAccounts';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import { ApiErrorCode } from '@server/constants/error';
import { isStandInEmail } from '@server/constants/oidc';
import type { UserSettingsGeneralResponse } from '@server/interfaces/api/userSettingsInterfaces';
import type { AvailableLocale } from '@server/types/languages';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import isEmail from 'validator/lib/isEmail';
import * as Yup from 'yup';

const messages = defineMessages(
  'components.UserProfile.UserSettings.UserGeneralSettings',
  {
    general: 'General',
    generalsettings: 'General Settings',
    displayName: 'Display Name',
    email: 'Email',
    save: 'Save Changes',
    saving: 'Saving',
    accounttype: 'Account Type',
    role: 'Role',
    owner: 'Owner',
    toastSettingsSuccess: 'Settings saved successfully!',
    toastSettingsFailure: 'Something went wrong while saving settings.',
    toastSettingsFailureEmail: 'That email is already used by another user.',
    toastSettingsFailureEmailEmpty:
      'Another user already has this username. Enter an email.',
    region: 'Discover Region',
    regionTip: 'Filter content by regional availability',
    discoverRegion: 'Discover Region',
    discoverRegionTip: 'Filter content by regional availability',
    originallanguage: 'Discover Language',
    originallanguageTip: 'Filter content by original language',
    streamingRegion: 'Streaming Region',
    streamingRegionTip: 'Show streaming sites by regional availability',
    movierequestlimit: 'Movie Request Limit',
    seriesrequestlimit: 'Series Request Limit',
    musicrequestlimit: 'Album Request Limit',
    enableOverride: 'A limit of their own',
    groupAccount: 'Account',
    groupLanguage: 'Language and region',
    groupLimits: 'Limits',
    groupRequests: 'Requesting',
    custom: 'Custom',
    applanguage: 'Display Language',
    languageDefault: 'Default ({language})',
    validationemailrequired: 'Email required',
    validationemailformat: 'Valid email required',
    plexwatchlistsyncmovies: 'Auto-Request Movies',
    plexwatchlistsyncmoviestip:
      'Automatically request movies on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink>',
    plexwatchlistsyncseries: 'Auto-Request Series',
    plexwatchlistsyncseriestip:
      'Automatically request series on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink>',
    traktusername: 'Trakt Username',
    traktusernamepublic: 'Your Trakt profile must be public.',
    traktusernametip:
      'What is on your Trakt watchlist is requested for you, with the switches below.',
    traktusernamehistorytip:
      'What you watched there also counts as watched, so it is left out of your suggestions.',
    validationtraktusername:
      'A Trakt username is letters, numbers, dots, dashes and underscores',
    traktwatchlistsyncmoviestip:
      'Automatically request movies on your public Trakt watchlist',
    traktwatchlistsyncseriestip:
      'Automatically request series on your public Trakt watchlist',
    bothwatchlistsyncmoviestip:
      'Automatically request movies on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink> and your public Trakt watchlist',
    playlistLink: 'Playlist Imports',
    playlistLinkTip: 'This user can import Spotify and Apple Music playlists.',
    bothwatchlistsyncseriestip:
      'Automatically request series on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink> and your public Trakt watchlist',
  }
);

const UserGeneralSettings = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { locale, setLocale } = useLocale();
  const router = useRouter();
  const {
    user,
    hasPermission,
    revalidate: revalidateUser,
  } = useUser({
    id: Number(router.query.userId),
  });
  const { user: currentUser, hasPermission: currentHasPermission } = useUser();
  const { currentSettings } = useSettings();
  // Default profiles count only while they may choose advanced options.
  const choosesProfiles = hasPermission(
    [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
    { type: 'or' }
  );
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<UserSettingsGeneralResponse>(
    user ? `/api/v1/user/${user?.id}/settings/main` : null
  );

  const emailSchema = Yup.string().test(
    'email',
    intl.formatMessage(messages.validationemailformat),
    (value) => !value || isEmail(value, { require_tld: false })
  );
  const UserGeneralSettingsSchema = Yup.object().shape({
    traktUsername: Yup.string()
      .trim()
      .matches(
        /^[\w.-]{0,64}$/,
        intl.formatMessage(messages.validationtraktusername)
      ),
    email:
      // Optional for non-owner Jellyfin, Emby and Silo users and for
      // stand-in emails from providers that gave none.
      user?.id === 1 ||
      (user?.userType !== UserType.JELLYFIN &&
        user?.userType !== UserType.EMBY &&
        user?.userType !== UserType.SILO &&
        !isStandInEmail(user?.email))
        ? emailSchema.required(
            intl.formatMessage(messages.validationemailrequired)
          )
        : emailSchema,
  });

  // Plex watchlist applies only with a linked account on a connected Plex.
  const plexWatchlist =
    !!user &&
    connectedAccountServers(user, currentSettings.mediaServers).includes(
      'plex'
    );
  const traktWatchlist = !!currentSettings.traktReady;
  const autoRequests = hasPermission(
    [
      Permission.AUTO_REQUEST,
      Permission.AUTO_REQUEST_MOVIE,
      Permission.AUTO_REQUEST_TV,
    ],
    { type: 'or' }
  );
  // Asked for when it requests their watchlist, or counts what they watched.
  const traktName =
    traktWatchlist && (autoRequests || currentSettings.traktHistory);
  const syncTip = <T,>(plexOnly: T, traktOnly: T, both: T): T =>
    plexWatchlist && traktWatchlist
      ? both
      : traktWatchlist
        ? traktOnly
        : plexOnly;

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <ErrorPage statusCode={500} />;
  }

  const level = levelOf(user?.permissions ?? 0, currentSettings.musicReady);

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.general),
          intl.formatMessage(globalMessages.usersettings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">
          {intl.formatMessage(messages.generalsettings)}
        </h3>
      </div>
      <Formik
        initialValues={{
          displayName: data?.username !== user?.email ? data?.username : '',
          email: data?.email?.includes('@') ? data.email : '',
          locale: data?.locale,
          discoverRegion: data?.discoverRegion,
          streamingRegion: data?.streamingRegion,
          originalLanguage: data?.originalLanguage,
          movieQuotaEnabled:
            data?.movieQuotaLimit != undefined &&
            data?.movieQuotaDays != undefined,
          movieQuotaLimit: data?.movieQuotaLimit ?? 0,
          movieQuotaDays: data?.movieQuotaDays ?? 7,
          tvQuotaEnabled:
            data?.tvQuotaLimit != undefined && data?.tvQuotaDays != undefined,
          tvQuotaLimit: data?.tvQuotaLimit ?? 0,
          tvQuotaDays: data?.tvQuotaDays ?? 7,
          musicQuotaEnabled:
            data?.musicQuotaLimit != undefined &&
            data?.musicQuotaDays != undefined,
          musicQuotaLimit: data?.musicQuotaLimit ?? 0,
          musicQuotaDays: data?.musicQuotaDays ?? 7,
          playlistLink: data?.playlistLink !== false,
          watchlistSyncMovies: data?.watchlistSyncMovies,
          watchlistSyncTv: data?.watchlistSyncTv,
          traktUsername: data?.traktUsername ?? '',
          defaultProfiles: data?.defaultProfiles ?? [],
        }}
        validationSchema={UserGeneralSettingsSchema}
        enableReinitialize
        onSubmit={async (values) => {
          try {
            await axios.post(`/api/v1/user/${user?.id}/settings/main`, {
              username: values.displayName,
              email:
                values.email ||
                user?.jellyfinUsername ||
                user?.embyUsername ||
                user?.siloUsername ||
                user?.plexUsername,
              locale: values.locale,
              discoverRegion: values.discoverRegion,
              streamingRegion: values.streamingRegion,
              originalLanguage: values.originalLanguage,
              movieQuotaLimit: values.movieQuotaEnabled
                ? values.movieQuotaLimit
                : null,
              movieQuotaDays: values.movieQuotaEnabled
                ? values.movieQuotaDays
                : null,
              tvQuotaLimit: values.tvQuotaEnabled ? values.tvQuotaLimit : null,
              tvQuotaDays: values.tvQuotaEnabled ? values.tvQuotaDays : null,
              musicQuotaLimit: values.musicQuotaEnabled
                ? values.musicQuotaLimit
                : null,
              musicQuotaDays: values.musicQuotaEnabled
                ? values.musicQuotaDays
                : null,
              playlistLink: values.playlistLink,
              watchlistSyncMovies: values.watchlistSyncMovies,
              watchlistSyncTv: values.watchlistSyncTv,
              ...(currentSettings.traktReady
                ? { traktUsername: values.traktUsername.trim() }
                : {}),
              ...(choosesProfiles
                ? { defaultProfiles: values.defaultProfiles }
                : {}),
            });

            if (currentUser?.id === user?.id && setLocale) {
              setLocale(
                (values.locale
                  ? values.locale
                  : currentSettings.locale) as AvailableLocale
              );
            }

            addToast(intl.formatMessage(messages.toastSettingsSuccess), {
              autoDismiss: true,
              appearance: 'success',
            });
          } catch (e) {
            if (e?.response?.data?.message === ApiErrorCode.InvalidEmail) {
              if (values.email) {
                addToast(
                  intl.formatMessage(messages.toastSettingsFailureEmail),
                  {
                    autoDismiss: true,
                    appearance: 'error',
                  }
                );
              } else {
                addToast(
                  intl.formatMessage(messages.toastSettingsFailureEmailEmpty),
                  {
                    autoDismiss: true,
                    appearance: 'error',
                  }
                );
              }
            } else {
              addToast(intl.formatMessage(messages.toastSettingsFailure), {
                autoDismiss: true,
                appearance: 'error',
              });
            }
          } finally {
            revalidate();
            revalidateUser();
          }
        }}
      >
        {({
          errors,
          touched,
          isSubmitting,
          isValid,
          values,
          setFieldValue,
        }) => {
          return (
            <Form className="section">
              <SettingsGroup title={intl.formatMessage(messages.groupAccount)}>
                <div className="form-row">
                  <label className="text-label">
                    {intl.formatMessage(messages.accounttype)}
                  </label>
                  <div className="text-muted">
                    <div>{user && <AccountTypeBadges user={user} />}</div>
                  </div>
                </div>
                <div className="form-row">
                  <label className="text-label">
                    {intl.formatMessage(messages.role)}
                  </label>
                  <div className="text-muted">
                    <div>
                      {user?.id === 1
                        ? intl.formatMessage(messages.owner)
                        : intl.formatMessage(
                            level
                              ? LEVEL_MESSAGES[level].label
                              : messages.custom
                          )}
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="displayName" className="text-label">
                    {intl.formatMessage(messages.displayName)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        id="displayName"
                        name="displayName"
                        type="text"
                        placeholder={
                          user?.jellyfinUsername ||
                          user?.embyUsername ||
                          user?.siloUsername ||
                          user?.plexUsername ||
                          user?.email
                        }
                      />
                    </div>
                    {errors.displayName &&
                      touched.displayName &&
                      typeof errors.displayName === 'string' && (
                        <div className="error">{errors.displayName}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="email" className="text-label">
                    {intl.formatMessage(messages.email)}
                    {user?.warnings.find((w) => w === 'userEmailRequired') && (
                      <span className="label-required">*</span>
                    )}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        id="email"
                        name="email"
                        type="text"
                        placeholder="example@domain.com"
                        // Plex users' email comes from Plex.
                        disabled={user?.userType === UserType.PLEX}
                        className={
                          user?.warnings.find((w) => w === 'userEmailRequired')
                            ? 'border-2 border-red-400 focus:border-blue-600'
                            : ''
                        }
                      />
                    </div>
                    {errors.email && touched.email && (
                      <div className="error">{errors.email}</div>
                    )}
                  </div>
                </div>
              </SettingsGroup>
              <SettingsGroup title={intl.formatMessage(messages.groupLanguage)}>
                <div className="form-row">
                  <label htmlFor="locale" className="text-label">
                    {intl.formatMessage(messages.applanguage)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field as="select" id="locale" name="locale">
                        <option value="" lang={locale}>
                          {intl.formatMessage(messages.languageDefault, {
                            language:
                              availableLanguages[currentSettings.locale]
                                .display,
                          })}
                        </option>
                        {(
                          Object.keys(
                            availableLanguages
                          ) as (keyof typeof availableLanguages)[]
                        ).map((key) => (
                          <option
                            key={key}
                            value={availableLanguages[key].code}
                            lang={availableLanguages[key].code}
                          >
                            {availableLanguages[key].display}
                          </option>
                        ))}
                      </Field>
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="discoverRegion" className="text-label">
                    <span>{intl.formatMessage(messages.discoverRegion)}</span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.discoverRegionTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field relative z-[22]">
                      <RegionSelector
                        name="discoverRegion"
                        value={values.discoverRegion ?? ''}
                        isUserSetting
                        onChange={setFieldValue}
                      />
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="originalLanguage" className="text-label">
                    <span>{intl.formatMessage(messages.originallanguage)}</span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.originallanguageTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field relative z-[21]">
                      <LanguageSelector
                        setFieldValue={setFieldValue}
                        serverValue={currentSettings.originalLanguage}
                        value={values.originalLanguage}
                        isUserSettings
                      />
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="streamingRegion" className="text-label">
                    <span>{intl.formatMessage(messages.streamingRegion)}</span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.streamingRegionTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field relative z-20">
                      <RegionSelector
                        name="streamingRegion"
                        value={values.streamingRegion || ''}
                        isUserSetting
                        onChange={setFieldValue}
                        regionType="streaming"
                        disableAll
                      />
                    </div>
                  </div>
                </div>
              </SettingsGroup>
              {currentHasPermission(Permission.MANAGE_USERS) &&
                !hasPermission(Permission.MANAGE_USERS) && (
                  <SettingsGroup
                    title={intl.formatMessage(messages.groupLimits)}
                  >
                    <div className="form-row">
                      <label htmlFor="movieQuotaLimit" className="text-label">
                        <span>
                          {intl.formatMessage(messages.movierequestlimit)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <div className="flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-3 sm:justify-end">
                            <label
                              htmlFor="movieQuotaOverride"
                              className="text-[0.8125rem] text-muted"
                            >
                              {intl.formatMessage(messages.enableOverride)}
                            </label>
                            <input
                              type="checkbox"
                              id="movieQuotaOverride"
                              checked={values.movieQuotaEnabled}
                              onChange={() =>
                                setFieldValue(
                                  'movieQuotaEnabled',
                                  !values.movieQuotaEnabled
                                )
                              }
                            />
                          </div>
                          <QuotaSelector
                            isDisabled={!values.movieQuotaEnabled}
                            dayFieldName="movieQuotaDays"
                            limitFieldName="movieQuotaLimit"
                            mediaType="movie"
                            onChange={setFieldValue}
                            defaultDays={values.movieQuotaDays}
                            defaultLimit={values.movieQuotaLimit}
                            dayOverride={
                              !values.movieQuotaEnabled
                                ? data?.globalMovieQuotaDays
                                : undefined
                            }
                            limitOverride={
                              !values.movieQuotaEnabled
                                ? data?.globalMovieQuotaLimit
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    </div>
                    <div className="form-row">
                      <label htmlFor="tvQuotaLimit" className="text-label">
                        <span>
                          {intl.formatMessage(messages.seriesrequestlimit)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <div className="flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-3 sm:justify-end">
                            <label
                              htmlFor="tvQuotaOverride"
                              className="text-[0.8125rem] text-muted"
                            >
                              {intl.formatMessage(messages.enableOverride)}
                            </label>
                            <input
                              type="checkbox"
                              id="tvQuotaOverride"
                              checked={values.tvQuotaEnabled}
                              onChange={() =>
                                setFieldValue(
                                  'tvQuotaEnabled',
                                  !values.tvQuotaEnabled
                                )
                              }
                            />
                          </div>
                          <QuotaSelector
                            isDisabled={!values.tvQuotaEnabled}
                            dayFieldName="tvQuotaDays"
                            limitFieldName="tvQuotaLimit"
                            mediaType="tv"
                            onChange={setFieldValue}
                            defaultDays={values.tvQuotaDays}
                            defaultLimit={values.tvQuotaLimit}
                            dayOverride={
                              !values.tvQuotaEnabled
                                ? data?.globalTvQuotaDays
                                : undefined
                            }
                            limitOverride={
                              !values.tvQuotaEnabled
                                ? data?.globalTvQuotaLimit
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    </div>
                    {currentSettings.musicReady && (
                      <div className="form-row">
                        <label htmlFor="musicQuotaLimit" className="text-label">
                          <span>
                            {intl.formatMessage(messages.musicrequestlimit)}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <div className="flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-3 sm:justify-end">
                              <label
                                htmlFor="musicQuotaOverride"
                                className="text-[0.8125rem] text-muted"
                              >
                                {intl.formatMessage(messages.enableOverride)}
                              </label>
                              <input
                                type="checkbox"
                                id="musicQuotaOverride"
                                checked={values.musicQuotaEnabled}
                                onChange={() =>
                                  setFieldValue(
                                    'musicQuotaEnabled',
                                    !values.musicQuotaEnabled
                                  )
                                }
                              />
                            </div>
                            <QuotaSelector
                              isDisabled={!values.musicQuotaEnabled}
                              dayFieldName="musicQuotaDays"
                              limitFieldName="musicQuotaLimit"
                              mediaType="music"
                              onChange={setFieldValue}
                              defaultDays={values.musicQuotaDays}
                              defaultLimit={values.musicQuotaLimit}
                              dayOverride={
                                !values.musicQuotaEnabled
                                  ? data?.globalMusicQuotaDays
                                  : undefined
                              }
                              limitOverride={
                                !values.musicQuotaEnabled
                                  ? data?.globalMusicQuotaLimit
                                  : undefined
                              }
                            />
                          </div>
                        </div>
                      </div>
                    )}
                    {currentSettings.musicReady &&
                      currentSettings.playlistLink !== false && (
                        <div className="form-row">
                          <label
                            htmlFor="playlistLink"
                            className="checkbox-label"
                          >
                            {intl.formatMessage(messages.playlistLink)}
                            <span className="label-tip">
                              {intl.formatMessage(messages.playlistLinkTip)}
                            </span>
                          </label>
                          <div className="form-input-area">
                            <Field
                              type="checkbox"
                              id="playlistLink"
                              name="playlistLink"
                            />
                          </div>
                        </div>
                      )}
                  </SettingsGroup>
                )}
              {(traktName ||
                (autoRequests && (plexWatchlist || traktWatchlist))) && (
                <SettingsGroup
                  title={intl.formatMessage(messages.groupRequests)}
                >
                  {traktName && (
                    <div className="form-row">
                      <label htmlFor="traktUsername" className="text-label">
                        <span>
                          {intl.formatMessage(messages.traktusername)}
                        </span>
                        <span className="label-tip">
                          {[
                            intl.formatMessage(messages.traktusernamepublic),
                            autoRequests &&
                              intl.formatMessage(messages.traktusernametip),
                            currentSettings.traktHistory &&
                              intl.formatMessage(
                                messages.traktusernamehistorytip
                              ),
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <Field
                            id="traktUsername"
                            name="traktUsername"
                            type="text"
                            autoComplete="off"
                          />
                        </div>
                        {errors.traktUsername &&
                          touched.traktUsername &&
                          typeof errors.traktUsername === 'string' && (
                            <div className="error">{errors.traktUsername}</div>
                          )}
                      </div>
                    </div>
                  )}
                  {hasPermission(
                    [Permission.AUTO_REQUEST, Permission.AUTO_REQUEST_MOVIE],
                    { type: 'or' }
                  ) &&
                    (plexWatchlist || traktWatchlist) && (
                      <div className="form-row">
                        <label
                          htmlFor="watchlistSyncMovies"
                          className="checkbox-label"
                        >
                          <span>
                            {intl.formatMessage(
                              messages.plexwatchlistsyncmovies
                            )}
                          </span>
                          <span className="label-tip">
                            {intl.formatMessage(
                              syncTip(
                                messages.plexwatchlistsyncmoviestip,
                                messages.traktwatchlistsyncmoviestip,
                                messages.bothwatchlistsyncmoviestip
                              ),
                              {
                                PlexWatchlistSupportLink: (
                                  msg: React.ReactNode
                                ) => (
                                  <a
                                    href="https://support.plex.tv/articles/universal-watchlist/"
                                    className="text-strong transition duration-300 hover:underline"
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {msg}
                                  </a>
                                ),
                              }
                            )}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <Field
                            type="checkbox"
                            id="watchlistSyncMovies"
                            name="watchlistSyncMovies"
                            onChange={() => {
                              setFieldValue(
                                'watchlistSyncMovies',
                                !values.watchlistSyncMovies
                              );
                            }}
                          />
                        </div>
                      </div>
                    )}
                  {hasPermission(
                    [Permission.AUTO_REQUEST, Permission.AUTO_REQUEST_TV],
                    { type: 'or' }
                  ) &&
                    (plexWatchlist || traktWatchlist) && (
                      <div className="form-row">
                        <label
                          htmlFor="watchlistSyncTv"
                          className="checkbox-label"
                        >
                          <span>
                            {intl.formatMessage(
                              messages.plexwatchlistsyncseries
                            )}
                          </span>
                          <span className="label-tip">
                            {intl.formatMessage(
                              syncTip(
                                messages.plexwatchlistsyncseriestip,
                                messages.traktwatchlistsyncseriestip,
                                messages.bothwatchlistsyncseriestip
                              ),
                              {
                                PlexWatchlistSupportLink: (
                                  msg: React.ReactNode
                                ) => (
                                  <a
                                    href="https://support.plex.tv/articles/universal-watchlist/"
                                    className="text-strong transition duration-300 hover:underline"
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {msg}
                                  </a>
                                ),
                              }
                            )}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <Field
                            type="checkbox"
                            id="watchlistSyncTv"
                            name="watchlistSyncTv"
                            onChange={() => {
                              setFieldValue(
                                'watchlistSyncTv',
                                !values.watchlistSyncTv
                              );
                            }}
                          />
                        </div>
                      </div>
                    )}
                </SettingsGroup>
              )}
              {choosesProfiles && (
                <DefaultProfiles
                  value={values.defaultProfiles}
                  onChange={(value) => setFieldValue('defaultProfiles', value)}
                />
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
    </>
  );
};

export default UserGeneralSettings;
