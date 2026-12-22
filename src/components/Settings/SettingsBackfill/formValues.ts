import type { BackfillSettings } from '@server/lib/settings';
import { omit } from 'lodash';

export interface ShownBackfillSettings extends Omit<
  BackfillSettings,
  'prowlarr'
> {
  prowlarr: BackfillSettings['prowlarr'] & { hasApiKey: boolean };
  torrentClients: { id: number; name: string }[];
  usenetClients: { id: number; name: string }[];
}

/**
 * The chosen client, or "Not used" for none or a removed one, so the form can
 * still be saved.
 */
const chosen = (id: number | null, clients: { id: number }[]): number | '' =>
  id !== null && clients.some((c) => c.id === id) ? id : '';

/**
 * The form's own values. Blocked Groups, Download Check, Prowlarr and the
 * clients are saved elsewhere: here, a change to them would reset the form.
 */
export const backfillFormValues = (data: ShownBackfillSettings) => ({
  ...omit(data, [
    'blockedGroups',
    'downloadCheck',
    'prowlarr',
    'torrentClients',
    'usenetClients',
  ]),
  torrentClientId: chosen(data.torrentClientId, data.torrentClients),
  usenetClientId: chosen(data.usenetClientId, data.usenetClients),
  catchNewRecheck: data.catchNew.recheckHours.join(', '),
});
