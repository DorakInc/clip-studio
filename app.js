{
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d = "") { try { return localStorage.getItem("clip:" + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("clip:" + k, v); } catch {} },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/* ---------- Sources ---------- */
const SOURCES = {
  async pexels(q, page, ori) {
    const key = $("kPexels").value.trim();
    if (!key) return null;
    const u = new URL("https://api.pexels.com/videos/search");
    u.search = new URLSearchParams({ query: q, page, per_page: 20, ...(ori ? { orientation: ori } : {}) });
    const r = await fetch(u, { headers: { Authorization: key } });
    if (!r.ok) throw new Error("Pexels a répondu " + r.status + (r.status === 401 ? " (clé invalide)" : ""));
    const j = await r.json();
    return j.videos.map((v) => {
      const files = v.video_files.filter((f) => f.file_type === "video/mp4" && f.width);
      files.sort((a, b) => Math.abs(a.height - 1280) - Math.abs(b.height - 1280));
      const f = files[0] || v.video_files[0];
      return { id: "px" + v.id, src: "Pexels", thumb: v.image, url: f.link, w: f.width, h: f.height,
        dur: v.duration, by: v.user?.name || "", page: v.url };
    });
  },
  async pixabay(q, page, ori) {
    const key = $("kPixabay").value.trim();
    if (!key) return null;
    const u = new URL("https://pixabay.com/api/videos/");
    u.search = new URLSearchParams({ key, q, page, per_page: 20, safesearch: "true" });
    const r = await fetch(u);
    if (!r.ok) throw new Error("Pixabay a répondu " + r.status);
    const j = await r.json();
    return j.hits.map((v) => {
      const f = v.videos.medium?.url ? v.videos.medium : v.videos.large?.url ? v.videos.large : v.videos.small;
      return { id: "pb" + v.id, src: "Pixabay", thumb: f.thumbnail || v.videos.tiny?.thumbnail, url: f.url,
        w: f.width, h: f.height, dur: v.duration, by: v.user || "", page: v.pageURL };
    }).filter((v) => !ori || (ori === "portrait" ? v.h > v.w : ori === "landscape" ? v.w > v.h : true));
  },
};

/* ---------- Search ---------- */
let results = [], page = 1, lastQ = "", current = null;

async function search(reset) {
  const q = $("q").value.trim();
  if (!q) return;
  if (reset) { page = 1; results = []; lastQ = q; }
  const which = $("src").value, ori = $("ori").value;
  const names = which === "all" ? Object.keys(SOURCES) : [which];
  $("smsg").textContent = "Recherche…";
  const out = await Promise.allSettled(names.map((n) => SOURCES[n](q, page, ori)));
  const errs = [], got = [];
  let keyed = 0;
  out.forEach((o, i) => {
    if (o.status === "rejected") errs.push(names[i] + " : " + (o.reason?.message || "erreur réseau"));
    else if (o.value) { keyed++; got.push(...o.value); }
  });
  if (!keyed && !errs.length) {
    $("keys").open = true;
    $("smsg").textContent = "Ajoute au moins une clé API (Pexels ou Pixabay) pour chercher.";
    return;
  }
  // interleave sources so both show up at the top
  const bySrc = {};
  got.forEach((v) => (bySrc[v.src] ||= []).push(v));
  const lists = Object.values(bySrc), mixed = [];
  for (let i = 0; lists.some((l) => l[i]); i++) lists.forEach((l) => l[i] && mixed.push(l[i]));
  results.push(...mixed);
  $("smsg").textContent = errs.length ? errs.join(" · ") : results.length ? results.length + " vidéos" : "Aucun résultat.";
  $("more").hidden = !got.length;
  renderGrid();
}

function renderGrid() {
  $("grid").innerHTML = results.map((v, i) =>
    `<button class="tile${current && current.id === v.id ? " sel" : ""}" data-i="${i}" type="button" aria-label="Vidéo ${esc(v.src)} de ${esc(v.by)}">
      <img src="${esc(v.thumb)}" alt="" loading="lazy"><span>${esc(v.src)} · ${Math.round(v.dur)} s</span></button>`).join("");
}

/* ---------- Editor ---------- */
let objUrl = null;
function choose(v) {
  current = v;
  const st = $("stage");
  st.querySelector(".empty")?.remove();
  let vid = st.querySelector("video");
  if (!vid) { vid = document.createElement("video"); vid.loop = vid.playsInline = vid.controls = true; st.prepend(vid); }
  vid.src = v.url;
  vid.play().catch(() => {});
  $("credit").innerHTML = v.page
    ? `Vidéo de ${esc(v.by)} sur <a href="${esc(v.page)}" target="_blank" rel="noopener">${esc(v.src)}</a>`
    : "Ta propre vidéo";
  $("emsg").textContent = "";
  renderGrid();
}

function syncOverlay() {
  $("ovT").textContent = $("tTop").value;
  $("ovB").textContent = $("tBot").value;
  const n = fullCaption().length;
  $("cnt").textContent = n + " / 2200";
  $("cnt").classList.toggle("over", n > 2200);
  for (const id of ["tTop", "tBot", "cap", "tags"]) store.set(id, $(id).value);
}
function fullCaption() {
  const tags = $("tags").value.trim().split(/[\s,]+/).filter(Boolean).map((t) => (t.startsWith("#") ? t : "#" + t)).join(" ");
  return [$("cap").value.trim(), tags].filter(Boolean).join("\n\n");
}

async function getBlob(v) {
  if (v.blob) return v.blob;
  const r = await fetch(v.url);
  if (!r.ok) throw new Error("téléchargement " + r.status);
  return (v.blob = await r.blob());
}
function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/* Burn the top/bottom text into the video with a canvas + MediaRecorder. */
async function renderClip() {
  if (!current) return $("emsg").textContent = "Choisis d'abord une vidéo.";
  const msg = $("emsg");
  let blob;
  try { msg.textContent = "Chargement de la vidéo…"; blob = await getBlob(current); }
  catch {
    msg.textContent = "Ce site ne laisse pas modifier la vidéo directement. Clique « Télécharger la vidéo », puis ouvre-la avec « Ou utilise ta propre vidéo ».";
    return;
  }
  const src = document.createElement("video");
  src.src = URL.createObjectURL(blob); src.playsInline = true; src.muted = false;
  await new Promise((ok, ko) => { src.onloadedmetadata = ok; src.onerror = ko; });
  try { await document.fonts.load("64px Anton"); } catch {}
  const W = 720, H = 1280, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  const s = Math.max(W / src.videoWidth, H / src.videoHeight);
  const dw = src.videoWidth * s, dh = src.videoHeight * s;
  const lines = (text, y, fromBottom) => {
    if (!text) return;
    g.font = "64px Anton, Impact, sans-serif"; g.textAlign = "center";
    g.lineWidth = 8; g.strokeStyle = "#000"; g.fillStyle = "#fff"; g.lineJoin = "round";
    const words = text.toUpperCase().split(/\s+/), rows = [];
    let line = "";
    for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > W * 0.9 && line) { rows.push(line); line = w; } else line = t; }
    rows.push(line);
    const lh = 70, start = fromBottom ? y - (rows.length - 1) * lh : y;
    rows.forEach((r, i) => { g.strokeText(r, W / 2, start + i * lh); g.fillText(r, W / 2, start + i * lh); });
  };
  const top = $("tTop").value, bot = $("tBot").value;
  const draw = () => {
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    g.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
    lines(top, 110, false); lines(bot, H - 90, true);
  };
  const stream = cv.captureStream(30);
  try {
    const ac = new AudioContext(), dest = ac.createMediaStreamDestination();
    ac.createMediaElementSource(src).connect(dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  } catch {}
  const type = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((ok) => (rec.onstop = ok));
  $("render").disabled = true;
  rec.start(250); src.currentTime = 0; await src.play();
  let raf;
  const tick = () => { draw(); msg.textContent = `Création… ${Math.round((src.currentTime / src.duration) * 100)} %`; raf = requestAnimationFrame(tick); };
  tick();
  await new Promise((ok) => (src.onended = ok));
  cancelAnimationFrame(raf); rec.stop(); await done;
  $("render").disabled = false;
  const ext = type.includes("mp4") ? "mp4" : "webm";
  const out = new Blob(chunks, { type: type.split(";")[0] });
  current.rendered = out;
  save(out, `clip-${Date.now()}.${ext}`);
  msg.textContent = `Vidéo prête (${(out.size / 1e6).toFixed(1)} Mo, ${ext.toUpperCase()}).` + (ext === "webm" ? " Ton navigateur ne fait pas le MP4 : utilise Chrome ou Edge à jour pour TikTok." : "");
}

/* ---------- Wire up ---------- */
for (const id of ["kPexels", "kPixabay"]) { $(id).value = store.get(id); $(id).oninput = () => store.set(id, $(id).value.trim()); }
for (const id of ["tTop", "tBot", "cap", "tags"]) { $(id).value = store.get(id); $(id).oninput = syncOverlay; }
syncOverlay();
if (!store.get("kPexels") && !store.get("kPixabay")) $("keys").open = true;

$("search").onsubmit = (e) => { e.preventDefault(); search(true); };
$("more").onclick = () => { page++; $("q").value = lastQ; search(false); };
$("grid").onclick = (e) => { const t = e.target.closest(".tile"); if (t) choose(results[+t.dataset.i]); };
const ideas = ["chat drôle", "réaction surprise", "chute", "chien", "danse", "neige", "bébé qui rit", "voiture", "foule qui applaudit"];
$("chips").innerHTML = ideas.map((i) => `<button class="alt" type="button">${esc(i)}</button>`).join("");
$("chips").onclick = (e) => { if (e.target.tagName === "BUTTON") { $("q").value = e.target.textContent; search(true); } };

$("own").onchange = () => {
  const f = $("own").files[0];
  if (!f) return;
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = URL.createObjectURL(f);
  choose({ id: "own" + Date.now(), src: "Moi", url: objUrl, blob: f, by: "", page: "" });
};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(fullCaption()); $("emsg").textContent = "Caption copiée."; }
  catch { $("emsg").textContent = "Copie refusée par le navigateur : sélectionne le texte à la main."; }
};
$("dl").onclick = async () => {
  if (!current) return $("emsg").textContent = "Choisis d'abord une vidéo.";
  try { save(current.rendered || (await getBlob(current)), `video-${current.id}.mp4`); }
  catch { window.open(current.url, "_blank", "noopener"); $("emsg").textContent = "La vidéo s'ouvre dans un onglet : fais clic droit, puis « Enregistrer la vidéo sous »."; }
};
$("render").onclick = () => renderClip().catch((e) => { $("render").disabled = false; $("emsg").textContent = "Erreur : " + e.message; });

$("pubs").innerHTML = window.PUBLISHERS.map((p) => `<button type="button" data-p="${esc(p.id)}" ${p.ready ? "" : "disabled"}>Publier sur ${esc(p.label)}</button>`).join("");
$("pubs").onclick = async (e) => {
  const p = window.PUBLISHERS.find((x) => x.id === e.target.dataset.p);
  if (!p || !current) return;
  try {
    const blob = current.rendered || (await getBlob(current));
    await p.publish({ blob, fileName: "clip.mp4", caption: fullCaption(), hashtags: $("tags").value, source: current });
    $("emsg").textContent = "Publié sur " + p.label + ".";
  } catch (err) { $("emsg").textContent = err.message; }
};
}
