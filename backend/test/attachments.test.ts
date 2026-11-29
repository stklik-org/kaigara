import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

import {
  ATTACHMENT_SAMPLES,
  AttachmentGenerator,
  ConstantShape,
  Load,
  LoadTimeline,
  RequestComposition,
  RequestSpec,
  Track,
  TimelineValidationError,
  attachmentSample,
  type PngAttachmentSample,
} from "@kaigara/shared-types";

import { compileTimeline } from "../src/engines/k6/compileTimeline.ts";
import { planScripts } from "../src/engines/k6/k6Plan.ts";
import { readSummaryTotals } from "../src/engines/k6/parseOutput.ts";
import { ATTACHMENT_SETUP_TAG } from "../src/engines/k6/scriptTemplates.ts";
import { ensureAttachmentSamples, renderAttachmentSample } from "../src/payloads/attachmentSamples.ts";

const TARGET = { baseUrl: "http://127.0.0.1:8081/", timeoutSeconds: 30, headers: {} };

function uploadTimeline(files: string[], operation: RequestSpec["operation"] = "update"): LoadTimeline {
  const spec = new RequestSpec({ id: "up", operation, target: "submodel", weight: 1, generator: new AttachmentGenerator({ files }) });
  return new LoadTimeline({
    totalDurationSeconds: 60,
    tracks: [
      new Track({
        id: "files",
        label: "files",
        loads: [new Load({ id: "l", startSeconds: 0, durationSeconds: 10, shape: new ConstantShape({ ratePerSec: 2 }), requests: new RequestComposition([spec]) })],
      }),
    ],
  });
}

test("every attachment sample renders to exactly its size, deterministically", () => {
  for (const sample of ATTACHMENT_SAMPLES) {
    const bytes = renderAttachmentSample(sample);
    assert.equal(bytes.length, sample.bytes, sample.id);
    const magic = sample.format === "png" ? "\x89PNG\r\n\x1a\n" : "%PDF-1.7";
    assert.equal(bytes.subarray(0, magic.length).toString("latin1"), magic, sample.id);
  }
  const sample = ATTACHMENT_SAMPLES[0];
  assert.ok(renderAttachmentSample(sample).equals(renderAttachmentSample(sample)), "same id, same bytes");
});

test("a PNG sample is a valid image of its stated dimensions and dpi", () => {
  const sample = attachmentSample("png-64kb-160x136-72dpi") as PngAttachmentSample;
  const png = renderAttachmentSample(sample);
  let at = 8;
  const idat: Buffer[] = [];
  let dpi = 0;
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") assert.deepEqual([data.readUInt32BE(0), data.readUInt32BE(4)], [sample.width, sample.height]);
    if (type === "pHYs") dpi = Math.round(data.readUInt32BE(0) * 0.0254);
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  assert.equal(dpi, sample.dpi);
  // inflateSync checks the zlib stream's Adler-32 too.
  assert.equal(inflateSync(Buffer.concat(idat)).length, (sample.width * 3 + 1) * sample.height);
});

test("a PDF sample's cross-reference table points at its objects", () => {
  const pdf = renderAttachmentSample(attachmentSample("pdf-0_5mb")!).toString("latin1");
  const xrefAt = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
  assert.equal(pdf.slice(xrefAt, xrefAt + 5), "xref\n");
  const offsets = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
  assert.ok(offsets.length > 4);
  offsets.forEach((offset, index) => assert.ok(pdf.startsWith(`${index + 1} 0 obj\n`, offset), `object ${index + 1}`));
});

test("ensureAttachmentSamples writes only what is asked for, and rejects unknown ids", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kaigara-attachments-"));
  try {
    const paths = await ensureAttachmentSamples(["png-64kb-160x136-72dpi"], dir);
    assert.deepEqual(await readdir(dir), ["png-64kb-160x136-72dpi.png"]);
    assert.equal((await stat(paths.get("png-64kb-160x136-72dpi")!)).size, 65536);
    await assert.rejects(ensureAttachmentSamples(["nope"], dir), /Unknown attachment sample/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an upload compiles to PutFileByPath with the selected files, setup tagged apart", async () => {
  const ensured: string[][] = [];
  const result = await compileTimeline(uploadTimeline(["png-64kb-160x136-72dpi", "pdf-20mb"]), {
    target: TARGET,
    harvest: async (entity) => (entity === "submodel" ? ["urn:sm:1", "urn:sm:2"] : []),
    nonce: "n0nce",
    ensureAttachments: async (ids) => ensured.push(ids),
  });

  const [script] = planScripts(result.plan);
  assert.equal(script.method, "PUT");
  assert.equal(script.pathTemplate, "/submodels/{id}/submodel-elements/{idShortPath}/attachment");
  assert.deepEqual(script.expectStatus, [204, 200]);
  assert.equal(script.identifiers.use, "cycle");
  assert.deepEqual(ensured, [["png-64kb-160x136-72dpi", "pdf-20mb"]]);

  const file = result.files.find((candidate) => candidate.name === script.file)!.content;
  assert.match(file, /import \{ open, SeekMode \} from "k6\/experimental\/fs";/);
  assert.match(file, /fileName: "png-64kb-160x136-72dpi.png", contentType: "image\/png", bytes: 65536/);
  assert.match(file, /fileName: "pdf-20mb.pdf", contentType: "application\/pdf", bytes: 20971520/);
  assert.match(file, /FILES\[Math.floor\(Math.random\(\) \* FILES.length\)\]/);
  assert.match(file, /const ELEMENT_ID_PREFIX = "Kaigara_n0nce_s01_";/);
  assert.match(file, new RegExp(`kaigara_setup: "${ATTACHMENT_SETUP_TAG}"`));
  // A multipart body: no JSON content type on the measured request.
  assert.doesNotMatch(file, /const HEADERS = Object.assign\(\{ accept: "application\/json", "content-type"/);
  assert.match(file, /export async function run\(\)/);

  const main = result.files.find((candidate) => candidate.name === "main.js")!.content;
  assert.match(main, new RegExp(`"http_reqs\\{kaigara_setup:${ATTACHMENT_SETUP_TAG}\\}": \\["count>=0"\\]`));
});

test("an attachment generator anywhere but an update of a submodel does not compile", async () => {
  await assert.rejects(
    compileTimeline(uploadTimeline(["pdf-1mb"], "create"), { target: TARGET, harvest: async () => [], ensureAttachments: async () => {} }),
    TimelineValidationError,
  );
  await assert.rejects(
    compileTimeline(uploadTimeline(["pdf-3mb"]), { target: TARGET, harvest: async () => [], ensureAttachments: async () => {} }),
    TimelineValidationError,
  );
});

test("the summary totals leave the uploads' setup requests out", () => {
  const totals = readSummaryTotals({
    metrics: {
      http_reqs: { values: { count: 42 } },
      http_req_failed: { values: { passes: 3, fails: 39 } },
      [`http_reqs{kaigara_setup:${ATTACHMENT_SETUP_TAG}}`]: { values: { count: 21 } },
      [`http_req_failed{kaigara_setup:${ATTACHMENT_SETUP_TAG}}`]: { values: { passes: 1, fails: 20 } },
    },
  });
  assert.equal(totals?.requests, 21);
  assert.equal(totals?.failed, 2);
});
