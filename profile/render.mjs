// Draws the profile cards as animated SVGs (a light and a dark version of each)
// into profile/cards/, then writes README.md.
//
// GitHub shows README images through its image proxy: no JavaScript, no hover
// and no outside files. Every card therefore carries its own font (JetBrains
// Mono, cut down to the letters it uses) and animates with CSS keyframes only.
// A card can't tell when it scrolls into view, so each one loops: build, hold,
// clear, build again. Without animation (prefers-reduced-motion) every card
// shows its finished state.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as icons from "simple-icons";
import subsetFont from "subset-font";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));

// ---------------------------------------------------------------- data

const dataFile = join(here, "data", "github.json");
const real = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, "utf8")) : null;
const data = real ?? sampleData();
const SAMPLE = !real;

function sampleData() {
  const rnd = rng("sample");
  const days = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  for (let i = 364; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 864e5);
    const busy = rnd() < 0.45;
    days.push({ date: d.toISOString().slice(0, 10), count: busy ? 1 + Math.floor(rnd() * rnd() * 12) : 0 });
  }
  return {
    stats: { commits: 120, prs: 12, issues: 4, stars: 3, repos: 6 },
    languages: [
      { name: "Python", size: 34 }, { name: "HTML", size: 28 }, { name: "JavaScript", size: 23 },
      { name: "TypeScript", size: 8 }, { name: "Go", size: 6 }, { name: "CSS", size: 1 },
    ],
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
    repos: {},
  };
}

// ---------------------------------------------------------------- themes

const THEMES = {
  light: {
    bg: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", sub: "#7A5E5A", tile: "#F7EBE4",
    sq: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
    accent: "#E1141A", strong: "#9A0B10",
    langs: ["#E1141A", "#9A0B10", "#F08A80", "#5A0D12", "#F7C6BF", "#7A5E5A"],
  },
  dark: {
    bg: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", sub: "#A98F8B", tile: "#1B0E0F",
    sq: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    accent: "#FF5A5E", strong: "#FF5A5E",
    langs: ["#FF5A5E", "#E1141A", "#9A1218", "#F08A80", "#5A0D12", "#A98F8B"],
  },
};

// ---------------------------------------------------------------- helpers

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n) => Math.round(n * 100) / 100;
const hash7 = (s) => createHash("sha1").update(s).digest("hex").slice(0, 7);

function rng(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
const mix = (a, b, t) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Seven shades from empty to full, following the theme's square colours.
function shades7(t) {
  return Array.from({ length: 7 }, (_, level) => {
    const pos = (level / 6) * 4;
    const i = Math.min(3, Math.floor(pos));
    return mix(t.sq[i], t.sq[i + 1], pos - i);
  });
}

function fmtDate(iso, withYear = false) {
  const d = new Date(iso + "T00:00:00Z");
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  return `${m} ${d.getUTCDate()}${withYear ? ", " + d.getUTCFullYear() : ""}`;
}

function wrap(text, max) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    if ((line + " " + word).trim().length > max) lines.push(line.trim()), (line = word);
    else line += " " + word;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

// ---------------------------------------------------------------- fonts

const fontDir = join(dirname(require.resolve("@fontsource/jetbrains-mono/package.json")), "files");
const FONT = {
  400: await readFile(join(fontDir, "jetbrains-mono-latin-400-normal.woff2")),
  700: await readFile(join(fontDir, "jetbrains-mono-latin-700-normal.woff2")),
};

async function fontCss(body) {
  const texts = [...body.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  const chars = [...new Set(texts.join("").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"'))].join("") + " ";
  let css = "";
  for (const weight of [400, 700]) {
    const font = await subsetFont(FONT[weight], chars, { targetFormat: "woff2" });
    css += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2")}`;
  }
  return css;
}

// ---------------------------------------------------------------- icons

function iconSvg(item, t, size, x, y) {
  const s = size / 24;
  if (item.icon) {
    const icon = icons["si" + item.icon[0].toUpperCase() + item.icon.slice(1)];
    if (icon) {
      let color = "#" + icon.hex;
      if (t === THEMES.dark && luminance(color) < 0.06) color = t.text;
      if (t === THEMES.light && luminance(color) > 0.8) color = t.text;
      return `<path transform="translate(${x} ${y}) scale(${r1(s)})" fill="${color}" d="${icon.path}"/>`;
    }
  }
  const stroke = `fill="none" stroke="${t.text}" stroke-width="${r1(1.6 / s)}" stroke-linecap="round" stroke-linejoin="round"`;
  const g = (inner) => `<g transform="translate(${x} ${y}) scale(${r1(s)})" ${stroke}>${inner}</g>`;
  switch (item.draw) {
    case "sheet":
      return g(`<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>`);
    case "database":
      return g(`<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>`);
    case "brush":
      return g(`<path d="M20 4 9.5 14.5"/><path d="M8.5 13.5c-2.5 0-4 1.6-4 4 0 1.4-.7 2.3-1.5 2.5 1.2.9 2.7 1 4 1 2.8 0 4.5-1.7 4.5-4.2z"/>`);
    case "globe":
      return g(`<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>`);
    case "linkedin":
      return g(`<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V17M8 7.2v.1M12 17v-6.5M12 13.2c0-1.6 1-2.7 2.5-2.7S17 11.5 17 13.2V17"/>`);
    default:
      return g(`<rect x="4" y="4" width="16" height="16" rx="3"/>`);
  }
}

// ---------------------------------------------------------------- card frame

function baseCss(T) {
  return `
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,monospace}
.p,.f,.fl,.dr,.r,.tw,.sw{transform-box:fill-box;transform-origin:center}
.p{animation:pop ${T}s cubic-bezier(.2,.9,.3,1.25) infinite both}
.f{animation:fade ${T}s ease-out infinite both}
.fl{animation:flip ${T}s cubic-bezier(.3,.9,.3,1.1) infinite both}
.dr{animation:drop ${T}s cubic-bezier(.3,1.4,.5,1) infinite both}
.r{opacity:0;animation:rnd ${T}s linear infinite both}
.tw{transform-origin:0 50%;animation:type ${T}s steps(24,end) infinite both}
@keyframes pop{0%{opacity:0;transform:scale(.25)}4%{opacity:1;transform:scale(1.15)}6.5%{transform:scale(1)}85%{opacity:1;transform:scale(1)}91%,100%{opacity:0;transform:scale(.4)}}
@keyframes fade{0%{opacity:0;transform:translateY(5px)}5%{opacity:1;transform:none}86%{opacity:1;transform:none}92%,100%{opacity:0}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}5%{opacity:1;transform:scaleX(1)}85%{opacity:1;transform:scaleX(1)}91%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-36px)}5%{opacity:1;transform:none}85%{opacity:1;transform:none}91%,100%{opacity:0;transform:translateY(8px)}}
@keyframes rnd{0%,16%{opacity:1}24%,100%{opacity:0}}
@keyframes type{0%{transform:scaleX(0)}14%{transform:scaleX(1)}86%{transform:scaleX(1)}92%,100%{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
}

const d = (s) => `style="animation-delay:${r1(s)}s"`;

function frame(t, w, h) {
  return `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${t.bg}" stroke="${t.border}"/>`;
}

function heading(t, title, cmd, x = 32, y = 44) {
  const cmdX = x + 18 + title.length * 8.4 + 12;
  return `<rect x="${x}" y="${y - 10}" width="10" height="10" rx="2" fill="${t.accent}"/>` +
    `<text x="${x + 18}" y="${y}" font-size="14" font-weight="700" fill="${t.text}">${esc(title)}</text>` +
    (cmd ? `<text x="${r1(cmdX)}" y="${y}" font-size="12" fill="${t.sub}">${esc(cmd)}</text>` : "");
}

function sampleTag(t, w) {
  if (!SAMPLE) return "";
  return `<g><rect x="${w - 132}" y="24" width="104" height="24" rx="12" fill="none" stroke="${t.border}"/>` +
    `<text x="${w - 80}" y="40" font-size="11" text-anchor="middle" fill="${t.sub}">Sample data</text></g>`;
}

async function svg({ w, h, title, T, body, css = "" }) {
  const style = (await fontCss(body)) + baseCss(T) + css;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${style}</style>${body}</svg>\n`;
}

// ---------------------------------------------------------------- the photo

const GLYPHS = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01111 10000 10000 10000 10000 10000 01111", D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01111 10000 10000 10111 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "11111 00100 00100 00100 00100 00100 11111", J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 11001 10101 10011 10001 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 10101 01010", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  " ": "00000 00000 00000 00000 00000 00000 00000",
};

// Reads the photo and returns 40x40 cells: null for background, else 0..1
// brightness. Local contrast is boosted first so glasses, beard and hair
// survive the shrink to 40x40. The background is flooded in from the edges
// through cells that are near-black or near-white (a round avatar's corners
// count as background too).
async function facePixels() {
  const { file, crop, round } = config.photo;
  const G = 40;
  const src = join(here, file);
  const meta = await sharp(src).metadata();
  const boosted = await sharp(src).greyscale().clahe({ width: 48, height: 48, maxSlope: 4 }).png().toBuffer();
  const { data: px } = await sharp(boosted)
    .greyscale()
    .extract({ left: crop.left, top: crop.top, width: crop.size, height: crop.size })
    .resize(G, G, { kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const R = Math.min(meta.width, meta.height) / 2 - 6;
  const outside = (gx, gy) => {
    if (!round) return false;
    const ox = crop.left + ((gx + 0.5) / G) * crop.size - meta.width / 2;
    const oy = crop.top + ((gy + 0.5) / G) * crop.size - meta.height / 2;
    return ox * ox + oy * oy > R * R;
  };
  const plain = (v) => v < 14 || v > 240;
  const bg = new Uint8Array(G * G);
  const stack = [];
  for (let i = 0; i < G; i++) stack.push([i, 0], [i, G - 1], [0, i], [G - 1, i]);
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= G || y >= G) continue;
    const k = y * G + x;
    if (bg[k] || !(outside(x, y) || plain(px[k]))) continue;
    bg[k] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const cells = Array.from(px.subarray(0, G * G), (v, k) => (bg[k] || outside(k % G, Math.floor(k / G)) ? null : v));
  // Spread the face evenly over the shades (rank by brightness).
  const vals = cells.filter((v) => v !== null).sort((a, b) => a - b);
  const rank = (v) => {
    let lo = 0, hi = vals.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; }
    return lo / Math.max(1, vals.length - 1);
  };
  return cells.map((v) => (v === null ? null : rank(v)));
}

const FACE = await facePixels();

// ---------------------------------------------------------------- cards

async function headerCard(t, mode) {
  const W = 1280, H = 420, T = 14;
  const shade = shades7(t);
  const rnd = rng("header");
  let body = frame(t, W, H);

  // Photo: 40x40 squares.
  const P = 9, S = 7.4, X0 = 40, Y0 = 30;
  FACE.forEach((v, i) => {
    const gx = i % 40, gy = Math.floor(i / 40);
    const x = X0 + gx * P, y = Y0 + gy * P;
    body += `<rect x="${x}" y="${y}" width="${S}" height="${S}" rx="1.5" fill="${shade[0]}"/>`;
    if (v === null) return;
    const level = mode === "dark" ? 1 + Math.round(v * 5) : 1 + Math.round((1 - v) * 5);
    body += `<rect class="p" ${d(0.2 + gy * 0.03 + gx * 0.006 + rnd() * 0.15)} x="${x}" y="${y}" width="${S}" height="${S}" rx="1.5" fill="${shade[level]}"/>`;
  });

  // Name: a contribution graph whose squares light up to spell it.
  const name = config.name.toUpperCase();
  const cols = name.length * 6 - 1 + 2, rows = 9;
  const NX = 448, NW = 1240 - NX, NP = r1(Math.min(20, NW / cols)), NS = r1(NP * 0.78), NY = 64;
  const lit = new Set();
  [...name].forEach((ch, li) => {
    const g = (GLYPHS[ch] ?? GLYPHS[" "]).split(" ");
    g.forEach((row, ry) => [...row].forEach((bit, rx) => bit === "1" && lit.add(`${1 + li * 6 + rx},${1 + ry}`)));
  });
  let clip = "";
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x = r1(NX + gx * NP), y = r1(NY + gy * NP);
      body += `<rect x="${x}" y="${y}" width="${NS}" height="${NS}" rx="2" fill="${t.sq[0]}"/>`;
      const level = rnd() < 0.55 ? 1 + Math.floor(rnd() * rnd() * 4) : 0;
      if (level) body += `<rect class="r" ${d(0.4 + rnd() * 0.6)} x="${x}" y="${y}" width="${NS}" height="${NS}" rx="2" fill="${t.sq[level]}"/>`;
      if (lit.has(`${gx},${gy}`)) {
        body += `<rect class="pn" ${d(2.2 + gx * 0.04 + rnd() * 0.08)} x="${x}" y="${y}" width="${NS}" height="${NS}" rx="2" fill="${t.sq[3]}"/>`;
        clip += `<rect x="${x}" y="${y}" width="${NS}" height="${NS}" rx="2"/>`;
      }
    }
  }
  const gw = r1(cols * NP);
  body += `<defs><clipPath id="nm">${clip}</clipPath><linearGradient id="sweep"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === "dark" ? 0.55 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  body += `<g clip-path="url(#nm)"><rect class="sw" x="${NX - 160}" y="${NY}" width="160" height="${r1(rows * NP)}" fill="url(#sweep)"/></g>`;

  const ty = NY + rows * NP + 60;
  body += `<text class="f" ${d(3.6)} x="${NX}" y="${r1(ty)}" font-size="19" font-weight="700" fill="${t.text}">${esc(config.role)}</text>`;
  body += `<g class="f" ${d(3.9)}><rect x="${NX}" y="${r1(ty + 22)}" width="9" height="9" rx="2" fill="${t.accent}"/>` +
    `<text x="${NX + 16}" y="${r1(ty + 31)}" font-size="13" fill="${t.sub}">${esc(config.location)}</text></g>`;
  if (config.website) {
    body += `<text class="f" ${d(4.2)} x="${NX}" y="${r1(ty + 62)}" font-size="13" fill="${t.sub}">↗ ${esc(config.website.replace(/^https?:\/\//, ""))}</text>`;
  }
  // The name clears earlier than the other squares, so it is gone before the
  // random graph comes back at the start of the next loop.
  const css = `.pn{transform-box:fill-box;transform-origin:center;animation:popn ${T}s cubic-bezier(.2,.9,.3,1.25) infinite both}
@keyframes popn{0%{opacity:0;transform:scale(.25)}4%{opacity:1;transform:scale(1.15)}6.5%{transform:scale(1)}62%{opacity:1;transform:scale(1)}68%,100%{opacity:0;transform:scale(.4)}}
.sw{transform-box:view-box;transform-origin:0 0;animation:sw ${T}s ease-in-out infinite both}
@keyframes sw{0%,30%{transform:translateX(0)}46%,100%{transform:translateX(${r1(gw + 320)}px)}}`;
  return svg({ w: W, h: H, T, css, title: `${config.fullName ?? config.name}: ${config.role}, ${config.location}`, body });
}

async function aboutCard(t) {
  const W = 1280, rows = config.about, T = 12, top = 84, rowH = 34;
  const H = top + rows.length * rowH + 20;
  let body = frame(t, W, H) + heading(t, "about", "git log --graph");
  const x = 44, y0 = top, y1 = top + (rows.length - 1) * rowH, len = y1 - y0;
  const step = 0.35, end = 0.4 + rows.length * step;
  body += `<line class="ln" x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" stroke="${t.accent}" stroke-width="2.5" stroke-dasharray="${len}"/>`;
  rows.forEach((row, i) => {
    const y = top + i * rowH, delay = 0.4 + i * step;
    body += i === 0
      ? `<rect class="p" ${d(delay)} x="${x - 6}" y="${y - 6}" width="12" height="12" rx="3" fill="${t.bg}" stroke="${t.accent}" stroke-width="2.2"/>`
      : `<rect class="p" ${d(delay)} x="${x - 6}" y="${y - 6}" width="12" height="12" rx="3" fill="${t.accent}"/>`;
    const head = i === 0 ? `<tspan fill="${t.accent}" font-weight="700">(HEAD -&gt; main) </tspan>` : "";
    body += `<g class="f" ${d(delay + 0.05)}><text x="72" y="${y + 5}" font-size="14" fill="${t.sub}">${hash7(row.message)} ${head}<tspan fill="${t.text}">${esc(row.message)}</tspan></text>` +
      `<text x="${W - 36}" y="${y + 5}" font-size="12" text-anchor="end" fill="${t.sub}">${esc(row.date)}</text></g>`;
  });
  const a = r1((0.3 / T) * 100), b = r1((end / T) * 100);
  const css = `.ln{animation:ln ${T}s linear infinite both}
@keyframes ln{0%,${a}%{stroke-dashoffset:${len}}${b}%,86%{stroke-dashoffset:0}92%,100%{stroke-dashoffset:${-len}}}`;
  const list = rows.map((r) => `${r.message} (${r.date})`).join("; ");
  return svg({ w: W, h: H, T, css, title: `About: ${list}`, body });
}

async function stackCard(t) {
  const W = 1280, T = 11, per = 8, tw = 136, th = 104, gap = 14;
  const rows = Math.ceil(config.stack.length / per);
  const x0 = (W - (per * tw + (per - 1) * gap)) / 2, top = 74;
  const H = top + rows * th + (rows - 1) * gap + 30;
  let body = frame(t, W, H) + heading(t, "stack", `ls ~/stack | wc -l  ${config.stack.length}`);
  config.stack.forEach((item, i) => {
    const x = x0 + (i % per) * (tw + gap), y = top + Math.floor(i / per) * (th + gap);
    body += `<g class="fl" ${d(0.3 + i * 0.12)}><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${t.tile}" stroke="${t.border}"/>` +
      iconSvg(item, t, 34, x + tw / 2 - 17, y + 20) +
      `<text x="${x + tw / 2}" y="${y + 84}" font-size="12" font-weight="700" text-anchor="middle" fill="${t.text}">${esc(item.name)}</text></g>`;
  });
  return svg({ w: W, h: H, T, title: `Stack: ${config.stack.map((s) => s.name).join(", ")}`, body });
}

async function statsCard(t) {
  const W = 630, H = 300, T = 12;
  const s = data.stats;
  const items = [
    ["commits", s.commits, "past year"], ["PRs", s.prs], ["issues", s.issues], ["stars", s.stars], ["repos", s.repos],
  ];
  const max = Math.max(...items.map((i) => i[1]), 1);
  let body = frame(t, W, H) + heading(t, "stats", "gh api user") + sampleTag(t, W);
  const colW = 108, x0 = 45, base = 236, bh = 13, pitch = 16, bw = 46;
  items.forEach(([label, n, note], ti) => {
    const blocks = n === 0 ? 0 : Math.max(1, Math.round((Math.log10(n + 1) / Math.log10(max + 1)) * 8));
    const cx = x0 + ti * colW + colW / 2 - 8;
    for (let j = 0; j < blocks; j++) {
      const level = 1 + Math.min(3, Math.floor((j / Math.max(1, blocks - 1)) * 3.99));
      body += `<rect class="dr" ${d(0.3 + ti * 0.18 + j * 0.08)} x="${cx - bw / 2}" y="${base - (j + 1) * pitch}" width="${bw}" height="${bh}" rx="3" fill="${t.sq[level]}"/>`;
    }
    if (!blocks) body += `<rect x="${cx - bw / 2}" y="${base - pitch}" width="${bw}" height="${bh}" rx="3" fill="none" stroke="${t.border}" stroke-dasharray="3 3"/>`;
    const top = base - Math.max(1, blocks) * pitch - 10;
    body += `<text class="f" ${d(0.5 + ti * 0.18 + blocks * 0.08)} x="${cx}" y="${top}" font-size="18" font-weight="700" text-anchor="middle" fill="${t.text}">${n}</text>`;
    body += `<text x="${cx}" y="${base + 22}" font-size="12" text-anchor="middle" fill="${t.sub}">${label}</text>`;
    if (note) body += `<text x="${cx}" y="${base + 38}" font-size="10" text-anchor="middle" fill="${t.sub}" opacity=".75">${note}</text>`;
  });
  const title = `GitHub stats: ${s.commits} commits in the past year, ${s.prs} pull requests, ${s.issues} issues, ${s.stars} stars, ${s.repos} public repos${SAMPLE ? " (sample data)" : ""}`;
  return svg({ w: W, h: H, T, title, body });
}

function languageShares() {
  const langs = data.languages.filter((l) => l.size > 0);
  const total = langs.reduce((s, l) => s + l.size, 0) || 1;
  let top = langs.slice(0, 5);
  const rest = langs.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) top = [...top, { name: "Other", size: rest }];
  const raw = top.map((l) => (l.size / total) * 100);
  const squares = raw.map(Math.floor);
  let left = 100 - squares.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => left-- > 0 && squares[i]++);
  return top.map((l, i) => ({ name: l.name, pct: raw[i], squares: squares[i] }));
}

async function languagesCard(t) {
  const W = 630, H = 300, T = 12;
  const shares = languageShares();
  let body = frame(t, W, H) + heading(t, "languages", "1 square = 1%") + sampleTag(t, W);
  const P = 19, S = 15.5, X0 = 40, Y0 = 70;
  let k = 0;
  shares.forEach((l, li) => {
    for (let n = 0; n < l.squares; n++, k++) {
      const x = X0 + (k % 10) * P, y = Y0 + Math.floor(k / 10) * P;
      body += `<rect class="p" ${d(0.3 + k * 0.03)} x="${x}" y="${y}" width="${S}" height="${S}" rx="2.5" fill="${t.langs[li % t.langs.length]}"/>`;
    }
  });
  for (; k < 100; k++) {
    body += `<rect x="${X0 + (k % 10) * P}" y="${Y0 + Math.floor(k / 10) * P}" width="${S}" height="${S}" rx="2.5" fill="${t.sq[0]}"/>`;
  }
  shares.forEach((l, i) => {
    const y = 88 + i * 30;
    body += `<g class="f" ${d(0.6 + i * 0.25)}><rect x="270" y="${y - 10}" width="11" height="11" rx="2" fill="${t.langs[i % t.langs.length]}"/>` +
      `<text x="292" y="${y}" font-size="13" fill="${t.text}">${esc(l.name)}</text>` +
      `<text x="${W - 36}" y="${y}" font-size="13" text-anchor="end" fill="${t.sub}">${l.pct.toFixed(1)}%</text></g>`;
  });
  const title = `Languages: ${shares.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(", ")}${SAMPLE ? " (sample data)" : ""}`;
  return svg({ w: W, h: H, T, title, body });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = 0;
  days.forEach((day, i) => {
    if (day.count > 0) {
      if (run === 0) runStart = i;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: i };
    } else run = 0;
  });
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today may not have started yet
  let current = 0, curStart = null;
  while (i >= 0 && days[i].count > 0) current++, (curStart = i), i--;
  return { longest, current, curStart };
}

async function streakCard(t) {
  const W = 1280, H = 254, T = 14;
  const days = data.calendar.days;
  const counts = days.map((x) => x.count).filter((c) => c > 0).sort((a, b) => a - b);
  const q = (p) => counts[Math.min(counts.length - 1, Math.floor(counts.length * p))] ?? 1;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const level = (c) => (c === 0 ? 0 : c <= q1 ? 1 : c <= q2 ? 2 : c <= q3 ? 3 : 4);
  const { longest, current, curStart } = streaks(days);

  let body = frame(t, W, H) + heading(t, "streak", "git log --since=1.year") + sampleTag(t, W);
  const P = 15, S = 12, X0 = 40, Y0 = 88;
  const first = new Date(days[0].date + "T00:00:00Z").getUTCDay();
  const pos = (i) => ({ col: Math.floor((i + first) / 7), row: (i + first) % 7 });
  let lastMonth = -1, lastLabelCol = -9;
  days.forEach((day, i) => {
    const { col, row } = pos(i);
    const x = X0 + col * P, y = Y0 + row * P;
    const m = new Date(day.date + "T00:00:00Z").getUTCMonth();
    if (m !== lastMonth) {
      // Label a month where it starts, unless the last label is too close.
      if (col - lastLabelCol >= 3 && col < 52) {
        body += `<text x="${x}" y="${Y0 - 10}" font-size="11" fill="${t.sub}">${MONTHS[m]}</text>`;
        lastLabelCol = col;
      }
      lastMonth = m;
    }
    const lv = level(day.count);
    body += lv === 0
      ? `<rect x="${x}" y="${y}" width="${S}" height="${S}" rx="2" fill="${t.sq[0]}"/>`
      : `<rect x="${x}" y="${y}" width="${S}" height="${S}" rx="2" fill="${t.sq[0]}"/><rect class="p" ${d(0.2 + col * 0.018)} x="${x}" y="${y}" width="${S}" height="${S}" rx="2" fill="${t.sq[lv]}"/>`;
  });
  if (longest.len > 0) {
    const stepT = Math.min(0.14, 3 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const { col, row } = pos(i);
      const x = X0 + col * P, y = Y0 + row * P;
      body += `<rect class="p" ${d(1.6 + (i - longest.start) * stepT)} x="${x - 1.5}" y="${y - 1.5}" width="${S + 3}" height="${S + 3}" rx="3" fill="${t.strong}" stroke="${t.text}" stroke-width="1.2"/>`;
    }
  }
  // Legend under the graph.
  const ly = Y0 + 7 * P + 26;
  body += `<text x="${X0}" y="${ly}" font-size="11" fill="${t.sub}">Less</text>`;
  t.sq.forEach((c, i) => (body += `<rect x="${X0 + 40 + i * 15}" y="${ly - 10}" width="12" height="12" rx="2" fill="${c}"/>`));
  body += `<text x="${X0 + 40 + 5 * 15 + 6}" y="${ly}" font-size="11" fill="${t.sub}">More</text>`;
  body += `<rect x="${X0 + 160}" y="${ly - 11}" width="14" height="14" rx="3" fill="${t.strong}" stroke="${t.text}" stroke-width="1.2"/><text x="${X0 + 182}" y="${ly}" font-size="11" fill="${t.sub}">longest streak</text>`;

  const span = (a, b) => (a === null ? "" : a === b ? fmtDate(days[a].date) : `${fmtDate(days[a].date)} – ${fmtDate(days[b].date)}`);
  const lastIdx = days.length - 1;
  const blocks = [
    [String(data.calendar.total), "contributions, past year", `${fmtDate(days[0].date, true)} – today`],
    [`${current} ${current === 1 ? "day" : "days"}`, "current streak", current ? span(curStart, days[lastIdx].count ? lastIdx : lastIdx - 1) : "starts with the next commit"],
    [`${longest.len} ${longest.len === 1 ? "day" : "days"}`, "longest streak", span(longest.start, longest.end)],
  ];
  const sx = X0 + 53 * P + 42;
  blocks.forEach(([big, label, note], i) => {
    const y = 96 + i * 56;
    body += `<g class="f" ${d(0.5 + i * 0.3)}><text x="${sx}" y="${y}" font-size="22" font-weight="700" fill="${i === 2 ? t.accent : t.text}">${esc(big)}</text>` +
      `<text x="${sx}" y="${y + 18}" font-size="11" fill="${t.sub}">${esc(label)}${note ? " · " + esc(note) : ""}</text></g>`;
  });
  const title = `Contributions: ${data.calendar.total} in the past year, current streak ${current} ${current === 1 ? "day" : "days"}, longest streak ${longest.len} ${longest.len === 1 ? "day" : "days"}${SAMPLE ? " (sample data)" : ""}`;
  return svg({ w: W, h: H, T, title, body });
}

async function projectsHeading(t) {
  const W = 1280, H = 72;
  const body = frame(t, W, H) + heading(t, "projects", `ls ~/work  ${config.projects.length} case studies`, 32, 42);
  return svg({ w: W, h: H, T: 11, title: "Projects", body });
}

const LANG_COLORS = { Python: "#3572A5", JavaScript: "#F1E05A", TypeScript: "#3178C6", Go: "#00ADD8", HTML: "#E34C26", CSS: "#563D7C" };

async function projectCard(t, p, idx) {
  const W = 630, H = 188, T = 11;
  const repo = data.repos?.[p.repo.toLowerCase()];
  const lang = repo?.language ?? p.language;
  const langColor = repo?.color ?? LANG_COLORS[lang] ?? t.sub;
  const rnd = rng(p.name);
  let body = frame(t, W, H);
  body += `<g class="f" ${d(0.2)}><rect x="32" y="34" width="10" height="10" rx="2" fill="${t.accent}"/>` +
    `<text x="52" y="44" font-size="18" font-weight="700" fill="${t.text}">${esc(p.name)}</text></g>`;
  // A small strip of squares, like a slice of the contribution graph.
  for (let i = 0; i < 8; i++) {
    const lv = 1 + Math.floor(rnd() * 4);
    body += `<rect class="p" ${d(0.3 + i * 0.07)} x="${W - 36 - (8 - i) * 15}" y="32" width="12" height="12" rx="2" fill="${t.sq[lv]}"/>`;
  }
  wrap(p.description, 62).slice(0, 2).forEach((line, i) => {
    body += `<text class="f" ${d(0.5 + i * 0.12)} x="32" y="${84 + i * 22}" font-size="14" fill="${t.text}">${esc(line)}</text>`;
  });
  let x = 32;
  body += `<g class="f" ${d(0.9)}><circle cx="${x + 6}" cy="146" r="6" fill="${langColor}"/><text x="${x + 18}" y="150" font-size="12" fill="${t.sub}">${esc(lang)}</text></g>`;
  x += 18 + lang.length * 7.2 + 18;
  p.tags.forEach((tag, i) => {
    const w = tag.length * 6.6 + 20;
    body += `<g class="f" ${d(1 + i * 0.12)}><rect x="${r1(x)}" y="133" width="${r1(w)}" height="24" rx="12" fill="none" stroke="${t.border}"/>` +
      `<text x="${r1(x + w / 2)}" y="149" font-size="11" text-anchor="middle" fill="${t.sub}">${esc(tag)}</text></g>`;
    x += w + 8;
  });
  body += `<text x="${W - 32}" y="150" font-size="12" text-anchor="end" fill="${t.accent}">case study ↗</text>`;
  return svg({ w: W, h: H, T, title: `${p.name}: ${p.description} (${lang})`, body });
}

async function linkCard(t, l, i) {
  const W = 300, H = 84, T = 10;
  let body = frame(t, W, H);
  body += `<g class="p" ${d(0.2 + i * 0.15)}>${iconSvg(l, t, 26, 26, 29)}</g>`;
  body += `<text class="f" ${d(0.35 + i * 0.15)} x="68" y="48" font-size="16" font-weight="700" fill="${t.text}">${esc(l.label)}</text>`;
  body += `<text x="${W - 26}" y="48" font-size="15" text-anchor="end" fill="${t.sub}">↗</text>`;
  return svg({ w: W, h: H, T, title: l.label, body });
}

async function footerCard(t) {
  const W = 1280, H = 168, T = 10, n = 48, P = 24;
  let body = frame(t, W, H);
  body += `<defs><clipPath id="tw"><rect class="tw" ${d(0.2)} x="32" y="30" width="420" height="28"/></clipPath></defs>`;
  body += `<text x="32" y="50" font-size="15" fill="${t.text}" clip-path="url(#tw)"><tspan fill="${t.accent}">$</tspan> git push origin main</text>`;
  for (let i = 0; i < n; i++) {
    body += `<rect x="${32 + i * P}" y="78" width="${P - 5}" height="16" rx="3" fill="${t.sq[0]}"/>`;
    body += `<rect class="p" ${d(1.8 + i * 0.035)} x="${32 + i * P}" y="78" width="${P - 5}" height="16" rx="3" fill="${t.sq[1 + Math.min(3, Math.floor((i / n) * 4))]}"/>`;
  }
  body += `<text class="f" ${d(3.6)} x="32" y="130" font-size="14" fill="${t.sub}">Writing objects: 100% · <tspan fill="${t.accent}" font-weight="700">Everything up-to-date</tspan></text>`;
  return svg({ w: W, h: H, T, title: "git push origin main: Everything up-to-date", body });
}

// ---------------------------------------------------------------- write

const outDir = join(here, "cards");
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const cards = [];
async function make(name, fn) {
  for (const mode of ["light", "dark"]) {
    await writeFile(join(outDir, `${name}-${mode}.svg`), await fn(THEMES[mode], mode));
  }
  cards.push(name);
}

await make("header", headerCard);
await make("about", aboutCard);
await make("stack", stackCard);
await make("stats", statsCard);
await make("languages", languagesCard);
await make("streak", streakCard);
await make("projects", projectsHeading);
for (const [i, p] of config.projects.entries()) await make(`project-${i + 1}`, (t) => projectCard(t, p, i));
for (const [i, l] of config.links.entries()) await make(`link-${i + 1}`, (t) => linkCard(t, l, i));
await make("footer", footerCard);

// README.md
const pic = (name, alt, width, href) => {
  const p = `profile/cards/${name}`;
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="${p}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="${p}-light.svg"><img alt="${esc(alt)}" src="${p}-dark.svg" width="${width}"></picture>`;
  return href ? `<a href="${esc(href)}">${img}</a>` : img;
};
// Say where each link goes, not just its label.
const linkAlt = (l) => l.url.startsWith("mailto:")
  ? `${l.label}: send an email`
  : `${l.label}: ${l.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}`;
const s = data.stats;
const shares = languageShares();
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead: the daily Action redraws everything. -->
<div align="center">

${pic("header", `${config.fullName ?? config.name}: ${config.role}. ${config.location}.`, "100%", config.website)}

${pic("about", "About: " + config.about.map((r) => r.message).join("; "), "100%")}

${pic("stack", "Stack: " + config.stack.map((x) => x.name).join(", "), "100%")}

${pic("stats", `${s.commits} commits in the past year, ${s.prs} PRs, ${s.issues} issues, ${s.stars} stars, ${s.repos} repos`, "49%")} ${pic("languages", "Languages: " + shares.map((l) => `${l.name} ${l.pct.toFixed(0)}%`).join(", "), "49%")}

${pic("streak", "Contribution graph and streaks for the past year", "100%")}

${pic("projects", "Projects", "100%")}

${config.projects.map((p, i) => pic(`project-${i + 1}`, `${p.name}: ${p.description}`, "49%", p.url)).join(" ")}

${config.links.map((l, i) => pic(`link-${i + 1}`, linkAlt(l), "23%", l.url)).join(" ")}

${pic("footer", "git push origin main: Everything up-to-date", "100%")}

</div>
`;
await writeFile(join(root, "README.md"), readme);

// Local preview: every card in light and dark at GitHub's README width.
const files = (await readdir(outDir)).sort();
const col = (mode) => `<section class="${mode}"><h2>${mode}</h2>${readme
  .replace(/<picture>.*?srcset="([^"]+)-dark\.svg".*?<img alt="([^"]*)" src="[^"]+" width="([^"]+)"><\/picture>/g, (_, p, alt, w) => `<img alt="${alt}" src="../${p}-${mode}.svg" width="${w}">`)
  .replace(/<!--.*?-->/, "")}</section>`;
await writeFile(join(here, "preview.html"), `<!doctype html><meta charset="utf-8"><title>Profile cards preview</title>
<style>body{margin:0;display:flex;gap:24px;padding:24px;background:#888;font:14px system-ui}section{width:830px;padding:24px;border-radius:8px}section div{display:block}img{vertical-align:top;margin:2px 0}.light{background:#fff}.dark{background:#0d1117;color:#fff}a{text-decoration:none}</style>
${col("light")}${col("dark")}`);

console.log(`Rendered ${files.length} cards${SAMPLE ? " with sample data" : ""}.`);
