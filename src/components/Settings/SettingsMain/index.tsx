import BlocklistedTagsSelector from '@app/components/BlocklistedTagsSelector';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import LanguageSelector from '@app/components/LanguageSelector';
import RegionSelector from '@app/components/RegionSelector';
import CopyButton from '@app/components/Settings/CopyButton';
import { availableLanguages } from '@app/context/LanguageContext';
import { isStatusKey } from '@app/hooks/useAppStatus';
import useLocale from '@app/hooks/useLocale';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { isValidURL } from '@app/utils/urlValidationHelper';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import { ArrowPathIcon } from '@heroicons/react/24/solid';
import {
  DEFAULT_IMAGE_CACHE_MAX_MB,
  MIN_IMAGE_CACHE_MAX_MB,
} from '@server/constants/images';
import type { UserSettingsGeneralResponse } from '@server/interfaces/api/userSettingsInterfaces';
import type { MainSettings } from '@server/lib/settings';
import type { AvailableLocale } from '@server/types/languages';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings.SettingsMain', {
  general: 'General',
  generalsettings: 'General',
  generalsettingsDescription: 'The basics, and what people see in Discover.',
  apikey: 'API key',
  apikeyTip: 'For apps and scripts',
  apikeyCopied: 'Copied API key to clipboard.',
  regenerateApiKey: 'Regenerate API Key',
  applicationTitle: 'Title',
  applicationurl: 'Address',
  applicationurlTip: 'The link people open, used in notifications',
  discoverRegion: 'Region',
  discoverRegionTip: 'Show only titles available there',
  originallanguage: 'Original language',
  originallanguageTip: 'Show only titles made in these languages',
  blocklistRegion: 'Region',
  blocklistRegionTip:
    'Only looks for titles available there. Separate from Discover’s.',
  blocklistLanguage: 'Language',
  blocklistLanguageTip:
    'Only looks for titles in these languages. Separate from Discover’s.',
  blocklistedTags: 'Tags',
  blocklistedTagsTip:
    'Automatically blocklist titles with these tags ("Process Blocklisted Tags" job)',
  blocklistedTagsLimit: 'Pages per tag',
  blocklistedTagsLimitTip:
    'How many pages per sort the "Process Blocklisted Tags" job blocklists. More pages are more thorough but use more space.',
  streamingRegion: 'Streaming region',
  streamingRegionTip: 'Which streaming services are shown',
  hideBlocklisted: 'Hide blocklisted titles',
  hideBlocklistedTip: 'Even for people who manage the blocklist',
  toastApiKeySuccess: 'New API key generated successfully!',
  toastApiKeyFailure: 'Something went wrong while generating a new API key.',
  toastSettingsSuccess: 'Settings saved successfully!',
  toastSettingsFailure: 'Something went wrong while saving settings.',
  hideAvailable: 'Hide titles that are available',
  hideAvailableTip: 'Search still finds them',
  hideRequested: 'Hide titles already requested',
  hideRequestedTip: 'Search still finds them',
  limitToLibraries: 'Follow each person’s libraries',
  limitToLibrariesTip:
    'Show people only what their media server shares with them. Admins and people who manage requests or users see everything.',
  cacheImages: 'Keep images on this server',
  cacheImagesTip:
    'Saves posters and pictures here instead of loading them from outside. Needs disk space.',
  imageCacheMaxMb: 'Space for images',
  imageCacheMaxMbTip:
    'In MB. Past this, the least recently viewed images go first.',
  validationImageCacheMaxMb: 'Must be a whole number of MB, at least {min}',
  validationApplicationTitle: 'You must provide an application title',
  validationApplicationUrl: 'You must provide a valid URL',
  validationApplicationUrlTrailingSlash: 'URL must not end in a trailing slash',
  partialRequestsEnabled: 'Partial series',
  partialRequestsEnabledTip: 'People can pick single seasons',
  enableSpecialEpisodes: 'Special episodes',
  locale: 'Display language',
  youtubeUrl: 'YouTube URL',
  youtubeUrlTip: 'For a self-hosted YouTube instance',
  versionCheck: 'Check for new versions',
  versionCheckTip: 'Looks on GitHub',
  groupApplication: 'Application',
  groupDiscover: 'Discover',
  groupRequests: 'Requests',
  blocklistByTag: 'Blocklist by tag',
  tagCount: '{count, plural, =0 {No tags} one {# tag} other {# tags}}',
  everyRegion: 'all regions and languages',
  someRegions: 'some regions or languages',
  imagesAndTrailers: 'Images and trailers',
  imagesAndTrailersNow:
    '{caching, select, on {Images kept here} other {Images loaded from outside}} · {youtube}',
  validationUrl: 'You must provide a valid URL',
});

const SettingsMain = () => {
  const { addToast } = useToasts();
  const { user: currentUser } = useUser();
  const intl = useIntl();
  const { setLocale } = useLocale();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<MainSettings>('/api/v1/settings/main');
  const { data: userData } = useSWR<UserSettingsGeneralResponse>(
    currentUser ? `/api/v1/user/${currentUser.id}/settings/main` : null
  );

  const MainSettingsSchema = Yup.object().shape({
    applicationTitle: Yup.string().required(
      intl.formatMessage(messages.validationApplicationTitle)
    ),
    applicationUrl: Yup.string()
      .test(
        'valid-url',
        intl.formatMessage(messages.validationApplicationUrl),
        isValidURL
      )
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationApplicationUrlTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
    blocklistedTagsLimit: Yup.number()
      .test(
        'positive',
        'Number must be greater than 0.',
        (value) => (value ?? 0) >= 0
      )
      .test(
        'lte-250',
        'Number must be less than or equal to 250.',
        (value) => (value ?? 0) <= 250
      ),
    youtubeUrl: Yup.string().test(
      'valid-url',
      intl.formatMessage(messages.validationUrl),
      isValidURL
    ),
    imageCacheMaxMb: Yup.number()
      .typeError(
        intl.formatMessage(messages.validationImageCacheMaxMb, {
          min: MIN_IMAGE_CACHE_MAX_MB,
        })
      )
      .integer(
        intl.formatMessage(messages.validationImageCacheMaxMb, {
          min: MIN_IMAGE_CACHE_MAX_MB,
        })
      )
      .min(
        MIN_IMAGE_CACHE_MAX_MB,
        intl.formatMessage(messages.validationImageCacheMaxMb, {
          min: MIN_IMAGE_CACHE_MAX_MB,
        })
      ),
  });

  const regenerate = async () => {
    try {
      await axios.post('/api/v1/settings/main/regenerate');

      revalidate();
      addToast(intl.formatMessage(messages.toastApiKeySuccess), {
        autoDismiss: true,
        appearance: 'success',
      });
    } catch {
      addToast(intl.formatMessage(messages.toastApiKeyFailure), {
        autoDismiss: true,
        appearance: 'error',
      });
    }
  };

  if (!data) {
    return error ? <ErrorPage statusCode={500} /> : <LoadingSpinner />;
  }

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.general),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div>
        <h3 className="heading">
          {intl.formatMessage(messages.generalsettings)}
        </h3>
        <p className="description">
          {intl.formatMessage(messages.generalsettingsDescription)}
        </p>
      </div>
      <Formik
        initialValues={{
          applicationTitle: data?.applicationTitle,
          applicationUrl: data?.applicationUrl,
          hideAvailable: data?.hideAvailable,
          hideBlocklisted: data?.hideBlocklisted,
          hideRequested: data?.hideRequested,
          limitToLibraries: data?.limitToLibraries,
          locale: data?.locale ?? 'en',
          discoverRegion: data?.discoverRegion,
          originalLanguage: data?.originalLanguage,
          streamingRegion: data?.streamingRegion || 'US',
          blocklistRegion: data?.blocklistRegion || '',
          blocklistLanguage: data?.blocklistLanguage || '',
          blocklistedTags: data?.blocklistedTags,
          blocklistedTagsLimit: data?.blocklistedTagsLimit ?? 50,
          partialRequestsEnabled: data?.partialRequestsEnabled,
          enableSpecialEpisodes: data?.enableSpecialEpisodes,
          cacheImages: data?.cacheImages,
          imageCacheMaxMb: data?.imageCacheMaxMb ?? DEFAULT_IMAGE_CACHE_MAX_MB,
          youtubeUrl: data?.youtubeUrl,
          versionCheck: data?.versionCheck,
        }}
        enableReinitialize
        validationSchema={MainSettingsSchema}
        onSubmit={async (values) => {
          try {
            await axios.post('/api/v1/settings/main', {
              applicationTitle: values.applicationTitle,
              applicationUrl: values.applicationUrl,
              hideAvailable: values.hideAvailable,
              hideBlocklisted: values.hideBlocklisted,
              hideRequested: values.hideRequested,
              limitToLibraries: values.limitToLibraries,
              locale: values.locale,
              discoverRegion: values.discoverRegion,
              streamingRegion: values.streamingRegion,
              originalLanguage: values.originalLanguage,
              blocklistRegion: values.blocklistRegion,
              blocklistLanguage: values.blocklistLanguage,
              blocklistedTags: values.blocklistedTags,
              blocklistedTagsLimit: values.blocklistedTagsLimit,
              partialRequestsEnabled: values.partialRequestsEnabled,
              enableSpecialEpisodes: values.enableSpecialEpisodes,
              cacheImages: values.cacheImages,
              imageCacheMaxMb: Number(values.imageCacheMaxMb),
              youtubeUrl: values.youtubeUrl,
              versionCheck: values?.versionCheck,
            });
            mutate('/api/v1/settings/public');
            mutate(isStatusKey);

            if (setLocale) {
              setLocale(
                (userData?.locale
                  ? userData.locale
                  : values.locale) as AvailableLocale
              );
            }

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
        {({
          errors,
          touched,
          isSubmitting,
          isValid,
          values,
          setFieldValue,
        }) => {
          return (
            <Form data-testid="settings-main-form">
              <SettingsGroup
                title={intl.formatMessage(messages.groupApplication)}
              >
                <div className="form-row">
                  <label htmlFor="applicationTitle" className="text-label">
                    {intl.formatMessage(messages.applicationTitle)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        id="applicationTitle"
                        name="applicationTitle"
                        type="text"
                      />
                    </div>
                    {errors.applicationTitle &&
                      touched.applicationTitle &&
                      typeof errors.applicationTitle === 'string' && (
                        <div className="error">{errors.applicationTitle}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="applicationUrl" className="text-label">
                    {intl.formatMessage(messages.applicationurl)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.applicationurlTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        id="applicationUrl"
                        name="applicationUrl"
                        type="text"
                        inputMode="url"
                      />
                    </div>
                    {errors.applicationUrl &&
                      touched.applicationUrl &&
                      typeof errors.applicationUrl === 'string' && (
                        <div className="error">{errors.applicationUrl}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="locale" className="text-label">
                    {intl.formatMessage(messages.locale)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field as="select" id="locale" name="locale">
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
                {/* The server API key acts as the owner: only theirs to see. */}
                {currentUser?.id === 1 && (
                  <div className="form-row">
                    <label htmlFor="apiKey" className="text-label">
                      {intl.formatMessage(messages.apikey)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.apikeyTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <SensitiveInput
                          type="text"
                          id="apiKey"
                          className="rounded-l-only"
                          value={data?.apiKey}
                          readOnly
                        />
                        <CopyButton
                          textToCopy={data?.apiKey ?? ''}
                          toastMessage={intl.formatMessage(
                            messages.apikeyCopied
                          )}
                          key={data?.apiKey}
                        />
                        <button
                          onClick={(e) => {
                            e.preventDefault();
                            regenerate();
                          }}
                          className="input-action"
                          type="button"
                          aria-label={intl.formatMessage(
                            messages.regenerateApiKey
                          )}
                        >
                          <ArrowPathIcon />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                <div className="form-row">
                  <label htmlFor="versionCheck" className="text-label">
                    {intl.formatMessage(messages.versionCheck)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.versionCheckTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="versionCheck"
                      name="versionCheck"
                      onChange={() => {
                        setFieldValue('versionCheck', !values.versionCheck);
                      }}
                    />
                  </div>
                </div>
              </SettingsGroup>
              <SettingsGroup title={intl.formatMessage(messages.groupDiscover)}>
                <div className="form-row">
                  <label htmlFor="discoverRegion" className="text-label">
                    <span>{intl.formatMessage(messages.discoverRegion)}</span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.discoverRegionTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <RegionSelector
                        value={values.discoverRegion ?? ''}
                        name="discoverRegion"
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
                    <div className="form-input-field relative z-30">
                      <LanguageSelector
                        setFieldValue={setFieldValue}
                        value={values.originalLanguage}
                        fieldName="originalLanguage"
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
                    <div className="form-input-field relative">
                      <RegionSelector
                        value={values.streamingRegion}
                        name="streamingRegion"
                        onChange={setFieldValue}
                        regionType="streaming"
                        disableAll
                      />
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="hideAvailable" className="checkbox-label">
                    <span className="mr-2">
                      {intl.formatMessage(messages.hideAvailable)}
                    </span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.hideAvailableTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="hideAvailable"
                      name="hideAvailable"
                      onChange={() => {
                        setFieldValue('hideAvailable', !values.hideAvailable);
                      }}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="hideRequested" className="checkbox-label">
                    <span className="mr-2">
                      {intl.formatMessage(messages.hideRequested)}
                    </span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.hideRequestedTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="hideRequested"
                      name="hideRequested"
                      onChange={() => {
                        setFieldValue('hideRequested', !values.hideRequested);
                      }}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="hideBlocklisted" className="checkbox-label">
                    <span className="mr-2">
                      {intl.formatMessage(messages.hideBlocklisted)}
                    </span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.hideBlocklistedTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="hideBlocklisted"
                      name="hideBlocklisted"
                      onChange={() => {
                        setFieldValue(
                          'hideBlocklisted',
                          !values.hideBlocklisted
                        );
                      }}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="limitToLibraries" className="checkbox-label">
                    <span className="mr-2">
                      {intl.formatMessage(messages.limitToLibraries)}
                    </span>
                    <span className="label-tip">
                      {intl.formatMessage(messages.limitToLibrariesTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="limitToLibraries"
                      name="limitToLibraries"
                      onChange={() => {
                        setFieldValue(
                          'limitToLibraries',
                          !values.limitToLibraries
                        );
                      }}
                    />
                  </div>
                </div>
              </SettingsGroup>
              <SettingsGroup title={intl.formatMessage(messages.groupRequests)}>
                <div className="form-row">
                  <label
                    htmlFor="partialRequestsEnabled"
                    className="checkbox-label"
                  >
                    {intl.formatMessage(messages.partialRequestsEnabled)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.partialRequestsEnabledTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="partialRequestsEnabled"
                      name="partialRequestsEnabled"
                      onChange={() => {
                        setFieldValue(
                          'partialRequestsEnabled',
                          !values.partialRequestsEnabled
                        );
                      }}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label
                    htmlFor="enableSpecialEpisodes"
                    className="checkbox-label"
                  >
                    <span className="mr-2">
                      {intl.formatMessage(messages.enableSpecialEpisodes)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="enableSpecialEpisodes"
                      name="enableSpecialEpisodes"
                      onChange={() => {
                        setFieldValue(
                          'enableSpecialEpisodes',
                          !values.enableSpecialEpisodes
                        );
                      }}
                    />
                  </div>
                </div>
              </SettingsGroup>
              <SettingsGroup>
                <SettingsMore
                  title={intl.formatMessage(messages.blocklistByTag)}
                  description={[
                    intl.formatMessage(messages.tagCount, {
                      count: (values.blocklistedTags ?? '')
                        .split(',')
                        .filter(Boolean).length,
                    }),
                    values.blocklistRegion || values.blocklistLanguage
                      ? intl.formatMessage(messages.someRegions)
                      : intl.formatMessage(messages.everyRegion),
                  ].join(' · ')}
                  invalid={!!errors.blocklistedTagsLimit}
                >
                  <div className="form-row">
                    <label htmlFor="blocklistedTags" className="text-label">
                      <span>
                        {intl.formatMessage(messages.blocklistedTags)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.blocklistedTagsTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field relative z-10">
                        <BlocklistedTagsSelector
                          defaultValue={values.blocklistedTags}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="blocklistRegion" className="text-label">
                      <span>
                        {intl.formatMessage(messages.blocklistRegion)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.blocklistRegionTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <RegionSelector
                          value={values.blocklistRegion}
                          name="blocklistRegion"
                          onChange={setFieldValue}
                          regionType="discover"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="blocklistLanguage" className="text-label">
                      <span>
                        {intl.formatMessage(messages.blocklistLanguage)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.blocklistLanguageTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field relative z-20">
                        <LanguageSelector
                          setFieldValue={setFieldValue}
                          serverValue={data?.blocklistLanguage}
                          value={values.blocklistLanguage}
                          fieldName="blocklistLanguage"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="form-row">
                    <label
                      htmlFor="blocklistedTagsLimit"
                      className="text-label"
                    >
                      <span className="mr-2">
                        {intl.formatMessage(messages.blocklistedTagsLimit)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.blocklistedTagsLimitTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        id="blocklistedTagsLimit"
                        name="blocklistedTagsLimit"
                        type="text"
                        inputMode="numeric"
                        className="short"
                        placeholder={50}
                      />
                      {errors.blocklistedTagsLimit &&
                        touched.blocklistedTagsLimit &&
                        typeof errors.blocklistedTagsLimit === 'string' && (
                          <div className="error">
                            {errors.blocklistedTagsLimit}
                          </div>
                        )}
                    </div>
                  </div>
                </SettingsMore>
                <SettingsMore
                  title={intl.formatMessage(messages.imagesAndTrailers)}
                  description={intl.formatMessage(
                    messages.imagesAndTrailersNow,
                    {
                      caching: values.cacheImages ? 'on' : 'off',
                      youtube: values.youtubeUrl || 'YouTube',
                    }
                  )}
                  invalid={!!errors.imageCacheMaxMb || !!errors.youtubeUrl}
                >
                  <div className="form-row">
                    <label htmlFor="cacheImages" className="checkbox-label">
                      <span className="mr-2">
                        {intl.formatMessage(messages.cacheImages)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.cacheImagesTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="cacheImages"
                        name="cacheImages"
                        onChange={() => {
                          setFieldValue('cacheImages', !values.cacheImages);
                        }}
                      />
                    </div>
                  </div>
                  {values.cacheImages && (
                    <div className="form-row">
                      <label htmlFor="imageCacheMaxMb" className="text-label">
                        {intl.formatMessage(messages.imageCacheMaxMb)}
                        <span className="label-tip">
                          {intl.formatMessage(messages.imageCacheMaxMbTip)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <div className="form-input-field">
                          <Field
                            id="imageCacheMaxMb"
                            name="imageCacheMaxMb"
                            type="text"
                            inputMode="numeric"
                            className="short"
                          />
                        </div>
                        {errors.imageCacheMaxMb &&
                          touched.imageCacheMaxMb &&
                          typeof errors.imageCacheMaxMb === 'string' && (
                            <div className="error">
                              {errors.imageCacheMaxMb}
                            </div>
                          )}
                      </div>
                    </div>
                  )}
                  <div className="form-row">
                    <label htmlFor="youtubeUrl" className="text-label">
                      {intl.formatMessage(messages.youtubeUrl)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.youtubeUrlTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          id="youtubeUrl"
                          name="youtubeUrl"
                          type="text"
                          inputMode="url"
                        />
                      </div>
                      {errors.youtubeUrl &&
                        touched.youtubeUrl &&
                        typeof errors.youtubeUrl === 'string' && (
                          <div className="error">{errors.youtubeUrl}</div>
                        )}
                    </div>
                  </div>
                </SettingsMore>
              </SettingsGroup>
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

export default SettingsMain;
