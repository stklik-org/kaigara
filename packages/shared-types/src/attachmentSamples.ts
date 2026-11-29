/**
 * The sample files an "Upload attachment" request can send — the catalogue's "Upload payload"
 * strategy offers exactly these as a multi-select, and the k6 engine uploads one of the selected
 * files, drawn at random per request, as the multipart body of IDTA-01002's
 * `PUT /submodels/{id}/submodel-elements/{idShortPath}/attachment`.
 *
 * The files themselves live in `backend/payloads/attachments/` and are **generated, not authored**
 * (`backend/src/payloads/attachmentSamples.ts`): a seeded PRNG fills them, so the same id is the
 * same bytes on every machine and two benchmark runs upload identical payloads. Each file is
 * exactly `bytes` long; noise pixels / image streams keep them incompressible, so a server (or a
 * proxy) that compresses on the fly cannot make a "10 MB" upload cheaper than it says.
 *
 * Sizes are binary: 1 MB here is 1 048 576 bytes, 64 KB is 65 536.
 *
 * Adding a sample is adding a row: the generator, the catalogue's options and the validator all
 * read this list. Never reuse an id for different bytes — a saved scenario names files by id.
 */

const KB = 1024;
const MB = 1024 * KB;

interface AttachmentSampleBase {
  /** Stable identifier a scenario names the file by — also its file name, without extension. */
  id: string;
  /** Exact file size in bytes. */
  bytes: number;
  /** One line for the multi-select. */
  label: string;
}

export interface PngAttachmentSample extends AttachmentSampleBase {
  format: "png";
  width: number;
  height: number;
  /** Written into the PNG's `pHYs` chunk — metadata only, as with a real scan or export. */
  dpi: number;
}

export interface PdfAttachmentSample extends AttachmentSampleBase {
  format: "pdf";
  /** One full-page image per page; the image data is what makes up the size. */
  pages: number;
}

export type AttachmentSample = PngAttachmentSample | PdfAttachmentSample;

export const ATTACHMENT_CONTENT_TYPE: Record<AttachmentSample["format"], string> = {
  png: "image/png",
  pdf: "application/pdf",
};

/** The width × height × dpi combinations are chosen so the raw (noise) pixel data lands just under
 *  the target size; the generator pads the rest with a `tEXt` comment chunk to hit `bytes` exactly. */
function png(sizeLabel: string, bytes: number, width: number, height: number, dpi: number): PngAttachmentSample {
  return {
    id: `png-${sizeLabel.toLowerCase()}-${width}x${height}-${dpi}dpi`,
    format: "png",
    bytes,
    width,
    height,
    dpi,
    label: `PNG · ${sizeLabel} · ${width}×${height} px @ ${dpi} dpi`,
  };
}

function pdf(sizeLabel: string, bytes: number, pages: number): PdfAttachmentSample {
  return {
    id: `pdf-${sizeLabel.toLowerCase().replace(".", "_")}`,
    format: "pdf",
    bytes,
    pages,
    label: `PDF · ${sizeLabel} · ${pages} page${pages === 1 ? "" : "s"}`,
  };
}

export const ATTACHMENT_SAMPLES: readonly AttachmentSample[] = [
  // Raw RGB is 3 bytes per pixel plus one filter byte per row, so width × height × 3 sits just
  // below each target: a thumbnail, a web image, a screenshot, a photo, a scan, a print scan.
  png("64KB", 64 * KB, 160, 136, 72),
  png("512KB", 512 * KB, 512, 340, 96),
  png("1MB", 1 * MB, 640, 545, 150),
  png("2MB", 2 * MB, 1024, 682, 200),
  png("5MB", 5 * MB, 1600, 1091, 300),
  png("10MB", 10 * MB, 2480, 1409, 600),
  pdf("0.5MB", MB / 2, 1),
  pdf("1MB", 1 * MB, 2),
  pdf("2MB", 2 * MB, 4),
  pdf("5MB", 5 * MB, 10),
  pdf("10MB", 10 * MB, 20),
  pdf("20MB", 20 * MB, 40),
];

export function attachmentSample(id: string): AttachmentSample | undefined {
  return ATTACHMENT_SAMPLES.find((sample) => sample.id === id);
}

export function isAttachmentSampleId(id: string): boolean {
  return attachmentSample(id) !== undefined;
}

/** The file name a sample is stored and uploaded under, e.g. `pdf-2mb.pdf`. */
export function attachmentFileName(sample: AttachmentSample): string {
  return `${sample.id}.${sample.format}`;
}
