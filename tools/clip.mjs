#!/usr/bin/env node
// Clip Studio, outil en ligne de commande (Node 18+ et ffmpeg, aucune dépendance).
//
//   node tools/clip.mjs scout  --q "dog jumping" --q "skateboard fall" [--n 6] [--out dossier]
//   node tools/clip.mjs render --id px123456 --text "moi qui..." [--start 2.5] [--dur 9] [--style bande|plein]
//   node tools/clip.mjs render --file ma-video.mp4 --text "..."
//   node tools/clip.mjs request demandes/ma-demande.json --out resultats/ma-demande
//
// Clés : variables d'environnement PEXELS_API_KEY et/ou PIXABAY_API_KEY.
//
// scout  : cherche des clips où il se passe une action, mesure le mouvement image par image,
//          trouve le moment fort et propose une coupe de 7 à 12 s (moment fort vers 3 s).
//          Produit scout.json + une planche de 8 images par clip, pour écrire la phrase qui colle.
// render : coupe le clip, le met en 1080x1920 et incruste la phrase en haut du début à la fin.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const W = 1080, H = 1920, FPS = 30;
const GUIDE = { minDur: 7, maxDur: 12, defDur: 9, peakAt: 3, minChars: 70, maxChars: 100 };

// Requêtes d'action par défaut : on cherche ce qui se passe, pas un sujet.
const ACTION_QUERIES = [
  "dog jumping", "cat jumping", "person falling", "skateboard trick", "slipping on ice",
  "kid jumping in puddle", "dog running fast", "bike jump", "wave crashing on person", "goat jumping",
];

/* ---------------- utilitaires ---------------- */

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const k = a.slice(2), v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    if (k in out) out[k] = [].concat(out[k], v); else out[k] = v;
  }
  return out;
}
const list = (v) => (v == null ? [] : [].concat(v)).flatMap((s) => String(s).split(",")).map((s) => s.trim()).filter(Boolean);
const slug = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "clip";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const log = (...a) => console.error(...a);

function run(cmd, args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", capture ? "pipe" : "ignore", "pipe"] });
    let out = "", err = "";
    p.stdout?.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error(`${cmd} introuvable (${e.message}). Installe ffmpeg.`)));
    p.on("close", (code) => (code === 0 ? resolve(out || err) : reject(new Error(`${cmd} a échoué (${code}) :\n${err.slice(-1500)}`))));
  });
}

async function probe(file) {
  const j = JSON.parse(await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], { capture: true }));
  const v = j.streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("Pas de piste vidéo dans " + file);
  let w = +v.width, h = +v.height;
  const rot = Math.abs(+(v.tags?.rotate || v.side_data_list?.find((s) => s.rotation != null)?.rotation || 0));
  if (rot === 90 || rot === 270) [w, h] = [h, w];
  return { w, h, dur: +(j.format.duration || v.duration || 0), audio: j.streams.some((s) => s.codec_type === "audio") };
}

async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  const r = await fetch(url, { headers: { "User-Agent": "clip-studio" } });
  if (!r.ok) throw new Error(`Téléchargement impossible (${r.status}) : ${url}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return file;
}

function findFont(kind) {
  const env = process.env[kind === "plein" ? "CLIP_FONT_PLEIN" : "CLIP_FONT"] || process.env.CLIP_FONT;
  const local = kind === "plein" ? ["Anton-Regular.ttf"] : ["LiberationSans-Bold.ttf", "Montserrat-ExtraBold.ttf"];
  const cands = [
    env,
    ...local.map((f) => path.join(HERE, "fonts", f)),
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
  ].filter(Boolean);
  const f = cands.find((p) => fs.existsSync(p));
  if (!f) throw new Error("Aucune police trouvée. Donne-en une avec --font chemin.ttf");
  return f;
}
// Échappe un chemin ou une valeur pour un graphe de filtres ffmpeg.
const fesc = (s) => String(s).replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/* ---------------- sources ---------------- */

const SOURCES = {
  pexels: {
    key: () => process.env.PEXELS_API_KEY,
    map(v) {
      const files = v.video_files.filter((f) => f.file_type === "video/mp4" && f.width && f.height);
      const short = (f) => Math.min(f.width, f.height);
      const sd = [...files].sort((a, b) => Math.abs(short(a) - 480) - Math.abs(short(b) - 480))[0];
      const hd = [...files].filter((f) => short(f) <= 1440).sort((a, b) => Math.abs(short(a) - 1080) - Math.abs(short(b) - 1080))[0] || sd;
      return { id: "px" + v.id, source: "Pexels", dur: v.duration, w: v.width, h: v.height, sd: sd?.link, hd: hd?.link,
        credit: v.user?.name || "", page: v.url };
    },
    async search(q, n) {
      const u = new URL("https://api.pexels.com/videos/search");
      u.search = new URLSearchParams({ query: q, per_page: String(Math.min(80, n * 3)), size: "medium" });
      const r = await fetch(u, { headers: { Authorization: this.key() } });
      if (!r.ok) throw new Error("Pexels a répondu " + r.status);
      return (await r.json()).videos.map((v) => this.map(v));
    },
    async get(id) {
      const r = await fetch("https://api.pexels.com/videos/videos/" + id, { headers: { Authorization: this.key() } });
      if (!r.ok) throw new Error("Pexels a répondu " + r.status + " pour la vidéo " + id);
      return this.map(await r.json());
    },
  },
  pixabay: {
    key: () => process.env.PIXABAY_API_KEY,
    map(v) {
      const V = v.videos, pick = (...ks) => ks.map((k) => V[k]).find((f) => f?.url);
      // medium = 1080p; large peut être du 4K, trop lourd.
      const hd = pick("medium", "large", "small"), sd = pick("small", "tiny", "medium");
      return { id: "pb" + v.id, source: "Pixabay", dur: v.duration, w: hd.width, h: hd.height, sd: sd.url, hd: hd.url,
        credit: v.user || "", page: v.pageURL };
    },
    async search(q, n) {
      const u = new URL("https://pixabay.com/api/videos/");
      u.search = new URLSearchParams({ key: this.key(), q, per_page: String(clamp(n * 3, 3, 200)), safesearch: "true" });
      const r = await fetch(u);
      if (!r.ok) throw new Error("Pixabay a répondu " + r.status);
      return (await r.json()).hits.map((v) => this.map(v));
    },
    async get(id) {
      const u = new URL("https://pixabay.com/api/videos/");
      u.search = new URLSearchParams({ key: this.key(), id });
      const r = await fetch(u);
      if (!r.ok) throw new Error("Pixabay a répondu " + r.status + " pour la vidéo " + id);
      const hit = (await r.json()).hits[0];
      if (!hit) throw new Error("Vidéo Pixabay introuvable : " + id);
      return this.map(hit);
    },
  },
};

/* ---------------- YouTube (Creative Commons seulement) ---------------- */

const YT_CC = "EgIwAQ%3D%3D"; // filtre « Creative Commons » de la recherche YouTube
function ytArgs() {
  const a = ["--no-warnings", "--no-progress"];
  if (process.env.YT_COOKIES_FILE && fs.existsSync(process.env.YT_COOKIES_FILE)) a.push("--cookies", process.env.YT_COOKIES_FILE);
  return a;
}
const isCC = (lic) => /creative commons/i.test(lic || "");

const youtube = {
  async search(q, n) {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=${YT_CC}`;
    const j = JSON.parse(await run("yt-dlp", [...ytArgs(), "--flat-playlist", "-J", "--playlist-end", String(n * 2), url], { capture: true }));
    return (j.entries || []).filter((e) => e.id && e.duration && e.duration >= 5 && e.duration <= 900).slice(0, n)
      .map((e) => ({ id: "yt" + e.id, source: "YouTube", dur: e.duration, title: e.title, credit: e.channel || e.uploader || "",
        page: "https://www.youtube.com/watch?v=" + e.id }));
  },
  // Infos complètes + vérification de la licence : on refuse tout ce qui n'est pas Creative Commons.
  async get(id) {
    const page = "https://www.youtube.com/watch?v=" + id;
    const j = JSON.parse(await run("yt-dlp", [...ytArgs(), "-J", "--skip-download", page], { capture: true }));
    if (!isCC(j.license)) throw new Error(`Licence non Creative Commons (${j.license || "standard YouTube"}) : ${page}`);
    return { id: "yt" + id, source: "YouTube", dur: j.duration, w: j.width, h: j.height, title: j.title,
      credit: j.channel || j.uploader || "", page, license: j.license };
  },
  async download(id, file, maxH) {
    if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
    const fmt = maxH <= 480 ? `bv*[height<=${maxH}][ext=mp4]/bv*[height<=${maxH}]/b[height<=${maxH}]/w`
      : `bv*[height<=${maxH}][ext=mp4]+ba[ext=m4a]/bv*[height<=${maxH}]+ba/b[height<=${maxH}]/b`;
    await run("yt-dlp", [...ytArgs(), "-f", fmt, "--merge-output-format", "mp4", "-o", file, "https://www.youtube.com/watch?v=" + id]);
    if (!fs.existsSync(file)) throw new Error("yt-dlp n'a rien téléchargé pour " + id);
    return file;
  },
};

const activeSources = () => Object.entries(SOURCES).filter(([, s]) => s.key()).map(([n]) => n);

async function lookup(id) {
  if (id.startsWith("yt")) return youtube.get(id.slice(2));
  const src = id.startsWith("px") ? SOURCES.pexels : id.startsWith("pb") ? SOURCES.pixabay : null;
  if (!src) throw new Error("Identifiant inconnu (doit commencer par px ou pb) : " + id);
  if (!src.key()) throw new Error("Clé manquante pour " + id);
  return src.get(id.slice(2));
}

/* ---------------- détection du moment fort ---------------- */

// Mouvement image par image (différence moyenne entre deux images, 10 i/s, en petit).
async function motionCurve(file) {
  const out = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf",
    "fps=10,scale=160:-2,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
    "-f", "null", "-"], { capture: true });
  const pts = [];
  let t = null;
  for (const line of out.split("\n")) {
    const m = line.match(/pts_time:([\d.]+)/);
    if (m) t = +m[1];
    const y = line.match(/YAVG=([\d.eE+-]+)/);
    if (y && t != null) pts.push({ t, v: +y[1] });
  }
  return pts;
}

// Changements de plan (coupes franches) détectés par ffmpeg.
async function sceneCuts(file) {
  const out = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", "fps=10,scale=320:-2,scdet=t=7", "-f", "null", "-"]);
  return [...out.matchAll(/lavfi\.scd\.time: ([\d.]+)/g)].map((m) => +m[1]);
}

// Trouve le moment fort, en restant dans un seul plan : un mème marche avec une action continue,
// pas avec un montage de plusieurs plans.
function analyse(curve, dur, wantDur = GUIDE.defDur, sceneTimes = [], maxMoments = 1) {
  if (curve.length < 5) return null;
  const v = curve.map((p) => p.v);
  // Une coupe de montage = un pic isolé sur une seule image : on l'enlève.
  const cuts = new Set(sceneTimes.map((t) => round(t, 1)));
  for (let i = 1; i < v.length - 1; i++) {
    const around = (v[i - 1] + v[i + 1]) / 2;
    if (v[i] > 12 && v[i] > 4 * (around + 0.5)) cuts.add(round(curve[i].t, 1));
  }
  const cutList = [...cuts].sort((a, b) => a - b);
  // On efface le mouvement autour de chaque coupe (fondus compris).
  curve.forEach((p, i) => { if (cutList.some((c) => Math.abs(p.t - c) <= 0.35)) v[i] = 0; });
  // Lissage sur 0,5 s.
  const s = v.map((_, i) => { let a = 0, n = 0; for (let j = i - 2; j <= i + 2; j++) if (v[j] != null) { a += v[j]; n++; } return a / n; });
  const sorted = [...s].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
  const bounds = [0, ...cutList.filter((c) => c > 0.2 && c < dur - 0.2), dur];
  const d = clamp(Math.min(wantDur, dur), Math.min(GUIDE.minDur, dur), GUIDE.maxDur);

  const moment = (ip) => {
    const peak = s[ip], tPeak = curve[ip].t;
    // Le plan qui contient le moment fort.
    let shotStart = 0, shotEnd = dur;
    for (let i = 0; i < bounds.length - 1; i++) if (tPeak >= bounds[i] && tPeak <= bounds[i + 1]) { shotStart = bounds[i]; shotEnd = bounds[i + 1]; }
    // Début : moment fort vers 3 s, sans sortir du plan si possible, puis sans sortir du fichier.
    let start = clamp(tPeak - GUIDE.peakAt, shotStart, Math.max(shotStart, shotEnd - d));
    start = clamp(start, 0, Math.max(0, dur - d));
    const cutsIn = cutList.filter((c) => c > start + 0.2 && c < start + d - 0.2);
    // Score : à quel point le moment fort ressort du reste (une action), et son intensité.
    // Chaque coupe dans la vidéo finale le divise, et un plan trop court pour le format aussi.
    let score = (peak - median) * 2 + peak * 0.5;
    score *= 0.5 ** cutsIn.length;
    if (dur < GUIDE.minDur) score *= 0.6;
    return { score: round(score, 1), peak: round(peak, 1), calm: round(median, 1), tPeak: round(tPeak, 1), start: round(start, 1),
      dur: round(d, 1), peakInClip: round(tPeak - start, 1), shot: [round(shotStart, 1), round(shotEnd, 1)], cutsInClip: cutsIn.length };
  };
  // Les meilleurs moments, à au moins 12 s l'un de l'autre (utile pour les longues vidéos YouTube).
  const moments = [], used = new Set();
  for (let k = 0; k < maxMoments; k++) {
    let ip = -1; s.forEach((x, i) => { if (!used.has(i) && (ip < 0 || x > s[ip])) ip = i; });
    if (ip < 0 || (k > 0 && s[ip] <= median)) break;
    moments.push(moment(ip));
    curve.forEach((p, i) => { if (Math.abs(p.t - curve[ip].t) < 12) used.add(i); });
  }
  moments.sort((a, b) => b.score - a.score);
  return { ...moments[0], cuts: cutList, moments };
}

async function contactSheet(file, start, dur, out, font) {
  const step = dur / 8;
  await run("ffmpeg", ["-hide_banner", "-y", "-ss", String(start), "-t", String(dur), "-i", file, "-an", "-vf",
    `fps=1/${step},scale=360:360:force_original_aspect_ratio=decrease,pad=360:360:(ow-iw)/2:(oh-ih)/2:color=black,` +
    `drawtext=fontfile='${fesc(font)}':text='%{pts\\:hms}':x=8:y=8:fontsize=26:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=4x2`,
    "-frames:v", "1", "-q:v", "4", out]);
}

/* ---------------- texte ---------------- */

// Largeur approximative d'un caractère (en fraction de la taille de police) pour couper les lignes.
function charW(c, condensed) {
  let w;
  if (" \u00a0".includes(c)) w = 0.28;
  else if ("iljtfrI.,;:'!|’".includes(c)) w = 0.3;
  else if ("mwMW@".includes(c)) w = 0.88;
  else if (/[A-ZÀ-ÖØ-Þ0-9]/.test(c)) w = 0.7;
  else w = 0.58;
  return condensed ? w * 0.72 : w;
}
function wrap(text, size, maxW, condensed) {
  // Espaces insécables du français : « reste collé au mot qui suit, » ? ! : ; au mot qui précède.
  const t0 = text.trim().replace(/«\s+/g, "«\u00a0").replace(/\s+([»?!:;])/g, "\u00a0$1");
  const words = t0.split(/[ \t\n]+/), lines = [];
  let cur = "";
  const width = (s) => [...s].reduce((a, c) => a + charW(c, condensed) * size, 0);
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (width(t) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/* ---------------- commandes ---------------- */

async function scout(opts) {
  // Sources : --sources youtube,pixabay,pexels (défaut : les banques dont on a la clé).
  const wanted = list(opts.sources);
  const names = wanted.length ? wanted : activeSources();
  for (const n of names) if (n !== "youtube" && !SOURCES[n]?.key()) throw new Error("Source inconnue ou clé manquante : " + n);
  if (!names.length) throw new Error("Aucune source : définis PIXABAY_API_KEY ou PEXELS_API_KEY, ou utilise --sources youtube.");
  const queries = list(opts.q).length ? list(opts.q) : ACTION_QUERIES.slice(0, 4);
  const n = +(opts.n || 6), outDir = opts.out || path.join("out", "scout-" + slug(queries[0]));
  const cache = opts.cache || path.join(os.tmpdir(), "clip-studio-cache");
  fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(cache, { recursive: true });
  const font = findFont("bande");

  const seen = new Set(), cands = [], errors = [];
  const fail = (msg) => { errors.push(msg.slice(0, 600)); log("! " + msg); };
  for (const q of queries) {
    for (const name of names) {
      try {
        const vids = name === "youtube" ? await youtube.search(q, n)
          : (await SOURCES[name].search(q, n)).filter((v) => v.sd && v.dur >= 5 && v.dur <= 60);
        let taken = 0;
        for (const v of vids) if (!seen.has(v.id) && taken < n) { seen.add(v.id); cands.push({ ...v, query: q }); taken++; }
      } catch (e) { fail(`${name} « ${q} » : ${e.message}`); }
    }
  }
  log(`${cands.length} clips à analyser…`);
  const results = [];
  for (const [i, c] of cands.entries()) {
    try {
      let f;
      if (c.source === "YouTube") {
        Object.assign(c, await youtube.get(c.id.slice(2)), { query: c.query });
        f = await youtube.download(c.id.slice(2), path.join(cache, c.id + "-sd.mp4"), 360);
      } else f = await download(c.sd, path.join(cache, c.id + "-sd.mp4"));
      const a = analyse(await motionCurve(f), c.dur, GUIDE.defDur, await sceneCuts(f), c.dur > 40 ? 3 : 1);
      if (!a) continue;
      for (const [k, m] of a.moments.entries()) {
        const key = a.moments.length > 1 ? `${c.id}-${k + 1}` : c.id;
        const sheet = `planche-${key}.jpg`;
        await contactSheet(f, m.start, m.dur, path.join(outDir, sheet), font);
        results.push({ ...c, srcDur: c.dur, ...m, cuts: a.cuts, sheet, moment: a.moments.length > 1 ? k + 1 : undefined });
        log(`[${i + 1}/${cands.length}] ${key} « ${c.query} » score ${m.score} (moment fort à ${m.tPeak}s)`);
      }
    } catch (e) { fail(`${c.id} : ${e.message}`); }
  }
  results.sort((a, b) => b.score - a.score);
  const report = { createdAt: new Date().toISOString(), queries, errors, results: results.map(({ sd, hd, ...r }) => r) };
  fs.writeFileSync(path.join(outDir, "scout.json"), JSON.stringify(report, null, 2));
  const md = [`# Repérage : ${queries.join(", ")}`, "",
    "Classés du plus d'action au plus calme. Regarde la planche, écris la phrase qui colle à ce qui s'y passe, puis :", "",
    "`node tools/clip.mjs render --id <id> --start <début> --dur <durée> --text \"...\"`", "",
    ...results.map((r, i) => `## ${i + 1}. ${r.id}${r.moment ? " (moment " + r.moment + ")" : ""} : score ${r.score}\n\n« ${r.query} », ${r.source} (${r.credit}${r.license ? ", " + r.license : ""}), ${r.title ? "« " + r.title + " », " : ""}${r.w}x${r.h}, ${r.srcDur}s. ` +
      `Moment fort à ${r.tPeak}s; coupe proposée : début ${r.start}s, durée ${r.dur}s (moment fort à ${r.peakInClip}s du clip).` +
      `${r.cutsInClip ? ` ⚠ ${r.cutsInClip} changement(s) de plan dans la coupe.` : ""}\n\n![${r.id}](${r.sheet})\n`)].join("\n");
  fs.writeFileSync(path.join(outDir, "README.md"), md);
  log(`→ ${path.join(outDir, "README.md")}`);
  return report;
}

async function render(opts) {
  const text = String(opts.text || "").trim();
  if (!text) throw new Error("--text est obligatoire (la phrase du mème).");
  const style = opts.style || "bande";
  if (!["bande", "plein"].includes(style)) throw new Error("--style doit être bande ou plein");
  const cache = opts.cache || path.join(os.tmpdir(), "clip-studio-cache");
  fs.mkdirSync(cache, { recursive: true });

  let input, meta = {};
  if (opts.file) input = opts.file;
  else if (opts.url) input = await download(opts.url, path.join(cache, slug(opts.url) + ".mp4"));
  else if (opts.id) {
    meta = await lookup(opts.id);
    input = meta.source === "YouTube" ? await youtube.download(meta.id.slice(2), path.join(cache, meta.id + "-hd.mp4"), 1080)
      : await download(meta.hd, path.join(cache, meta.id + "-hd.mp4"));
  }
  else throw new Error("Donne --id, --file ou --url.");
  const info = await probe(input);

  let start = opts.start != null ? +opts.start : null, dur = opts.dur != null ? +opts.dur : null;
  if (start == null) { // pas de coupe donnée : on cherche le moment fort nous-mêmes
    const a = analyse(await motionCurve(input), info.dur, dur || GUIDE.defDur, await sceneCuts(input));
    if (a) { start = a.start; dur = dur || a.dur; log(`Moment fort détecté à ${a.tPeak}s → début ${a.start}s`); }
  }
  start = clamp(start || 0, 0, Math.max(0, info.dur - 1));
  dur = clamp(dur || GUIDE.defDur, 1, info.dur - start);

  const warn = [];
  if (dur < GUIDE.minDur || dur > GUIDE.maxDur) warn.push(`durée ${round(dur, 1)}s hors du guide (${GUIDE.minDur} à ${GUIDE.maxDur}s)`);
  if (text.length < GUIDE.minChars || text.length > GUIDE.maxChars) warn.push(`phrase de ${text.length} caractères (guide : ${GUIDE.minChars} à ${GUIDE.maxChars})`);
  warn.forEach((w) => log("! " + w));

  const font = opts.font || findFont(style);
  const condensed = /anton|condensed|oswald|bebas/i.test(path.basename(font));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clip-txt-"));
  const filters = [];
  const draw = (lines, size, color, y0, lh, extra) => lines.map((l, i) => {
    const tf = path.join(tmp, `l${filters.length}-${i}.txt`);
    fs.writeFileSync(tf, l);
    return `drawtext=fontfile='${fesc(font)}':textfile='${fesc(tf)}':expansion=none:fontsize=${size}:fontcolor=${color}` +
      `:x=(w-text_w)/2:y=${Math.round(y0 + i * lh)}${extra}`;
  });

  if (style === "bande") {
    // Fond blanc, phrase noire en haut, clip en dessous (format mème classique).
    const size = +(opts.size || 62), lh = Math.round(size * 1.25), maxW = W - 120;
    const lines = wrap(text, size, maxW, condensed);
    const textH = lines.length * lh;
    const crop = opts.crop || (info.w > info.h ? "4:3" : "none");
    const [cw, ch] = crop === "none" ? [info.w, info.h] : crop.split(":").map(Number);
    const ar = crop === "none" ? info.w / info.h : cw / ch;
    let vw = W, vh = Math.round(W / ar / 2) * 2;
    const maxVh = H - textH - 260;
    if (vh > maxVh) { vh = Math.floor(maxVh / 2) * 2; vw = Math.round(vh * ar / 2) * 2; }
    const gap = 50, block = textH + gap + vh;
    const top = Math.round(clamp((H - block) / 2 - 60, 140, H - block));
    const vy = top + textH + gap;
    const cropF = crop === "none" ? "" : `crop='min(iw,ih*${ar})':'min(ih,iw/${ar})',`;
    filters.push(`[0:v]${cropF}scale=${vw}:${vh}:force_original_aspect_ratio=increase,crop=${vw}:${vh},setsar=1,fps=${FPS}[v]`);
    filters.push(`color=white:s=${W}x${H}:r=${FPS}:d=${dur}[bg]`);
    filters.push(`[bg][v]overlay=(W-w)/2:${vy}:shortest=1,` + draw(lines, size, "black", top, lh, "").join(",") + ",format=yuv420p[out]");
  } else {
    // Plein écran, phrase blanche avec contour noir en haut.
    const size = +(opts.size || (condensed ? 84 : 70)), lh = Math.round(size * 1.2), maxW = W - 140;
    const lines = wrap(text, size, maxW, condensed);
    const x = opts.x != null ? clamp(+opts.x, 0, 1) : 0.5; // où cadrer dans un clip paysage (0 = gauche, 1 = droite)
    filters.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})*${x}:(ih-${H})/2,setsar=1,fps=${FPS},` +
      draw(lines, size, "white", 230, lh, `:borderw=${Math.round(size / 11)}:bordercolor=black`).join(",") + ",format=yuv420p[out]");
  }

  const outFile = opts.out || path.join("out", slug(text) + ".mp4");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const args = ["-hide_banner", "-y", "-ss", String(start), "-t", String(dur), "-i", input];
  const keepAudio = info.audio && !opts.mute;
  if (!keepAudio) args.push("-f", "lavfi", "-t", String(dur), "-i", "anullsrc=r=44100:cl=stereo");
  args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-map", keepAudio ? "0:a:0" : "1:a:0",
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-t", String(dur), "-movflags", "+faststart", outFile);
  await run("ffmpeg", args);
  fs.rmSync(tmp, { recursive: true, force: true });

  const result = { file: outFile, text, chars: text.length, start: round(start, 2), dur: round(dur, 2), style,
    source: meta.source || "fichier", id: meta.id, credit: meta.credit, page: meta.page, license: meta.license, title: meta.title,
    // À mettre dans la description du post (obligatoire pour les vidéos YouTube Creative Commons).
    attribution: meta.source === "YouTube" ? `Vidéo : « ${meta.title} » par ${meta.credit} (${meta.page}), licence CC BY` : undefined,
    warnings: warn };
  fs.writeFileSync(outFile.replace(/\.mp4$/i, "") + ".json", JSON.stringify(result, null, 2));
  log(`→ ${outFile}`);
  return result;
}

// Une demande JSON (utilisée par le workflow GitHub) : { "mode": "scout" | "render", ...options }.
async function request(file, outDir) {
  const req = JSON.parse(fs.readFileSync(file, "utf8"));
  const dir = outDir || path.join("resultats", path.basename(file, ".json"));
  fs.mkdirSync(dir, { recursive: true });
  try {
    const res = req.mode === "render"
      ? await render({ ...req, out: path.join(dir, (req.name ? slug(req.name) : "clip") + ".mp4") })
      : await scout({ ...req, out: dir });
    fs.writeFileSync(path.join(dir, "statut.json"), JSON.stringify({ ok: true, mode: req.mode || "scout", at: new Date().toISOString() }, null, 2));
    return res;
  } catch (e) {
    fs.writeFileSync(path.join(dir, "statut.json"), JSON.stringify({ ok: false, error: e.message, at: new Date().toISOString() }, null, 2));
    throw e;
  }
}

const HELP = `Clip Studio (ligne de commande)
  scout   --q "dog jumping" [--q ...] [--n 6] [--sources youtube,pixabay,pexels] [--out dossier]
  render  (--id px123 | --id ytVIDEOID | --file video.mp4 | --url https://...) --text "phrase"
          [--start s] [--dur 7-12] [--style bande|plein] [--crop 4:3|1:1|none] [--x 0-1] [--out f.mp4]
  analyse --file video.mp4          (moment fort d'un fichier local)
  request demandes/x.json [--out dossier]
Clés : PEXELS_API_KEY, PIXABAY_API_KEY`;

const [cmd, ...rest] = process.argv.slice(2);
const opts = parseArgs(rest);
try {
  let res;
  if (cmd === "scout") res = await scout(opts);
  else if (cmd === "render") res = await render(opts);
  else if (cmd === "request") res = await request(opts._[0], opts.out);
  else if (cmd === "analyse") { const i = await probe(opts.file); res = analyse(await motionCurve(opts.file), i.dur, +(opts.dur || GUIDE.defDur), await sceneCuts(opts.file)); }
  else { console.log(HELP); process.exit(cmd ? 1 : 0); }
  console.log(JSON.stringify(res, null, 2));
} catch (e) {
  log("Erreur : " + e.message);
  process.exit(1);
}
