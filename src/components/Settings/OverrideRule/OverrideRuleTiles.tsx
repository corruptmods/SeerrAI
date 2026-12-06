import CardFooter from '@app/components/Settings/CardFooter';
import type { DVRTestResponse } from '@app/components/Settings/SettingsServices';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { PencilIcon, TrashIcon } from '@heroicons/react/24/solid';
import type { TmdbGenre } from '@server/api/themoviedb/interfaces';
import type OverrideRule from '@server/entity/OverrideRule';
import type { User } from '@server/entity/User';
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
  conditions: 'Conditions',
  settings: 'Settings',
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

interface OverrideRuleTilesProps {
  rules: OverrideRule[];
  setOverrideRuleModal: ({
    open,
    rule,
  }: {
    open: boolean;
    rule: OverrideRule | null;
  }) => void;
  revalidate: () => void;
  radarrServices: RadarrSettings[];
  sonarrServices: SonarrSettings[];
}

const OverrideRuleTiles = ({
  rules,
  setOverrideRuleModal,
  revalidate,
  radarrServices,
  sonarrServices,
}: OverrideRuleTilesProps) => {
  const intl = useIntl();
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

  useEffect(() => {
    getServiceInfos();
  }, [getServiceInfos]);

  useEffect(() => {
    (async () => {
      const keywords = await Promise.all(
        rules
          .map((rule) => rule.keywords?.split(','))
          .flat()
          .filter((keywordId) => keywordId)
          .map(async (keywordId) => {
            const response = await axios.get<Keyword | null>(
              `/api/v1/keyword/${keywordId}`
            );
            return response.data;
          })
      );
      const validKeywords: Keyword[] = keywords.filter(
        (keyword): keyword is Keyword => keyword !== null
      );
      setKeywords(validKeywords);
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

  return (
    <>
      {rules.map((rule) => (
        <li className="flex h-full flex-col rounded-lg bg-gray-800 text-left shadow-sm ring-1 ring-gray-500">
          <div className="space-x-6 flex w-full flex-1 items-center justify-between p-6">
            <div className="min-w-0 flex-1">
              <span className="text-lg">
                {intl.formatMessage(messages.conditions)}
              </span>
              {rule.users && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.users)}
                  </span>
                  <div className="inline-flex flex-wrap gap-2">
                    {rule.users.split(',').map((userId) => {
                      return (
                        <span>
                          {
                            users?.find((user) => user.id === Number(userId))
                              ?.displayName
                          }
                        </span>
                      );
                    })}
                  </div>
                </p>
              )}
              {rule.genre && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.genre)}
                  </span>
                  <div className="inline-flex flex-wrap gap-2">
                    {rule.genre.split(',').map((genreId) => (
                      <span>
                        {genres?.find((g) => g.id === Number(genreId))?.name}
                      </span>
                    ))}
                  </div>
                </p>
              )}
              {rule.language && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.language)}
                  </span>
                  <div className="inline-flex flex-wrap gap-2">
                    {rule.language
                      .split('|')
                      .filter((languageId) => languageId !== 'server')
                      .map((languageId) => {
                        const language = languages?.find(
                          (language) => language.iso_639_1 === languageId
                        );
                        if (!language) return null;
                        const languageName =
                          intl.formatDisplayName(language.iso_639_1, {
                            type: 'language',
                            fallback: 'none',
                          }) ?? language.english_name;
                        return <span>{languageName}</span>;
                      })}
                  </div>
                </p>
              )}
              {rule.keywords && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.keywords)}
                  </span>
                  <div className="inline-flex flex-wrap gap-2">
                    {rule.keywords.split(',').map((keywordId) => {
                      return (
                        <span>
                          {
                            keywords?.find(
                              (keyword) => keyword.id === Number(keywordId)
                            )?.name
                          }
                        </span>
                      );
                    })}
                  </div>
                </p>
              )}
              {rule.certification && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.certification)}
                  </span>
                  <span className="inline-flex flex-wrap gap-2">
                    {ratingsByCountry(rule.certification).map(
                      ([country, certifications]) => (
                        <span key={country}>
                          {`${
                            intl.formatDisplayName(country, {
                              type: 'region',
                              fallback: 'none',
                            }) ?? country
                          }: ${certifications.join(', ')}`}
                        </span>
                      )
                    )}
                  </span>
                </p>
              )}
              {rule.country && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.country)}
                  </span>
                  <span className="inline-flex flex-wrap gap-2">
                    {rule.country.split(',').map((code) => (
                      <span key={code}>
                        {intl.formatDisplayName(code, {
                          type: 'region',
                          fallback: 'none',
                        }) ?? code}
                      </span>
                    ))}
                  </span>
                </p>
              )}
              <span className="text-lg">
                {intl.formatMessage(messages.settings)}
              </span>
              {rule.profileId && (
                <p className="runcate text-sm leading-5 text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.qualityprofile)}
                  </span>
                  {testResponses
                    .find(
                      (r) =>
                        (r.id === rule.radarrServiceId &&
                          r.type === 'radarr') ||
                        (r.id === rule.sonarrServiceId && r.type === 'sonarr')
                    )
                    ?.profiles.find((profile) => rule.profileId === profile.id)
                    ?.name || rule.profileId}
                </p>
              )}
              {rule.rootFolder && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.rootfolder)}
                  </span>
                  {rule.rootFolder}
                </p>
              )}
              {rule.sonarrServiceId != null && rule.seriesType && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.seriesType)}
                  </span>
                  {intl.formatMessage(
                    rule.seriesType === 'anime'
                      ? messages.seriesTypeAnime
                      : rule.seriesType === 'daily'
                        ? messages.seriesTypeDaily
                        : messages.seriesTypeStandard
                  )}
                </p>
              )}
              {rule.radarrServiceId != null &&
                (rule.seriesType === 'anime' ||
                  rule.seriesType === 'standard') && (
                  <p className="text-sm leading-5 wrap-break-word text-gray-300">
                    <span className="mr-2 font-bold">
                      {intl.formatMessage(messages.movieAnime)}
                    </span>
                    {intl.formatMessage(
                      rule.seriesType === 'anime'
                        ? messages.movieAnimeYes
                        : messages.movieAnimeNo
                    )}
                  </p>
                )}
              {rule.tags && rule.tags.length > 0 && (
                <p className="text-sm leading-5 wrap-break-word text-gray-300">
                  <span className="mr-2 font-bold">
                    {intl.formatMessage(messages.tags)}
                  </span>
                  <div className="inline-flex flex-wrap gap-2">
                    {rule.tags.split(',').map((tag) => (
                      <span>
                        {testResponses
                          .find(
                            (r) =>
                              (r.id === rule.radarrServiceId &&
                                r.type === 'radarr') ||
                              (r.id === rule.sonarrServiceId &&
                                r.type === 'sonarr')
                          )
                          ?.tags?.find((t) => t.id === Number(tag))?.label ||
                          tag}
                      </span>
                    ))}
                  </div>
                </p>
              )}
            </div>
          </div>
          <CardFooter
            room={2}
            actions={[
              {
                label: intl.formatMessage(globalMessages.edit),
                icon: PencilIcon,
                onClick: () => setOverrideRuleModal({ open: true, rule }),
              },
              {
                label: intl.formatMessage(globalMessages.delete),
                icon: TrashIcon,
                onClick: async () => {
                  await axios.delete(`/api/v1/overrideRule/${rule.id}`);
                  revalidate();
                },
              },
            ]}
          />
        </li>
      ))}
    </>
  );
};

export default OverrideRuleTiles;
