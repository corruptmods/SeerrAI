import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import {
  firstNonAddress,
  proxyListFromText,
  proxyListToText,
} from '@app/components/Settings/SettingsNetwork/proxyList';
import { isStatusKey } from '@app/hooks/useAppStatus';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import {
  PLUET_BROWSER_ORIGIN,
  browserOriginFrom,
} from '@server/constants/browserApps';
import type { NetworkSettings } from '@server/lib/settings';
import axios, { isAxiosError } from 'axios';
import { Field, Form, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings.SettingsNetwork', {
  toastSettingsSuccess: 'Settings saved successfully!',
  toastSettingsFailure: 'Something went wrong while saving settings.',
  network: 'Network',
  groupIncoming: 'Behind a reverse proxy',
  groupAccess: 'Browser access',
  groupOutgoing: 'Going out',
  on: 'On',
  off: 'Off',
  lookups: 'Name lookups',
  lookupsCached: 'Cached',
  lookupsNotCached: 'Not cached',
  lookupsIpv4: 'IPv4 first',
  lookupsEither: 'IPv4 or IPv6',
  networksettings: 'Network Settings',
  networksettingsDescription:
    'Configure network settings for your Seerr AI instance.',
  networksettingsLive: 'Changes apply as soon as you save.',
  csrfProtection: 'Enable CSRF Protection',
  csrfProtectionTip:
    'Stops other sites making changes through a signed-in browser.',
  csrfProtectionHoverTip: 'API key requests aren’t affected.',
  browserApps: 'Allow Browser Apps',
  browserAppsTip:
    'Lets web apps on the sites below, such as Pluet in the browser, use Seerr AI. Each person links the app to their account with a code, and the app can do what they can. Sign-ins and the server’s API key never work from these sites.',
  browserAppsSites: 'Allowed Sites',
  browserAppsSitesTip:
    'Exact addresses, such as https://watch.pluet.app, separated by commas.',
  validationBrowserAppsSite:
    '{entry} is not a site address, such as https://watch.pluet.app.',
  trustProxy: 'Enable Proxy Support',
  trustProxyLocalTip:
    'Takes people’s addresses from a proxy on this machine, your local network or Tailscale.',
  trustCloudflare: 'Trust Cloudflare',
  trustCloudflareTip:
    'Turn on if Cloudflare’s proxy (orange cloud) is in front of your reverse proxy.',
  trustedProxies: 'Also Trust These Proxies',
  trustedProxiesTip:
    'Other proxies in front of Seerr AI, such as one on a rented server, or a local proxy behind another. The local one connecting to Seerr AI is always trusted.',
  validationTrustedProxy:
    '{entry} is not an address or range, such as 203.0.113.5 or 203.0.113.0/24.',
  proxyEnabled: 'HTTP(S) Proxy',
  proxyEnabledTip:
    'Send all outgoing requests through a proxy. This doesn’t set up HTTPS.',
  proxyHostname: 'Proxy Hostname',
  proxyPort: 'Proxy Port',
  proxySsl: 'Use SSL For Proxy',
  proxyUser: 'Proxy Username',
  proxyPassword: 'Proxy Password',
  proxyBypassFilter: 'Proxy Ignored Addresses',
  proxyBypassFilterTip:
    'Separate with commas. Use *. as a wildcard for subdomains.',
  proxyBypassLocalAddresses: 'Bypass Proxy for Local Addresses',
  validationDnsCacheMinTtl: 'You must provide a valid minimum TTL',
  validationDnsCacheMaxTtl: 'You must provide a valid maximum TTL',
  validationProxyPort: 'You must provide a valid port',
  forceIpv4First: 'Force IPv4 Resolution First',
  forceIpv4FirstTip: 'Tries IPv4 addresses before IPv6. Experimental.',
  dnsCache: 'DNS Cache',
  dnsCacheTip: 'Saves time and calls. Experimental.',
  dnsCacheHoverTip: 'Leave off if you have DNS lookup problems.',
  dnsCacheForceMinTtl: 'DNS Cache Minimum TTL',
  dnsCacheForceMaxTtl: 'DNS Cache Maximum TTL',
  apiRequestTimeout: 'API Request Timeout',
  apiRequestTimeoutTip:
    'Seconds to wait for services like Radarr and Sonarr. 0 for no limit.',
  validationApiRequestTimeout: 'You must provide a valid timeout value',
});

/** The first entry that isn't an exact site address, if any. */
const firstNonSite = (text: string | undefined): string | undefined =>
  proxyListFromText(text).find((entry) => !browserOriginFrom(entry));

const SettingsNetwork = () => {
  const { addToast } = useToasts();
  const intl = useIntl();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<NetworkSettings>('/api/v1/settings/network');

  const NetworkSettingsSchema = Yup.object().shape({
    dnsCacheForceMinTtl: Yup.number().when('dnsCacheEnabled', {
      is: true,
      then: (schema) =>
        schema
          .typeError(intl.formatMessage(messages.validationDnsCacheMinTtl))
          .required(intl.formatMessage(messages.validationDnsCacheMinTtl))
          .min(0),
      otherwise: (schema) => schema.nullable(),
    }),
    dnsCacheForceMaxTtl: Yup.number().when('dnsCacheEnabled', {
      is: true,
      then: (schema) =>
        schema
          .typeError(intl.formatMessage(messages.validationDnsCacheMaxTtl))
          .required(intl.formatMessage(messages.validationDnsCacheMaxTtl))
          .min(-1),
      otherwise: (schema) => schema.nullable(),
    }),
    proxyPort: Yup.number().when('proxyEnabled', {
      is: (proxyEnabled: boolean) => proxyEnabled,
      then: (schema) =>
        schema
          .typeError(intl.formatMessage(messages.validationProxyPort))
          .integer(intl.formatMessage(messages.validationProxyPort))
          .min(1, intl.formatMessage(messages.validationProxyPort))
          .max(65535, intl.formatMessage(messages.validationProxyPort))
          .required(intl.formatMessage(messages.validationProxyPort)),
      otherwise: (schema) => schema.nullable(),
    }),
    // Checked only while the field is shown, with Enable Proxy Support on.
    trustedProxies: Yup.string().when('trustProxy', {
      is: true,
      then: (schema) =>
        schema.test(
          'addresses',
          ({ value }) =>
            intl.formatMessage(messages.validationTrustedProxy, {
              entry: firstNonAddress(value),
            }),
          (value) => firstNonAddress(value) === undefined
        ),
      otherwise: (schema) => schema.nullable(),
    }),
    // Checked only while the field is shown, with browser apps on.
    browserAppsSites: Yup.string().when('browserAppsEnabled', {
      is: true,
      then: (schema) =>
        schema.test(
          'sites',
          ({ value }) =>
            intl.formatMessage(messages.validationBrowserAppsSite, {
              entry: firstNonSite(value),
            }),
          (value) => firstNonSite(value) === undefined
        ),
      otherwise: (schema) => schema.nullable(),
    }),
    apiRequestTimeout: Yup.number()
      .typeError(intl.formatMessage(messages.validationApiRequestTimeout))
      .required(intl.formatMessage(messages.validationApiRequestTimeout))
      .min(0, intl.formatMessage(messages.validationApiRequestTimeout)),
  });

  if (!data) {
    return error ? <ErrorPage statusCode={500} /> : <LoadingSpinner />;
  }

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.network),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">
          {intl.formatMessage(messages.networksettings)}
        </h3>
        <p className="description">
          {intl.formatMessage(messages.networksettingsDescription)}{' '}
          {intl.formatMessage(messages.networksettingsLive)}
        </p>
      </div>
      <div className="section">
        <Formik
          initialValues={{
            csrfProtection: data?.csrfProtection,
            forceIpv4First: data?.forceIpv4First,
            dnsCacheEnabled: data?.dnsCache.enabled,
            dnsCacheForceMinTtl: data?.dnsCache.forceMinTtl,
            dnsCacheForceMaxTtl: data?.dnsCache.forceMaxTtl,
            trustProxy: data?.trustProxy,
            trustCloudflare: data?.trustCloudflare,
            trustedProxies: proxyListToText(data?.trustedProxies),
            browserAppsEnabled: data?.browserApps?.enabled ?? false,
            browserAppsSites: proxyListToText(data?.browserApps?.origins),
            proxyEnabled: data?.proxy?.enabled,
            proxyHostname: data?.proxy?.hostname,
            proxyPort: data?.proxy?.port,
            proxySsl: data?.proxy?.useSsl,
            proxyUser: data?.proxy?.user,
            proxyPassword: data?.proxy?.password,
            proxyBypassFilter: data?.proxy?.bypassFilter,
            proxyBypassLocalAddresses: data?.proxy?.bypassLocalAddresses,
            apiRequestTimeout:
              data?.apiRequestTimeout !== undefined
                ? data.apiRequestTimeout / 1000
                : 10,
          }}
          enableReinitialize
          validationSchema={NetworkSettingsSchema}
          onSubmit={async (values, { setFieldError }) => {
            try {
              await axios.post('/api/v1/settings/network', {
                csrfProtection: values.csrfProtection,
                forceIpv4First: values.forceIpv4First,
                trustProxy: values.trustProxy,
                // Only while shown: hidden, they stay as saved and can't block saving.
                ...(values.trustProxy
                  ? {
                      trustCloudflare: values.trustCloudflare,
                      trustedProxies: proxyListFromText(values.trustedProxies),
                    }
                  : {}),
                browserApps: {
                  enabled: values.browserAppsEnabled,
                  // Only while shown: hidden, they stay as saved.
                  ...(values.browserAppsEnabled && {
                    origins: proxyListFromText(values.browserAppsSites),
                  }),
                },
                dnsCache: {
                  enabled: values.dnsCacheEnabled,
                  forceMinTtl: Number(values.dnsCacheForceMinTtl),
                  forceMaxTtl: Number(values.dnsCacheForceMaxTtl),
                },
                proxy: {
                  enabled: values.proxyEnabled,
                  hostname: values.proxyHostname,
                  port: Number(values.proxyPort),
                  useSsl: values.proxySsl,
                  user: values.proxyUser,
                  password: values.proxyPassword,
                  bypassFilter: values.proxyBypassFilter,
                  bypassLocalAddresses: values.proxyBypassLocalAddresses,
                },
                apiRequestTimeout: Number(values.apiRequestTimeout) * 1000,
              });
              mutate('/api/v1/settings/public');
              mutate(isStatusKey);

              addToast(intl.formatMessage(messages.toastSettingsSuccess), {
                autoDismiss: true,
                appearance: 'success',
              });
            } catch (e) {
              // The server names an entry that isn't a site address.
              const invalidOrigin = isAxiosError(e)
                ? (e.response?.data as { invalidOrigin?: string } | undefined)
                    ?.invalidOrigin
                : undefined;
              if (invalidOrigin !== undefined) {
                setFieldError(
                  'browserAppsSites',
                  intl.formatMessage(messages.validationBrowserAppsSite, {
                    entry: invalidOrigin,
                  })
                );
              }
              // The server names a non-address entry in Also Trust These Proxies.
              const invalidProxy = isAxiosError(e)
                ? (e.response?.data as { invalidProxy?: string } | undefined)
                    ?.invalidProxy
                : undefined;
              if (invalidProxy !== undefined) {
                setFieldError(
                  'trustedProxies',
                  intl.formatMessage(messages.validationTrustedProxy, {
                    entry: invalidProxy,
                  })
                );
              }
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
              <Form data-testid="settings-network-form">
                <SettingsGroup
                  title={intl.formatMessage(messages.groupIncoming)}
                >
                  <div className="form-row">
                    <label htmlFor="trustProxy" className="checkbox-label">
                      <span className="mr-2">
                        {intl.formatMessage(messages.trustProxy)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.trustProxyLocalTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="trustProxy"
                        name="trustProxy"
                        onChange={() => {
                          setFieldValue('trustProxy', !values.trustProxy);
                        }}
                      />
                    </div>
                  </div>
                  {values.trustProxy && (
                    <>
                      <div className="form-row">
                        <label
                          htmlFor="trustCloudflare"
                          className="checkbox-label"
                        >
                          <span className="mr-2">
                            {intl.formatMessage(messages.trustCloudflare)}
                          </span>
                          <span className="label-tip">
                            {intl.formatMessage(messages.trustCloudflareTip)}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <Field
                            type="checkbox"
                            id="trustCloudflare"
                            name="trustCloudflare"
                            onChange={() => {
                              setFieldValue(
                                'trustCloudflare',
                                !values.trustCloudflare
                              );
                            }}
                          />
                        </div>
                      </div>
                      <div className="form-row">
                        <label htmlFor="trustedProxies" className="text-label">
                          <span className="mr-2">
                            {intl.formatMessage(messages.trustedProxies)}
                          </span>
                          <span className="label-tip">
                            {intl.formatMessage(messages.trustedProxiesTip)}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <div className="form-input-field">
                            <Field
                              id="trustedProxies"
                              name="trustedProxies"
                              type="text"
                              placeholder="203.0.113.5, 198.51.100.0/24"
                            />
                          </div>
                          {errors.trustedProxies &&
                            touched.trustedProxies &&
                            typeof errors.trustedProxies === 'string' && (
                              <div className="error">
                                {errors.trustedProxies}
                              </div>
                            )}
                        </div>
                      </div>
                    </>
                  )}
                </SettingsGroup>
                <SettingsGroup title={intl.formatMessage(messages.groupAccess)}>
                  <div className="form-row">
                    <label
                      htmlFor="browserAppsEnabled"
                      className="checkbox-label"
                    >
                      <span className="mr-2">
                        {intl.formatMessage(messages.browserApps)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.browserAppsTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="browserAppsEnabled"
                        name="browserAppsEnabled"
                        onChange={() => {
                          const on = !values.browserAppsEnabled;
                          setFieldValue('browserAppsEnabled', on);
                          // Pluet's site to start with; others can be added.
                          if (on && !values.browserAppsSites.trim()) {
                            setFieldValue(
                              'browserAppsSites',
                              PLUET_BROWSER_ORIGIN
                            );
                          }
                        }}
                      />
                    </div>
                  </div>
                  {values.browserAppsEnabled && (
                    <>
                      <div className="form-row">
                        <label
                          htmlFor="browserAppsSites"
                          className="text-label"
                        >
                          <span className="mr-2">
                            {intl.formatMessage(messages.browserAppsSites)}
                          </span>
                          <span className="label-tip">
                            {intl.formatMessage(messages.browserAppsSitesTip)}
                          </span>
                        </label>
                        <div className="form-input-area">
                          <div className="form-input-field">
                            <Field
                              id="browserAppsSites"
                              name="browserAppsSites"
                              type="text"
                              placeholder={PLUET_BROWSER_ORIGIN}
                            />
                          </div>
                          {errors.browserAppsSites &&
                            touched.browserAppsSites &&
                            typeof errors.browserAppsSites === 'string' && (
                              <div className="error">
                                {errors.browserAppsSites}
                              </div>
                            )}
                        </div>
                      </div>
                    </>
                  )}
                  <div className="form-row">
                    <label htmlFor="csrfProtection" className="checkbox-label">
                      <span className="mr-2">
                        {intl.formatMessage(messages.csrfProtection)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.csrfProtectionTip)}{' '}
                        {intl.formatMessage(messages.csrfProtectionHoverTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        type="checkbox"
                        id="csrfProtection"
                        name="csrfProtection"
                        onChange={() => {
                          setFieldValue(
                            'csrfProtection',
                            !values.csrfProtection
                          );
                        }}
                      />
                    </div>
                  </div>
                </SettingsGroup>
                <SettingsGroup
                  title={intl.formatMessage(messages.groupOutgoing)}
                >
                  <div className="form-row">
                    <label htmlFor="apiRequestTimeout" className="text-label">
                      <span className="mr-2">
                        {intl.formatMessage(messages.apiRequestTimeout)}
                      </span>
                      <span className="label-tip">
                        {intl.formatMessage(messages.apiRequestTimeoutTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <Field
                        id="apiRequestTimeout"
                        name="apiRequestTimeout"
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                      {errors.apiRequestTimeout &&
                        touched.apiRequestTimeout &&
                        typeof errors.apiRequestTimeout === 'string' && (
                          <div className="error">
                            {errors.apiRequestTimeout}
                          </div>
                        )}
                    </div>
                  </div>
                  <SettingsMore
                    title={intl.formatMessage(messages.proxyEnabled)}
                    description={
                      values.proxyEnabled
                        ? values.proxyHostname ||
                          intl.formatMessage(messages.on)
                        : intl.formatMessage(messages.off)
                    }
                    invalid={!!errors.proxyPort}
                  >
                    <div className="form-row">
                      <label htmlFor="proxyEnabled" className="checkbox-label">
                        <span className="mr-2">
                          {intl.formatMessage(messages.proxyEnabled)}
                        </span>
                        <span className="label-tip">
                          {intl.formatMessage(messages.proxyEnabledTip)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <Field
                          type="checkbox"
                          id="proxyEnabled"
                          name="proxyEnabled"
                          onChange={() => {
                            setFieldValue('proxyEnabled', !values.proxyEnabled);
                          }}
                        />
                      </div>
                    </div>
                    {values.proxyEnabled && (
                      <>
                        <div className="form-row">
                          <label
                            htmlFor="proxyHostname"
                            className="checkbox-label"
                          >
                            {intl.formatMessage(messages.proxyHostname)}
                          </label>
                          <div className="form-input-area">
                            <div className="form-input-field">
                              <Field
                                id="proxyHostname"
                                name="proxyHostname"
                                type="text"
                              />
                            </div>
                            {errors.proxyHostname &&
                              touched.proxyHostname &&
                              typeof errors.proxyHostname === 'string' && (
                                <div className="error">
                                  {errors.proxyHostname}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label htmlFor="proxyPort" className="checkbox-label">
                            {intl.formatMessage(messages.proxyPort)}
                          </label>
                          <div className="form-input-area">
                            <Field
                              id="proxyPort"
                              name="proxyPort"
                              type="text"
                              inputMode="numeric"
                              className="short"
                            />
                            {errors.proxyPort &&
                              touched.proxyPort &&
                              typeof errors.proxyPort === 'string' && (
                                <div className="error">{errors.proxyPort}</div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label htmlFor="proxySsl" className="checkbox-label">
                            {intl.formatMessage(messages.proxySsl)}
                          </label>
                          <div className="form-input-area">
                            <Field
                              type="checkbox"
                              id="proxySsl"
                              name="proxySsl"
                              onChange={() => {
                                setFieldValue('proxySsl', !values.proxySsl);
                              }}
                            />
                          </div>
                        </div>
                        <div className="form-row">
                          <label htmlFor="proxyUser" className="checkbox-label">
                            {intl.formatMessage(messages.proxyUser)}
                          </label>
                          <div className="form-input-area">
                            <div className="form-input-field">
                              <Field
                                id="proxyUser"
                                name="proxyUser"
                                type="text"
                              />
                            </div>
                            {errors.proxyUser &&
                              touched.proxyUser &&
                              typeof errors.proxyUser === 'string' && (
                                <div className="error">{errors.proxyUser}</div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label
                            htmlFor="proxyPassword"
                            className="checkbox-label"
                          >
                            {intl.formatMessage(messages.proxyPassword)}
                          </label>
                          <div className="form-input-area">
                            <div className="form-input-field">
                              <Field
                                id="proxyPassword"
                                name="proxyPassword"
                                type="password"
                              />
                            </div>
                            {errors.proxyPassword &&
                              touched.proxyPassword &&
                              typeof errors.proxyPassword === 'string' && (
                                <div className="error">
                                  {errors.proxyPassword}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label
                            htmlFor="proxyBypassFilter"
                            className="checkbox-label"
                          >
                            {intl.formatMessage(messages.proxyBypassFilter)}
                            <span className="label-tip">
                              {intl.formatMessage(
                                messages.proxyBypassFilterTip
                              )}
                            </span>
                          </label>
                          <div className="form-input-area">
                            <div className="form-input-field">
                              <Field
                                id="proxyBypassFilter"
                                name="proxyBypassFilter"
                                type="text"
                              />
                            </div>
                            {errors.proxyBypassFilter &&
                              touched.proxyBypassFilter &&
                              typeof errors.proxyBypassFilter === 'string' && (
                                <div className="error">
                                  {errors.proxyBypassFilter}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label
                            htmlFor="proxyBypassLocalAddresses"
                            className="checkbox-label"
                          >
                            {intl.formatMessage(
                              messages.proxyBypassLocalAddresses
                            )}
                          </label>
                          <div className="form-input-area">
                            <Field
                              type="checkbox"
                              id="proxyBypassLocalAddresses"
                              name="proxyBypassLocalAddresses"
                              onChange={() => {
                                setFieldValue(
                                  'proxyBypassLocalAddresses',
                                  !values.proxyBypassLocalAddresses
                                );
                              }}
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </SettingsMore>
                  <SettingsMore
                    title={intl.formatMessage(messages.lookups)}
                    description={[
                      intl.formatMessage(
                        values.dnsCacheEnabled
                          ? messages.lookupsCached
                          : messages.lookupsNotCached
                      ),
                      intl.formatMessage(
                        values.forceIpv4First
                          ? messages.lookupsIpv4
                          : messages.lookupsEither
                      ),
                    ].join(' · ')}
                    invalid={
                      !!(
                        errors.dnsCacheForceMinTtl || errors.dnsCacheForceMaxTtl
                      )
                    }
                  >
                    <div className="form-row">
                      <label
                        htmlFor="dnsCacheEnabled"
                        className="checkbox-label"
                      >
                        <span className="mr-2">
                          {intl.formatMessage(messages.dnsCache)}
                        </span>
                        <span className="label-tip">
                          {intl.formatMessage(messages.dnsCacheTip)}{' '}
                          {intl.formatMessage(messages.dnsCacheHoverTip)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <Field
                          type="checkbox"
                          id="dnsCacheEnabled"
                          name="dnsCacheEnabled"
                          onChange={() => {
                            setFieldValue(
                              'dnsCacheEnabled',
                              !values.dnsCacheEnabled
                            );
                          }}
                        />
                      </div>
                    </div>
                    {values.dnsCacheEnabled && (
                      <>
                        <div className="form-row">
                          <label
                            htmlFor="dnsCacheForceMinTtl"
                            className="text-label"
                          >
                            {intl.formatMessage(messages.dnsCacheForceMinTtl)}
                          </label>
                          <div className="form-input-area">
                            <Field
                              id="dnsCacheForceMinTtl"
                              name="dnsCacheForceMinTtl"
                              type="text"
                              inputMode="numeric"
                              className="short"
                            />
                            {errors.dnsCacheForceMinTtl &&
                              touched.dnsCacheForceMinTtl &&
                              typeof errors.dnsCacheForceMinTtl ===
                                'string' && (
                                <div className="error">
                                  {errors.dnsCacheForceMinTtl}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="form-row">
                          <label
                            htmlFor="dnsCacheForceMaxTtl"
                            className="text-label"
                          >
                            {intl.formatMessage(messages.dnsCacheForceMaxTtl)}
                          </label>
                          <div className="form-input-area">
                            <Field
                              id="dnsCacheForceMaxTtl"
                              name="dnsCacheForceMaxTtl"
                              type="text"
                              inputMode="text"
                              className="short"
                            />
                            {errors.dnsCacheForceMaxTtl &&
                              touched.dnsCacheForceMaxTtl &&
                              typeof errors.dnsCacheForceMaxTtl ===
                                'string' && (
                                <div className="error">
                                  {errors.dnsCacheForceMaxTtl}
                                </div>
                              )}
                          </div>
                        </div>
                      </>
                    )}
                    <div className="form-row">
                      <label
                        htmlFor="forceIpv4First"
                        className="checkbox-label"
                      >
                        <span className="mr-2">
                          {intl.formatMessage(messages.forceIpv4First)}
                        </span>
                        <span className="label-tip">
                          {intl.formatMessage(messages.forceIpv4FirstTip)}
                        </span>
                      </label>
                      <div className="form-input-area">
                        <Field
                          type="checkbox"
                          id="forceIpv4First"
                          name="forceIpv4First"
                          onChange={() => {
                            setFieldValue(
                              'forceIpv4First',
                              !values.forceIpv4First
                            );
                          }}
                        />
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
      </div>
    </>
  );
};

export default SettingsNetwork;
