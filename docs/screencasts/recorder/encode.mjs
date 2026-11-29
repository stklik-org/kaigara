// Frames (from a CDP screencast, see lib.ts) → MP4 + GIF + poster.
//
//   node docs/screencasts/recorder/encode.mjs          # re-encode every recorded clip
//   node docs/screencasts/recorder/encode.mjs C3 D2    # just these
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mediaName } from "./clips.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../..");
const MEDIA = resolve(here, "../media");
const FRAMES = join(ROOT, ".screencast-tmp", "frames");

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });

export function encodeClip(id, dir) {
  const list = join(dir, "frames.txt");
  const name = mediaName(id);
  const mp4 = join(MEDIA, `${name}.mp4`);
  const gif = join(MEDIA, `${name}.gif`);
  const poster = join(MEDIA, `${name}.jpg`);
  // Constant 30 fps, even dimensions, web-friendly H.264.
  ff(["-f", "concat", "-safe", "0", "-i", list, "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart", mp4]);
  // GIF: 960 px wide, 12 fps, one palette for the whole clip.
  ff(["-i", mp4, "-filter_complex",
    "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    gif]);
  // Poster: a frame a third of the way in (past the title card).
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]).toString().trim());
  ff(["-ss", String(Math.max(0, dur / 3)), "-i", mp4, "-frames:v", "1", "-q:v", "3", poster]);
  const mb = (f) => (statSync(f).size / 2 ** 20).toFixed(1);
  console.log(`  ✓ ${name}: ${dur.toFixed(1)} s · mp4 ${mb(mp4)} MB · gif ${mb(gif)} MB`);
  return { id, duration: dur };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2);
  for (const id of readdirSync(FRAMES)) {
    if (only.length && !only.includes(id)) continue;
    if (!/^([A-E]\d|W)$/.test(id)) continue;
    const dir = join(FRAMES, id);
    if (existsSync(join(dir, "frames.txt"))) encodeClip(id, dir);
  }
}
