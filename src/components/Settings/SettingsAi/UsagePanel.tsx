import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import {
  SettingsGroup,
  SettingsRow,
} from '@app/components/Common/SettingsCards';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import type { CreditReport } from '@server/lib/ai/credit';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsAi.UsagePanel', {
  usage: 'Usage',
  description:
    'This month. The balance is the one you entered, less what has been spent since.',
  unreadable: 'The spending could not be read.',
  outOfCredit:
    'The account ran out of credit on {date}. AI features fail until it’s topped up.',
  addCredit: 'Add credit',
  balanceLeft: 'Balance left',
  balanceUnknown: 'Enter it below',
  spentThisMonth: 'Spent this month',
  spentSince: 'Spent since {date}',
  tokens: 'Tokens this month',
  tokensValue: '{input} in · {output} out',
  fromProvider:
    'Spending is from {provider}’s report: everything the account spent, in whole days (UTC). Tokens and models are Seerr AI’s own.',
  estimated:
    'Estimated from Seerr AI’s own requests at the prices below. Other use of this account isn’t counted.',
  unpriced: 'Not counted, because there is no price for: {models}.',
  providerProblem:
    "{provider}'s spending report could not be read, so this is Seerr AI's own estimate: {reason}",
  model:
    '{requests, plural, one {# request} other {# requests}} · {input} in, {output} out',
  noPrice: 'No price',
});

export const CREDIT_URL = '/api/v1/settings/ai/credit';
/** The same without the provider's report, which can take seconds. */
export const OWN_CREDIT_URL = `${CREDIT_URL}?own=true`;

export const PROVIDER_LINKS = {
  openai: {
    name: 'OpenAI',
    billing:
      'https://platform.openai.com/settings/organization/billing/overview',
    pricing: 'https://openai.com/api/pricing/',
  },
  anthropic: {
    name: 'Anthropic',
    billing: 'https://platform.claude.com/settings/billing',
    pricing: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
} as const;

/** Amounts in US dollars and days, as the AI settings show them. */
export const useCreditFormat = () => {
  const intl = useIntl();
  return {
    money: (value: number) =>
      intl.formatNumber(value, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        // Cheap models spend fractions of a cent.
        maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2,
      }),
    day: (iso: string) =>
      intl.formatDate(iso, {
        // The year only when it isn't this one.
        ...(new Date(iso).getFullYear() !== new Date().getFullYear()
          ? { year: 'numeric' }
          : {}),
        month: 'short',
        day: 'numeric',
      }),
  };
};

/** What the AI account has left, what was spent, and the tokens it took. */
const UsagePanel = () => {
  const intl = useIntl();
  const { money, day } = useCreditFormat();
  const {
    data: full,
    error,
    isValidating,
    mutate,
  } = useSWR<CreditReport>(CREDIT_URL);
  const { data: own } = useSWR<CreditReport>(OWN_CREDIT_URL);
  // Until the provider's report is in, everything but its amounts shows.
  const report = full ?? own;
  const pending = !full && !!own?.pending;

  if (error && !full) {
    return (
      <SettingsGroup title={intl.formatMessage(messages.usage)}>
        <SettingsRow title={intl.formatMessage(messages.unreadable)}>
          <Button
            type="button"
            buttonSize="sm"
            disabled={isValidating}
            onClick={() => mutate()}
          >
            {intl.formatMessage(
              isValidating ? globalMessages.retrying : globalMessages.retry
            )}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    );
  }

  // A server of your own doesn't bill.
  if (report && !report.billedBy) {
    return null;
  }

  const links = report?.billedBy ? PROVIDER_LINKS[report.billedBy] : undefined;
  const compact = (value: number) =>
    intl.formatNumber(value, {
      notation: 'compact',
      maximumSignificantDigits: 3,
    });
  const total = (key: 'inputTokens' | 'outputTokens') =>
    (report?.models ?? []).reduce((sum, m) => sum + m[key], 0);

  const tiles: { label: string; value?: string; muted?: boolean }[] = [
    {
      label: intl.formatMessage(messages.balanceLeft),
      value:
        report &&
        (report.remaining === null
          ? intl.formatMessage(messages.balanceUnknown)
          : pending
            ? undefined
            : money(report.remaining)),
      muted: report?.remaining === null,
    },
    {
      label: intl.formatMessage(messages.spentThisMonth),
      value: report && !pending ? money(report.spentThisMonth) : undefined,
    },
    ...(report?.balanceAt && report.spentSinceBalance !== null
      ? [
          {
            label: intl.formatMessage(messages.spentSince, {
              date: day(report.balanceAt),
            }),
            value: pending ? undefined : money(report.spentSinceBalance),
          },
        ]
      : []),
    {
      label: intl.formatMessage(messages.tokens),
      value:
        report &&
        intl.formatMessage(messages.tokensValue, {
          input: compact(total('inputTokens')),
          output: compact(total('outputTokens')),
        }),
    },
  ];

  return (
    <>
      {report?.outOfCreditAt && links && (
        <Alert
          type="error"
          title={intl.formatMessage(messages.outOfCredit, {
            date: day(report.outOfCreditAt),
          })}
        >
          <a
            href={links.billing}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-strong underline"
          >
            {intl.formatMessage(messages.addCredit)}
            <ArrowTopRightOnSquareIcon className="h-4 w-4" />
          </a>
        </Alert>
      )}
      {report?.providerProblem && links && (
        <Alert
          type="warning"
          title={intl.formatMessage(messages.providerProblem, {
            provider: links.name,
            reason: report.providerProblem,
          })}
        />
      )}
      <SettingsGroup
        title={intl.formatMessage(messages.usage)}
        description={intl.formatMessage(messages.description)}
      >
        <div
          className="px-4 py-3.5 sm:px-[1.125rem]"
          aria-busy={!report || pending}
        >
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-10">
            {tiles.map((tile) => (
              <div key={tile.label} className="min-w-0">
                <dt className="text-[0.8125rem] text-muted">{tile.label}</dt>
                <dd
                  className={`mt-0.5 leading-7 ${
                    tile.muted
                      ? 'text-muted'
                      : 'font-semibold whitespace-nowrap text-strong sm:text-xl'
                  }`}
                >
                  {tile.value ?? (
                    <span className="inline-block h-5 w-16 animate-pulse rounded-md bg-gray-700 align-middle" />
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {report && links && (
            <p className="mt-2.5 text-[0.8125rem] text-muted">
              {report.source === 'provider' || pending
                ? intl.formatMessage(messages.fromProvider, {
                    provider: links.name,
                  })
                : intl.formatMessage(messages.estimated)}
              {!pending && report.unpriced.length > 0 && (
                <>
                  {' '}
                  {intl.formatMessage(messages.unpriced, {
                    models: report.unpriced.join(', '),
                  })}
                </>
              )}
            </p>
          )}
        </div>
        {report?.models
          .filter((m) => m.requests > 0)
          .map((m) => (
            <SettingsRow
              key={m.model}
              title={<span className="break-all">{m.model}</span>}
              description={intl.formatMessage(messages.model, {
                requests: m.requests,
                input: intl.formatNumber(m.inputTokens),
                output: intl.formatNumber(m.outputTokens),
              })}
            >
              {m.cost !== null ? (
                <span className="font-semibold text-strong">
                  {money(m.cost)}
                </span>
              ) : (
                // The provider's report needs no prices.
                report.source === 'estimate' &&
                !pending && (
                  <span className="text-[0.8125rem] text-warning-text">
                    {intl.formatMessage(messages.noPrice)}
                  </span>
                )
              )}
            </SettingsRow>
          ))}
      </SettingsGroup>
    </>
  );
};

export default UsagePanel;
