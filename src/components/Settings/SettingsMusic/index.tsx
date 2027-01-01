import SensitiveInput from '@app/components/Common/SensitiveInput';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import QuotaSelector from '@app/components/QuotaSelector';
import defineMessages from '@app/utils/defineMessages';
import { Field, useFormikContext } from 'formik';
import type { IntlShape } from 'react-intl';
import { useIntl } from 'react-intl';
import * as Yup from 'yup';

export const messages = defineMessages('components.Settings.SettingsMusic', {
  musicDescription:
    'Where artists, albums and covers come from. MusicBrainz allows one request a second, so busy servers can use their own mirror.',
  metadata: 'Where Music Comes From',
  groupRequests: 'Requests',
  groupPlaylists: 'Playlists',
  musicbrainz: 'MusicBrainz',
  musicbrainzPublic: 'The public one',
  theAudioDb: 'TheAudioDB',
  ownKey: 'Your own key',
  freeKey: 'Its free key',
  musicbrainzUrl: 'MusicBrainz Address',
  musicbrainzUrlTip:
    'Leave blank for the public MusicBrainz. A mirror you run has no limit on requests.',
  contactEmail: 'Contact Email',
  contactEmailTip:
    'Optional. Sent with each MusicBrainz request so they can contact you.',
  listenBrainz: 'New and Popular Music',
  listenBrainzTip:
    'The New Music row on Discover, from ListenBrainz, and the Top Songs, Trending Songs, Top Albums and Top Artists rows, from Apple Music’s charts.',
  deezer: 'Match Songs with Deezer',
  deezerTip:
    'Looks up playlist songs on Deezer to get each recording’s code (ISRC), which finds the exact recording on MusicBrainz. Also finds the album of a song MusicBrainz doesn’t have, so it can be added there. Sends song titles and artists to Deezer.',
  theAudioDbApiKey: 'TheAudioDB API Key',
  theAudioDbApiKeyTip:
    'Optional. Used for artist pictures Lidarr doesn’t have. TheAudioDB’s free key is used unless you enter a supporter key.',
  theAudioDbSaved: 'A key is saved. Leave blank to keep it.',
  removeKey: 'Remove the saved key',
  maxAlbumsPerRequest: 'Most Albums in One Request',
  maxAlbumsPerRequestTip:
    'The most albums a whole-discography request asks for.',
  songRequests: 'Song Requests',
  songRequestsTip:
    'People can request single songs, each version on its own (radio edit, club mix), from search and album pages.',
  songsFromAlbums: 'Take Songs from Albums',
  songsFromAlbumsTip:
    'When a song has no single, its album is downloaded through Backfill’s indexers and download client. Lidarr imports only the song and the rest is deleted. Needs Backfill set up.',
  directSongs: 'Save Other Songs Directly',
  directSongsTip:
    'When Lidarr has nowhere to put a playlist song, Seerr AI downloads it from Soulseek and saves it into your music library itself. Its container needs the music folder and slskd’s downloads folder, at the same paths Lidarr uses. Only for people whose music requests need no approval.',
  songQuota: 'Song Limit',
  songQuotaTip:
    'How many songs each person can request. With Unlimited, each song counts as one album against their music limit.',
  playlistImporting: 'Playlist Imports',
  playlistImportingTip:
    'People can import Spotify and Apple Music playlists, and linked playlists are checked daily for new songs. Turning this off stops both for everyone, but songs already imported are still requested. To stop one person, use their settings.',
  playlistOverLimit: 'Big Playlist Imports',
  playlistOverLimitTip:
    'When a playlist has more songs than the person can request. The rest can follow as their limit frees up.',
  playlistWait: 'Request the rest later',
  playlistApprove: 'Ask an admin',
  playlistApproveOver: 'Imports of more than this many songs need approval',
  playlistApproveOverTip:
    'They wait for an admin as one batch, and don’t count against the person’s limit.',
  validationUrl: 'You must provide a valid URL',
  validationEmail: 'You must provide a valid email address',
  validationMaxAlbums: 'A number from 1 to 1000',
  saved: 'Music settings saved.',
  saveFailed: 'Music settings could not be saved.',
});

/** As the server shows them: no key, only whether one is set. */
export interface ShownMusicSettings {
  musicbrainzUrl: string;
  contactEmail: string;
  listenBrainz: boolean;
  deezer: boolean;
  maxAlbumsPerRequest: number;
  songRequests: boolean;
  songsFromAlbums: boolean;
  directSongs: boolean;
  songQuota: { quotaLimit: number; quotaDays: number };
  playlists: {
    overLimit: 'wait' | 'approve';
    approveOver: number;
    importing: boolean;
  };
  hasTheAudioDbApiKey: boolean;
  search: { inAll: boolean };
}

export interface MusicSourceValues {
  musicbrainzUrl: string;
  contactEmail: string;
  listenBrainz: boolean;
  deezer: boolean;
  theAudioDbApiKey: string;
  removeTheAudioDbApiKey: boolean;
  maxAlbumsPerRequest: number | string;
  songRequests: boolean;
  songsFromAlbums: boolean;
  directSongs: boolean;
  songQuotaLimit: number;
  songQuotaDays: number;
  playlistImporting: boolean;
  playlistOverLimit: 'wait' | 'approve';
  playlistApproveOver: number | string;
}

/** The fields as the form starts: the public MusicBrainz shows as blank. */
export const musicSourceValues = (
  data: ShownMusicSettings
): MusicSourceValues => ({
  musicbrainzUrl:
    data.musicbrainzUrl === 'https://musicbrainz.org'
      ? ''
      : data.musicbrainzUrl,
  contactEmail: data.contactEmail,
  listenBrainz: data.listenBrainz,
  deezer: data.deezer !== false,
  theAudioDbApiKey: '',
  removeTheAudioDbApiKey: false,
  maxAlbumsPerRequest: data.maxAlbumsPerRequest,
  songRequests: data.songRequests,
  songsFromAlbums: data.songsFromAlbums,
  directSongs: !!data.directSongs,
  songQuotaLimit: data.songQuota.quotaLimit,
  songQuotaDays: data.songQuota.quotaDays,
  playlistImporting: data.playlists?.importing !== false,
  playlistOverLimit: data.playlists?.overLimit ?? 'wait',
  playlistApproveOver: data.playlists?.approveOver ?? 25,
});

/** The fields as the server takes them. */
export const musicSourceBody = ({
  songQuotaLimit,
  songQuotaDays,
  playlistImporting,
  playlistOverLimit,
  playlistApproveOver,
  ...sources
}: MusicSourceValues) => ({
  ...sources,
  maxAlbumsPerRequest: Number(sources.maxAlbumsPerRequest),
  songQuota: { quotaLimit: songQuotaLimit, quotaDays: songQuotaDays },
  playlists: {
    overLimit: playlistOverLimit,
    approveOver: Math.max(1, Number(playlistApproveOver) || 25),
    importing: playlistImporting,
  },
});

/** What the fields must be before they are saved. */
export const musicSourceSchema = (intl: IntlShape) => ({
  musicbrainzUrl: Yup.string()
    .trim()
    .matches(/^(https?:\/\/\S+)?$/, intl.formatMessage(messages.validationUrl)),
  contactEmail: Yup.string()
    .trim()
    .email(intl.formatMessage(messages.validationEmail)),
  maxAlbumsPerRequest: Yup.number()
    .typeError(intl.formatMessage(messages.validationMaxAlbums))
    .integer(intl.formatMessage(messages.validationMaxAlbums))
    .min(1, intl.formatMessage(messages.validationMaxAlbums))
    .max(1000, intl.formatMessage(messages.validationMaxAlbums))
    .required(intl.formatMessage(messages.validationMaxAlbums)),
});

/*
 * Music's detail sources: MusicBrainz, ListenBrainz, TheAudioDB, the most
 * albums per request, and fetching songs one at a time. Fields of Settings →
 * Music's form, which loads and saves them with the rest of the page.
 */
const MusicSources = ({
  hasTheAudioDbApiKey,
}: {
  hasTheAudioDbApiKey: boolean;
}) => {
  const intl = useIntl();
  const { errors, touched, values, setFieldValue } =
    useFormikContext<MusicSourceValues>();

  return (
    <>
      <SettingsGroup title={intl.formatMessage(messages.groupRequests)}>
        <div className="form-row">
          <label htmlFor="maxAlbumsPerRequest" className="text-label">
            {intl.formatMessage(messages.maxAlbumsPerRequest)}
            <span className="label-tip">
              {intl.formatMessage(messages.maxAlbumsPerRequestTip)}
            </span>
          </label>
          <div className="form-input-area">
            <Field
              id="maxAlbumsPerRequest"
              name="maxAlbumsPerRequest"
              type="text"
              inputMode="numeric"
              className="short"
            />
            {errors.maxAlbumsPerRequest && touched.maxAlbumsPerRequest && (
              <div className="error">{errors.maxAlbumsPerRequest}</div>
            )}
          </div>
        </div>
        <div className="form-row">
          <label htmlFor="songRequests" className="checkbox-label">
            {intl.formatMessage(messages.songRequests)}
            <span className="label-tip">
              {intl.formatMessage(messages.songRequestsTip)}
            </span>
          </label>
          <div className="form-input-area">
            <Field type="checkbox" id="songRequests" name="songRequests" />
          </div>
        </div>

        {values.songRequests && (
          <>
            <div className="form-row">
              <label htmlFor="songsFromAlbums" className="checkbox-label">
                {intl.formatMessage(messages.songsFromAlbums)}
                <span className="label-tip">
                  {intl.formatMessage(messages.songsFromAlbumsTip)}
                </span>
              </label>
              <div className="form-input-area">
                <Field
                  type="checkbox"
                  id="songsFromAlbums"
                  name="songsFromAlbums"
                />
              </div>
            </div>
            <div className="form-row">
              <label htmlFor="directSongs" className="checkbox-label">
                {intl.formatMessage(messages.directSongs)}
                <span className="label-tip">
                  {intl.formatMessage(messages.directSongsTip)}
                </span>
              </label>
              <div className="form-input-area">
                <Field type="checkbox" id="directSongs" name="directSongs" />
              </div>
            </div>
            <div className="form-row">
              <label htmlFor="songQuotaLimit" className="text-label">
                {intl.formatMessage(messages.songQuota)}
                <span className="label-tip">
                  {intl.formatMessage(messages.songQuotaTip)}
                </span>
              </label>
              <div className="form-input-area sm:w-auto!">
                <QuotaSelector
                  mediaType="song"
                  limitFieldName="songQuotaLimit"
                  dayFieldName="songQuotaDays"
                  defaultLimit={Number(values.songQuotaLimit)}
                  defaultDays={Number(values.songQuotaDays)}
                  onChange={setFieldValue}
                />
              </div>
            </div>
          </>
        )}
      </SettingsGroup>
      {values.songRequests && (
        <SettingsGroup title={intl.formatMessage(messages.groupPlaylists)}>
          <div className="form-row">
            <label htmlFor="playlistImporting" className="checkbox-label">
              {intl.formatMessage(messages.playlistImporting)}
              <span className="label-tip">
                {intl.formatMessage(messages.playlistImportingTip)}
              </span>
            </label>
            <div className="form-input-area">
              <Field
                type="checkbox"
                id="playlistImporting"
                name="playlistImporting"
              />
            </div>
          </div>

          {values.playlistImporting && (
            <div className="form-row">
              <label htmlFor="playlistOverLimit" className="text-label">
                {intl.formatMessage(messages.playlistOverLimit)}
                <span className="label-tip">
                  {intl.formatMessage(messages.playlistOverLimitTip)}
                </span>
              </label>
              <div className="form-input-area">
                <Field
                  as="select"
                  id="playlistOverLimit"
                  name="playlistOverLimit"
                >
                  <option value="wait">
                    {intl.formatMessage(messages.playlistWait)}
                  </option>
                  <option value="approve">
                    {intl.formatMessage(messages.playlistApprove)}
                  </option>
                </Field>
              </div>
            </div>
          )}
          {values.playlistImporting &&
            values.playlistOverLimit === 'approve' && (
              <div className="form-row">
                <label htmlFor="playlistApproveOver" className="text-label">
                  {intl.formatMessage(messages.playlistApproveOver)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.playlistApproveOverTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  <Field
                    id="playlistApproveOver"
                    name="playlistApproveOver"
                    type="text"
                    inputMode="numeric"
                    className="short"
                  />
                </div>
              </div>
            )}
        </SettingsGroup>
      )}
      <SettingsGroup
        title={intl.formatMessage(messages.metadata)}
        description={intl.formatMessage(messages.musicDescription)}
      >
        <div className="form-row">
          <label htmlFor="listenBrainz" className="checkbox-label">
            {intl.formatMessage(messages.listenBrainz)}
            <span className="label-tip">
              {intl.formatMessage(messages.listenBrainzTip)}
            </span>
          </label>
          <div className="form-input-area">
            <Field type="checkbox" id="listenBrainz" name="listenBrainz" />
          </div>
        </div>
        <div className="form-row">
          <label htmlFor="deezer" className="checkbox-label">
            {intl.formatMessage(messages.deezer)}
            <span className="label-tip">
              {intl.formatMessage(messages.deezerTip)}
            </span>
          </label>
          <div className="form-input-area">
            <Field type="checkbox" id="deezer" name="deezer" />
          </div>
        </div>

        <SettingsMore
          title={intl.formatMessage(messages.musicbrainz)}
          description={[
            values.musicbrainzUrl.trim() ||
              intl.formatMessage(messages.musicbrainzPublic),
            values.contactEmail.trim(),
          ]
            .filter(Boolean)
            .join(' · ')}
          invalid={!!(errors.musicbrainzUrl || errors.contactEmail)}
        >
          <div className="form-row">
            <label htmlFor="musicbrainzUrl" className="text-label">
              {intl.formatMessage(messages.musicbrainzUrl)}
              <span className="label-tip">
                {intl.formatMessage(messages.musicbrainzUrlTip)}
              </span>
            </label>
            <div className="form-input-area">
              <div className="form-input-field">
                <Field
                  id="musicbrainzUrl"
                  name="musicbrainzUrl"
                  type="text"
                  inputMode="url"
                  placeholder="https://musicbrainz.org"
                />
              </div>
              {errors.musicbrainzUrl && touched.musicbrainzUrl && (
                <div className="error">{errors.musicbrainzUrl}</div>
              )}
            </div>
          </div>
          <div className="form-row">
            <label htmlFor="contactEmail" className="text-label">
              {intl.formatMessage(messages.contactEmail)}
              <span className="label-tip">
                {intl.formatMessage(messages.contactEmailTip)}
              </span>
            </label>
            <div className="form-input-area">
              <div className="form-input-field">
                <Field
                  id="contactEmail"
                  name="contactEmail"
                  type="email"
                  inputMode="email"
                />
              </div>
              {errors.contactEmail && touched.contactEmail && (
                <div className="error">{errors.contactEmail}</div>
              )}
            </div>
          </div>
        </SettingsMore>
        <SettingsMore
          title={intl.formatMessage(messages.theAudioDb)}
          description={intl.formatMessage(
            values.theAudioDbApiKey ||
              (hasTheAudioDbApiKey && !values.removeTheAudioDbApiKey)
              ? messages.ownKey
              : messages.freeKey
          )}
        >
          <div className="form-row">
            <label htmlFor="theAudioDbApiKey" className="text-label">
              {intl.formatMessage(messages.theAudioDbApiKey)}
              <span className="label-tip">
                {hasTheAudioDbApiKey
                  ? intl.formatMessage(messages.theAudioDbSaved)
                  : intl.formatMessage(messages.theAudioDbApiKeyTip)}
              </span>
            </label>
            <div className="form-input-area">
              <div className="form-input-field">
                <SensitiveInput
                  as="field"
                  id="theAudioDbApiKey"
                  name="theAudioDbApiKey"
                  autoComplete="off"
                  disabled={values.removeTheAudioDbApiKey}
                />
              </div>
            </div>
          </div>

          {hasTheAudioDbApiKey && (
            <div className="form-row">
              <label
                htmlFor="removeTheAudioDbApiKey"
                className="checkbox-label"
              >
                {intl.formatMessage(messages.removeKey)}
              </label>
              <div className="form-input-area">
                <Field
                  type="checkbox"
                  id="removeTheAudioDbApiKey"
                  name="removeTheAudioDbApiKey"
                />
              </div>
            </div>
          )}
        </SettingsMore>
      </SettingsGroup>
    </>
  );
};

export default MusicSources;
