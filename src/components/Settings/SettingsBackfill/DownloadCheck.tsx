import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages(
  'components.Settings.SettingsBackfill.DownloadCheck',
  {
    checkDownloads: 'Check downloads for fakes',
    off: 'Off',
    offNote: 'Off: nothing is checked',
    report: 'Report only',
    reportNote:
      'Report only: lists fakes and wrong titles on the <link>Backfill page</link>, nothing is changed',
    on: 'On',
    onNote:
      'On: rejects fakes and wrong titles, and imports the right title under another name. Anything else is left for you',
    torrentClientNote:
      'Torrent files are checked too once your torrent client is added in Settings → Services.',
    saved: 'Download Check is {mode}.',
    failed: 'That could not be saved.',
  }
);

export type DownloadCheckMode = 'off' | 'report' | 'on';

const MODES: DownloadCheckMode[] = ['off', 'report', 'on'];

/**
 * Download Check's row, saved on change apart from the form around it: it works
 * without the rest of Backfill.
 */
const DownloadCheck = ({
  initial,
  hasTorrentClient,
}: {
  initial: DownloadCheckMode;
  hasTorrentClient: boolean;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [mode, setMode] = useState<DownloadCheckMode>(initial);
  const [busy, setBusy] = useState(false);

  const change = async (next: DownloadCheckMode) => {
    const before = mode;
    setMode(next);
    setBusy(true);
    try {
      await axios.put('/api/v1/settings/backfill/download-check', {
        mode: next,
      });
      addToast(
        intl.formatMessage(messages.saved, {
          mode: intl.formatMessage(messages[next]).toLowerCase(),
        }),
        { appearance: 'success', autoDismiss: true }
      );
    } catch (e) {
      setMode(before);
      addToast(
        axios.isAxiosError(e) && e.response?.data?.message
          ? String(e.response.data.message)
          : intl.formatMessage(messages.failed),
        { appearance: 'error', autoDismiss: true }
      );
    } finally {
      setBusy(false);
    }
  };

  const notes: Record<DownloadCheckMode, React.ReactNode> = {
    off: intl.formatMessage(messages.offNote),
    report: intl.formatMessage(messages.reportNote, {
      link: (text: React.ReactNode) => (
        <Link
          key="link"
          href="/backfill#download-check"
          className="text-indigo-400 hover:underline light:text-accent-text"
        >
          {text}
        </Link>
      ),
    }),
    on: intl.formatMessage(messages.onNote),
  };

  return (
    <div className="form-row" id="download-check">
      <div className="text-label">
        <label
          htmlFor="download-check-mode"
          className="mb-0! font-medium! text-gray-100!"
        >
          {intl.formatMessage(messages.checkDownloads)}
        </label>
        <span id="download-check-note" className="label-tip">
          {notes[mode]}
          {mode !== 'off' && !hasTorrentClient && (
            <span className="block">
              {intl.formatMessage(messages.torrentClientNote)}
            </span>
          )}
        </span>
      </div>
      <div className="form-input-area">
        <select
          id="download-check-mode"
          value={mode}
          disabled={busy}
          aria-describedby="download-check-note"
          onChange={(e) => void change(e.target.value as DownloadCheckMode)}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {intl.formatMessage(messages[m])}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

export default DownloadCheck;
