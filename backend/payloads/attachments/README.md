# Attachment samples

The files an **Upload attachment** request sends (Compose → catalogue → *Upload attachment* →
File → **Upload payload**, a multi-select; each request uploads one of the selected files at
random). They are listed in `ATTACHMENT_SAMPLES` (`packages/shared-types/src/attachmentSamples.ts`)
and **generated, not committed** — git ignores the `.png`/`.pdf` files here.

```bash
npm run payloads:generate -w backend   # write all of them now
```

A run writes the ones it needs on its own, so this is optional. Generation is deterministic (a
seeded PRNG per file id), so every machine produces the same bytes. Every file is exactly the size
in its name (binary units: 1 MB = 1 048 576 B) and is a valid file whose content is noise, so it
does not compress.

| id | size | content |
|---|---|---|
| `png-64kb-160x136-72dpi` | 64 KB | PNG 160×136 px, 72 dpi |
| `png-512kb-512x340-96dpi` | 512 KB | PNG 512×340 px, 96 dpi |
| `png-1mb-640x545-150dpi` | 1 MB | PNG 640×545 px, 150 dpi |
| `png-2mb-1024x682-200dpi` | 2 MB | PNG 1024×682 px, 200 dpi |
| `png-5mb-1600x1091-300dpi` | 5 MB | PNG 1600×1091 px, 300 dpi |
| `png-10mb-2480x1409-600dpi` | 10 MB | PNG 2480×1409 px, 600 dpi |
| `pdf-0_5mb` | 0.5 MB | PDF, 1 A4 page |
| `pdf-1mb` | 1 MB | PDF, 2 pages |
| `pdf-2mb` | 2 MB | PDF, 4 pages |
| `pdf-5mb` | 5 MB | PDF, 10 pages |
| `pdf-10mb` | 10 MB | PDF, 20 pages |
| `pdf-20mb` | 20 MB | PDF, 40 pages |

`KAIGARA_ATTACHMENTS_DIR` moves the folder (the Docker image uses `/app/attachments`).
