import Alert from '@app/components/Common/Alert';
import FeatureSwitches, {
  withFeature,
} from '@app/components/Common/FeatureSwitches';
import { unusableFeatures } from '@app/components/Common/FeatureSwitches/shown';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import type { Feature } from '@server/constants/features';
import axios from 'axios';
import { useRouter } from 'next/router';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages(
  'components.UserProfile.UserSettings.UserFeatureSettings',
  {
    features: 'Features',
    description:
      'Turn off anything you would rather not see. This only changes things for you.',
    saved: 'Saved.',
    failed: 'Something went wrong while saving.',
  }
);

const UserFeatureSettings = () => {
  const intl = useIntl();
  const router = useRouter();
  const { addToast } = useToasts();
  const { currentSettings } = useSettings();
  const { user: currentUser, revalidate: revalidateCurrentUser } = useUser();
  const { user, revalidate } = useUser({ id: Number(router.query.userId) });
  const adminTools = unusableFeatures(user?.permissions ?? 0);
  const [saving, setSaving] = useState(false);

  const key = user ? `/api/v1/user/${user.id}/settings/features` : null;
  const { data, error, mutate } = useSWR<{ disabled: string[] }>(key);

  const change = async (feature: Feature, on: boolean) => {
    if (!data || !key) {
      return;
    }
    setSaving(true);
    try {
      const disabled = withFeature(data.disabled, feature, on);
      // Optimistic; reverted if the save fails.
      await mutate({ disabled }, { revalidate: false });
      const response = await axios.post<{ disabled: string[] }>(key, {
        disabled,
      });
      await mutate(response.data, { revalidate: false });
      // Pages read the switches from the user object.
      await revalidate();
      if (currentUser?.id === user?.id) {
        await revalidateCurrentUser();
      }
      addToast(intl.formatMessage(messages.saved), {
        appearance: 'success',
        autoDismiss: true,
      });
    } catch {
      await mutate(data, { revalidate: false });
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.features),
          intl.formatMessage(globalMessages.usersettings),
          user?.displayName,
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.features)}</h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      {data ? (
        <div className="section">
          <FeatureSwitches
            disabled={data.disabled}
            saving={saving}
            lockedOff={currentSettings.disabledFeatures}
            aiReady={currentSettings.aiReady}
            musicReady={currentSettings.musicReady}
            forPerson
            hidden={adminTools}
            onChange={change}
          />
        </div>
      ) : error ? (
        <Alert title={intl.formatMessage(globalMessages.error)} type="error" />
      ) : (
        <LoadingSpinner />
      )}
    </>
  );
};

export default UserFeatureSettings;
