import type { ManageSlideOverProps } from '@app/components/ManageSlideOver';
import useLazyModule from '@app/hooks/useLazyModule';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.ManageSlideOver', {
  couldNotOpen:
    'Manage could not be opened. Check your connection and try again.',
});

/*
 * Manage is for admins, on a tap: it loads (with its own lookups of plays and
 * Radarr and Sonarr servers) on first open rather than with every title page.
 * Once loaded it stays, so closing slides out as before. A failed load closes
 * with a toast; the next tap retries.
 */
const loadManage = () => import('@app/components/ManageSlideOver');

const LazyManageSlideOver = (props: ManageSlideOverProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const manage = useLazyModule(loadManage, !!props.show, () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    props.onClose();
  });
  const ManageSlideOver = manage?.default;

  return ManageSlideOver ? <ManageSlideOver {...props} /> : null;
};

export default LazyManageSlideOver;
