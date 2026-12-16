export enum UserType {
  PLEX = 1,
  LOCAL = 2,
  JELLYFIN = 3,
  EMBY = 4,
  SILO = 5,
}

/**
 * Stands in for a user's notification service tokens in API responses; sent
 * back unchanged, it keeps the stored token.
 */
export const maskedToken = '****************';
