# Walkthrough

> **There is a newer, illustrated web version of this walkthrough** — with a screencast for every screen — at
> [`docs/walkthrough.html`](walkthrough.html) (on GitHub Pages: <https://stklik-org.github.io/Kaigara/walkthrough.html>).

Kaigara takes you through five phases, always in the same order, always reachable from the same
pill nav at the top of the screen: **Connect → Load → Compose → Run → Analyze**. This page walks
through what each one is for and what to look at. For how to get the tool running in the first
place, see the [root README](../README.md).

## 1. Connect

![Connect screen: a list of server connections, one active, with test results](images/walkthrough/01-connect.jpg)

Connect is where you tell Kaigara which AAS server(s) you might want to benchmark. Each entry is a
base URL plus whatever the server needs on every request — a timeout, and any headers such as an
`Authorization` bearer token or an API key.

What's worth noticing:

- **Test** runs a standards-only reachability and conformance probe: it asks the server for its
  IDTA-01002 Service Description (`GET {baseUrl}/description`), falling back to `GET {baseUrl}/shells`
  for servers that don't implement it, and reports latency, HTTP status, and which conformance
  profiles the server actually advertises (`SSP-001`, `SSP-002`, …). A server can be reachable but
  not advertise anything — that's shown as a distinct state, not hidden behind a green checkmark.
- **Activate** picks the one connection every later screen targets. Only one connection is active
  at a time, and it's shown in the header from Compose onward, so it's always visible what a
  composed timeline is about to run against. The **Server** drop-down there, on Compose and Run
  alike, switches it without coming back here; on Run it is locked while a run is in progress.
- Connections are a plain list, editable and removable, kept in the browser (there is no
  server-side connection management). A connection can carry static headers, or OAuth2 client
  credentials that the backend exchanges for a token before every probe and run.

## 2. Load

![Load screen: generate-from-description box, drop zone, and a library of scenario cards](images/walkthrough/02-load.jpg)

Load is where a benchmark scenario gets onto the Compose canvas, four ways:

- **Generate from description** turns a plain-language description ("ramp up to 200 submodel
  reads per second over a minute, hold for five minutes, then ramp down") into a scenario, via an
  LLM step that runs entirely in the browser (you bring your own API key; see the frontend README).
  A handful of ready-made example descriptions are one click away.
- **Drop or pick a file** loads a scenario JSON document directly — either a full scenario or a
  bare load timeline.
- **From a previous run** opens the same "previous execution" picker as the Run and Analyze
  screens and turns the chosen run back into a new scenario: exactly the timeline that run
  executed, as authored, so "run that again, but with one change" starts from what actually ran.
  A run archived without its timeline says so rather than opening empty.
- **The scenario library** is a folder of scenario files the backend serves as cards. It ships with
  a handful of demo scenarios (one showing off every load shape, a minimal CRUD lifecycle, three
  workload profiles, and more) and picks up anything you
  drop into that folder without a restart. A file that fails to parse still shows up, as an
  unopenable card naming exactly what's wrong with it — "my scenario went missing" is a worse
  failure than a clearly broken card.

Opening any of the four lands you on Compose with that scenario loaded.

## 3. Compose

![Compose screen: track canvas with four load shapes, request composition, and the request catalogue](images/walkthrough/03-compose.jpg)

Compose is the editor, and the one screen most of the interesting work happens on. A scenario is a
set of **tracks**, each holding a sequence of **loads** — a shape (ramp, constant, burst, sine,
bell, or individual) over a time window, sending a weighted mix of requests.

What to look at:
- The **Shape** dropdown explains each shape underneath it. Two shapes occupy a fixed 6-second slot:
  **Burst** holds a given rate per second for those 6 seconds (about rate × 6 requests, evenly
  paced), while **Individual** sends exactly N requests as fast as possible, within at most 6 seconds.
- **The track canvas** (bottom) is a timeline: drag a load to move it, resize it, or add a new one.
  The **expected-requests overlay** underneath previews the resulting request-rate curve before
  anything runs, so a shape's effect on the actual load is visible immediately, not only after a run.
- **Load shape** (left column) is the selected load's timing and rate parameters.
- **Request composition** (middle column) is what that load actually sends: a weighted list of
  request patterns, each with its own identifier strategy and payload.
- **Request catalogue** (right column) is where those patterns come from — a library of IDTA-01002
  request shapes (create/read/update/delete/query against shells and submodels, plus a few
  multi-step sequences) to pick from and fill in.
- The header toggle between **Visual** and **Code** is not an editor-plus-export: both are the same
  underlying JSON document, so what the Code view shows is byte-for-byte what a run actually
  executes. Rename, Upload, Download and **Edit with AI** (an LLM instruction applied to the whole
  timeline) all live in the same header.

Pressing **Run** in the header doesn't start anything by itself — it only opens the Run screen with
this timeline ready to go.

## 4. Run

![Run screen: a completed run's timeline, request/response log with sortable columns, and live stats](images/walkthrough/04-run.jpg)

Run executes the composed timeline against the active connection, through k6, and streams the
results back live.

What to look at:

- **Req/sec, error log and summary stats** (bottom bar) update roughly once a second while a run is
  live, and stay in place once it finishes.
- **The timeline** mirrors Compose's own canvas, now showing progress against the playhead while a
  run is live; once it's done, it goes back to plain click-to-select, the same as Compose.
- **Request / response log** (top right) is the per-request detail. Once a run has finished, or
  you reopen one, it shows the run's latest 2 000 requests; click a load on the timeline for that
  load's complete log. Each row has every request's send/receive time, which load it belongs to, its status and
  duration, and a **Capture** column showing whether the request and response bodies were stored in
  full or capped at 64 KB (configurable per scenario). Every column header is sortable. Clicking a
  row with a captured exchange opens the literal request and response that were sent and received.
- **Concrete plan** (header toggle) shows the compiled, time-ordered request schedule — exactly what
  the engine is about to do, or did — without needing to run anything to see it.
- **Open previous execution** reopens an earlier run from the on-disk archive, so results survive a
  backend restart even though live run state does not. A reopened run fills the bottom row
  too: the req/s sparkline covers the whole run, the error log lists every failure signature, and
  the stats show the mean req/s across the run.

A *dropped requests* notice, if one shows up, counts requests the schedule called for that k6 never
sent, because none of its workers (VUs) was free at that moment. Analyze shows which Loads dropped
them and when; what that means for the measurement is yours to judge.

## 5. Analyze

![Analyze screen: totals and latency above the run's timeline, charts below, narrowed to the spike load](images/walkthrough/05-analyze.jpg)

Analyze turns one run's complete request record into a report. It opens on the run you just
watched (or the newest archived one); **Open previous execution** picks any other, including runs
from before a backend restart.

- **The timeline** (bottom) is the same canvas as on Compose and Run, and here it is the filter.
  Click a load to add it to the selection or remove it, or click a track head to toggle all of
  that track's loads. Unselected loads fade, and every number above is recomputed over just the
  selected loads' requests. Selecting nothing, or everything, shows the whole run; **Clear
  selection** gets you back there. Drag the divider to give the charts or the timeline more room.
- **Totals** (top right) cover the same selection. *Requests* is an account: every request the
  timeline **scheduled** was either **sent** or **dropped**, and every sent one **succeeded** or
  **failed** — a stacked bar plus the counts, each share labelled with what it is a share *of*
  (failed is "% of sent", i.e. the error rate; dropped is "% of scheduled"). *Throughput* gives the
  mean req/s over the selection's active window (first request sent to last response) and the
  **peak** 1-second rate. *Latency* is a box plot on a log axis — the box spans p25–p75, the line is
  the median (p50), the ticks are p95 and p99, the whisker runs min to max — with one row per Load
  when several are selected; hover a row for its exact numbers. Every underlined term (p50, p95,
  dropped, …) explains itself on hover.
- **Throughput over time** and **Latency over time** (hover for exact values), the **latency
  distribution**, and **status codes**.
- **By load**, **By operation** and **Errors** tables. Each Load's req/s is over its own window, so
  a 6-second burst reports its real rate. Clicking a row toggles that load, like clicking it on the
  timeline.

**Dropped requests** — scheduled but never sent, because k6 had no free worker at that moment — get a
row of their own in the totals, a *Dropped* column in the per-Load and per-operation tables, a shaded band on both
time charts for the seconds they fell in, and a table listing each Load and operation with the first
and last second it dropped and in how many seconds. They are not counted as requests, so they move
no rate or percentile; the notice reports them without a verdict. Resource usage (the target's CPU/memory) is not collected,
so this screen does not show it.
