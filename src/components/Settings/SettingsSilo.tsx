import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import SaveBar from '@app/components/Common/SaveBar';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import LibraryList from '@app/components/Settings/LibraryList';
import LibraryScan from '@app/components/Settings/LibraryScan';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { isValidURL } from '@app/utils/urlValidationHelper';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import {} from '@heroicons/react/24/solid';
import type { Library, SiloSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Formik } from 'formik';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import * as Yup from 'yup';

/*
 * Settings → Silo: its film and series libraries, its full scan, and its
 * address and API key. Connecting and removing it is under Media Servers.
 */

const messages = defineMessages('components.Settings.SettingsSilo', {
  saveAnyway: 'Save Anyway',
  libraries: 'Silo Libraries',
  librariesDescription:
    'The film and series libraries Seerr AI scans. Book, podcast and manga libraries aren’t listed.',
  mixedLibrary: 'Films and series',
  readLibraries: 'Read Libraries',
  reading: 'Reading',
  readFailed: 'Silo’s libraries could not be read.',
  toggleFailed: 'That library could not be changed.',
  scan: 'Full Library Scan',
  scanDescription:
    'Runs once a day; recently added titles are checked every few minutes. Run one after choosing libraries.',
  notRunning: 'Not running',
  progress: '{progress} of {total}',
  currentLibrary: 'Current library: {name}',
  startScan: 'Start Scan',
  cancelScan: 'Cancel Scan',
  settings: 'Connection',
  settingsDescription:
    'Where Seerr AI reaches Silo, the address people use for Play links, a password reset page, and the API key.',
  version: 'Silo {version}',
  hostname: 'Hostname or IP Address',
  port: 'Port',
  useSsl: 'Use SSL',
  urlBase: 'URL Base',
  externalUrl: 'External URL',
  externalUrlTip: 'The address people use, for Play links',
  forgotPasswordUrl: 'Forgot Password URL',
  apiKey: 'API Key',
  apiKeyTip: 'Leave empty to keep the saved key',
  saved: 'Silo settings saved.',
  saveFailed: 'Silo settings could not be saved.',
  notConnected:
    'Seerr AI is not connected to Silo. Connect it under <MediaServersLink>Media Servers</MediaServersLink>.',
  validationHostname: 'Enter a hostname or IP address',
  validationPort: 'Enter a port number',
  validationUrl: 'Enter a valid URL',
  validationTrailingSlash: 'The URL must not end in a slash',
  validationUrlBaseLeadingSlash: 'The URL base must start with a slash',
  validationUrlBaseTrailingSlash: 'The URL base must not end in a slash',
});

interface SiloSettingsResponse extends SiloSettings {
  hasApiKey: boolean;
}

const ENDPOINT = '/api/v1/settings/silo';

/** The message a refused request carries, else the fallback. */
const messageOf = (e: unknown, fallback: string): string => {
  const response = (
    e as { response?: { status?: number; data?: { message?: string } } }
  )?.response;
  return response?.data?.message && response.status !== 500
    ? response.data.message
    : fallback;
};

interface SettingsSiloProps {
  /** At first-run setup: only the libraries and the scan. */
  isSetupSettings?: boolean;
}

const SettingsSilo = ({ isSetupSettings }: SettingsSiloProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [reading, setReading] = useState(false);
  // A different Silo than before: what saving removes, and the form to send
  // again once confirmed.
  const [resetQuestion, setResetQuestion] = useState<{
    message: string;
    body: Record<string, unknown>;
  }>();
  const { data, error, mutate } = useSWR<SiloSettingsResponse>(ENDPOINT);
  const schema = Yup.object().shape({
    hostname: Yup.string()
      .nullable()
      .required(intl.formatMessage(messages.validationHostname)),
    port: Yup.number()
      .typeError(intl.formatMessage(messages.validationPort))
      .required(intl.formatMessage(messages.validationPort)),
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
    externalUrl: Yup.string()
      .nullable()
      .test('valid-url', intl.formatMessage(messages.validationUrl), isValidURL)
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationTrailingSlash),
        (value) => !value || !value.endsWith('/')
      ),
    forgotPasswordUrl: Yup.string()
      .nullable()
      .test(
        'valid-url',
        intl.formatMessage(messages.validationUrl),
        isValidURL
      ),
  });

  const readLibraries = async () => {
    setReading(true);
    try {
      await axios.post(`${ENDPOINT}/library/sync`);
    } catch (e) {
      addToast(messageOf(e, intl.formatMessage(messages.readFailed)), {
        autoDismiss: true,
        appearance: 'error',
      });
    } finally {
      setReading(false);
      mutate();
    }
  };

  const toggleLibrary = async (library: Library) => {
    try {
      await axios.put(`${ENDPOINT}/library/${library.id}`, {
        enabled: !library.enabled,
      });
    } catch {
      addToast(intl.formatMessage(messages.toggleFailed), {
        autoDismiss: true,
        appearance: 'error',
      });
    } finally {
      mutate();
    }
  };

  if (!data) {
    return error ? <ErrorPage statusCode={500} /> : <LoadingSpinner />;
  }

  const save = async (body: Record<string, unknown>) => {
    setResetQuestion(undefined);
    try {
      const saved = await axios.post<{ notice?: string }>(ENDPOINT, body);
      addToast(intl.formatMessage(messages.saved), {
        autoDismiss: true,
        appearance: 'success',
      });
      // A different Silo: links to the old one were removed.
      if (saved.data?.notice) {
        addToast(saved.data.notice, { appearance: 'info' });
      }
    } catch (e) {
      const response = (
        e as { response?: { data?: { message?: string; errors?: string[] } } }
      )?.response;
      if (response?.data?.errors?.includes('confirmReset')) {
        setResetQuestion({
          message: response.data.message ?? '',
          body: { ...body, confirmReset: true },
        });
      } else {
        addToast(messageOf(e, intl.formatMessage(messages.saveFailed)), {
          autoDismiss: true,
          appearance: 'error',
        });
      }
    } finally {
      mutate();
    }
  };
  return (
    <>
      {data?.connected === false && (
        <div className="mb-6">
          <Alert
            type="warning"
            title={intl.formatMessage(messages.notConnected, {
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
        <h3 className="heading">Silo</h3>
        <p className="description">
          {intl.formatMessage(messages.librariesDescription)}
        </p>
      </div>
      <LibraryList
        libraries={(data?.libraries ?? []).map((library) => ({
          ...library,
          name:
            library.type === 'mixed'
              ? `${library.name} (${intl.formatMessage(messages.mixedLibrary)})`
              : library.name,
        }))}
        syncing={reading}
        onSync={() => readLibraries()}
        onToggle={(id) => {
          const library = data?.libraries.find((l) => l.id === id);
          if (library) void toggleLibrary(library);
        }}
      />
      <LibraryScan endpoint="/api/v1/settings/silo" />

      {!isSetupSettings && (
        <>
          <div className="mt-7 mb-2">
            <h4 className="settings-group-title">
              {intl.formatMessage(messages.settings)}
            </h4>
            <p className="settings-group-description">
              {intl.formatMessage(messages.settingsDescription)}
              {data?.serverVersion && data.serverVersion !== 'unavailable' && (
                <>
                  {' '}
                  {intl.formatMessage(messages.version, {
                    version: data.serverVersion,
                  })}
                </>
              )}
            </p>
          </div>
          {resetQuestion && (
            <div className="mb-6">
              <Alert type="warning" title={resetQuestion.message}>
                <Button
                  buttonType="danger"
                  buttonSize="sm"
                  onClick={() => save(resetQuestion.body)}
                >
                  {intl.formatMessage(messages.saveAnyway)}
                </Button>
              </Alert>
            </div>
          )}
          <Formik
            initialValues={{
              hostname: data?.ip ?? '',
              port: data?.port ?? 8090,
              useSsl: !!data?.useSsl,
              urlBase: data?.urlBase ?? '',
              externalUrl: data?.externalHostname ?? '',
              forgotPasswordUrl: data?.forgotPasswordUrl ?? '',
              apiKey: '',
            }}
            enableReinitialize
            validationSchema={schema}
            onSubmit={(values) =>
              save({
                hostname: values.hostname,
                port: Number(values.port),
                useSsl: values.useSsl,
                urlBase: values.urlBase,
                externalHostname: values.externalUrl,
                forgotPasswordUrl: values.forgotPasswordUrl,
                ...(values.apiKey ? { apiKey: values.apiKey } : {}),
              })
            }
          >
            {({
              errors,
              touched,
              values,
              setFieldValue,
              handleSubmit,
              isSubmitting,
              isValid,
            }) => (
              <form className="section" onSubmit={handleSubmit}>
                <div className="form-row">
                  <label htmlFor="silo-hostname" className="text-label">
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
                        id="silo-hostname"
                        name="hostname"
                        className="rounded-r-only"
                      />
                    </div>
                    {errors.hostname && touched.hostname && (
                      <div className="error">{errors.hostname}</div>
                    )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-port" className="text-label">
                    {intl.formatMessage(messages.port)}
                    <span className="label-required">*</span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="text"
                      inputMode="numeric"
                      id="silo-port"
                      name="port"
                      className="short"
                    />
                    {errors.port && touched.port && (
                      <div className="error">{errors.port}</div>
                    )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-ssl" className="checkbox-label">
                    {intl.formatMessage(messages.useSsl)}
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="silo-ssl"
                      name="useSsl"
                      onChange={() => setFieldValue('useSsl', !values.useSsl)}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-urlbase" className="text-label">
                    {intl.formatMessage(messages.urlBase)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        type="text"
                        inputMode="url"
                        id="silo-urlbase"
                        name="urlBase"
                      />
                    </div>
                    {errors.urlBase && touched.urlBase && (
                      <div className="error">{errors.urlBase}</div>
                    )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-apikey" className="text-label">
                    {intl.formatMessage(messages.apiKey)}
                    {data?.hasApiKey && (
                      <span className="label-tip">
                        {intl.formatMessage(messages.apiKeyTip)}
                      </span>
                    )}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <SensitiveInput
                        as="field"
                        type="text"
                        id="silo-apikey"
                        name="apiKey"
                        autoComplete="off"
                      />
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-external" className="text-label">
                    {intl.formatMessage(messages.externalUrl)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.externalUrlTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        type="text"
                        inputMode="url"
                        id="silo-external"
                        name="externalUrl"
                      />
                    </div>
                    {errors.externalUrl && touched.externalUrl && (
                      <div className="error">{errors.externalUrl}</div>
                    )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="silo-forgot" className="text-label">
                    {intl.formatMessage(messages.forgotPasswordUrl)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        type="text"
                        inputMode="url"
                        id="silo-forgot"
                        name="forgotPasswordUrl"
                      />
                    </div>
                    {errors.forgotPasswordUrl && touched.forgotPasswordUrl && (
                      <div className="error">{errors.forgotPasswordUrl}</div>
                    )}
                  </div>
                </div>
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
              </form>
            )}
          </Formik>
        </>
      )}
    </>
  );
};

export default SettingsSilo;
