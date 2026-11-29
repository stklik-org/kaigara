# Kaigara screencasts — recording script

The script behind the screencasts on the showcase page (`docs/screencasts/index.html`): 25 short
feature clips grouped by Kaigara's five screens, plus a two-minute walkthrough. Every clip is a
Playwright spec in `recorder/clips/`, so any of them can be re-recorded after a UI change.

> **Lifecycle showcase** (`backend/scenarios/lifecycle-showcase.json`) — the scenario most clips use.
> Four minutes, self-cleaning, modelled on *Minimal lifecycle*:
> - **Create**: one *Individual* load creates 20 shells and 20 submodels together.
> - **Read**: a *Ramp* (0:10–0:40, up to 40 req/s), then *Constant* 40 req/s until 3:00.
> - **Update**: a *Sine* wave of PUT Replace Submodel and Replace AAS (0:50–2:20), plus a 6 s *Burst* of PUTs at 2:40.
> - **Delete**: one *Individual* load at 3:30 deletes all 20 + 20.
>
> It runs four minutes rather than one because the timeline's maximum zoom is 260 px per minute;
> a one-minute scenario would stay tiny on every canvas. Live-run clips use marked "⏩" jump cuts.

---

## 1. Recording status (2026-11-29)

**Recorded:** all 25 feature clips plus the walkthrough (1:40), at 1920×1080, against the running BaSyx
(`aas-environment` :8081, AAS registry :8082). The AI clips (B2 *Check key*, B3, C8) use Google Gemini
(`gemini-2.5-flash`). The key was supplied only through the `SC_LLM_KEY` environment variable, is blurred
on screen, and is not stored in any file. Showcase page: `docs/screencasts/index.html` (self-contained; open it
from disk). Media: `docs/screencasts/media/<ID>-<Section>-<Slug>.{mp4,gif,jpg}`, e.g.
`A1-Connect-AddAndTestConnection.gif`. The slugs live in `recorder/clips.mjs`.

**Notes on individual clips:**
- **Resolution:** recorded at a 2200×1238 CSS viewport and scaled down to 1920×1080. At ≤ 1920 px the
  Run header overflows, so *Run* and *Stop* end up off-screen. That is a real layout issue in the app.
- **E3:** shows a *saturated server* (3,840 of 12,041 requests timed out at 30 s) rather than *dropped requests*:
  on the recording machine k6 never runs out of workers before BaSyx stalls. The fixture
  (`fixtures/overload.json`) hits a local BaSyx hard, and its deletes can time out; remove leftover
  `AAS-overload-*` shells afterwards.
- **E4:** compares runs from the archive; Analyze cannot be opened during a live run, because navigation is locked.
- **A3:** the "locked while running" beat is shown in D2.
- **B4:** a real `drop` event with the file is dispatched on the drop zone, since Playwright cannot drag from Finder.
- **C6:** headless Chrome cannot drive the native save dialog, so the clip uses the app's plain-download
  fallback (the same path Firefox and Safari take), and the upload's replace-confirmation is accepted automatically.
- **Walkthrough:** 1:40. Its live run shows a handful of failed requests out of ~10,000 — real BaSyx
  behaviour at the raised 60 req/s read rate.

**Re-record / rebuild:** `npx playwright test -c docs/screencasts/recorder -g <ID>` (needs the dev stack and
BaSyx running; for B2, B3 and C8 also `SC_LLM_KEY=… ` and optionally `SC_LLM_PROVIDER` / `SC_LLM_MODEL`), then `node docs/screencasts/recorder/build-page.mjs`. Clips that run the Lifecycle showcase
clean up any `AAS-life-*` / `SM-life-*` leftovers before and after.

---

## 2. Recording setup (common to all clips)

- **Fresh state per clip:** clear localStorage and load a fixed **seed**, so the connection list,
  active connection and AI config are the same in every take.
  - Seed connections:
    - `BaSyx AAS environment` → `http://localhost:8081`, active
    - `BaSyx AAS registry` → `http://localhost:8082`. It is reachable but advertises only registry profiles, a nice contrast.
    - `Unreachable demo` → `http://localhost:9`, which fails on purpose
- **Archived runs to have ready:** before recording D/E, run these to completion so the archive
  pickers aren't empty:
  1. `Lifecycle showcase`
  2. `Minimal lifecycle`
  3. A deliberately overloaded scenario (`docs/screencasts/fixtures/overload.json`, which is **not** in the
     library), so there are **dropped requests** and **errors** (404 reads) to show in D3, E3 and E4
- **Pacing:** about 600 ms between actions and slow typing (~40 ms per character). Each clip holds
  the final state for 1.5 s so the loop doesn't cut away abruptly.
- **Long runs:** the scenario's *Total scenario length* is kept ≤ 60 s for clips that show a live
  run (D2, walkthrough), or the dead time is cut in post (a marked "⏩ 30 s later" jump cut).

---

## 3. Feature clips

Format per clip: **ID · title** (target length), **Shows**, then numbered steps with the
*on-screen caption* in italics.

### A — Connect

**A1 · Add a server connection and test it** (~40 s)
Shows: adding a connection, the conformance probe, and the Active badge.
1. Start on Connect with only `Unreachable demo` in the list. *"Connect: tell Kaigara which AAS servers you might benchmark."*
2. Fill in **Add connection**: Name `Local stub AAS`, Environment `dev`, Base URL `http://localhost:8081`, timeout 10 s.
3. Click **Add connection**, then **Test**. *"Test runs a standards-only probe: GET /description, falling back to /shells."*
4. Hover over the result: latency, HTTP status, and advertised profiles (`SSP-001`, …).
5. Click **Activate**. The **Active** badge moves. *"Exactly one connection is active. Every later screen targets it."*

**A2 · Auth headers, OAuth2 and failure states** (~45 s)
Shows: header rows with automatic masking, OAuth2 client-credentials, and the three test outcomes.
1. Edit `BaSyx AAS registry` and add the header `Authorization: Bearer …`. The value is masked automatically; click the eye to show it, then hide it again. *"Secret-looking headers are masked."*
2. Add `X-Api-Key` and remove it again with the ✕.
3. Expand OAuth2 and fill in Token URL, Client ID, Client secret and Scope. *"OAuth2 client-credentials: the token is fetched and added as Authorization."* The registry needs none of it, so the edit is cancelled.
4. Test `Unreachable demo` and get a clear failure. *"Unreachable: said plainly."*
5. Test the AAS registry: reachable, but it advertises registry profiles rather than a repository.

**A3 · Switch the active server from anywhere** (~25 s)
1. On Compose, open the header **Server** drop-down and switch to `Staging BaSyx`. *"The active server is always visible and can be switched without going back."*
2. Go to Run: the same drop-down is there.
3. *(Cut to a running benchmark.)* The drop-down is locked and the nav pills are disabled, with a hover tooltip. *"While a run is live, the target can't change under it."*

### B — Load

**B1 · Open a scenario from the library** (~30 s)
1. Load screen overview. Pan across the cards. *"The scenario library: a folder of JSON files the backend serves."*
2. Hover over the broken card (seed an invalid `broken-example.json`) to show its error message. *"A file that fails to parse still shows up, saying what's wrong."*
3. Click **Lifecycle showcase**. Kaigara lands on Compose with it loaded. *"Opening any scenario lands you on Compose."*

**B2 · Add an AI provider** (~40 s)
Shows: the AI provider dialog — adding a new AI provider.
1. On Load, the AI icon reads "AI provider not configured". Click it.
2. Switch the provider segments (Hugging Face → OpenAI → Anthropic) to show that the model hint changes. Stop on **Anthropic (Claude)**.
3. Paste the key **(blurred)**. *"Your key stays in this browser and goes straight to the provider, never to the Kaigara backend."*
4. Click **Check key**: ✓, and the model picker fills with the provider's models, auto-selecting a small one.
5. Click **Save**. The icon tooltip now reads `Anthropic (Claude) · <model>`.

**B3 · Generate a scenario from a description** (~45 s)
1. Click the example chip **Baseline + spike**. The description box fills in.
2. Edit the text live: change "200" to "400" req/s. *"Plain language in…"*
3. Click **Generate**: a short spinner, then Kaigara lands on Compose with the generated tracks. *"…an editable scenario out."*
4. Hover over a load to show it really is a regular, editable load.

**B4 · Drop a scenario file** (~20 s)
1. Drop `my-benchmark.json` onto the drop zone (a real `drop` event carrying the file — Playwright
   cannot drag from Finder).
2. Kaigara lands on Compose. *"A full scenario or just a bare load timeline: both open."*

**B5 · Re-open what a previous run executed** (~25 s)
1. Click **From a previous run**. The archive picker lists past runs with date, scenario name and target.
2. Pick the `Minimal lifecycle` run. Compose opens with exactly that timeline. *"'Run it again, but with one change' starts from what actually ran."*

### C — Compose

**C1 · Tour of the Compose screen** (~45 s)
1. Start with `Lifecycle showcase` open. Slowly highlight the four areas in turn with a caption
   each: **track canvas**, **Load shape**, **Request composition**, **Request catalogue**.
2. Toggle the **expected-requests overlay** off and on. *"See the request-rate curve before anything runs."*
3. **Zoom** in and out, and resize the track-name column by dragging its seam.
4. Change **Total scenario length** from 4:00 to 4:30. The canvas extends.

**C2 · Tracks: add, rename, recolour, reorder, delete** (~40 s)
1. Click **Add track**, double-click its name and rename it to `Writers`.
2. Open the colour picker and pick a new colour.
3. **Drag the track head** to the top (drag & drop reorder). *"Drag to reorder…"* Then move it back with the ↑/↓ buttons. *"…or use the arrows."*
4. Delete a track with the bin icon.

**C3 · Loads: add, drag, resize, reshape, remove** (~55 s) — *the main drag & drop clip*
1. Add a load on the empty `Writers` track.
2. **Drag it** along the timeline. It snaps to 5 s. *"Loads snap to a 5-second grid."*
3. **Drag its edge** to stretch it. The overlay curve updates live underneath.
4. Drag it past the end. *Total scenario length* grows automatically.
5. In **Load shape**, cycle the **Shape** drop-down through Ramp → Constant → Sine → Bell → Burst → Individual, pausing on each. The explanation text and the overlay change. *"Burst and Individual occupy a fixed 6-second slot."*
6. Set rate parameters (e.g. sine: base 50, amplitude 30, period 20 s).
7. Delete the load.

**C4 · Request composition and the catalogue** (~55 s)
1. Select a load. The composition shows its weighted request mix and share bar.
2. In the **Request catalogue**, type `submodel` in the search box, then click a method filter chip (e.g. GET), then clear it.
3. Click to add **Read submodel element**. It appears in the composition.
4. Drag its **weight**. The share bar rebalances. *"Each pattern gets a share of the load's rate."*
5. Double-click the row to open the **parameter dialog**: choose an identifier strategy and fill in a payload field. Point out the "gaps" warning before the dialog is filled.
6. Hover over a disabled catalogue entry to show its *addDisabledReason* tooltip.
7. Remove a pattern from the composition.

**C5 · Visual ↔ Code: one document, two views** (~40 s)
1. Toggle the header from **Visual** to **Code**. *"Not an export: this is the document that runs."*
2. Scroll to a load and change `"rate": 50` to `120` in the JSON.
3. Make a syntax error on purpose and show the inline error, then fix it.
4. Switch back to **Visual**. The load is taller and the overlay has changed.

**C6 · Rename, download and upload** (~35 s)
1. Click the scenario name in the header and rename it to `Spike test v2`.
2. Click **Download**. The browser's download bar shows `spike-test-v2.json`.
3. Change something, then **Upload** the file you just downloaded. The change is reverted. *"Round-trip through a plain JSON file."*
4. Upload a malformed file to show the header error message.

**C7 · Exchange capture settings** (~20 s)
1. Change **Exchange capture** (full / capped / sampled modes), set the cap, and tick
   **Store all errors in full**. *"Decide up front how much of each request and response to keep."*

**C8 · Edit the timeline with AI** (~40 s)
1. Click **Edit timeline with AI**, then the example chip (or type: *"double every rate and add a
   10-second burst of 500 req/s at 2:00 on a new track"*).
2. Click **Apply**. Kaigara returns to the canvas with the change applied. *"One instruction, the whole timeline."*
3. Briefly toggle to **Code** to show the burst is a regular load in the JSON.

**C9 · Dark mode** (~10 s, optional)
1. Click the theme toggle on Compose with a busy timeline. The whole UI and the charts switch.

### D — Run

**D1 · Before you press Run: estimate and concrete plan** (~40 s)
1. Press **Run** in the Compose header. The Run screen opens, *"Not started"*. *"Run on Compose only opens this screen; nothing has started yet."*
2. Hover over the **run estimate**: the verdict badge (*Fits / Tight / Overloaded*) and the CPU/memory usage bars. *"Will this machine keep up as a load generator?"* Then load an overloaded scenario and show a red **Overloaded** verdict.
3. Click **Concrete plan**: the compiled, time-ordered request schedule. Scroll through it. *"Exactly what the engine will do, without running anything."*

**D2 · A live run** (~55 s)
1. Click **Run**. *Starting…*, then the playhead moves across the timeline.
2. Watch the bottom bar: **REQ/S**, **TOTAL**, **FAILED**, **P95 MS** and the sparkline update about
   once a second. *"Streaming live from k6."*
3. The **error log** collects failures when the scenario provokes some (e.g. a 404 read).
4. Watch the dropped-requests notice appear with the overload scenario.
5. *(Jump cut.)* The run completes and the button changes to **Run again**.

**D3 · Inspect requests and responses** (~45 s)
1. Use the finished run. The **request/response log** shows the latest 2 000 requests. Sort by duration (descending), then by status.
2. Click a load on the timeline. The log narrows to that load's complete log.
3. Point out the **Capture** column (full vs. capped at 64 KB).
4. Click a row. The **exchange dialog** shows the literal request and response, with headers, body and size. Close it.
5. Drag the resize handles of the live-execution panel and the log panel.

**D4 · Stop, re-run, and reopen an archived run** (~35 s)
1. Start a run and press **Stop** part-way through (*Stopping…*), then **Run again**.
2. Click **Open previous execution** and pick an archived run from before a backend restart. The
   bottom row fills with the whole-run sparkline, **MEAN REQ/S** and all error signatures.
   *"Results survive a backend restart."*

### E — Analyze

**E1 · Reading a run report** (~50 s)
1. Open Analyze on the run you just finished. Pan across the report.
2. Hover over the **Requests** stacked bar: scheduled → sent/dropped → succeeded/failed. Hover over an underlined term (e.g. *p95*, *dropped*) for its explanation. *"Every term explains itself."*
3. Hover over the **latency box plot** to show p25/p50/p75/p95/p99 and min/max.
4. Hover along **Throughput over time** and **Latency over time**, then look at **Latency distribution** and **Status codes**.

**E2 · The timeline is the filter** (~45 s)
1. Click the spike load. The other loads fade and every number recomputes. *"Every figure is recomputed for the selected loads."*
2. Add a second load. The box plot now shows one row per load.
3. Click a track head to select the whole track.
4. Click a row in the **By load** table, which toggles that load the same way.
5. Click **Clear selection**, then drag the divider between the charts and the timeline.

**E3 · Errors and dropped requests** (~40 s)
1. Open the overloaded `burst-overload` run.
2. Show the shaded drop band on both time charts, the *Dropped* columns in **By load** and **By operation**, and the **Dropped requests** table (first and last second, number of seconds affected). *"Scheduled but never sent: reported without a verdict."*
3. Show the **Errors** table, most frequent first.

**E4 · Compare previous runs and analyse a live one** (~35 s)
1. Click **Open previous execution** and switch between two archived runs to show the report changing.
2. Start a run, switch to Analyze mid-run and press **Refresh**. *"Analyse a run while it's still going."*

## 4. The short walkthrough (2:00)

One continuous story with jump cuts, for people who watch only one video: *"A full AAS lifecycle
under load: create, read, update and delete."* It loads the **Lifecycle showcase** from the library, so it
needs no API key.

| Time | Screen | Action | Caption |
|------|--------|--------|---------|
| 0:00–0:04 | Title card | "Kaigara: benchmarking AAS servers" | — |
| 0:04–0:18 | **Connect** | `BaSyx AAS environment` is in the list. Click **Test**: green, latency, and its repository profiles. It's already **Active**. | *Point Kaigara at your AAS server and check it speaks the standard.* |
| 0:18–0:28 | **Load** | Hover over the library and click **Lifecycle showcase**. | *Start from a scenario in the library…* |
| 0:28–0:58 | **Compose** | Four tracks: Create, Read, Update, Delete. Click the Update load: its *Sine* shape and its mix of PUT Replace Submodel and Replace AAS. **Drag** the Update wave a little later, **stretch** the steady read, and raise its rate from 40 to 60. The overlay updates throughout. | *…and shape it by hand: drag, stretch, retune.* |
| 0:58–1:04 | Compose | Quick flash of **Code** view and back. | *One JSON document, two views.* |
| 1:04–1:34 | **Run** | Hover over the estimate (**Fits**), press **Run**: the playhead moves and req/s and stats climb. *(Jump cut "⏩".)* It completes. Click a PUT row to show the exchange dialog with the literal request. | *Compiled to k6 and streamed back live.* |
| 1:34–1:56 | **Analyze** | Totals and the box plot. Click the **Update** load on the timeline: totals and latency recompute for the PUTs alone. Then look at **By operation**. | *Narrow the report to any load and compare operations.* |
| 1:56–2:00 | End card | "Kaigara · `docker run ghcr.io/stklik-org/kaigara`" | — |

## 5. Showcase page

`docs/screencasts/index.html`: one self-contained static page, no build step.

- **Hero:** the 2-minute walkthrough, large, with controls and a poster frame.
- **Five sections** (Connect · Load · Compose · Run · Analyze), each a responsive grid of cards.
  Each card holds:
  - a muted video that autoplays on hover, or when scrolled into view on mobile
  - the clip title and a one-line description, taken from this script
  - its duration
  - links to the **MP4**, **GIF** and "copy GIF markdown"
- Sticky section nav, light/dark theme, and a lightbox for full-size playback.
- Generated from a `clips.json` manifest (id, title, description, section, file names), so
  re-recording a clip doesn't require touching the HTML.
