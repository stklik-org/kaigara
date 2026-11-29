// Builds docs/screencasts/index.html (and clips.json) from the recorded media.
//
//   node docs/screencasts/recorder/build-page.mjs
//
// The manifest below is the single source of clip titles and descriptions; durations are read
// from the encoded MP4s. Clips that have not been recorded yet are listed as "not recorded".
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SECTIONS, CLIPS, WALKTHROUGH, mediaName } from "./clips.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "..");
const MEDIA = join(OUT, "media");

const probe = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());

const clips = CLIPS.map((c) => {
  const mp4 = join(MEDIA, `${c.name}.mp4`);
  const recorded = existsSync(mp4);
  return { ...c, recorded, duration: recorded ? Math.round(probe(mp4)) : null };
});
const wName = mediaName("W");
const walkthrough = existsSync(join(MEDIA, `${wName}.mp4`))
  ? { ...WALKTHROUGH, name: wName, duration: Math.round(probe(join(MEDIA, `${wName}.mp4`))) }
  : null;

writeFileSync(join(OUT, "clips.json"), JSON.stringify({ sections: SECTIONS, walkthrough, clips }, null, 2) + "\n");

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const card = (c) =>
  c.recorded
    ? `<article class="card" id="${c.id}">
  <button class="thumb" type="button" data-play="${c.name}" aria-label="Play ${esc(c.title)}">
    <video src="media/${c.name}.mp4" poster="media/${c.name}.jpg" muted loop playsinline preload="none"></video>
    <span class="badge">${c.id}</span><span class="dur">${mmss(c.duration)}</span>
  </button>
  <div class="meta">
    <h3>${esc(c.title)}</h3>
    <p>${esc(c.description)}</p>
    <div class="links"><a href="media/${c.name}.mp4" download>MP4</a><a href="media/${c.name}.gif" download>GIF</a>
      <button type="button" class="copy" data-copy="![${esc(c.title)}](docs/screencasts/media/${c.name}.gif)">Copy GIF markdown</button></div>
  </div>
</article>`
    : `<article class="card pending" id="${c.id}">
  <div class="thumb placeholder"><span class="badge">${c.id}</span><span>${c.needsKey ? "Needs an AI provider key" : "Not recorded yet"}</span></div>
  <div class="meta"><h3>${esc(c.title)}</h3><p>${esc(c.description)}</p></div>
</article>`;

const sectionsHtml = SECTIONS.map((s) => {
  const list = clips.filter((c) => c.section === s.id);
  return `<section id="${s.id}">
  <header><h2>${s.title}</h2><p>${esc(s.blurb)}</p></header>
  <div class="grid">${list.map(card).join("\n")}</div>
</section>`;
}).join("\n");

const recordedCount = clips.filter((c) => c.recorded).length;
const totalSeconds = clips.filter((c) => c.recorded).reduce((n, c) => n + c.duration, 0);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kaigara screencasts</title>
<style>
:root{--bg:#f6f5f2;--surface:#fff;--ink:#1c1f24;--muted:#5d6470;--line:#e3e1dc;--accent:#2977d6;--chip:#eef3fb}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#121418;--surface:#1b1e24;--ink:#e8eaee;--muted:#9aa2ae;--line:#2b2f37;--accent:#5b9bea;--chip:#1f2a3a}}
:root[data-theme=dark]{--bg:#121418;--surface:#1b1e24;--ink:#e8eaee;--muted:#9aa2ae;--line:#2b2f37;--accent:#5b9bea;--chip:#1f2a3a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}
.wrap{max-width:1280px;margin:0 auto;padding:0 16px}
nav.top{position:sticky;top:58px;z-index:5;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav.top .wrap{display:flex;gap:6px;align-items:center;overflow-x:auto;padding-top:10px;padding-bottom:10px}
nav.top strong{margin-right:12px;white-space:nowrap}
nav.top a{text-decoration:none;color:var(--muted);padding:5px 12px;border-radius:999px;white-space:nowrap}
nav.top a:hover{background:var(--chip);color:var(--ink)}
.hero{padding:40px 0 24px}
.hero h1{font-size:clamp(28px,4vw,40px);margin:0 0 6px;letter-spacing:-.01em}
.hero p.lede{color:var(--muted);margin:0 0 22px;max-width:760px}
.hero video{width:100%;border-radius:14px;border:1px solid var(--line);background:#0f1726;display:block;aspect-ratio:16/9}
.hero .cap{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;color:var(--muted);font-size:14px;margin-top:10px}
section{padding:28px 0 8px}
section>header h2{margin:0;font-size:24px}
section>header p{margin:4px 0 16px;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:18px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.thumb{position:relative;display:block;padding:0;border:0;background:#0f1726;cursor:pointer;aspect-ratio:16/9;width:100%}
.thumb video{width:100%;height:100%;object-fit:cover;display:block}
.thumb .badge{position:absolute;left:10px;top:10px;background:rgba(15,23,38,.82);color:#fff;font:600 12px/1 ui-monospace,monospace;padding:5px 7px;border-radius:6px}
.thumb .dur{position:absolute;right:10px;bottom:10px;background:rgba(15,23,38,.82);color:#fff;font:12px/1 ui-monospace,monospace;padding:5px 7px;border-radius:6px}
.thumb.placeholder{display:flex;align-items:center;justify-content:center;color:#9fb0c8;cursor:default;font-size:14px}
.meta{padding:12px 14px 14px;display:flex;flex-direction:column;gap:6px;flex:1}
.meta h3{margin:0;font-size:16px}
.meta p{margin:0;color:var(--muted);font-size:14px;flex:1}
.links{display:flex;gap:12px;align-items:center;font-size:13px;margin-top:4px}
.links button{background:none;border:0;padding:0;color:var(--accent);cursor:pointer;font:inherit}
.pending{opacity:.7}
dialog{border:0;padding:0;background:transparent;max-width:min(1400px,96vw);width:100%}
dialog::backdrop{background:rgba(8,10,14,.82)}
dialog video{width:100%;border-radius:10px;display:block}
dialog .bar{display:flex;justify-content:space-between;align-items:center;color:#fff;padding:0 2px 8px}
dialog button.close{background:none;border:0;color:#fff;font-size:28px;cursor:pointer;line-height:1}
footer{color:var(--muted);font-size:13px;padding:36px 0 48px}
.site-nav{position:sticky;top:0;z-index:6;background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.site-nav .wrap{display:flex;align-items:center;gap:4px;height:58px;overflow-x:auto}
.site-nav .brand{display:flex;align-items:center;gap:9px;font-weight:700;color:var(--ink);text-decoration:none;margin-right:14px;white-space:nowrap}
.site-nav a.link{color:var(--muted);text-decoration:none;padding:6px 12px;border-radius:999px;white-space:nowrap}
.site-nav a.link:hover,.site-nav a.link[aria-current=page]{color:var(--ink);background:var(--chip)}
.site-nav a.link[aria-current=page]{font-weight:600}
.site-nav .spacer{flex:1}
html{scroll-padding-top:116px}
.theme{margin-left:auto;background:none;border:1px solid var(--line);border-radius:999px;color:var(--muted);padding:4px 10px;cursor:pointer}
</style>
</head>
<body>
<nav class="site-nav" aria-label="Site"><div class="wrap">
<a class="brand" href="../"><svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 4c-6 0-11 5-12 12-.4 2.6 1.7 5 4.4 5h15.2c2.7 0 4.8-2.4 4.4-5C27 9 22 4 16 4Z" fill="var(--accent)"/><path d="M16 5v15M11 6.5 13 20M21 6.5 19 20M7 10l5 10M25 10l-5 10" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".85"/><rect x="11" y="21" width="10" height="5" rx="2" fill="var(--accent)"/></svg>Kaigara</a>
<a class="link" href="../">Overview</a><a class="link" href="../walkthrough.html">Walkthrough</a><a class="link" href="./" aria-current="page">Screencasts</a><a class="link" href="https://github.com/stklik-org/Kaigara">GitHub</a>
<span class="spacer"></span><button class="theme" type="button" id="theme">Theme</button></div></nav>
<nav class="top" aria-label="Sections"><div class="wrap">
<a href="#walkthrough">Walkthrough</a>${SECTIONS.map((s) => `<a href="#${s.id}">${s.title}</a>`).join("")}</div></nav>
<main class="wrap">
<div class="hero" id="walkthrough">
<h1>Kaigara, feature by feature</h1>
<p class="lede">Short screencasts of every screen of Kaigara — the standards-based benchmarking tool for Asset Administration Shell servers — recorded against a local Eclipse BaSyx 2.0. Start with the walkthrough, then dive into any feature.</p>
${walkthrough ? `<video src="media/${walkthrough.name}.mp4" poster="media/${walkthrough.name}.jpg" controls preload="metadata" playsinline></video>
<div class="cap"><span><strong>${esc(walkthrough.title)}</strong> — ${esc(walkthrough.description)}</span><span>${mmss(walkthrough.duration)} · <a href="media/${walkthrough.name}.mp4" download>MP4</a> · <a href="media/${walkthrough.name}.gif" download>GIF</a></span></div>` : ""}
</div>
${sectionsHtml}
<footer>${recordedCount} of ${clips.length} feature clips recorded · ${mmss(totalSeconds)} in total · 1920×1080 · recorded with <code>docs/screencasts/recorder</code> (Playwright + CDP screencast) — re-record any clip with <code>npx playwright test -c docs/screencasts/recorder -g &lt;ID&gt;</code>.</footer>
</main>
<dialog id="player"><div class="bar"><span id="player-title"></span><button class="close" type="button" aria-label="Close">×</button></div><video id="player-video" controls playsinline></video></dialog>
<script>
(function(){
  var dlg=document.getElementById('player'), vid=document.getElementById('player-video'), ttl=document.getElementById('player-title');
  document.querySelectorAll('[data-play]').forEach(function(btn){
    var v=btn.querySelector('video');
    btn.addEventListener('mouseenter',function(){v.play().catch(function(){});});
    btn.addEventListener('mouseleave',function(){v.pause();});
    btn.addEventListener('click',function(){
      var id=btn.getAttribute('data-play');
      vid.src='media/'+id+'.mp4'; ttl.textContent=id.split('-')[0]+' · '+btn.closest('.card').querySelector('h3').textContent;
      dlg.showModal(); vid.play().catch(function(){});
    });
  });
  function close(){vid.pause();dlg.close();}
  dlg.querySelector('.close').addEventListener('click',close);
  dlg.addEventListener('click',function(e){if(e.target===dlg)close();});
  dlg.addEventListener('close',function(){vid.pause();});
  // On touch devices there is no hover: play cards while they are in view.
  if(window.matchMedia('(hover: none)').matches && 'IntersectionObserver' in window){
    var io=new IntersectionObserver(function(es){es.forEach(function(e){var v=e.target;if(e.isIntersecting)v.play().catch(function(){});else v.pause();});},{threshold:.6});
    document.querySelectorAll('.thumb video').forEach(function(v){v.preload='metadata';io.observe(v);});
  }
  document.querySelectorAll('[data-copy]').forEach(function(b){
    b.addEventListener('click',function(){
      var t=b.getAttribute('data-copy');
      try{navigator.clipboard.writeText(t).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy GIF markdown';},1200);});}catch(e){}
    });
  });
  var root=document.documentElement, key='kaigara-site-theme';
  try{var saved=localStorage.getItem(key); if(saved) root.setAttribute('data-theme',saved);}catch(e){}
  document.getElementById('theme').addEventListener('click',function(){
    var dark=root.getAttribute('data-theme')==='dark' || (!root.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
    var next=dark?'light':'dark'; root.setAttribute('data-theme',next);
    try{localStorage.setItem(key,next);}catch(e){}
  });
})();
</script>
</body>
</html>
`;
writeFileSync(join(OUT, "index.html"), html);
console.log(`index.html: ${recordedCount}/${clips.length} clips${walkthrough ? " + walkthrough" : ""}, ${mmss(totalSeconds)} of feature video`);
