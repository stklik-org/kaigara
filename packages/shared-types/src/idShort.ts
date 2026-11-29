/**
 * IDTA-01001's idShort rule, and how Kaigara derives a generated entity's idShort from its id.
 *
 * Every shell and submodel the engine generates uses its own **id as its idShort** — the two are
 * the same value whenever the id is a legal idShort, which the catalogue's default identifier
 * formats (`AAS-<Num>`, `SM-<Num>`) are. An id that is not (an IRI or URN with `:` or `/`, say)
 * cannot be its own idShort, so it gets {@link idShortFor}'s closest legal form instead; the
 * compiler and the parameter dialog both say so rather than letting the difference go unnoticed.
 *
 * The k6 scripts carry the same function as source text (`backend/src/engines/k6/idShort.ts`),
 * which a backend test cross-checks against this one.
 */

/** Letters, digits, `_` and `-`; starting with a letter, not ending with `-`, at least two long. */
export const ID_SHORT_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*[a-zA-Z0-9_]$/;
export const ID_SHORT_MAX_LENGTH = 128;

export function isValidIdShort(value: string): boolean {
  return value.length <= ID_SHORT_MAX_LENGTH && ID_SHORT_PATTERN.test(value);
}

/** The id itself when it is a legal idShort; otherwise every illegal character becomes `_`, a
 *  trailing `-` is dropped, and an `id_` prefix supplies the leading letter (keeping the id's *end*,
 *  where a counter or nonce makes it unique, when it is too long). */
export function idShortFor(id: string): string {
  if (isValidIdShort(id)) return id;
  let safe = id.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/-+$/, "");
  if (!/^[a-zA-Z]/.test(safe) || safe.length > ID_SHORT_MAX_LENGTH) safe = "id_" + safe.slice(-(ID_SHORT_MAX_LENGTH - 3));
  if (safe.length < 2) safe = "id_" + safe;
  return safe;
}
