import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import {
  SettingsLinkRow,
  SettingsMore,
  SettingsState,
} from '@app/components/Common/SettingsCards';
import CopyButton from '@app/components/Settings/CopyButton';
import type { ShownOidcProvider } from '@app/components/Settings/OidcProviderModal';
import useLazyModule from '@app/hooks/useLazyModule';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { KeyIcon } from '@heroicons/react/24/outline';
import {
  ArrowPathIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/solid';
import axios from 'axios';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';

const messages = defineMessages(
  'components.Settings.SettingsUsers.SingleSignOn',
  {
    title: 'Single sign-on',
    examples: 'Authentik, Keycloak, Google and others',
    setUp: '{count, plural, =0 {none set up} other {# set up}}',
    description:
      'Let people sign in with a provider, and link it in Profile → Linked Accounts.',
    needsApplicationUrl:
      'Set the Application URL in Settings → General first. Providers send people back to that address.',
    openGeneral: 'Open Settings → General',
    addProvider: 'Add a provider',
    enabled: 'Enabled',
    disabled: 'Disabled',
    signUp: 'New people can sign up',
    id: 'ID',
    issuer: 'Issuer',
    redirectUrl: 'Redirect URL',
    redirectUrlCopied: 'Redirect URL copied.',
    deleteProvider: 'Delete Provider',
    deleteProviderConfirm:
      'People can no longer sign in with {name}. Their links are kept but unused.',
    deleteFailed: 'Could not delete the provider.',
    couldNotOpen:
      'That could not be opened. Check your connection and try again.',
    loadFailed: 'The single sign-on providers could not be loaded.',
  }
);

interface OidcSettingsResponse {
  applicationUrl: string;
  providers: ShownOidcProvider[];
  takenIds: string[];
}

const loadModal = () => import('@app/components/Settings/OidcProviderModal');

/*
 * Settings → Users → Single sign-on: a row that opens to the providers,
 * each with Edit and Delete, one to add another, and a dialog for the details.
 */
const SingleSignOn = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<OidcSettingsResponse>('/api/v1/settings/oidc');
  const [editing, setEditing] = useState<{
    provider: ShownOidcProvider | null;
  }>();
  const [deleting, setDeleting] = useState<ShownOidcProvider>();
  const modal = useLazyModule(loadModal, !!editing, () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    setEditing(undefined);
  });

  const changed = () => {
    revalidate();
    // The sign-in page's buttons read the public settings.
    mutate('/api/v1/settings/public');
  };

  const deleteProvider = async () => {
    try {
      await axios.delete(
        `/api/v1/settings/oidc/${encodeURIComponent(deleting?.id ?? '')}`
      );
      changed();
    } catch {
      addToast(intl.formatMessage(messages.deleteFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setDeleting(undefined);
    }
  };

  return (
    <>
      {editing && modal && data && (
        <modal.default
          provider={editing.provider}
          applicationUrl={data.applicationUrl}
          takenIds={data.takenIds}
          onClose={() => setEditing(undefined)}
          onSave={() => {
            changed();
            setEditing(undefined);
          }}
        />
      )}
      <Transition
        as={Fragment}
        show={!!deleting}
        enter="transition-opacity ease-in-out duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity ease-in-out duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
      >
        <Modal
          okText={intl.formatMessage(globalMessages.delete)}
          okButtonType="danger"
          onOk={() => deleteProvider()}
          onCancel={() => setDeleting(undefined)}
          title={intl.formatMessage(messages.deleteProvider)}
        >
          {intl.formatMessage(messages.deleteProviderConfirm, {
            name: deleting?.name,
          })}
        </Modal>
      </Transition>
      <SettingsMore
        title={intl.formatMessage(messages.title)}
        description={[
          intl.formatMessage(messages.examples),
          data &&
            intl.formatMessage(messages.setUp, {
              count: data.providers.length,
            }),
        ]
          .filter(Boolean)
          .join(' · ')}
      >
        <p className="px-4 py-3 text-[0.8125rem] text-muted">
          {intl.formatMessage(messages.description)}
        </p>
        {!data && !error && <LoadingSpinner />}
        {error && !data && (
          <div className="px-4 pt-4">
            <Alert type="error" title={intl.formatMessage(messages.loadFailed)}>
              <Button
                type="button"
                buttonSize="sm"
                onClick={() => revalidate()}
              >
                <ArrowPathIcon />
                <span>{intl.formatMessage(globalMessages.retry)}</span>
              </Button>
            </Alert>
          </div>
        )}
        {data && !data.applicationUrl && (
          <div className="px-4 pt-4">
            <Alert title={intl.formatMessage(messages.needsApplicationUrl)}>
              <Link href="/settings/main" className="underline">
                {intl.formatMessage(messages.openGeneral)}
              </Link>
            </Alert>
          </div>
        )}
        {data?.providers.map((provider) => (
          <div key={provider.id}>
            <div className="settings-row flex-wrap">
              {provider.logoUrl ? (
                // A picture the admin chose, from wherever it is kept.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={provider.logoUrl} alt="" className="settings-logo" />
              ) : (
                <KeyIcon className="settings-logo text-gray-400" />
              )}
              <span className="settings-row-text min-w-40">
                <span className="settings-row-title">{provider.name}</span>
                <span className="settings-row-description">
                  {intl.formatMessage(messages.id)} {provider.id}
                </span>
                <span className="settings-row-description">
                  {intl.formatMessage(messages.issuer)} {provider.issuerUrl}
                </span>
                {provider.newUserSignUp && (
                  <span className="settings-row-description">
                    {intl.formatMessage(messages.signUp)}
                  </span>
                )}
              </span>
              <div className="settings-row-end">
                <SettingsState tone={provider.enabled ? 'good' : 'off'}>
                  {intl.formatMessage(
                    provider.enabled ? messages.enabled : messages.disabled
                  )}
                </SettingsState>
                <Button
                  type="button"
                  buttonSize="sm"
                  onClick={() => setEditing({ provider })}
                >
                  <PencilIcon />
                  <span>{intl.formatMessage(globalMessages.edit)}</span>
                </Button>
                <Button
                  type="button"
                  buttonSize="sm"
                  buttonType="danger"
                  aria-label={intl.formatMessage(globalMessages.delete)}
                  title={intl.formatMessage(globalMessages.delete)}
                  onClick={() => setDeleting(provider)}
                >
                  <TrashIcon />
                </Button>
              </div>
            </div>
            {provider.callbackUrl && (
              <div className="px-4 pb-4 sm:px-[1.125rem]">
                <span className="settings-row-description mb-1 block text-[0.8125rem] text-muted">
                  {intl.formatMessage(messages.redirectUrl)}
                </span>
                <div className="form-input-field">
                  <input
                    type="text"
                    className="rounded-l-only"
                    value={provider.callbackUrl}
                    aria-label={intl.formatMessage(messages.redirectUrl)}
                    readOnly
                  />
                  <CopyButton
                    textToCopy={provider.callbackUrl}
                    toastMessage={intl.formatMessage(
                      messages.redirectUrlCopied
                    )}
                  />
                </div>
              </div>
            )}
          </div>
        ))}
        {data && (
          <SettingsLinkRow
            title={intl.formatMessage(messages.addProvider)}
            icon={<PlusIcon className="h-5 w-5 flex-none text-gray-400" />}
            onClick={() => setEditing({ provider: null })}
          />
        )}
      </SettingsMore>
    </>
  );
};

export default SingleSignOn;
