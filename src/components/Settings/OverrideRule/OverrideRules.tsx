import Button from '@app/components/Common/Button';
import RowMenu from '@app/components/Common/RowMenu';
import {
  SettingsLinkRow,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import OverrideRuleModal from '@app/components/Settings/OverrideRule/OverrideRuleModal';
import { useServiceDialogs } from '@app/components/Settings/ServiceKind';
import type { DVRTestResponse } from '@app/components/Settings/SettingsServices';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { loadKeywords } from '@app/utils/tmdbSearch';
import { PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/solid';
import type { TmdbGenre } from '@server/api/themoviedb/interfaces';
import type OverrideRule from '@server/entity/OverrideRule';
import type { User } from '@server/entity/User';
import type { OverrideRuleResultsResponse } from '@server/interfaces/api/overrideRuleInterfaces';
import type {
  DVRSettings,
  Language,
  RadarrSettings,
  SonarrSettings,
} from '@server/lib/settings';
import type { Keyword } from '@server/models/common';
import { parseRuleCertifications } from '@server/utils/ruleCertification';
import axios from 'axios';
import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.OverrideRuleTile', {
  qualityprofile: 'Quality Profile',
  rootfolder: 'Root Folder',
  tags: 'Tags',
  seriesType: 'Series Type',
  seriesTypeStandard: 'Standard',
  seriesTypeDaily: 'Daily',
  seriesTypeAnime: 'Anime',
  movieAnime: 'Anime',
  movieAnimeYes: 'Yes',
  movieAnimeNo: 'No',
  users: 'Users',
  genre: 'Genre',
  language: 'Language',
  keywords: 'Keywords',
  certification: 'Age Ratings',
  country: 'Production Countries',
  title: 'Override rules',
  summary:
    '{count, plural, =0 {Send some requests to other folders, profiles or tags} one {# rule changes where matching requests go} other {# rules change where matching requests go}}',
  addRule: 'Add rule',
  needsServer: 'Add Radarr or Sonarr first.',
  forServer: '{server} requests',
  moreForRule: 'More for this rule',
  deleteRule: 'Delete Override Rule',
  deleteRuleConfirm:
    'Delete this rule? Requests that match it use the usual settings again.',
  part: '{name}: {values}',
});

/** A rule's age ratings, country by country: [["US", ["G", "PG"]]]. */
const ratingsByCountry = (value: string): [string, string[]][] => {
  const entries = parseRuleCertifications(value);
  return [...new Set(entries.map((entry) => entry.country))].map((country) => [
    country,
    entries
      .filter((entry) => entry.country === country)
      .map((entry) => entry.certification),
  ]);
};

interface OverrideRulesProps {
  radarrServices: RadarrSettings[];
  sonarrServices: SonarrSettings[];
}

/** The rules as rows: what each matches, and what it then changes. */
const OverrideRules = ({
  radarrServices,
  sonarrServices,
}: OverrideRulesProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data: rules, mutate: revalidate } =
    useSWR<OverrideRuleResultsResponse>('/api/v1/overrideRule');
  const hasRules = !!rules?.length;
  const [users, setUsers] = useState<User[] | null>(null);
  const [keywords, setKeywords] = useState<Keyword[] | null>(null);
  const { data: languages } = useSWR<Language[]>('/api/v1/languages');
  const { data: genres } = useSWR<TmdbGenre[]>('/api/v1/genres/movie');
  const [testResponses, setTestResponses] = useState<
    (DVRTestResponse & { type: string; id: number })[]
  >([]);

  const getServiceInfos = useCallback(async () => {
    const results: (DVRTestResponse & { type: string; id: number })[] = [];
    const services: DVRSettings[] = [...radarrServices, ...sonarrServices];
    for (const service of services) {
      const { hostname, port, apiKey, baseUrl, useSsl = false } = service;
      try {
        const response = await axios.post<DVRTestResponse>(
          `/api/v1/settings/${
            radarrServices.includes(service as RadarrSettings)
              ? 'radarr'
              : 'sonarr'
          }/test`,
          {
            hostname,
            apiKey,
            port: Number(port),
            baseUrl,
            useSsl,
          }
        );
        results.push({
          type: radarrServices.includes(service as RadarrSettings)
            ? 'radarr'
            : 'sonarr',
          id: service.id,
          ...response.data,
        });
      } catch {
        results.push({
          type: radarrServices.includes(service as RadarrSettings)
            ? 'radarr'
            : 'sonarr',
          id: service.id,
          profiles: [],
          rootFolders: [],
          tags: [],
        });
      }
    }
    setTestResponses(results);
  }, [radarrServices, sonarrServices]);

  // Only names what the rules use, so it isn't asked for without any.
  useEffect(() => {
    if (hasRules) void getServiceInfos();
  }, [getServiceInfos, hasRules]);

  useEffect(() => {
    if (!rules?.length) return;
    (async () => {
      setKeywords(
        await loadKeywords(
          rules.flatMap((rule) => rule.keywords?.split(',') ?? [])
        )
      );
      const allUsersFromRules = rules
        .map((rule) => rule.users)
        .filter((users) => users)
        .join(',');
      if (allUsersFromRules) {
        const response = await axios.get(
          `/api/v1/user?includeIds=${encodeURIComponent(allUsersFromRules)}`
        );
        const users: User[] = response.data.results;
        setUsers(users);
      }
    })();
  }, [rules]);

  const { edit, askRemove, dialogs } = useServiceDialogs<OverrideRule>({
    editor: (rule, close) => (
      <OverrideRuleModal
        rule={rule}
        onClose={() => {
          close();
          void revalidate();
        }}
        radarrServices={radarrServices}
        sonarrServices={sonarrServices}
      />
    ),
    remove: async (rule) => {
      try {
        await axios.delete(`/api/v1/overrideRule/${rule.id}`);
      } catch {
        addToast(intl.formatMessage(globalMessages.error), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
      void revalidate();
    },
    removeTitle: intl.formatMessage(messages.deleteRule),
    removeText: intl.formatMessage(messages.deleteRuleConfirm),
  });

  /** "Genre: Drama, Comedy", or nothing when the rule doesn't use it. */
  const part = (name: string, values: (string | undefined | null)[]) => {
    const known = values.filter(Boolean);
    return known.length
      ? intl.formatMessage(messages.part, { name, values: known.join(', ') })
      : undefined;
  };
  const split = (value: string | null | undefined, by = ',') =>
    value ? value.split(by) : [];
  const region = (code: string) =>
    intl.formatDisplayName(code, { type: 'region', fallback: 'none' }) ?? code;

  const serverOf = (rule: OverrideRule) =>
    rule.radarrServiceId != null
      ? radarrServices.find((server) => server.id === rule.radarrServiceId)
      : sonarrServices.find((server) => server.id === rule.sonarrServiceId);

  const conditionsOf = (rule: OverrideRule) =>
    [
      part(
        intl.formatMessage(messages.users),
        split(rule.users).map(
          (id) => users?.find((user) => user.id === Number(id))?.displayName
        )
      ),
      part(
        intl.formatMessage(messages.genre),
        split(rule.genre).map(
          (id) => genres?.find((genre) => genre.id === Number(id))?.name
        )
      ),
      part(
        intl.formatMessage(messages.language),
        split(rule.language, '|').map((code) => {
          const language = languages?.find((l) => l.iso_639_1 === code);
          return (
            language &&
            (intl.formatDisplayName(code, {
              type: 'language',
              fallback: 'none',
            }) ??
              language.english_name)
          );
        })
      ),
      part(
        intl.formatMessage(messages.keywords),
        split(rule.keywords).map(
          (id) => keywords?.find((keyword) => keyword.id === Number(id))?.name
        )
      ),
      part(
        intl.formatMessage(messages.certification),
        rule.certification
          ? ratingsByCountry(rule.certification).map(
              ([country, ratings]) => `${region(country)} ${ratings.join(', ')}`
            )
          : []
      ),
      part(
        intl.formatMessage(messages.country),
        split(rule.country).map(region)
      ),
    ].filter(Boolean);

  const changesOf = (rule: OverrideRule) => {
    const isSonarr = rule.sonarrServiceId != null;
    const info = testResponses.find(
      (response) =>
        response.type === (isSonarr ? 'sonarr' : 'radarr') &&
        response.id === (isSonarr ? rule.sonarrServiceId : rule.radarrServiceId)
    );
    return [
      part(intl.formatMessage(messages.qualityprofile), [
        rule.profileId
          ? info?.profiles.find((profile) => profile.id === rule.profileId)
              ?.name || String(rule.profileId)
          : null,
      ]),
      part(intl.formatMessage(messages.rootfolder), [rule.rootFolder]),
      isSonarr
        ? part(intl.formatMessage(messages.seriesType), [
            rule.seriesType &&
              intl.formatMessage(
                rule.seriesType === 'anime'
                  ? messages.seriesTypeAnime
                  : rule.seriesType === 'daily'
                    ? messages.seriesTypeDaily
                    : messages.seriesTypeStandard
              ),
          ])
        : part(intl.formatMessage(messages.movieAnime), [
            rule.seriesType === 'anime'
              ? intl.formatMessage(messages.movieAnimeYes)
              : rule.seriesType === 'standard'
                ? intl.formatMessage(messages.movieAnimeNo)
                : null,
          ]),
      part(
        intl.formatMessage(messages.tags),
        split(rule.tags).map(
          (id) => info?.tags?.find((tag) => tag.id === Number(id))?.label || id
        )
      ),
    ].filter(Boolean);
  };

  const noServer = !radarrServices.length && !sonarrServices.length;

  return (
    <SettingsMore
      title={intl.formatMessage(messages.title)}
      description={intl.formatMessage(messages.summary, {
        count: rules?.length ?? 0,
      })}
    >
      {rules?.map((rule) => (
        <div key={rule.id} className="flex items-center pr-2">
          <SettingsLinkRow
            title={
              conditionsOf(rule).join(' · ') ||
              intl.formatMessage(messages.forServer, {
                server:
                  serverOf(rule)?.name ??
                  (rule.sonarrServiceId != null ? 'Sonarr' : 'Radarr'),
              })
            }
            description={[serverOf(rule)?.name, ...changesOf(rule)]
              .filter(Boolean)
              .join(' · ')}
            onClick={() => edit(rule)}
          />
          <RowMenu
            label={intl.formatMessage(messages.moreForRule)}
            items={[
              {
                key: 'edit',
                label: intl.formatMessage(globalMessages.edit),
                icon: <PencilIcon />,
                onClick: () => edit(rule),
              },
              {
                key: 'delete',
                label: intl.formatMessage(globalMessages.delete),
                icon: <TrashIcon />,
                danger: true,
                onClick: () => askRemove(rule),
              },
            ]}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Button
          buttonSize="sm"
          buttonType="ghost"
          disabled={noServer}
          onClick={() => edit(null)}
        >
          <PlusIcon />
          <span>{intl.formatMessage(messages.addRule)}</span>
        </Button>
        {noServer && (
          <span className="text-muted">
            {intl.formatMessage(messages.needsServer)}
          </span>
        )}
      </div>
      {dialogs}
    </SettingsMore>
  );
};

export default OverrideRules;
