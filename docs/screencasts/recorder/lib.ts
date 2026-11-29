import { test as base, expect, type Locator, type Page, type CDPSession } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

export { expect };

export const ROOT = resolve(__dirname, "../../..");
export const TMP = join(ROOT, ".screencast-tmp");
export const FIXTURES = resolve(__dirname, "../fixtures");

/** The target servers every clip is recorded against. 127.0.0.1, not localhost: with a second
 *  listener on ::1 Node and k6 can resolve `localhost` to different servers. */
export const BASYX_ENV = process.env.SC_TARGET ?? "http://127.0.0.1:8081";
export const BASYX_REGISTRY = process.env.SC_REGISTRY ?? "http://127.0.0.1:8082";

const conn = (id: string, name: string, environment: string, baseUrl: string, active: boolean) => ({
  id,
  name,
  environment,
  baseUrl,
  apiVersion: "IDTA-01002-3.1",
  conformanceProfile: "not declared",
  conformanceStatus: "unknown",
  reachable: "unknown",
  active,
  defaultTimeoutSeconds: 10,
  scrapeResourceMetrics: false,
});

export const SEED_CONNECTIONS = [
  conn("basyx-env", "BaSyx AAS environment", "local docker · BaSyx 2.0", BASYX_ENV, true),
  conn("basyx-registry", "BaSyx AAS registry", "local docker · BaSyx 2.0", BASYX_REGISTRY, false),
  conn("unreachable", "Unreachable demo", "nothing listens here", "http://127.0.0.1:9", false),
];

// ── In-page overlay: cursor, click ripple, captions, title cards, spotlight ──────────────────────

const OVERLAY = `(() => {
  if (window.__sc) return;
  const css = \`
  #sc-cursor{position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;
    transform:translate(-100px,-100px);transition:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
  .sc-ripple{position:fixed;z-index:2147483646;pointer-events:none;width:34px;height:34px;margin:-17px 0 0 -17px;
    border-radius:50%;border:3px solid rgba(41,119,214,.9);animation:sc-r .5s ease-out forwards}
  @keyframes sc-r{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}
  #sc-caption{position:fixed;left:50%;bottom:36px;transform:translateX(-50%) translateY(12px);z-index:2147483645;
    pointer-events:none;max-width:1100px;padding:12px 22px;border-radius:12px;background:rgba(17,20,26,.86);color:#fff;
    font:500 21px/1.35 Inter,system-ui,-apple-system,sans-serif;text-align:center;opacity:0;
    transition:opacity .35s, transform .35s;box-shadow:0 8px 30px rgba(0,0,0,.25)}
  #sc-caption.on{opacity:1;transform:translateX(-50%) translateY(0)}
  #sc-card{position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:flex;flex-direction:column;
    align-items:center;justify-content:center;gap:14px;background:#0f1726;color:#fff;opacity:0;transition:opacity .4s;
    font-family:Inter,system-ui,-apple-system,sans-serif}
  #sc-card.on{opacity:1}
  #sc-card .k{font-size:22px;letter-spacing:.3em;text-transform:uppercase;color:#8fb4e8}
  #sc-card .t{font-size:52px;font-weight:650;text-align:center;max-width:1200px;line-height:1.15}
  #sc-card .s{font-size:24px;color:#c9d4e4;text-align:center;max-width:1100px}
  #sc-spot{position:fixed;z-index:2147483644;pointer-events:none;border:3px solid #2977d6;border-radius:10px;
    box-shadow:0 0 0 9999px rgba(15,23,38,.38);opacity:0;transition:all .45s ease}
  #sc-spot.on{opacity:1}
  .sc-blur{filter:blur(6px)!important}
  \`;
  function mount(){
    if (document.getElementById('sc-cursor')) return;
    const st=document.createElement('style'); st.textContent=css; document.head.appendChild(st);
    const c=document.createElement('div'); c.id='sc-cursor';
    c.innerHTML='<svg width="22" height="22" viewBox="0 0 22 22"><path d="M2 1 L2 18 L6.5 13.8 L9.6 20.5 L12.6 19.2 L9.6 12.6 L15.6 12.6 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    const cap=document.createElement('div'); cap.id='sc-caption';
    const card=document.createElement('div'); card.id='sc-card';
    const spot=document.createElement('div'); spot.id='sc-spot';
    document.body.append(spot,cap,card,c);
    const p=window.__scPos; if(p) c.style.transform='translate('+p[0]+'px,'+p[1]+'px)';
  }
  window.__sc = { mount };
  document.addEventListener('mousemove',e=>{window.__scPos=[e.clientX,e.clientY];
    const c=document.getElementById('sc-cursor'); if(c) c.style.transform='translate('+e.clientX+'px,'+e.clientY+'px)';},true);
  document.addEventListener('dragover',e=>{window.__scPos=[e.clientX,e.clientY];
    const c=document.getElementById('sc-cursor'); if(c) c.style.transform='translate('+e.clientX+'px,'+e.clientY+'px)';},true);
  document.addEventListener('mousedown',e=>{const r=document.createElement('div');r.className='sc-ripple';
    r.style.left=e.clientX+'px';r.style.top=e.clientY+'px';document.body.appendChild(r);setTimeout(()=>r.remove(),600);},true);
  // Privacy: blur absolute local paths (the scenario library shows the folder it serves from).
  setInterval(()=>{ document.querySelectorAll('span.font-mono').forEach(el=>{
    if (/^\\/(Users|home)\\//.test(el.textContent||'')) el.classList.add('sc-blur'); }); }, 200);
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount); else mount();
  new MutationObserver(()=>{ if(document.body && !document.getElementById('sc-cursor')) mount(); })
    .observe(document.documentElement,{childList:true,subtree:false});
})();`;

const SEED = (connections: unknown, extra: Record<string, unknown>) => `(() => {
  try {
    if (!sessionStorage.getItem('sc.seeded')) {
      localStorage.clear();
      localStorage.setItem('kaigara.connections.v1', ${JSON.stringify(JSON.stringify(connections))});
      const extra = ${JSON.stringify(extra)};
      for (const k of Object.keys(extra)) localStorage.setItem(k, JSON.stringify(extra[k]));
      sessionStorage.setItem('sc.seeded', '1');
    }
  } catch (e) {}
})();`;

// ── Recording (CDP screencast) ───────────────────────────────────────────────────────────────────

type Frame = { data: Buffer; ts: number };

/** Collects CDP screencast frames. While `paused` (a jump cut), frames are dropped and the
 *  timeline is rebased, so the waited-out time never appears in the video. */
class Recorder {
  private frames: Frame[] = [];
  private session?: CDPSession;
  private offset = 0;
  private pausedAt?: number;
  paused = false;
  constructor(private page: Page) {}
  async pauseFrames(on: boolean) {
    this.paused = on;
  }
  async start() {
    this.session = await this.page.context().newCDPSession(this.page);
    this.session.on("Page.screencastFrame", async (event: { data: string; sessionId: number; metadata: { timestamp: number } }) => {
      const ts = event.metadata.timestamp;
      if (this.paused) {
        this.pausedAt ??= ts;
      } else {
        if (this.pausedAt !== undefined) {
          this.offset += ts - this.pausedAt;
          this.pausedAt = undefined;
        }
        this.frames.push({ data: Buffer.from(event.data, "base64"), ts: ts - this.offset });
      }
      try {
        await this.session!.send("Page.screencastFrameAck", { sessionId: event.sessionId });
      } catch {
        /* page closing */
      }
    });
    await this.session.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  }
  async stop(dir: string) {
    try {
      await this.session?.send("Page.stopScreencast");
    } catch {
      /* already gone */
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    this.frames.forEach((frame, i) => {
      const name = `f${String(i).padStart(6, "0")}.jpg`;
      writeFileSync(join(dir, name), frame.data);
      const next = this.frames[i + 1]?.ts ?? frame.ts + 1.5;
      lines.push(`file '${name}'`, `duration ${Math.max(0.001, next - frame.ts).toFixed(4)}`);
    });
    if (this.frames.length) lines.push(`file 'f${String(this.frames.length - 1).padStart(6, "0")}.jpg'`);
    writeFileSync(join(dir, "frames.txt"), lines.join("\n") + "\n");
    return this.frames.length;
  }
}

// ── The director: every on-screen action goes through here so it looks like a person did it ─────

export class Director {
  private x = 800;
  private y = 500;
  constructor(public page: Page) {}

  async pause(ms = 600) {
    await this.page.waitForTimeout(ms);
  }

  async ensureOverlay() {
    await this.page.evaluate(() => (window as unknown as { __sc?: { mount(): void } }).__sc?.mount());
  }

  async moveTo(target: Locator | { x: number; y: number }, opts: { position?: "center" | { x: number; y: number } } = {}) {
    let x: number, y: number;
    if ("x" in target && typeof (target as { x: unknown }).x === "number") {
      ({ x, y } = target as { x: number; y: number });
    } else {
      const loc = target as Locator;
      await loc.scrollIntoViewIfNeeded();
      const box = await loc.boundingBox();
      if (!box) throw new Error("moveTo: element has no box");
      const pos = opts.position;
      x = box.x + (pos && pos !== "center" ? pos.x : box.width / 2);
      y = box.y + (pos && pos !== "center" ? pos.y : box.height / 2);
    }
    const dist = Math.hypot(x - this.x, y - this.y);
    const steps = Math.max(8, Math.min(45, Math.round(dist / 18)));
    // ease-in-out along the straight line
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      await this.page.mouse.move(this.x + (x - this.x) * e, this.y + (y - this.y) * e);
      await this.page.waitForTimeout(12);
    }
    this.x = x;
    this.y = y;
  }

  async hover(target: Locator, ms = 900, opts: { position?: { x: number; y: number } } = {}) {
    await this.moveTo(target, opts);
    await this.pause(ms);
  }

  async click(target: Locator, opts: { position?: { x: number; y: number }; after?: number; dbl?: boolean } = {}) {
    await this.moveTo(target, opts);
    await this.pause(180);
    if (opts.dbl) await this.page.mouse.dblclick(this.x, this.y);
    else await this.page.mouse.click(this.x, this.y);
    await this.pause(opts.after ?? 550);
  }

  async clickAt(x: number, y: number, after = 550) {
    await this.moveTo({ x, y });
    await this.pause(180);
    await this.page.mouse.click(x, y);
    await this.pause(after);
  }

  async type(target: Locator, text: string, opts: { clear?: boolean; delay?: number } = {}) {
    await this.click(target, { after: 200 });
    if (opts.clear !== false) {
      await this.page.keyboard.press("ControlOrMeta+a");
      await this.page.keyboard.press("Backspace");
    }
    await this.page.keyboard.type(text, { delay: opts.delay ?? 45 });
    await this.pause(350);
  }

  async drag(from: Locator | { x: number; y: number }, to: { dx: number; dy: number } | { x: number; y: number }, opts: { position?: { x: number; y: number }; steps?: number } = {}) {
    await this.moveTo(from, opts);
    await this.pause(200);
    await this.page.mouse.down();
    await this.pause(150);
    const tx = "dx" in to ? this.x + to.dx : to.x;
    const ty = "dy" in to ? this.y + to.dy : to.y;
    const steps = opts.steps ?? 40;
    const sx = this.x, sy = this.y;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this.page.mouse.move(sx + (tx - sx) * t, sy + (ty - sy) * t);
      await this.page.waitForTimeout(18);
    }
    this.x = tx;
    this.y = ty;
    await this.pause(200);
    await this.page.mouse.up();
    await this.pause(500);
  }

  async caption(text: string | null, holdMs = 0) {
    await this.ensureOverlay();
    await this.page.evaluate((t) => {
      const el = document.getElementById("sc-caption");
      if (!el) return;
      if (t === null) el.classList.remove("on");
      else {
        el.textContent = t;
        el.classList.add("on");
      }
    }, text);
    if (holdMs) await this.pause(holdMs);
  }

  async spotlight(target: Locator | { x: number; y: number; width: number; height: number } | null, pad = 8) {
    await this.ensureOverlay();
    const box = !target ? null : "boundingBox" in target ? await target.boundingBox() : target;
    await this.page.evaluate(
      ({ box, pad }) => {
        const el = document.getElementById("sc-spot");
        if (!el) return;
        if (!box) return el.classList.remove("on");
        Object.assign(el.style, {
          left: `${box.x - pad}px`,
          top: `${box.y - pad}px`,
          width: `${box.width + 2 * pad}px`,
          height: `${box.height + 2 * pad}px`,
        });
        el.classList.add("on");
      },
      { box, pad },
    );
    await this.pause(500);
  }

  async card(kicker: string, title: string, sub = "", holdMs = 1400, keep = false) {
    await this.ensureOverlay();
    await this.page.evaluate(
      ({ kicker, title, sub }) => {
        const el = document.getElementById("sc-card")!;
        el.innerHTML = `<div class="k">${kicker}</div><div class="t">${title}</div>${sub ? `<div class="s">${sub}</div>` : ""}`;
        el.style.transition = "none";
        el.classList.add("on");
      },
      { kicker, title, sub },
    );
    await this.pause(holdMs);
    if (keep) return;
    await this.page.evaluate(() => {
      const el = document.getElementById("sc-card")!;
      el.style.transition = "opacity .4s";
      el.classList.remove("on");
    });
    await this.pause(450);
  }

  /** A jump cut: flashes a small "⏩ …" chip so the edit is honest. */
  async jumpCut(label: string, waitFor: () => Promise<unknown>) {
    await this.caption(`⏩ ${label}`);
    await this.page.evaluate(() => {
      const el = document.getElementById("sc-card")!;
      el.innerHTML = "";
      el.style.transition = "opacity .25s";
      el.style.background = "rgba(15,23,38,.55)";
      el.classList.add("on");
    });
    // Pause the screencast while we wait, so the wait itself is cut out of the video.
    await recorderOf(this.page)?.pauseFrames(true);
    await waitFor();
    await this.page.evaluate(() => {
      const el = document.getElementById("sc-card")!;
      el.classList.remove("on");
      setTimeout(() => (el.style.background = ""), 400);
    });
    await recorderOf(this.page)?.pauseFrames(false);
    await this.pause(500);
    await this.caption(null);
  }

  async blur(target: Locator, on = true) {
    await target.evaluate((el, on) => el.classList.toggle("sc-blur", on), on);
  }

  nav(name: "Connect" | "Load" | "Compose" | "Run" | "Analyze") {
    return this.page.getByRole("link", { name, exact: true });
  }
}

const recorders = new WeakMap<Page, Recorder>();
function recorderOf(page: Page) {
  return recorders.get(page);
}

// ── Fixture ──────────────────────────────────────────────────────────────────────────────────────

export type ClipOptions = { seed?: Record<string, unknown>; connections?: unknown[] };

export const test = base.extend<{ d: Director; clipSeed: ClipOptions }>({
  clipSeed: [{}, { option: true }],
  d: async ({ page, clipSeed }, use, testInfo) => {
    const id = testInfo.title.split(" ")[0];
    await page.addInitScript(SEED(clipSeed.connections ?? SEED_CONNECTIONS, { "kaigara.timeline.scaleWidth": 260, ...(clipSeed.seed ?? {}) }));
    await page.addInitScript(OVERLAY);
    const rec = new Recorder(page);
    recorders.set(page, rec);
    const d = new Director(page);
    await use(d);
    const dir = join(TMP, "frames", id);
    // hold the final state a moment
    await page.waitForTimeout(1500);
    const n = await rec.stop(dir);
    if (testInfo.status === testInfo.expectedStatus && n > 0) {
      execFileSync(process.execPath, [join(__dirname, "encode.mjs"), id], { stdio: "inherit" });
    }
  },
});

/** Starts recording once the first page is loaded and the overlay mounted, so the clip never opens
 *  on a blank white frame. */
export async function begin(d: Director, path: string, setup?: (page: Page) => Promise<void>) {
  await d.page.goto(path);
  await d.page.waitForLoadState("networkidle");
  if (setup) await setup(d.page);
  await d.ensureOverlay();
  await d.page.mouse.move(800, 500);
  await recorders.get(d.page)!.start();
  await d.pause(300);
}

/** Opens a library scenario (off camera) and lands on Compose. */
export const openFromLibrary = (file: string) => async (page: Page) => {
  const card = page.locator("div", { hasText: file }).filter({ has: page.getByRole("button", { name: "Open" }) }).last();
  await card.getByRole("button", { name: "Open" }).click();
  await page.waitForURL(/compose/);
  await page.waitForTimeout(600);
};

/** A load on the timeline canvas, by the text it shows ("Sine", "Constant", …). */
export const load = (page: Page, text: string, nth = 0) =>
  page.locator(".timeline-editor-action", { hasText: text }).nth(nth);

/** Removes what an interrupted Lifecycle-showcase run left on the target — only identifiers the
 *  scenario itself mints (AAS-life-N, SM-life-N) — so the next run does not collide with them. */
export async function cleanupLifecycle(baseUrl = BASYX_ENV) {
  const b64 = (id: string) => Buffer.from(id).toString("base64url");
  let removed = 0;
  for (const [collection, pattern] of [["submodels", /^SM-life-\d+$/], ["shells", /^AAS-life-\d+$/]] as const) {
    const res = await fetch(`${baseUrl}/${collection}?limit=2000`);
    if (!res.ok) continue;
    const body = (await res.json()) as { result?: { id: string }[] };
    for (const { id } of body.result ?? []) {
      if (!pattern.test(id)) continue;
      const del = await fetch(`${baseUrl}/${collection}/${b64(id)}`, { method: "DELETE" });
      if (del.ok) removed++;
    }
  }
  return removed;
}

/** The AI provider key for the AI clips, from the environment only (never written to a file).
 *  `SC_LLM_PROVIDER` defaults to "gemini", `SC_LLM_MODEL` to a small Flash model. */
export const LLM_KEY = process.env.SC_LLM_KEY ?? "";
export const LLM_SEED = LLM_KEY
  ? { "kaigara.llm.v1": { provider: process.env.SC_LLM_PROVIDER ?? "gemini", apiKey: LLM_KEY, model: process.env.SC_LLM_MODEL ?? "gemini-2.5-flash" } }
  : {};
