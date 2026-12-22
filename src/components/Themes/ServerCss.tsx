import Button from '@app/components/Common/Button';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { previewCustomCss, safeModeHref } from '@app/utils/theme/safeMode';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import { checkServerCss } from '@server/constants/customCss';
import { PROJECT_BRANCH, PROJECT_URL } from '@server/constants/project';
import axios from 'axios';
import { useRouter } from 'next/router';
import { useEffect, useId, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Themes.ServerCss', {
  serverCss: 'Server CSS',
  description:
    'Styles for everyone, sign-in page included. @import works, such as for a theme.park theme.',
  styles: 'Styles for everyone',
  noStyles: 'None added',
  lines: '{count, plural, one {# line} other {# lines}}',
  hooksTitle: 'Styles that survive updates',
  hooks:
    'Only use the names in the <link>list of style hooks</link>, such as <code>data-seerr="title-card"</code>. Anything else may change in a future version.',
  safeTitle: 'If a style breaks things',
  safe: 'Add <code>?safe</code> to any address to open Seerr AI without custom CSS. <link>Open this page that way</link>.',
  saveCss: 'Save CSS',
  personalCss: 'Let people add their own CSS',
  personalCssHint:
    'Shows Personal CSS in everyone’s Appearance settings. Theirs only changes their own screens.',
  tooLarge: 'This is too long: 64 KB at most.',
  saved: 'Server CSS saved.',
  failed: 'Something went wrong while saving the Server CSS.',
});

/** Kept out of the messages, which read { and } as their own. */
const EXAMPLE = `@import url("https://theme-park.dev/css/base/overseerr/nord.css");

/* Rounder buttons for everyone */
[data-seerr="button"] {
  border-radius: 999px;
}`;

const HOOKS_URL = `${PROJECT_URL}/blob/${PROJECT_BRANCH}/docs/seerr-ai/themes.md#style-hooks`;

interface ServerCssSettings {
  css: string;
  personalCss: boolean;
}

const code = (text: React.ReactNode) => (
  <code className="rounded-sm bg-surface-raised px-1 py-0.5 font-mono text-xs text-strong">
    {text}
  </code>
);

/**
 * Server CSS editor and the allow-personal-CSS toggle; saved separately from
 * the default look.
 */
const ServerCss = () => {
  const intl = useIntl();
  const id = useId();
  const { addToast } = useToasts();
  const router = useRouter();
  const { mutate: globalMutate } = useSWRConfig();
  const { data, mutate } = useSWR<ServerCssSettings>(
    '/api/v1/settings/appearance/css'
  );
  const [css, setCss] = useState('');
  // Only what someone types is previewed, not the text while it loads.
  const [typed, setTyped] = useState(false);
  const [personalCss, setPersonalCss] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setCss(data.css);
      setPersonalCss(data.personalCss);
    }
  }, [data]);

  // What is typed shows straight away; leaving without saving puts the
  // saved CSS back.
  const saved = data?.css;
  const checked = checkServerCss(css);
  const shown = 'css' in checked ? checked.css : undefined;
  useEffect(() => {
    if (
      !typed ||
      saved === undefined ||
      shown === undefined ||
      shown === saved
    ) {
      return;
    }
    return previewCustomCss('server', shown);
  }, [typed, shown, saved]);

  if (!data) {
    return null;
  }

  const tooLarge = shown === undefined;

  const save = async () => {
    setSaving(true);
    try {
      const response = await axios.post<ServerCssSettings>(
        '/api/v1/settings/appearance/css',
        { css, personalCss }
      );
      // The stylesheet URL is versioned from the public settings; load the
      // new one before the preview ends, so nothing flickers.
      await globalMutate('/api/v1/settings/public');
      await mutate(response.data, { revalidate: false });
      setCss(response.data.css);
      addToast(intl.formatMessage(messages.saved), {
        appearance: 'success',
        autoDismiss: true,
      });
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="mt-10"
      data-seerr="setting-section"
    >
      <SettingsGroup
        title={
          <span id={`${id}-heading`}>
            {intl.formatMessage(messages.serverCss)}
          </span>
        }
      >
        <SettingsMore
          plain
          title={intl.formatMessage(messages.styles)}
          description={
            css.trim()
              ? intl.formatMessage(messages.lines, {
                  count: css.trim().split('\n').length,
                })
              : intl.formatMessage(messages.noStyles)
          }
          invalid={tooLarge}
        >
          <div className="flex flex-col gap-4">
            <label htmlFor={`${id}-css`} className="font-normal">
              {intl.formatMessage(messages.description)}
            </label>
            <textarea
              id={`${id}-css`}
              rows={9}
              value={css}
              onChange={(e) => {
                setCss(e.target.value);
                setTyped(true);
              }}
              placeholder={EXAMPLE}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={tooLarge}
              className="font-mono text-xs leading-relaxed"
            />
            {tooLarge && (
              <p className="text-sm text-danger-text">
                {intl.formatMessage(messages.tooLarge)}
              </p>
            )}
            <div className="grid gap-3 text-sm text-muted sm:grid-cols-2">
              <div className="rounded-lg border border-subtle bg-surface p-3">
                <div className="mb-1 font-semibold text-strong">
                  {intl.formatMessage(messages.hooksTitle)}
                </div>
                {intl.formatMessage(messages.hooks, {
                  link: (text) => (
                    <a
                      href={HOOKS_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-accent-text hover:underline"
                    >
                      {text}
                    </a>
                  ),
                  code,
                })}
              </div>
              <div className="rounded-lg border border-subtle bg-surface p-3">
                <div className="mb-1 font-semibold text-strong">
                  {intl.formatMessage(messages.safeTitle)}
                </div>
                {intl.formatMessage(messages.safe, {
                  code,
                  link: (text) => (
                    <a
                      href={safeModeHref(router.asPath)}
                      className="font-semibold text-accent-text hover:underline"
                    >
                      {text}
                    </a>
                  ),
                })}
              </div>
            </div>
          </div>
        </SettingsMore>
        <div className="form-row">
          <label htmlFor={`${id}-personal`} className="checkbox-label">
            {intl.formatMessage(messages.personalCss)}
            <span className="label-tip">
              {intl.formatMessage(messages.personalCssHint)}
            </span>
          </label>
          <div className="form-input-area">
            <input
              type="checkbox"
              id={`${id}-personal`}
              checked={personalCss}
              onChange={(e) => setPersonalCss(e.target.checked)}
            />
          </div>
        </div>
      </SettingsGroup>
      <SaveBar dirty={css !== data.css || personalCss !== data.personalCss}>
        <div className="flex justify-end">
          <Button
            type="button"
            buttonType="primary"
            onClick={save}
            disabled={saving || tooLarge}
          >
            <ArrowDownOnSquareIcon />
            <span>
              {saving
                ? intl.formatMessage(globalMessages.saving)
                : intl.formatMessage(messages.saveCss)}
            </span>
          </Button>
        </div>
      </SaveBar>
    </section>
  );
};

export default ServerCss;
