import Modal from '@app/components/Common/Modal';
import LanguageSelector from '@app/components/LanguageSelector';
import {
  GenreSelector,
  KeywordSelector,
  UserSelector,
} from '@app/components/Selector';
import CertificationPicker from '@app/components/Settings/OverrideRule/CertificationPicker';
import CountryPicker from '@app/components/Settings/OverrideRule/CountryPicker';
import type { DVRTestResponse } from '@app/components/Settings/SettingsServices';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import type OverrideRule from '@server/entity/OverrideRule';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Formik } from 'formik';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import Select from 'react-select';

const messages = defineMessages('components.Settings.OverrideRuleModal', {
  createrule: 'New Override Rule',
  editrule: 'Edit Override Rule',
  create: 'Create rule',
  service: 'Service',
  serviceDescription: 'Apply this rule to the selected service.',
  selectService: 'Select service',
  conditions: 'Conditions',
  conditionsDescription:
    'The rule applies when every field matches. A field matches if any of its values match.',
  settings: 'Settings',
  settingsDescription: 'What changes when the conditions above match.',
  users: 'Users',
  genres: 'Genres',
  languages: 'Languages',
  keywords: 'Keywords',
  certification: 'Age Ratings',
  certificationTip:
    'Matches any chosen rating from the Discover Region ({region}), or the US rating if there is none. Unrated titles never match.',
  certificationTipUs:
    'Matches any chosen rating from the Discover Region ({region}). Unrated titles never match.',
  countries: 'Production Countries',
  countriesTip:
    'Matches titles made in any chosen country, as TMDB lists them.',
  selectCountries: 'Select countries',
  rootfolder: 'Root Folder',
  selectRootFolder: 'Select root folder',
  qualityprofile: 'Quality Profile',
  selectQualityProfile: 'Select quality profile',
  tags: 'Tags',
  seriesType: 'Series Type',
  seriesTypeTip:
    'How Sonarr numbers episodes. Anime uses the anime folder, profiles and tags unless this rule sets its own.',
  seriesTypeUnchanged: 'Leave to anime detection',
  seriesTypeStandard: 'Standard',
  seriesTypeDaily: 'Daily',
  seriesTypeAnime: 'Anime',
  movieAnime: 'Anime',
  movieAnimeTip:
    'Whether the movie goes to Radarr as anime. Anime uses the anime folder, profile and tags unless this rule sets its own.',
  movieAnimeYes: 'Anime',
  movieAnimeNo: 'Not anime',
  notagoptions: 'No tags.',
  selecttags: 'Select tags',
  ruleCreated: 'Override rule created successfully!',
  ruleUpdated: 'Override rule updated successfully!',
});

type OptionType = {
  value: number;
  label: string;
};

interface OverrideRuleModalProps {
  rule: OverrideRule | null;
  onClose: () => void;
  radarrServices: RadarrSettings[];
  sonarrServices: SonarrSettings[];
}

/** The series type a rule sets: any for Sonarr, anime or standard for Radarr. */
const ruleSeriesType = (values: {
  radarrServiceId?: number | null;
  sonarrServiceId?: number | null;
  seriesType?: string | null;
}) =>
  typeof values.sonarrServiceId === 'number'
    ? values.seriesType || null
    : typeof values.radarrServiceId === 'number' &&
        (values.seriesType === 'anime' || values.seriesType === 'standard')
      ? values.seriesType
      : null;

const OverrideRuleModal = ({
  onClose,
  rule,
  radarrServices,
  sonarrServices,
}: OverrideRuleModalProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { currentSettings } = useSettings();
  // Ratings are read for the server's Discover region; see overrideRules.
  const region = currentSettings.discoverRegion || 'US';
  const [isValidated, setIsValidated] = useState(!!rule);
  const [isTesting, setIsTesting] = useState(false);
  // Only the service chosen last may fill the lists.
  const lastAsked = useRef(0);
  const [testResponse, setTestResponse] = useState<DVRTestResponse>({
    profiles: [],
    rootFolders: [],
    tags: [],
  });

  const getServiceInfos = useCallback(
    async (
      {
        hostname,
        port,
        apiKey,
        baseUrl,
        useSsl = false,
      }: {
        hostname: string;
        port: number;
        apiKey: string;
        baseUrl?: string;
        useSsl?: boolean;
      },
      type: 'radarr' | 'sonarr'
    ) => {
      const asked = ++lastAsked.current;
      setIsTesting(true);
      try {
        const response = await axios.post<DVRTestResponse>(
          `/api/v1/settings/${type}/test`,
          {
            hostname,
            apiKey,
            port: Number(port),
            baseUrl,
            useSsl,
          }
        );

        if (asked !== lastAsked.current) return;
        setIsValidated(true);
        setTestResponse(response.data);
      } catch {
        if (asked === lastAsked.current) setIsValidated(false);
      } finally {
        if (asked === lastAsked.current) setIsTesting(false);
      }
    },
    []
  );

  useEffect(() => {
    const radarrMatch = radarrServices.find(
      (s) => s.id === rule?.radarrServiceId
    );
    if (radarrMatch) getServiceInfos(radarrMatch, 'radarr');

    const sonarrMatch = sonarrServices.find(
      (s) => s.id === rule?.sonarrServiceId
    );
    if (sonarrMatch) getServiceInfos(sonarrMatch, 'sonarr');
  }, [
    getServiceInfos,
    radarrServices,
    rule?.radarrServiceId,
    rule?.sonarrServiceId,
    sonarrServices,
  ]);

  return (
    <Transition
      as="div"
      appear
      show
      enter="transition-opacity ease-in-out duration-300"
      enterFrom="opacity-0"
      enterTo="opacity-100"
      leave="transition-opacity ease-in-out duration-300"
      leaveFrom="opacity-100"
      leaveTo="opacity-0"
    >
      <Formik
        initialValues={{
          radarrServiceId: rule?.radarrServiceId,
          sonarrServiceId: rule?.sonarrServiceId,
          users: rule?.users,
          genre: rule?.genre,
          language: rule?.language,
          keywords: rule?.keywords,
          certification: rule?.certification,
          country: rule?.country,
          profileId: rule?.profileId,
          rootFolder: rule?.rootFolder,
          tags: rule?.tags,
          seriesType: rule?.seriesType ?? '',
        }}
        onSubmit={async (values) => {
          try {
            const submission = {
              users: values.users || null,
              genre: values.genre || null,
              language: values.language || null,
              keywords: values.keywords || null,
              certification: values.certification || null,
              country: values.country || null,
              profileId: Number(values.profileId) || null,
              rootFolder: values.rootFolder || null,
              tags: values.tags || null,
              seriesType: ruleSeriesType(values),
              radarrServiceId: values.radarrServiceId,
              sonarrServiceId: values.sonarrServiceId,
            };
            if (!rule) {
              await axios.post('/api/v1/overrideRule', submission);
              addToast(intl.formatMessage(messages.ruleCreated), {
                appearance: 'success',
                autoDismiss: true,
              });
            } else {
              await axios.put(`/api/v1/overrideRule/${rule.id}`, submission);
              addToast(intl.formatMessage(messages.ruleUpdated), {
                appearance: 'success',
                autoDismiss: true,
              });
            }
            onClose();
          } catch {
            addToast(intl.formatMessage(globalMessages.error), {
              appearance: 'error',
              autoDismiss: true,
            });
          }
        }}
      >
        {({
          errors,
          touched,
          values,
          handleSubmit,
          setFieldValue,
          isSubmitting,
          isValid,
        }) => {
          return (
            <Modal
              onCancel={onClose}
              okButtonType="primary"
              okText={
                isSubmitting
                  ? intl.formatMessage(globalMessages.saving)
                  : rule
                    ? intl.formatMessage(globalMessages.save)
                    : intl.formatMessage(messages.create)
              }
              okDisabled={
                isSubmitting ||
                !isValid ||
                (!values.users &&
                  !values.genre &&
                  !values.language &&
                  !values.keywords &&
                  !values.certification &&
                  !values.country) ||
                (!values.rootFolder &&
                  !values.profileId &&
                  !values.tags &&
                  !ruleSeriesType(values))
              }
              onOk={() => handleSubmit()}
              title={
                !rule
                  ? intl.formatMessage(messages.createrule)
                  : intl.formatMessage(messages.editrule)
              }
            >
              <div className="mb-6">
                <h3 className="text-lg leading-8 font-bold text-gray-100">
                  {intl.formatMessage(messages.service)}
                </h3>
                <p className="description">
                  {intl.formatMessage(messages.serviceDescription)}
                </p>
                <div className="form-row">
                  <label htmlFor="service" className="text-label">
                    {intl.formatMessage(messages.service)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <select
                        id="service"
                        name="service"
                        defaultValue={
                          values.radarrServiceId !== null
                            ? `radarr-${values.radarrServiceId}`
                            : `sonarr-${values.sonarrServiceId}`
                        }
                        onChange={(e) => {
                          const id = Number(e.target.value.split('-')[1]);
                          // Films and series have their own ratings and genres; chosen ones don't carry over.
                          if (
                            e.target.value.split('-')[0] !==
                            (values.radarrServiceId != null
                              ? 'radarr'
                              : 'sonarr')
                          ) {
                            setFieldValue('certification', null);
                            setFieldValue('genre', null);
                          }
                          // Another server has its own folders, profiles and tags.
                          setFieldValue('rootFolder', '');
                          setFieldValue('profileId', '');
                          setFieldValue('tags', null);
                          if (e.target.value.startsWith('radarr-')) {
                            setFieldValue('radarrServiceId', id);
                            setFieldValue('sonarrServiceId', null);
                            // A movie has no daily type.
                            if (values.seriesType === 'daily') {
                              setFieldValue('seriesType', '');
                            }
                            const match = radarrServices.find(
                              (s) => s.id === id
                            );
                            if (match) {
                              getServiceInfos(match, 'radarr');
                            }
                          } else if (e.target.value.startsWith('sonarr-')) {
                            setFieldValue('radarrServiceId', null);
                            setFieldValue('sonarrServiceId', id);
                            const match = sonarrServices.find(
                              (s) => s.id === id
                            );
                            if (match) {
                              getServiceInfos(match, 'sonarr');
                            }
                          } else {
                            setFieldValue('radarrServiceId', null);
                            setFieldValue('sonarrServiceId', null);
                            lastAsked.current++;
                            setIsTesting(false);
                            setIsValidated(false);
                          }
                        }}
                      >
                        <option value="">
                          {intl.formatMessage(messages.selectService)}
                        </option>
                        {radarrServices.map((radarr) => (
                          <option
                            key={`radarr-${radarr.id}`}
                            value={`radarr-${radarr.id}`}
                          >
                            {radarr.name}
                          </option>
                        ))}
                        {sonarrServices.map((sonarr) => (
                          <option
                            key={`sonarr-${sonarr.id}`}
                            value={`sonarr-${sonarr.id}`}
                          >
                            {sonarr.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {errors.rootFolder &&
                      touched.rootFolder &&
                      typeof errors.rootFolder === 'string' && (
                        <div className="error">{errors.rootFolder}</div>
                      )}
                  </div>
                </div>
                <h3 className="text-lg leading-8 font-bold text-gray-100">
                  {intl.formatMessage(messages.conditions)}
                </h3>
                <p className="description">
                  {intl.formatMessage(messages.conditionsDescription)}
                </p>
                <div className="form-row">
                  <label htmlFor="users" className="text-label">
                    {intl.formatMessage(messages.users)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <UserSelector
                        inputId="users"
                        defaultValue={values.users}
                        isDisabled={!isValidated || isTesting}
                        isMulti
                        onChange={(users) => {
                          setFieldValue(
                            'users',
                            users?.map((v) => v.value).join(',')
                          );
                        }}
                      />
                    </div>
                    {errors.users &&
                      touched.users &&
                      typeof errors.users === 'string' && (
                        <div className="error">{errors.users}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="genre" className="text-label">
                    {intl.formatMessage(messages.genres)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <GenreSelector
                        inputId="genre"
                        type={
                          values.radarrServiceId != null
                            ? 'movie'
                            : values.sonarrServiceId != null
                              ? 'tv'
                              : 'tv'
                        }
                        defaultValue={values.genre}
                        isMulti
                        isDisabled={!isValidated || isTesting}
                        onChange={(genres) => {
                          setFieldValue(
                            'genre',
                            genres?.map((v) => v.value).join(',')
                          );
                        }}
                      />
                    </div>
                    {errors.genre &&
                      touched.genre &&
                      typeof errors.genre === 'string' && (
                        <div className="error">{errors.genre}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="language" className="text-label">
                    {intl.formatMessage(messages.languages)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <LanguageSelector
                        inputId="language"
                        value={values.language}
                        serverValue={currentSettings.originalLanguage}
                        setFieldValue={(_key, value) => {
                          setFieldValue('language', value);
                        }}
                        isDisabled={!isValidated || isTesting}
                      />
                    </div>
                    {errors.language &&
                      touched.language &&
                      typeof errors.language === 'string' && (
                        <div className="error">{errors.language}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="keywords" className="text-label">
                    {intl.formatMessage(messages.keywords)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <KeywordSelector
                        inputId="keywords"
                        defaultValue={values.keywords}
                        isMulti
                        isDisabled={!isValidated || isTesting}
                        onChange={(value) => {
                          setFieldValue(
                            'keywords',
                            value?.map((v) => v.value).join(',')
                          );
                        }}
                      />
                    </div>
                    {errors.keywords &&
                      touched.keywords &&
                      typeof errors.keywords === 'string' && (
                        <div className="error">{errors.keywords}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <span id="certification-label" className="text-label">
                    {intl.formatMessage(messages.certification)}
                    <span className="label-tip">
                      {intl.formatMessage(
                        region === 'US'
                          ? messages.certificationTipUs
                          : messages.certificationTip,
                        {
                          region:
                            intl.formatDisplayName(region, {
                              type: 'region',
                              fallback: 'none',
                            }) ?? region,
                        }
                      )}
                    </span>
                  </span>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      {values.radarrServiceId != null ||
                      values.sonarrServiceId != null ? (
                        <CertificationPicker
                          type={values.radarrServiceId != null ? 'movie' : 'tv'}
                          region={region}
                          value={values.certification}
                          labelledBy="certification-label"
                          isDisabled={!isValidated || isTesting}
                          onChange={(value) =>
                            setFieldValue('certification', value)
                          }
                        />
                      ) : (
                        <p className="text-sm text-gray-500">
                          {intl.formatMessage(messages.selectService)}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="country" className="text-label">
                    {intl.formatMessage(messages.countries)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.countriesTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <CountryPicker
                        inputId="country"
                        value={values.country}
                        placeholder={intl.formatMessage(
                          messages.selectCountries
                        )}
                        isDisabled={!isValidated || isTesting}
                        onChange={(value) => setFieldValue('country', value)}
                      />
                    </div>
                  </div>
                </div>
                <h3 className="mt-4 text-lg leading-8 font-bold text-gray-100">
                  {intl.formatMessage(messages.settings)}
                </h3>
                <p className="description">
                  {intl.formatMessage(messages.settingsDescription)}
                </p>
                <div className="form-row">
                  <label htmlFor="rootFolderRule" className="text-label">
                    {intl.formatMessage(messages.rootfolder)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        as="select"
                        id="rootFolderRule"
                        name="rootFolder"
                        disabled={!isValidated || isTesting}
                      >
                        <option value="">
                          {intl.formatMessage(messages.selectRootFolder)}
                        </option>
                        {testResponse.rootFolders.length > 0 &&
                          testResponse.rootFolders.map((folder) => (
                            <option
                              key={`loaded-profile-${folder.id}`}
                              value={folder.path}
                            >
                              {folder.path}
                            </option>
                          ))}
                      </Field>
                    </div>
                    {errors.rootFolder &&
                      touched.rootFolder &&
                      typeof errors.rootFolder === 'string' && (
                        <div className="error">{errors.rootFolder}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="profileIdRule" className="text-label">
                    {intl.formatMessage(messages.qualityprofile)}
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        as="select"
                        id="profileIdRule"
                        name="profileId"
                        disabled={!isValidated || isTesting}
                      >
                        <option value="">
                          {intl.formatMessage(messages.selectQualityProfile)}
                        </option>
                        {testResponse.profiles.length > 0 &&
                          testResponse.profiles.map((profile) => (
                            <option
                              key={`loaded-profile-${profile.id}`}
                              value={profile.id}
                            >
                              {profile.name}
                            </option>
                          ))}
                      </Field>
                    </div>
                    {errors.profileId &&
                      touched.profileId &&
                      typeof errors.profileId === 'string' && (
                        <div className="error">{errors.profileId}</div>
                      )}
                  </div>
                </div>
                {typeof values.radarrServiceId === 'number' && (
                  <div className="form-row">
                    <label htmlFor="seriesTypeRule" className="text-label">
                      {intl.formatMessage(messages.movieAnime)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.movieAnimeTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          as="select"
                          id="seriesTypeRule"
                          name="seriesType"
                        >
                          <option value="">
                            {intl.formatMessage(messages.seriesTypeUnchanged)}
                          </option>
                          <option value="anime">
                            {intl.formatMessage(messages.movieAnimeYes)}
                          </option>
                          <option value="standard">
                            {intl.formatMessage(messages.movieAnimeNo)}
                          </option>
                        </Field>
                      </div>
                    </div>
                  </div>
                )}
                {typeof values.sonarrServiceId === 'number' && (
                  <div className="form-row">
                    <label htmlFor="seriesTypeRule" className="text-label">
                      {intl.formatMessage(messages.seriesType)}
                      <span className="label-tip">
                        {intl.formatMessage(messages.seriesTypeTip)}
                      </span>
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <Field
                          as="select"
                          id="seriesTypeRule"
                          name="seriesType"
                        >
                          <option value="">
                            {intl.formatMessage(messages.seriesTypeUnchanged)}
                          </option>
                          <option value="standard">
                            {intl.formatMessage(messages.seriesTypeStandard)}
                          </option>
                          <option value="daily">
                            {intl.formatMessage(messages.seriesTypeDaily)}
                          </option>
                          <option value="anime">
                            {intl.formatMessage(messages.seriesTypeAnime)}
                          </option>
                        </Field>
                      </div>
                    </div>
                  </div>
                )}
                <div className="form-row">
                  <label htmlFor="tags" className="text-label">
                    {intl.formatMessage(messages.tags)}
                  </label>
                  <div className="form-input-area">
                    <Select<OptionType, true>
                      inputId="tags"
                      options={testResponse.tags.map((tag) => ({
                        label: tag.label,
                        value: tag.id,
                      }))}
                      isMulti
                      isDisabled={!isValidated || isTesting}
                      placeholder={intl.formatMessage(messages.selecttags)}
                      className="react-select-container"
                      classNamePrefix="react-select"
                      value={
                        (values?.tags
                          ?.split(',')
                          .map((tagId) => {
                            const foundTag = testResponse.tags.find(
                              (tag) => tag.id === Number(tagId)
                            );

                            if (!foundTag) {
                              return undefined;
                            }

                            return {
                              value: foundTag.id,
                              label: foundTag.label,
                            };
                          })
                          .filter(
                            (option) => option !== undefined
                          ) as OptionType[]) || []
                      }
                      onChange={(value) => {
                        setFieldValue(
                          'tags',
                          value.map((option) => option.value).join(',')
                        );
                      }}
                      noOptionsMessage={() =>
                        intl.formatMessage(messages.notagoptions)
                      }
                    />
                  </div>
                </div>
              </div>
            </Modal>
          );
        }}
      </Formik>
    </Transition>
  );
};

export default OverrideRuleModal;
