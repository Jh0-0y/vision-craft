// S16 frame check (PM P6 F, H-3): plays each file `real_frame_check_files` prepared (the very
// file the app plays) in headless Chrome and, on every requestVideoFrameCallback, compares the
// frame number the screen computes, k = round(mediaTime × fps) with the app's `fps`
// (avg_frame_rate), with the bar code the presented frame shows. `frameAt` and `timeOf` are the
// app's own (src/utils/video.ts), so a change there is checked here.
// Truth: ffmpeg decodes the same file in order (as the worker does); truth[k] = bar code of frame k.
// Also seeks to (k + 0.5) / fps for 200 random k and checks the shown frame.
// Then measures, not checks (headless Chrome has no vsync), 1× playback of RATE1: how often the
// frame on screen is already ahead of k = the frame whose boxes are drawn, read in the frame
// callback (where the app draws the boxes, PM P6 J-1) and at the next rendering step's rAF (where
// boxes drawn through React state showed before J-1).
// Usage: VC_PUPPETEER=<dir with node_modules/puppeteer-core> node run.mjs <dir>/app
import { execFileSync } from "node:child_process";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { frameAt, timeOf } from "../../../src/utils/video.ts";

const dir = process.argv[2];
const puppeteer = createRequire(
  join(process.env.VC_PUPPETEER ?? process.cwd(), "x.js"),
)("puppeteer-core");
const FF = process.env.VC_FFMPEG ?? "ffmpeg";
const CHROME =
  process.env.VC_CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const W = 480,
  H = 96;
const RATE1 = ["cfr.mp4", "r60.mp4", "r60ntsc.mp4"];
const code = (px, at) => {
  let n = 0;
  for (let b = 0; b < 12; b++)
    if (px[at + 48 * W + 20 + 40 * b] > 127) n |= 1 << b;
  return n;
};

function truth(file) {
  const raw = execFileSync(
    FF,
    [
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ],
    { maxBuffer: 1 << 30 },
  );
  const out = [];
  for (let at = 0; at + W * H <= raw.length; at += W * H)
    out.push(code(raw, at));
  return out;
}

// Range-capable static server, like the vcmedia protocol.
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("content-type", "text/html");
    return res.end("<!doctype html><body></body>");
  }
  const name = req.url.slice(1);
  if (!/^\w+\.mp4$/.test(name)) {
    res.statusCode = 404;
    return res.end();
  }
  const f = join(dir, name);
  const size = statSync(f).size;
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
  const [s, e] = m ? [+m[1], m[2] ? +m[2] : size - 1] : [0, size - 1];
  res.writeHead(m ? 206 : 200, {
    "content-type": "video/mp4",
    "accept-ranges": "bytes",
    "content-length": e - s + 1,
    ...(m && { "content-range": `bytes ${s}-${e}/${size}` }),
  });
  createReadStream(f, { start: s, end: e }).pipe(res);
}).listen(0);
const port = server.address().port;
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 600_000,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
let bad = 0;
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".mp4"))
  .sort();
if (!files.length) throw new Error(`no .mp4 in ${dir}`);
for (const file of files) {
  const t = truth(join(dir, file));
  const { fps, converted } = JSON.parse(
    readFileSync(join(dir, file.replace(/mp4$/, "json")), "utf8"),
  );
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/`);
  const res = await page.evaluate(
    async (src, fps, W, H, fns) => {
      const [frameAt, timeOf] = fns.map((f) => (0, eval)(`(${f})`));
      const [num, den] = fps;
      const v = Object.assign(document.createElement("video"), {
        src,
        muted: true,
        preload: "auto",
      });
      document.body.append(v);
      const c = Object.assign(document.createElement("canvas"), {
        width: W,
        height: H,
      });
      const g = c.getContext("2d", { willReadFrequently: true });
      const read = () => {
        g.drawImage(v, 0, 0);
        const d = g.getImageData(0, 0, W, H).data;
        let n = 0;
        for (let b = 0; b < 12; b++)
          if (d[(48 * W + 20 + 40 * b) * 4] > 127) n |= 1 << b;
        return n;
      };
      await new Promise((ok) => (v.oncanplaythrough = ok));
      const size = [v.videoWidth, v.videoHeight];
      const played = [];
      await new Promise((ok) => {
        const cb = (_now, meta) => {
          played.push([
            frameAt(meta.mediaTime, fps),
            read(),
            meta.mediaTime,
            meta.presentedFrames,
          ]);
          if (!v.ended) v.requestVideoFrameCallback(cb);
        };
        v.requestVideoFrameCallback(cb);
        v.onended = () => setTimeout(ok, 200);
        // At most 15 shown frames a second: faster, headless Chrome's drawImage now and then
        // reads the next decoded frame while mediaTime is still this one's (PM P6 I-2: only
        // k+1 seen, at 60 fps and at 2× on 30 fps, never at 0.25×–0.5×). mediaTime is
        // the media timeline, so the frame numbers checked are the same at any rate.
        v.playbackRate = Math.min(1, (15 * den) / num);
        v.play();
      });
      const seeks = [];
      const total = Math.round((v.duration * num) / den);
      let last = -1;
      for (let i = 0; i < 200; i++) {
        let k;
        do k = Math.floor(Math.random() * total);
        while (k === last); // same time: no new frame callback
        last = k;
        await new Promise((ok) => {
          v.requestVideoFrameCallback((_n, meta) => {
            seeks.push([k, frameAt(meta.mediaTime, fps), read()]);
            ok();
          });
          v.currentTime = timeOf(k, fps);
        });
      }
      return { size, played, seeks };
    },
    `/${file}`,
    fps,
    W,
    H,
    [frameAt.toString(), timeOf.toString()],
  );
  await page.close();
  const wrongSize = res.size[0] !== W || res.size[1] !== H;
  const wrongPlay = res.played.filter(([k, shown]) => t[k] !== shown);
  const wrongSeek = res.seeks.filter(
    ([k, at, shown]) => at !== k || t[k] !== shown,
  );
  bad += wrongPlay.length + wrongSeek.length + (wrongSize ? 1 : 0);
  console.log(
    `${file}: ${converted ? "converted" : "as is"}, fps ${fps.join("/")}, ${res.size.join("x")}, ${t.length} frames decoded by ffmpeg; played ${res.played.length} callbacks, mismatches ${wrongPlay.length}; seeks ${res.seeks.length}, mismatches ${wrongSeek.length}`,
  );
  for (const w of [...wrongPlay, ...wrongSeek].slice(0, 5))
    console.log(
      "  e.g.",
      JSON.stringify(w),
      "truth",
      t[w[0]],
      "next",
      t[w[0] + 1],
    );
  if (RATE1.includes(file))
    for (const at of ["callback", "next rAF"]) {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/`);
      const seen = await page.evaluate(
        async (src, fps, W, H, frameAtSrc, at) => {
          const frameAt = (0, eval)(`(${frameAtSrc})`);
          const v = Object.assign(document.createElement("video"), {
            src,
            muted: true,
            preload: "auto",
          });
          document.body.append(v);
          const g = Object.assign(document.createElement("canvas"), {
            width: W,
            height: H,
          }).getContext("2d", { willReadFrequently: true });
          const read = () => {
            g.drawImage(v, 0, 0);
            const d = g.getImageData(0, 0, W, H).data;
            let n = 0;
            for (let b = 0; b < 12; b++)
              if (d[(48 * W + 20 + 40 * b) * 4] > 127) n |= 1 << b;
            return n;
          };
          await new Promise((ok) => (v.oncanplaythrough = ok));
          const seen = [];
          await new Promise((ok) => {
            const cb = (_now, meta) => {
              const k = frameAt(meta.mediaTime, fps);
              if (at === "callback") seen.push([k, read()]);
              else
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => seen.push([k, read()])),
                );
              if (!v.ended) v.requestVideoFrameCallback(cb);
            };
            v.requestVideoFrameCallback(cb);
            v.onended = () => setTimeout(ok, 200);
            v.play();
          });
          return seen;
        },
        `/${file}`,
        fps,
        W,
        H,
        frameAt.toString(),
        at,
      );
      await page.close();
      const by = new Map();
      for (const [k, shown] of seen) {
        const i = t.indexOf(shown, Math.max(0, k - 3));
        const d = i - k;
        const key = i < 0 || d > 3 ? "other" : d > 0 ? `+${d}` : String(d);
        by.set(key, (by.get(key) ?? 0) + 1);
      }
      const ahead = [1, 2, 3].reduce((n, d) => n + (by.get(`+${d}`) ?? 0), 0);
      console.log(
        `  1× ${at}: ${seen.length} callbacks of ${t.length} frames, ahead ${ahead} (${((100 * ahead) / seen.length).toFixed(1)}%), ${JSON.stringify(Object.fromEntries(by))}`,
      );
    }
}
await browser.close();
server.close();
console.log(bad ? `FAIL: ${bad} mismatches` : "OK: 0 mismatches");
process.exit(bad ? 1 : 0);
