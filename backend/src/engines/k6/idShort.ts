/**
 * `idShortFor(id)` as k6 script source — the runtime twin of `idShortFor` in
 * `@kaigara/shared-types` (`packages/shared-types/src/idShort.ts`), which documents the rule. Every
 * generated shell and submodel body sets `idShort: idShortFor(id)`, so idShort and id are the same
 * value whenever the id allows it. `test/idShort.test.ts` checks the two implementations agree.
 */
import { ID_SHORT_MAX_LENGTH, ID_SHORT_PATTERN } from "@kaigara/shared-types";

export const ID_SHORT_FOR = String.raw`// idShort = the id itself, whenever the id is a legal IDTA-01001 idShort (letters, digits, "_" and
// "-", starting with a letter, at most ${ID_SHORT_MAX_LENGTH} characters); otherwise its closest legal form.
const ID_SHORT_PATTERN = ${ID_SHORT_PATTERN.toString()};
function idShortFor(id) {
  if (id.length <= ${ID_SHORT_MAX_LENGTH} && ID_SHORT_PATTERN.test(id)) return id;
  let safe = id.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/-+$/, "");
  if (!/^[a-zA-Z]/.test(safe) || safe.length > ${ID_SHORT_MAX_LENGTH}) safe = "id_" + safe.slice(-${ID_SHORT_MAX_LENGTH - 3});
  if (safe.length < 2) safe = "id_" + safe;
  return safe;
}`;
