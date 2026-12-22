import Alert from '@app/components/Common/Alert';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import SaveBar from '@app/components/Common/SaveBar';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import LibraryList from '@app/components/Settings/LibraryList';
import LibraryScan from '@app/components/Settings/LibraryScan';
import MusicLibraries, {
  musicLibrariesKey,
} from '@app/components/Settings/MusicLibraries';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { isValidURL } from '@app/utils/urlValidationHelper';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import { ApiErrorCode } from '@server/constants/error';
import { MediaServerType } from '@server/constants/server';
import type { JellyfinSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Formik } from 'formik';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings', {
  connection: 'Connection',
  jellyfinsettings: '{mediaServerName} Settings',
  jellyfinsettingsDescription:
    'Seerr AI scans your {mediaServerName} libraries to see what’s available.',
  timeout: 'Timeout',
  save: 'Save Changes',
  saving: 'Saving',
  jellyfinlibraries: '{mediaServerName} Libraries',
  jellyfinlibrariesDescription:
    'The {mediaServerName} libraries Seerr AI scans. None listed? Use the button below.',
  jellyfinSettingsFailure:
    'Something went wrong while saving {mediaServerName} settings.',
  jellyfinSettingsSuccess: '{mediaServerName} settings saved successfully!',
  jellyfinSettings: '{mediaServerName} Settings',
  jellyfinSettingsDescription:
    'Optional internal and external addresses for {mediaServerName}, a password reset page, and its API key.',
  externalUrl: 'External URL',
  hostname: 'Hostname or IP Address',
  port: 'Port',
  enablessl: 'Use SSL',
  urlBase: 'URL Base',
  jellyfinForgotPasswordUrl: 'Forgot Password URL',
  apiKey: 'API key',
  jellyfinSyncFailedNoLibrariesFound: 'No libraries were found',
  jellyfinSyncFailedAutomaticGroupedFolders:
    'Automatic Library Grouping doesn’t work with custom authentication',
  jellyfinSyncFailedGenericError:
    'Something went wrong while syncing libraries',
  jellyfinSyncFailedConnectionError:
    'Can’t reach {mediaServerName}. Check it’s running and reachable from Seerr AI.',
  toggleLibraryFailure: 'Failed to update library.',
  invalidurlerror: 'Could not connect to {mediaServerName}.',
  syncing: 'Syncing',
  syncJellyfin: 'Sync Libraries',
  manualscanJellyfin: 'Manual Library Scan',
  manualscanDescriptionJellyfin:
    'Runs once a day; recently added items are checked more often. Do a full scan after first setup.',
  notrunning: 'Not Running',
  currentlibrary: 'Current Library: {name}',
  librariesRemaining: 'Libraries Remaining: {count}',
  startscan: 'Start Scan',
  cancelscan: 'Cancel Scan',
  validationUrl: 'You must provide a valid URL',
  validationHostnameRequired: 'You must provide a valid hostname or IP address',
  validationPortRequired: 'You must provide a valid port number',
  validationUrlTrailingSlash: 'URL must not end in a trailing slash',
  validationUrlBaseLeadingSlash: 'URL base must have a leading slash',
  validationUrlBaseTrailingSlash: 'URL base must not end in a trailing slash',
  tip: 'Tip',
  scanbackground:
    'The scan runs in the background; you can carry on with setup.',
  jellyfinNotConnected:
    'Seerr AI is not connected to {mediaServerName}. Connect it under <MediaServersLink>Media Servers</MediaServersLink>.',
});

interface SettingsJellyfinProps {
  isSetupSettings?: boolean;
  /**
   * The server these settings are for. Defaults to Jellyfin, or Emby when Emby
   * is connected and Jellyfin isn't.
   */
  kind?: 'jellyfin' | 'emby';
}

const SettingsJellyfin: React.FC<SettingsJellyfinProps> = ({
  isSetupSettings,
  kind: kindProp,
}) => {
  const settings = useSettings();
  // /settings/jellyfin, Emby's old address, still shows Emby's settings when
  // Emby is connected and Jellyfin isn't.
  const connected = settings.currentSettings.mediaServers.map((s) => s.kind);
  const kind =
    kindProp ??
    (connected.includes('jellyfin')
      ? 'jellyfin'
      : connected.includes('emby') ||
          settings.currentSettings.mediaServerType === MediaServerType.EMBY
        ? 'emby'
        : 'jellyfin');
  const endpoint = `/api/v1/settings/${kind}`;
  const mediaServerName = kind === 'emby' ? 'Emby' : 'Jellyfin';
  const [isSyncing, setIsSyncing] = useState(false);
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<JellyfinSettings>(endpoint);
  const intl = useIntl();
  const { addToast } = useToasts();

  const JellyfinSettingsSchema = Yup.object().shape({
    hostname: Yup.string()
      .nullable()
      .required(intl.formatMessage(messages.validationHostnameRequired)),
    port: Yup.number().when(['hostname'], {
      is: (value: unknown) => !!value,
      then: (schema) =>
        schema
          .typeError(intl.formatMessage(messages.validationPortRequired))
          .nullable()
          .required(intl.formatMessage(messages.validationPortRequired)),
      otherwise: (schema) =>
        schema
          .typeError(intl.formatMessage(messages.validationPortRequired))
          .nullable(),
    }),
    urlBase: Yup.string()
      .test(
        'leading-slash',
        intl.formatMessage(messages.validationUrlBaseLeadingSlash),
        (value) => !value || value.startsWith('/')
      )
      .test(
        'trailing-slash',
        intl.formatMessage(messages.validationUrlBaseTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
    jellyfinExternalUrl: Yup.string()
      .nullable()
      .test('valid-url', intl.formatMessage(messages.validationUrl), isValidURL)
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationUrlTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
    jellyfinForgotPasswordUrl: Yup.string()
      .nullable()
      .test('valid-url', intl.formatMessage(messages.validationUrl), isValidURL)
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationUrlTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
  });

  const activeLibraries =
    data?.libraries
      .filter((library) => library.enabled)
      .map((library) => library.id) ?? [];

  const syncLibraries = async () => {
    setIsSyncing(true);

    try {
      await axios.post(`${endpoint}/library/sync`);
      setIsSyncing(false);
      revalidate();
      mutate(musicLibrariesKey(endpoint));
    } catch (e) {
      if (e?.response?.data?.message === 'SYNC_ERROR_GROUPED_FOLDERS') {
        addToast(
          intl.formatMessage(
            messages.jellyfinSyncFailedAutomaticGroupedFolders
          ),
          {
            autoDismiss: true,
            appearance: 'warning',
          }
        );
      } else if (e?.response?.data?.message === 'CONNECTION_ERROR') {
        addToast(
          intl.formatMessage(messages.jellyfinSyncFailedConnectionError, {
            mediaServerName,
          }),
          {
            autoDismiss: true,
            appearance: 'error',
          }
        );
      } else if (e?.response?.data?.message === 'SYNC_ERROR_NO_LIBRARIES') {
        addToast(
          intl.formatMessage(messages.jellyfinSyncFailedNoLibrariesFound),
          {
            autoDismiss: true,
            appearance: 'error',
          }
        );
      } else {
        addToast(intl.formatMessage(messages.jellyfinSyncFailedGenericError), {
          autoDismiss: true,
          appearance: 'error',
        });
      }
      setIsSyncing(false);
      revalidate();
    }
  };

  // In first-time setup, list the just-connected server's libraries without
  // needing Sync Libraries.
  const syncedForSetup = useRef(false);
  useEffect(() => {
    if (isSetupSettings && data?.ip && !syncedForSetup.current) {
      syncedForSetup.current = true;
      syncLibraries();
    }
    // Once, when the settings first arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSetupSettings, data?.ip]);

  const toggleLibrary = async (libraryId: string) => {
    setIsSyncing(true);
    try {
      await axios.put(`${endpoint}/library/${libraryId}`, {
        enabled: !activeLibraries.includes(libraryId),
      });
    } catch {
      addToast(intl.formatMessage(messages.toggleLibraryFailure), {
        autoDismiss: true,
        appearance: 'error',
      });
    } finally {
      setIsSyncing(false);
      revalidate();
    }
  };

  if (!data) {
    return error ? <ErrorPage statusCode={500} /> : <LoadingSpinner />;
  }

  const mediaServerFormatValues = { mediaServerName };

  return (
    <>
      {!isSetupSettings && data?.connected === false && (
        <div className="mb-6">
          <Alert
            type="warning"
            title={intl.formatMessage(messages.jellyfinNotConnected, {
              mediaServerName,
              MediaServersLink: (msg: React.ReactNode) => (
                <Link
                  href="/settings/media-servers"
                  className="text-strong transition duration-300 hover:underline"
                >
                  {msg}
                </Link>
              ),
            })}
          />
        </div>
      )}
      <div className="mb-6">
        <h3 className="heading">{mediaServerName}</h3>
        <p className="description">
          {intl.formatMessage(
            messages.jellyfinsettingsDescription,
            mediaServerFormatValues
          )}
        </p>
      </div>
      <LibraryList
        libraries={data.libraries}
        syncing={isSyncing}
        onSync={() => syncLibraries()}
        onToggle={toggleLibrary}
      />
      <MusicLibraries endpoint={endpoint} isSetup={isSetupSettings} />
      <LibraryScan endpoint={endpoint} />
      {isSetupSettings && (
        <div className="mt-4 text-sm text-gray-500">
          <span className="mr-2">
            <Badge>{intl.formatMessage(messages.tip)}</Badge>
          </span>
          {intl.formatMessage(messages.scanbackground)}
        </div>
      )}
      <div className="mt-7 mb-2">
        <h4 className="settings-group-title">
          {intl.formatMessage(messages.connection)}
        </h4>
        <p className="settings-group-description">
          {intl.formatMessage(
            messages.jellyfinSettingsDescription,
            mediaServerFormatValues
          )}
        </p>
      </div>
      <Formik
        initialValues={{
          hostname: data?.ip,
          port: data?.port ?? 8096,
          useSsl: data?.useSsl,
          urlBase: data?.urlBase || '',
          jellyfinExternalUrl: data?.externalHostname || '',
          jellyfinForgotPasswordUrl: data?.jellyfinForgotPasswordUrl || '',
          apiKey: data?.apiKey,
        }}
        validationSchema={JellyfinSettingsSchema}
        onSubmit={async (values) => {
          try {
            await axios.post(endpoint, {
              ip: values.hostname,
              port: Number(values.port),
              useSsl: values.useSsl,
              urlBase: values.urlBase,
              externalHostname: values.jellyfinExternalUrl,
              jellyfinForgotPasswordUrl: values.jellyfinForgotPasswordUrl,
              apiKey: values.apiKey,
            } as JellyfinSettings);

            addToast(
              intl.formatMessage(
                messages.jellyfinSettingsSuccess,
                mediaServerFormatValues
              ),
              {
                autoDismiss: true,
                appearance: 'success',
              }
            );
          } catch (e) {
            if (e?.response?.data?.message === ApiErrorCode.InvalidUrl) {
              addToast(
                intl.formatMessage(
                  messages.invalidurlerror,
                  mediaServerFormatValues
                ),
                {
                  autoDismiss: true,
                  appearance: 'error',
                }
              );
            } else {
              addToast(
                intl.formatMessage(
                  messages.jellyfinSettingsFailure,
                  mediaServerFormatValues
                ),
                {
                  autoDismiss: true,
                  appearance: 'error',
                }
              );
            }
          } finally {
            revalidate();
          }
        }}
      >
        {({
          errors,
          touched,
          values,
          setFieldValue,
          handleSubmit,
          isSubmitting,
          isValid,
        }) => {
          return (
            <form className="section" onSubmit={handleSubmit}>
              {!isSetupSettings && (
                <>
                  <div className="form-row">
                    <label htmlFor="hostname" className="text-label">
                      {intl.formatMessage(messages.hostname)}
                      <span className="label-required">*</span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <span className="inline-flex cursor-default items-center rounded-l-md border border-r-0 border-gray-500 bg-gray-800 px-3 text-gray-100 sm:text-sm">
                          {values.useSsl ? 'https://' : 'http://'}
                        </span>
                        <Field
                          type="text"
                          inputMode="url"
                          id="hostname"
                          name="hostname"
                          className="rounded-r-only"
                        />
                      </div>
                      {errors.hostname &&
                        touched.hostname &&
                        typeof errors.hostname === 'string' && (
                          <div className="error">{errors.hostname}</div>
                        )}
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="port" className="text-label">
                      {intl.formatMessage(messages.port)}
                      <span className="label-required">*</span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="text"
                        inputMode="numeric"
                        id="port"
                        name="port"
                        className="short"
                      />
                      {errors.port &&
                        touched.port &&
                        typeof errors.port === 'string' && (
                          <div className="error">{errors.port}</div>
                        )}
                    </div>
                  </div>
                  <div className="form-row">
                    <label htmlFor="useSsl" className="checkbox-label">
                      {intl.formatMessage(messages.enablessl)}
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="useSsl"
                        name="useSsl"
                        onChange={() => {
                          setFieldValue('useSsl', !values.useSsl);
                          setFieldValue('port', values.useSsl ? 8096 : 443);
                        }}
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="form-row">
                <label htmlFor="apiKey" className="text-label">
                  {intl.formatMessage(messages.apiKey)}
                </label>
                <div className="form-input-area">
                  <div className="form-input-field">
                    <SensitiveInput
                      as="field"
                      type="text"
                      inputMode="url"
                      id="apiKey"
                      name="apiKey"
                    />
                  </div>
                  {errors.apiKey && touched.apiKey && (
                    <div className="error">{errors.apiKey}</div>
                  )}
                </div>
              </div>
              {!isSetupSettings && (
                <>
                  <div className="form-row">
                    <label htmlFor="urlBase" className="text-label">
                      {intl.formatMessage(messages.urlBase)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          type="text"
                          inputMode="url"
                          id="urlBase"
                          name="urlBase"
                        />
                      </div>
                      {errors.urlBase &&
                        touched.urlBase &&
                        typeof errors.urlBase === 'string' && (
                          <div className="error">{errors.urlBase}</div>
                        )}
                    </div>
                  </div>
                </>
              )}
              <div className="form-row">
                <label htmlFor="jellyfinExternalUrl" className="text-label">
                  {intl.formatMessage(messages.externalUrl)}
                </label>
                <div className="form-input-area">
                  <div className="form-input-field">
                    <Field
                      type="text"
                      inputMode="url"
                      id="jellyfinExternalUrl"
                      name="jellyfinExternalUrl"
                    />
                  </div>
                  {errors.jellyfinExternalUrl &&
                    touched.jellyfinExternalUrl && (
                      <div className="error">{errors.jellyfinExternalUrl}</div>
                    )}
                </div>
              </div>
              <div className="form-row">
                <label
                  htmlFor="jellyfinForgotPasswordUrl"
                  className="text-label"
                >
                  {intl.formatMessage(messages.jellyfinForgotPasswordUrl)}
                </label>
                <div className="form-input-area">
                  <div className="form-input-field">
                    <Field
                      type="text"
                      inputMode="url"
                      id="jellyfinForgotPasswordUrl"
                      name="jellyfinForgotPasswordUrl"
                    />
                  </div>
                  {errors.jellyfinForgotPasswordUrl &&
                    touched.jellyfinForgotPasswordUrl && (
                      <div className="error">
                        {errors.jellyfinForgotPasswordUrl}
                      </div>
                    )}
                </div>
              </div>
              <SaveBar className={isSetupSettings ? 'mt-0 border-0' : ''}>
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
            </form>
          );
        }}
      </Formik>
    </>
  );
};

export default SettingsJellyfin;
