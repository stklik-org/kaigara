/**
 * Writes every attachment sample (`ATTACHMENT_SAMPLES`) into `backend/payloads/attachments/`, or
 * `KAIGARA_ATTACHMENTS_DIR`. Optional — a run generates the files it needs on its own — but handy
 * for opening them, or for warming a fresh checkout or container before the first run.
 *
 *   npm run payloads:generate -w backend
 */

import { ATTACHMENT_SAMPLES, attachmentSample } from "@kaigara/shared-types";
import { attachmentsDir, ensureAttachmentSamples } from "./attachmentSamples.ts";

const started = Date.now();
const paths = await ensureAttachmentSamples(ATTACHMENT_SAMPLES.map((sample) => sample.id));
for (const [id, path] of paths) {
  const sample = attachmentSample(id)!;
  console.log(`${String(sample.bytes).padStart(9)} B  ${path.slice(attachmentsDir().length + 1).padEnd(38)}  ${sample.label}`);
}
console.log(`${paths.size} attachment samples ready in ${attachmentsDir()} (${Date.now() - started} ms)`);
