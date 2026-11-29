/**
 * Generates the sample files an "Upload attachment" request sends (`ATTACHMENT_SAMPLES` in
 * shared-types): PNGs and PDFs of exact, known sizes.
 *
 * Generated rather than committed: 12 files and ~60 MB of noise do not belong in git, and a seeded
 * PRNG makes every machine produce the same bytes for the same id, so two runs — or two people —
 * upload identical payloads. `ensureAttachmentSamples()` writes whatever is missing; the compiler
 * calls it for the files a timeline actually selects, and `npm run payloads:generate -w backend`
 * writes all of them up front.
 *
 * Both formats are real, valid files (a PNG viewer and a PDF reader open them), not a correct
 * header in front of garbage — a server that inspects or thumbnails uploads does its real work.
 * Their content is noise on purpose: it does not compress, so neither the server nor anything in
 * between can make a "10 MB" upload cheaper than it says.
 *
 *  - **PNG** — 8-bit RGB noise of the sample's width × height, its dpi in a `pHYs` chunk, the
 *    image data in *stored* (uncompressed) deflate blocks so the size is computable, and a `tEXt`
 *    comment that pads the file to exactly `bytes`.
 *  - **PDF** — one A4 page per `pages`, each a caption and a full-width noise image (raw RGB, no
 *    filter), plus one unreferenced stream that pads the file to exactly `bytes`. Valid
 *    cross-reference table, so readers do not need to repair it.
 */

import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

import {
  ATTACHMENT_SAMPLES,
  attachmentFileName,
  attachmentSample,
  type AttachmentSample,
  type PdfAttachmentSample,
  type PngAttachmentSample,
} from "@kaigara/shared-types";

/** `backend/payloads/attachments/`, unless `KAIGARA_ATTACHMENTS_DIR` says otherwise. */
export const DEFAULT_ATTACHMENTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../payloads/attachments");

export function attachmentsDir(): string {
  return process.env.KAIGARA_ATTACHMENTS_DIR ? resolve(process.env.KAIGARA_ATTACHMENTS_DIR) : DEFAULT_ATTACHMENTS_DIR;
}

export function attachmentSamplePath(sample: AttachmentSample, dir = attachmentsDir()): string {
  return join(dir, attachmentFileName(sample));
}

// ---------------------------------------------------------------------------------------------
// Deterministic noise
// ---------------------------------------------------------------------------------------------

/** FNV-1a — turns a sample id into the PRNG seed, so each file has its own noise. */
function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A buffer of `length` pseudo-random bytes from xorshift32 — fast, and plenty for noise. */
function noise(length: number, seed: number): Buffer {
  const buffer = Buffer.allocUnsafe(length);
  let state = seed || 0x9e3779b9;
  const words = Math.floor(length / 4);
  for (let i = 0; i < words; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer.writeUInt32LE(state >>> 0, i * 4);
  }
  for (let i = words * 4; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer[i] = state & 0xff;
  }
  return buffer;
}

// ---------------------------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Largest payload of one stored deflate block. */
const STORED_BLOCK = 65535;

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(data, crc32(head.subarray(4))) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

function adler32(data: Buffer): number {
  let a = 1;
  let b = 0;
  // 5552 is the largest run before b can overflow 2^32 (zlib's NMAX).
  for (let start = 0; start < data.length; start += 5552) {
    const end = Math.min(start + 5552, data.length);
    for (let i = start; i < end; i++) {
      a += data[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** A zlib stream of stored (uncompressed) deflate blocks: size = data + 6 + 5 per block. */
function zlibStored(data: Buffer): Buffer {
  const blocks = Math.max(1, Math.ceil(data.length / STORED_BLOCK));
  const out = Buffer.alloc(2 + data.length + 5 * blocks + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  for (let k = 0; k < blocks; k++) {
    const slice = data.subarray(k * STORED_BLOCK, Math.min((k + 1) * STORED_BLOCK, data.length));
    out[at] = k === blocks - 1 ? 1 : 0;
    out.writeUInt16LE(slice.length, at + 1);
    out.writeUInt16LE(~slice.length & 0xffff, at + 3);
    slice.copy(out, at + 5);
    at += 5 + slice.length;
  }
  out.writeUInt32BE(adler32(data), at);
  return out;
}

function renderPng(sample: PngAttachmentSample): Buffer {
  const { width, height, dpi } = sample;
  const rowBytes = width * 3;
  const raw = noise((rowBytes + 1) * height, seedOf(sample.id));
  // Every scanline starts with its filter type; 0 = None, the raw noise as it is.
  for (let row = 0; row < height; row++) raw[row * (rowBytes + 1)] = 0;

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, truecolour, deflate, adaptive filtering, no interlace
  const phys = Buffer.alloc(9);
  const pixelsPerMetre = Math.round(dpi / 0.0254);
  phys.writeUInt32BE(pixelsPerMetre, 0);
  phys.writeUInt32BE(pixelsPerMetre, 4);
  phys[8] = 1; // unit: metre

  const head = Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", ihdr), pngChunk("pHYs", phys)]);
  const tail = Buffer.concat([pngChunk("IDAT", zlibStored(raw)), pngChunk("IEND", Buffer.alloc(0))]);

  // A tEXt chunk is 12 bytes of framing + "Comment\0" + the text — pad with exactly what is left.
  const keyword = Buffer.from("Comment\0", "latin1");
  const textBytes = sample.bytes - head.length - tail.length - 12 - keyword.length;
  if (textBytes < 0) {
    throw new Error(`${sample.id}: ${width}×${height} px does not fit in ${sample.bytes} bytes; lower the height`);
  }
  const text = Buffer.from(fill(`Kaigara attachment sample ${sample.id}, ${width}x${height} px @ ${dpi} dpi. `, textBytes), "latin1");
  return Buffer.concat([head, pngChunk("tEXt", Buffer.concat([keyword, text])), tail]);
}

/** `pattern` repeated and cut to exactly `length` characters. */
function fill(pattern: string, length: number): string {
  return pattern.repeat(Math.ceil(length / pattern.length) + 1).slice(0, length);
}

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------

const PDF_IMAGE_WIDTH = 600;
const A4 = { width: 595, height: 842 };
/** Share of the file the page images take up; the padding stream fills the rest exactly. */
const PDF_IMAGE_SHARE = 0.97;

function renderPdf(sample: PdfAttachmentSample): Buffer {
  const { pages } = sample;
  const rowBytes = PDF_IMAGE_WIDTH * 3;
  const rows = Math.max(1, Math.floor((sample.bytes * PDF_IMAGE_SHARE) / pages / rowBytes));
  const seed = seedOf(sample.id);

  const build = (paddingBytes: number): Buffer => {
    const parts: Buffer[] = [];
    const offsets: number[] = [];
    let size = 0;
    const push = (part: Buffer | string) => {
      const buffer = typeof part === "string" ? Buffer.from(part, "latin1") : part;
      parts.push(buffer);
      size += buffer.length;
    };
    const object = (number: number, dictionary: string, stream?: Buffer) => {
      offsets[number] = size;
      if (stream) {
        push(`${number} 0 obj\n${dictionary}\nstream\n`);
        push(stream);
        push("\nendstream\nendobj\n");
      } else {
        push(`${number} 0 obj\n${dictionary}\nendobj\n`);
      }
    };

    // Objects: 1 catalog, 2 pages, 3 font, 4 info, then per page (page, contents, image), then padding.
    const pageObject = (k: number) => 5 + k * 3;
    push("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, k) => `${pageObject(k)} 0 R`).join(" ")}] >>`);
    object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    object(4, `<< /Title (Kaigara attachment sample ${sample.id}) /Producer (Kaigara) >>`);

    const drawWidth = A4.width - 100;
    const drawHeight = Math.min(A4.height - 140, Math.round((drawWidth * rows) / PDF_IMAGE_WIDTH));
    for (let k = 0; k < pages; k++) {
      const page = pageObject(k);
      const caption = `Kaigara attachment sample ${sample.id} - page ${k + 1} of ${pages}`;
      const content = Buffer.from(
        `q ${drawWidth} 0 0 ${drawHeight} 50 ${A4.height - 90 - drawHeight} cm /Im1 Do Q\n` +
          `BT /F1 14 Tf 50 ${A4.height - 60} Td (${caption}) Tj ET\n`,
        "latin1",
      );
      object(
        page,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] ` +
          `/Resources << /Font << /F1 3 0 R >> /XObject << /Im1 ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`,
      );
      object(page + 1, `<< /Length ${content.length} >>`, content);
      object(
        page + 2,
        `<< /Type /XObject /Subtype /Image /Width ${PDF_IMAGE_WIDTH} /Height ${rows} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Length ${rowBytes * rows} >>`,
        noise(rowBytes * rows, (seed + k * 0x9e3779b1) >>> 0),
      );
    }
    const padding = pageObject(pages);
    object(padding, `<< /Length ${paddingBytes} >>`, noise(paddingBytes, (seed ^ 0xa5a5a5a5) >>> 0));

    const xrefAt = size;
    const entries = ["0000000000 65535 f \n", ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)];
    push(`xref\n0 ${offsets.length}\n${entries.join("")}`);
    push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
    return Buffer.concat(parts);
  };

  // The size grows one byte per padding byte, except where a length's digit count changes; a few
  // corrections settle it, and a step that jumps a digit boundary is retried one byte smaller.
  let padding = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    const size = build(padding).length;
    if (size === sample.bytes) return build(padding);
    padding = Math.max(0, padding + sample.bytes - size - (attempt >= 4 ? 1 : 0));
  }
  throw new Error(`${sample.id}: could not pad the PDF to exactly ${sample.bytes} bytes`);
}

// ---------------------------------------------------------------------------------------------
// Files on disk
// ---------------------------------------------------------------------------------------------

export function renderAttachmentSample(sample: AttachmentSample): Buffer {
  const bytes = sample.format === "png" ? renderPng(sample) : renderPdf(sample);
  if (bytes.length !== sample.bytes) throw new Error(`${sample.id}: rendered ${bytes.length} bytes, expected ${sample.bytes}`);
  return bytes;
}

/**
 * Makes sure the named samples (all of them when `ids` is omitted) exist in `dir` at their exact
 * size, writing whichever are missing or the wrong size. Returns each sample's absolute path, keyed
 * by id. Unknown ids throw — the validator has already rejected them in any timeline that got here.
 */
export async function ensureAttachmentSamples(
  ids: readonly string[] = ATTACHMENT_SAMPLES.map((sample) => sample.id),
  dir = attachmentsDir(),
): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  await mkdir(dir, { recursive: true });
  for (const id of new Set(ids)) {
    const sample = attachmentSample(id);
    if (!sample) throw new Error(`Unknown attachment sample ${JSON.stringify(id)}`);
    const path = attachmentSamplePath(sample, dir);
    const existing = await stat(path).catch(() => undefined);
    if (existing?.size !== sample.bytes) await writeFile(path, renderAttachmentSample(sample));
    paths.set(id, path);
  }
  return paths;
}
