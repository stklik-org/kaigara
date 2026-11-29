/** The key `serverNames` is looked up by: the archive records the base URL as it was run, which
 *  may differ from the saved connection's only by a trailing slash. */
export function serverKey(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}
