import { Notification } from '.';
import type { NotificationPayload } from './agents/agent';

/** The decline reason for a MEDIA_DECLINED notification, if one was given. */
export const declineReasonOf = (
  type: Notification,
  payload: NotificationPayload
): string | undefined => {
  if (type !== Notification.MEDIA_DECLINED) {
    return undefined;
  }
  return payload.request?.declineReason?.trim() || undefined;
};

/**
 * Backslash-escapes all ASCII punctuation, so CommonMark (Gotify, ntfy) and
 * Discord show it literally: no formatting, links or mentions.
 */
export const escapeMarkdown = (text: string): string =>
  text.replace(/[!-/:-@[-`{-~]/g, '\\$&');

/**
 * Escapes text for Slack's mrkdwn, so it can't link or mention ("<url|text>",
 * "<!channel>").
 */
export const escapeSlack = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Escapes text and, when the result is over a service's length limit, cuts it
 * to fit, ending in "…". Cut between characters, never inside an escape.
 */
export const fitText = (
  text: string,
  limit: number,
  escape: (text: string) => string = (t) => t
): string => {
  const whole = escape(text);
  if (whole.length <= limit) {
    return whole;
  }
  let kept = '';
  for (const character of text) {
    const next = escape(character);
    if (kept.length + next.length > limit - 1) {
      break;
    }
    kept += next;
  }
  return `${kept.trimEnd()}…`;
};

/** Escapes text for HTML. */
export const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (ch) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[ch] as string
  );
