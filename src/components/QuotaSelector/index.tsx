import defineMessages from '@app/utils/defineMessages';
import React, { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.QuotaSelector', {
  movieRequests:
    '{quotaLimit} <quotaUnits>{movies} per {quotaDays} {days}</quotaUnits>',
  tvRequests:
    '{quotaLimit} <quotaUnits>{seasons} per {quotaDays} {days}</quotaUnits>',
  musicRequests:
    '{quotaLimit} <quotaUnits>{albums} per {quotaDays} {days}</quotaUnits>',
  songRequests:
    '{quotaLimit} <quotaUnits>{songs} per {quotaDays} {days}</quotaUnits>',
  movies: '{count, plural, one {movie} other {movies}}',
  seasons: '{count, plural, one {season} other {seasons}}',
  albums: '{count, plural, one {album} other {albums}}',
  songs: '{count, plural, one {song} other {songs}}',
  days: '{count, plural, one {day} other {days}}',
  unlimited: 'Unlimited',
  perDays: 'Days',
});

interface QuotaSelectorProps {
  /** Music counts albums, as series count seasons; songs count songs. */
  mediaType: 'movie' | 'tv' | 'music' | 'song';
  defaultDays?: number;
  defaultLimit?: number;
  dayOverride?: number;
  limitOverride?: number;
  dayFieldName: string;
  limitFieldName: string;
  isDisabled?: boolean;
  /** Accessible name, where the text beside it is short. */
  label?: string;
  onChange: (fieldName: string, value: number) => void;
}

const QuotaSelector = ({
  mediaType,
  dayFieldName,
  limitFieldName,
  defaultDays = 7,
  defaultLimit = 0,
  dayOverride,
  limitOverride,
  isDisabled = false,
  label,
  onChange,
}: QuotaSelectorProps) => {
  const initialDays = defaultDays ?? 7;
  const initialLimit = defaultLimit ?? 0;
  const [quotaDays, setQuotaDays] = useState(initialDays);
  const [quotaLimit, setQuotaLimit] = useState(initialLimit);
  const shownLimit = limitOverride ?? quotaLimit;
  const shownDays = dayOverride ?? quotaDays;
  const intl = useIntl();

  useEffect(() => {
    onChange(dayFieldName, quotaDays);
  }, [dayFieldName, onChange, quotaDays]);

  useEffect(() => {
    onChange(limitFieldName, quotaLimit);
  }, [limitFieldName, onChange, quotaLimit]);

  return (
    <div className={`sm:text-right ${isDisabled ? 'opacity-50' : ''}`}>
      {intl.formatMessage(
        mediaType === 'movie'
          ? messages.movieRequests
          : mediaType === 'music'
            ? messages.musicRequests
            : mediaType === 'song'
              ? messages.songRequests
              : messages.tvRequests,
        {
          quotaLimit: (
            <select
              id={limitFieldName}
              aria-label={label}
              className="short inline"
              value={shownLimit}
              onChange={(e) => setQuotaLimit(Number(e.target.value))}
              disabled={isDisabled}
            >
              <option value="0">
                {intl.formatMessage(messages.unlimited)}
              </option>
              {[...Array(100)].map((_item, i) => (
                <option value={i + 1} key={`${mediaType}-limit-${i + 1}`}>
                  {i + 1}
                </option>
              ))}
            </select>
          ),
          quotaDays: (
            <select
              id={dayFieldName}
              aria-label={intl.formatMessage(messages.perDays)}
              className="short inline"
              value={shownDays}
              onChange={(e) => setQuotaDays(Number(e.target.value))}
              disabled={isDisabled}
            >
              <option value="0">
                {intl.formatMessage(messages.unlimited)}
              </option>
              {[...Array(100)].map((_item, i) => (
                <option value={i + 1} key={`${mediaType}-days-${i + 1}`}>
                  {i + 1}
                </option>
              ))}
            </select>
          ),
          movies: intl.formatMessage(messages.movies, { count: shownLimit }),
          seasons: intl.formatMessage(messages.seasons, { count: shownLimit }),
          albums: intl.formatMessage(messages.albums, { count: shownLimit }),
          songs: intl.formatMessage(messages.songs, { count: shownLimit }),
          days: intl.formatMessage(messages.days, { count: shownDays }),
          quotaUnits: function quotaUnits(msg) {
            return <span className={shownLimit ? '' : 'hidden'}>{msg}</span>;
          },
        }
      )}
    </div>
  );
};

export default React.memo(QuotaSelector);
