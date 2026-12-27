import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import CreditPanel from '@app/components/Settings/SettingsAi/CreditPanel';
import type { ModelInfo } from '@app/components/Settings/SettingsAi/ModelPicker';
import ModelPicker from '@app/components/Settings/SettingsAi/ModelPicker';
import UsagePanel, {
  CREDIT_URL,
  OWN_CREDIT_URL,
} from '@app/components/Settings/SettingsAi/UsagePanel';
import { aiErrorMessage } from '@app/hooks/useAi';
import useMediaQuery from '@app/hooks/useMediaQuery';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowDownOnSquareIcon,
  ArrowPathIcon,
  BeakerIcon,
  CheckCircleIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import type {
  AiEffort,
  AiFeature,
  ThinkingRoom,
} from '@server/constants/features';
import {
  AI_FEATURES,
  THINKING_ROOMS,
  effortsFor,
  shownEffort,
} from '@server/constants/features';
import axios from 'axios';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Settings.SettingsAi', {
  ai: 'AI',
  about:
    'The model behind the AI features. Each feature sends only what it needs.',
  enabledNote: 'Turn single features on or off in <link>Features</link>',
  modelGroup: 'Provider and model',
  answers: 'Answers',
  enabled: 'Enable AI Features',
  provider: 'Provider',
  anthropic: 'Claude (Anthropic)',
  openai: 'OpenAI, or a compatible server',
  apiKey: 'API Key',
  apiKeyTip: 'Never shown again once saved.',
  apiKeyAgain:
    'Enter this provider’s key. A saved key only works with the provider it was saved for.',
  apiKeyOptional: 'Optional for a server at home.',
  keySaved: 'Key saved',
  keyRemoving: 'Will be removed when you save',
  replace: 'Replace',
  remove: 'Remove',
  undo: 'Undo',
  keepSaved: 'Keep the saved key',
  pasteKey: 'Paste the API key',
  baseUrl: 'Server Address',
  baseUrlTip:
    'Empty for OpenAI. Otherwise an OpenAI-compatible address, such as http://your-server:11434/v1 for Ollama.',
  model: 'Model',
  modelTip:
    'Used by every feature without its own model. Smaller is cheaper and enough for most.',
  loadModels: 'Reload the Model List',
  chooseModel: 'Choose a model',
  typeModel: 'Type a model name, or add a key to list them',
  typeModelShort: 'Type a model name',
  modelsFailed: 'The model list could not be loaded: {reason}',
  featureModels: 'Model for Each Feature',
  featureModelsNone: 'All use the settings above',
  featureModelsSome:
    '{count, plural, one {# feature has its own} other {# features have their own}}',
  featureModelsExplain:
    'Pick a cheaper or stronger model, and its effort, for a feature. Empty uses the settings above.',
  sameAsAbove: 'Same as above',
  effort: 'Effort',
  effortTip:
    'How hard the model thinks before answering. Higher effort gives better answers, even from cheaper models, but costs more and is slower.',
  effortNone: 'None',
  effortLowest: 'Lowest',
  effortLow: 'Low',
  effortMedium: 'Medium',
  effortHigh: 'High',
  thinkingRoom: 'Thinking Room',
  thinkingRoomTip:
    'How much the model may think before each answer. Automatic starts small and gives more when it runs out; a set amount is never passed, which limits the cost.',
  thinkingRoomAuto: 'Automatic',
  thinkingRoomTokens: 'Up to {tokens} tokens',
  sameAsDefault: 'Same as default',
  featureEffort: 'Effort for {feature}',
  dailyLimit: 'Daily Limit per Person',
  dailyLimitTip:
    'AI answers per person per day; 0 for no limit. Admins aren’t limited.',
  test: 'Test',
  testOk: '{model} answered.',
  saved: 'AI settings saved.',
  failed: 'The settings could not be saved.',
  aiChat: 'AI Search',
  aiReasons: 'Why These Suggestions',
  aiPicker: 'Pick for the Room',
  aiRecap: 'Catch Me Up',
  aiDeletionReview: 'Review Deletions',
  aiIssueTriage: 'Suggest Issue Fixes',
  aiReports: 'Understand Reports',
  aiLogs: 'Explain Logs',
  aiBackfill: 'Backfill Second Opinion',
  aiAgent: 'Admin Agent',
  privacy:
    'Watched titles and issue comments are sent to the provider; names and emails never are. A home server keeps it all local.',
});

interface AiSettingsForm {
  enabled: boolean;
  provider: 'anthropic' | 'openai';
  apiKey: string;
  hasApiKey?: boolean;
  removeApiKey?: boolean;
  baseUrl: string;
  model: string;
  featureModels: Partial<Record<AiFeature, string>>;
  effort?: AiEffort;
  featureEfforts?: Partial<Record<AiFeature, AiEffort>>;
  thinkingRoom?: ThinkingRoom | null;
  dailyLimit: number;
}

const EFFORT_NAMES = {
  none: 'effortNone',
  lowest: 'effortLowest',
  low: 'effortLow',
  medium: 'effortMedium',
  high: 'effortHigh',
} as const satisfies Record<AiEffort, keyof typeof messages>;

const SettingsAi = () => {
  const intl = useIntl();
  // The whole hint does not fit the model field on a phone.
  const wide = useMediaQuery('(min-width: 640px)');
  const { addToast } = useToasts();
  const { mutate: globalMutate } = useSWRConfig();
  const { data, mutate } = useSWR<AiSettingsForm>('/api/v1/settings/ai');
  // Read alongside, so the page opens with its Usage in place.
  const { data: credit, error: creditError } = useSWR(OWN_CREDIT_URL);
  const [form, setForm] = useState<AiSettingsForm>();
  // The list is for one provider and address; hidden for any other.
  const [models, setModels] = useState<{ for: string; list: ModelInfo[] }>({
    for: '',
    list: [],
  });
  const [modelsProblem, setModelsProblem] = useState<string>();
  const [listing, setListing] = useState(false);
  // A typed key lists models once entered, not on every keystroke.
  const [enteredKey, setEnteredKey] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test'>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    if (data && !form) {
      setForm({ ...data, apiKey: '' });
    }
  }, [data, form]);

  // The list the current choices call for: provider, address and key.
  const listFor = form
    ? [
        form.provider,
        form.provider === 'openai' ? form.baseUrl.trim() : '',
        enteredKey.trim() ? `typed:${enteredKey.trim()}` : 'saved',
      ].join('|')
    : '';
  const listable =
    !!form &&
    (!!enteredKey.trim() ||
      (!!form.hasApiKey &&
        !!data &&
        form.provider === data.provider &&
        (form.provider === 'openai' ? form.baseUrl : '') === data.baseUrl &&
        !form.removeApiKey &&
        !replacing) ||
      (form.provider === 'openai' && !!form.baseUrl.trim()));

  const listModels = useCallback(
    async (current: AiSettingsForm, key: string, forList: string) => {
      setListing(true);
      setModelsProblem(undefined);
      try {
        const response = await axios.post<ModelInfo[]>(
          '/api/v1/settings/ai/models',
          {
            enabled: current.enabled,
            provider: current.provider,
            apiKey: key,
            removeApiKey: false,
            baseUrl: current.provider === 'openai' ? current.baseUrl : '',
            model: current.model,
            featureModels: current.featureModels,
            dailyLimit: current.dailyLimit,
          }
        );
        setModels({ for: forList, list: response.data });
      } catch (e) {
        // Remembered as tried, so a failure is shown, not retried in a loop.
        setModels({ for: forList, list: [] });
        setModelsProblem(
          intl.formatMessage(messages.modelsFailed, {
            reason: aiErrorMessage(e, intl.formatMessage(messages.failed)),
          })
        );
      } finally {
        setListing(false);
      }
    },
    [intl]
  );

  // Load the list whenever a key can fetch it: on open with a saved key, after
  // one is entered, or on a provider or address change (debounced while typing).
  useEffect(() => {
    if (!form || !listable || models.for === listFor) {
      return;
    }
    const timer = setTimeout(
      () => listModels(form, enteredKey.trim(), listFor),
      400
    );
    return () => clearTimeout(timer);
    // The form's other fields do not change which list is wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listFor, listable, models.for, listModels]);

  if (!form || (form.hasApiKey && !credit && !creditError)) {
    return <LoadingSpinner />;
  }

  // Only the efforts the chosen model takes; none at all hides the choice.
  const defaultEfforts = effortsFor(form.provider, form.baseUrl, form.model);
  const effortsOf = (feature: AiFeature) =>
    effortsFor(
      form.provider,
      form.baseUrl,
      form.featureModels[feature] || form.model
    );

  // The saved key only goes to the provider and address it was saved for.
  const sameTarget =
    !!data &&
    form.provider === data.provider &&
    (form.provider === 'openai' ? form.baseUrl : '') === data.baseUrl;
  const isLocal = form.provider === 'openai' && !!form.baseUrl.trim();
  const modelList = models.for === listFor ? models.list : [];

  const ownModels = AI_FEATURES.filter(
    (feature) => form.featureModels[feature] || form.featureEfforts?.[feature]
  ).length;

  const set = <K extends keyof AiSettingsForm>(
    key: K,
    value: AiSettingsForm[K]
  ) => setForm({ ...form, [key]: value });

  const payload = () => ({
    enabled: form.enabled,
    provider: form.provider,
    apiKey: form.apiKey,
    removeApiKey: !!form.removeApiKey,
    baseUrl: form.provider === 'openai' ? form.baseUrl : '',
    model: form.model,
    featureModels: form.featureModels,
    effort: form.effort ?? 'lowest',
    featureEfforts: form.featureEfforts ?? {},
    thinkingRoom: form.thinkingRoom ?? null,
    dailyLimit: form.dailyLimit,
  });

  const refreshCredit = () => {
    void globalMutate(OWN_CREDIT_URL);
    void globalMutate(CREDIT_URL);
  };

  const run = async (kind: 'save' | 'test') => {
    setBusy(kind);
    setProblem(undefined);
    try {
      if (kind === 'test') {
        const response = await axios.post<{ model: string }>(
          '/api/v1/settings/ai/test',
          payload()
        );
        // An answer clears the out-of-credit mark.
        refreshCredit();
        addToast(
          intl.formatMessage(messages.testOk, { model: response.data.model }),
          { appearance: 'success', autoDismiss: true }
        );
      } else {
        const response = await axios.post<AiSettingsForm>(
          '/api/v1/settings/ai',
          payload()
        );
        await mutate(response.data, { revalidate: false });
        setForm({ ...response.data, apiKey: '' });
        setEnteredKey('');
        setReplacing(false);
        await globalMutate('/api/v1/settings/public');
        // Another provider starts its credit afresh.
        refreshCredit();
        addToast(intl.formatMessage(messages.saved), {
          appearance: 'success',
          autoDismiss: true,
        });
      }
    } catch (e) {
      setProblem(aiErrorMessage(e, intl.formatMessage(messages.failed)));
    } finally {
      setBusy(undefined);
    }
  };

  const changeProvider = (provider: 'anthropic' | 'openai') => {
    // Model names and keys are per provider: clear the other one's choice rather
    // than let it fail or send it where it doesn't belong.
    setForm({
      ...form,
      provider,
      apiKey: '',
      model: '',
      featureModels: {},
      removeApiKey: false,
    });
    setEnteredKey('');
    setReplacing(false);
  };

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.ai),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div>
        <h3 className="heading">{intl.formatMessage(messages.ai)}</h3>
        <p className="description">
          {intl.formatMessage(messages.about)}{' '}
          {intl.formatMessage(messages.privacy)}
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run('save');
        }}
      >
        <SettingsGroup>
          <div className="form-row">
            <div className="checkbox-label flex-1">
              <label
                htmlFor="aiEnabled"
                className="mb-0! font-medium! text-gray-100!"
              >
                {intl.formatMessage(messages.enabled)}
              </label>
              <span className="label-tip">
                {intl.formatMessage(messages.enabledNote, {
                  link: (text: React.ReactNode) => (
                    <Link
                      key="link"
                      href="/settings/features"
                      className="text-indigo-400 hover:underline light:text-accent-text"
                    >
                      {text}
                    </Link>
                  ),
                })}
              </span>
            </div>
            <div className="form-input-area">
              <input
                type="checkbox"
                id="aiEnabled"
                checked={form.enabled}
                onChange={(e) => set('enabled', e.target.checked)}
              />
            </div>
          </div>
        </SettingsGroup>
        {data?.hasApiKey && (credit || creditError) && <UsagePanel />}
        <SettingsGroup title={intl.formatMessage(messages.modelGroup)}>
          <div className="form-row">
            <label htmlFor="aiProvider" className="text-label">
              {intl.formatMessage(messages.provider)}
            </label>
            <div className="form-input-area">
              <div className="form-input-field">
                <select
                  id="aiProvider"
                  value={form.provider}
                  onChange={(e) =>
                    changeProvider(e.target.value as 'anthropic' | 'openai')
                  }
                >
                  <option value="anthropic">
                    {intl.formatMessage(messages.anthropic)}
                  </option>
                  <option value="openai">
                    {intl.formatMessage(messages.openai)}
                  </option>
                </select>
              </div>
            </div>
          </div>
          {form.provider === 'openai' && (
            <div className="form-row">
              <label htmlFor="aiBaseUrl" className="text-label">
                {intl.formatMessage(messages.baseUrl)}
                <span className="label-tip">
                  {intl.formatMessage(messages.baseUrlTip)}
                </span>
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <input
                    id="aiBaseUrl"
                    type="text"
                    inputMode="url"
                    placeholder="https://api.openai.com/v1"
                    value={form.baseUrl}
                    onChange={(e) => set('baseUrl', e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
          <div className="form-row">
            <label htmlFor="aiApiKey" className="text-label">
              {intl.formatMessage(messages.apiKey)}
              <span className="label-tip">
                {intl.formatMessage(
                  isLocal
                    ? messages.apiKeyOptional
                    : form.hasApiKey && !sameTarget
                      ? messages.apiKeyAgain
                      : messages.apiKeyTip
                )}
              </span>
            </label>
            <div
              className={`form-input-area ${form.hasApiKey && sameTarget && !replacing ? 'sm:w-auto!' : ''}`}
            >
              {form.hasApiKey && sameTarget && !replacing ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <div
                    id="aiApiKey"
                    className="mr-auto flex min-w-0 items-center gap-2 text-sm text-strong sm:mr-1"
                  >
                    {form.removeApiKey ? (
                      <>
                        <TrashIcon className="h-5 w-5 flex-none text-red-400 light:text-danger-text" />
                        <span>{intl.formatMessage(messages.keyRemoving)}</span>
                      </>
                    ) : (
                      <>
                        <CheckCircleIcon className="h-5 w-5 flex-none text-success-text" />
                        <span>{intl.formatMessage(messages.keySaved)}</span>
                      </>
                    )}
                  </div>
                  {form.removeApiKey ? (
                    <Button
                      type="button"
                      buttonSize="sm"
                      onClick={() => set('removeApiKey', false)}
                    >
                      {intl.formatMessage(messages.undo)}
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        buttonSize="sm"
                        onClick={() => setReplacing(true)}
                      >
                        {intl.formatMessage(messages.replace)}
                      </Button>
                      <Button
                        type="button"
                        buttonSize="sm"
                        buttonType="danger"
                        onClick={() => set('removeApiKey', true)}
                      >
                        <TrashIcon />
                        <span>{intl.formatMessage(messages.remove)}</span>
                      </Button>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="form-input-field">
                    <SensitiveInput
                      id="aiApiKey"
                      autoComplete="off"
                      placeholder={intl.formatMessage(messages.pasteKey)}
                      value={form.apiKey}
                      onChange={(e) => set('apiKey', e.target.value)}
                      onBlur={() => setEnteredKey(form.apiKey)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          // Loads the model list; saving is a separate step.
                          e.preventDefault();
                          setEnteredKey(form.apiKey);
                        }
                      }}
                      className="rounded-l-only"
                    />
                  </div>
                  {replacing && (
                    <button
                      type="button"
                      className="mt-2 text-sm text-gray-400 hover:text-strong"
                      onClick={() => {
                        setReplacing(false);
                        setEnteredKey('');
                        set('apiKey', '');
                      }}
                    >
                      {intl.formatMessage(messages.keepSaved)}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="form-row">
            <label htmlFor="aiModel" className="text-label">
              {intl.formatMessage(messages.model)}
              <span className="label-tip">
                {intl.formatMessage(messages.modelTip)}
              </span>
            </label>
            <div className="form-input-area">
              <div className="flex items-start gap-2">
                <ModelPicker
                  id="aiModel"
                  value={form.model}
                  onChange={(model) => set('model', model)}
                  models={modelList}
                  loading={listing}
                  emptyLabel={intl.formatMessage(
                    modelList.length
                      ? messages.chooseModel
                      : wide
                        ? messages.typeModel
                        : messages.typeModelShort
                  )}
                />
                {listable && (
                  <button
                    type="button"
                    className="flex h-[38px] w-[38px] flex-none items-center justify-center rounded-md border border-gray-500 bg-gray-700 text-gray-300 transition hover:text-strong disabled:opacity-50"
                    onClick={() => listModels(form, enteredKey.trim(), listFor)}
                    disabled={listing}
                    aria-label={intl.formatMessage(messages.loadModels)}
                    title={intl.formatMessage(messages.loadModels)}
                  >
                    <ArrowPathIcon
                      className={`h-5 w-5 ${listing ? 'animate-spin' : ''}`}
                    />
                  </button>
                )}
              </div>
              {modelsProblem && (
                <p
                  className="mt-2 text-sm text-red-400 light:text-danger-text"
                  role="alert"
                >
                  {modelsProblem}
                </p>
              )}
            </div>
          </div>
        </SettingsGroup>
        <SettingsGroup title={intl.formatMessage(messages.answers)}>
          {defaultEfforts.length > 0 && (
            <div className="form-row">
              <label htmlFor="aiEffort" className="text-label">
                {intl.formatMessage(messages.effort)}
                <span className="label-tip">
                  {intl.formatMessage(messages.effortTip)}
                </span>
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <select
                    id="aiEffort"
                    value={shownEffort(form.effort ?? 'lowest', defaultEfforts)}
                    onChange={(e) => set('effort', e.target.value as AiEffort)}
                  >
                    {defaultEfforts.map((effort) => (
                      <option key={effort} value={effort}>
                        {intl.formatMessage(messages[EFFORT_NAMES[effort]])}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
          {defaultEfforts.length > 0 && (
            <div className="form-row">
              <label htmlFor="aiThinkingRoom" className="text-label">
                {intl.formatMessage(messages.thinkingRoom)}
                <span className="label-tip">
                  {intl.formatMessage(messages.thinkingRoomTip)}
                </span>
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <select
                    id="aiThinkingRoom"
                    value={form.thinkingRoom ?? ''}
                    onChange={(e) =>
                      set(
                        'thinkingRoom',
                        e.target.value
                          ? (Number(e.target.value) as ThinkingRoom)
                          : null
                      )
                    }
                  >
                    <option value="">
                      {intl.formatMessage(messages.thinkingRoomAuto)}
                    </option>
                    {THINKING_ROOMS.map((room) => (
                      <option key={room} value={room}>
                        {intl.formatMessage(messages.thinkingRoomTokens, {
                          // 2048 is 2,000 to anyone choosing.
                          tokens: intl.formatNumber(
                            Math.round(room / 1024) * 1000
                          ),
                        })}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
          <div className="form-row">
            <label htmlFor="aiDailyLimit" className="text-label">
              {intl.formatMessage(messages.dailyLimit)}
              <span className="label-tip">
                {intl.formatMessage(messages.dailyLimitTip)}
              </span>
            </label>
            <div className="form-input-area">
              {/* Text field with a number pad: the theme styles text inputs, not number ones. */}
              <input
                id="aiDailyLimit"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                className="short"
                value={String(form.dailyLimit)}
                onChange={(e) =>
                  set(
                    'dailyLimit',
                    Math.min(
                      10000,
                      Number(e.target.value.replace(/\D/g, '')) || 0
                    )
                  )
                }
              />
            </div>
          </div>
          <SettingsMore
            title={intl.formatMessage(messages.featureModels)}
            description={
              ownModels
                ? intl.formatMessage(messages.featureModelsSome, {
                    count: ownModels,
                  })
                : intl.formatMessage(messages.featureModelsNone)
            }
          >
            <p className="px-4 py-3 text-[0.8125rem] text-muted sm:px-[1.125rem]">
              {intl.formatMessage(messages.featureModelsExplain)}
            </p>
            {AI_FEATURES.map((feature) => (
              <div key={feature} className="form-row">
                <label htmlFor={`aiModel-${feature}`} className="text-label">
                  {intl.formatMessage(messages[feature])}
                </label>
                <div className="form-input-area flex flex-col gap-2 sm:w-[28rem]! sm:flex-row sm:items-start">
                  <ModelPicker
                    id={`aiModel-${feature}`}
                    value={form.featureModels[feature] ?? ''}
                    onChange={(model) =>
                      set('featureModels', {
                        ...form.featureModels,
                        [feature]: model,
                      })
                    }
                    models={modelList}
                    loading={listing}
                    emptyLabel={intl.formatMessage(messages.sameAsAbove)}
                  />
                  {effortsOf(feature).length > 0 && (
                    <select
                      id={`aiEffort-${feature}`}
                      className="sm:w-44 sm:flex-none"
                      aria-label={intl.formatMessage(messages.featureEffort, {
                        feature: intl.formatMessage(messages[feature]),
                      })}
                      value={(() => {
                        const own = form.featureEfforts?.[feature];
                        return own
                          ? (shownEffort(own, effortsOf(feature)) ?? '')
                          : '';
                      })()}
                      onChange={(e) => {
                        const { [feature]: _old, ...others } =
                          form.featureEfforts ?? {};
                        void _old;
                        set(
                          'featureEfforts',
                          e.target.value
                            ? {
                                ...others,
                                [feature]: e.target.value as AiEffort,
                              }
                            : others
                        );
                      }}
                    >
                      <option value="">
                        {intl.formatMessage(messages.sameAsDefault)}
                      </option>
                      {effortsOf(feature).map((effort) => (
                        <option key={effort} value={effort}>
                          {intl.formatMessage(messages[EFFORT_NAMES[effort]])}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            ))}
          </SettingsMore>
        </SettingsGroup>
        {problem && (
          <div className="mt-5">
            <Alert title={problem} type="error" />
          </div>
        )}
        <SaveBar>
          <div className="flex justify-end">
            <span className="ml-3 inline-flex rounded-md shadow-xs">
              <Button
                buttonType="warning"
                type="button"
                disabled={!!busy || !form.model}
                onClick={() => run('test')}
              >
                <BeakerIcon />
                <span>{intl.formatMessage(messages.test)}</span>
              </Button>
            </span>
            <span className="ml-3 inline-flex rounded-md shadow-xs">
              <Button buttonType="primary" type="submit" disabled={!!busy}>
                <ArrowDownOnSquareIcon />
                <span>
                  {intl.formatMessage(
                    busy === 'save'
                      ? globalMessages.saving
                      : globalMessages.save
                  )}
                </span>
              </Button>
            </span>
          </div>
        </SaveBar>
      </form>
      {data?.hasApiKey && <CreditPanel />}
    </>
  );
};

export default SettingsAi;
