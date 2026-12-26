"use strict";
{
/* Dashboard website. Semua perubahan disimpan sebagai commit di GitHub lewat API resminya. */
const REPO = {owner: "kepinnxx", name: "kevin-yoga-portfolio", branch: "main"};
const API = `https://api.github.com/repos/${REPO.owner}/${REPO.name}`;
const RAW = `https://raw.githubusercontent.com/${REPO.owner}/${REPO.name}/${REPO.branch}/`;
const MB = 1024 * 1024, LIMIT = 1000 * MB, PART = 12 * MB, MAX_VIDEO = 1500 * MB;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
const copy = o => JSON.parse(JSON.stringify(o));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("dash." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { v == null ? localStorage.removeItem("dash." + k) : localStorage.setItem("dash." + k, JSON.stringify(v)); return true; } catch { return false; } },
};

let token = "", me = null;
let C = null;            // isi website yang sedang diedit
let base = "";           // isi website yang sedang online (teks JSON)
let baseSha = "";        // sidik jari content.js yang sedang online
let files = new Map();   // semua file di website: nama -> ukuran
let images = {};         // gambar baru yang belum diupload: nama -> data URL
let trash = [];          // video yang akan dihapus permanen
let jobs = store.get("jobs", []); // video yang sedang diproses GitHub
let sending = null;      // video yang sedang dikirim dari perangkat ini
let tab = "teks", openClient = null, busy = false;

/* ---------- GitHub ---------- */
async function gh(path, opt = {}) {
  let r;
  try {
    r = await fetch(path.startsWith("http") ? path : API + path, {
      method: opt.method || "GET", cache: "no-store",
      headers: {Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
  } catch { throw Object.assign(new Error("Koneksi internet terputus. Coba lagi."), {status: 0}); }
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  const msg = r.status === 401 ? "Kunci akses salah atau sudah kedaluwarsa. Masuk lagi dengan kunci yang baru."
    : r.status === 403 || r.status === 404 ? "Kunci akses ini belum punya izin mengubah website. Cek Repository access dan izin Contents."
    : `GitHub menolak permintaan (${r.status}). ${j.message || ""}`;
  throw Object.assign(new Error(msg), {status: r.status});
}
const b64ToText = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, "")), c => c.charCodeAt(0)));
const parseContent = t => JSON.parse(t.replace(/^\s*window\.CONTENT\s*=\s*/, "").replace(/;\s*$/, ""));
// Versi lama belum punya bagian ini
const fill = o => { o.grading.desk = {on: false, title: "Grade it yourself", sub: "The left side is flat footage. Use the controls to match the finished grade on the right.", videos: [], ...o.grading.desk}; return o; };
const makeContent = o => `window.CONTENT = ${JSON.stringify(o, null, 1)};\n`;
const readData = blob => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(new Error("File tidak bisa dibaca.")); f.readAsDataURL(blob); });

async function head() {
  const ref = await gh(`/git/ref/heads/${REPO.branch}`);
  const commit = await gh(`/git/commits/${ref.object.sha}`);
  const tree = await gh(`/git/trees/${commit.tree.sha}?recursive=1`);
  return {commit: commit.sha, tree: commit.tree.sha, list: tree.tree};
}
function setFiles(h) { files = new Map(h.list.filter(f => f.type === "blob").map(f => [f.path, f.size])); }

async function load() {
  const h = await head(); setFiles(h);
  baseSha = h.list.find(f => f.path === "content.js").sha;
  const online = fill(parseContent(b64ToText((await gh(`/git/blobs/${baseSha}`)).content)));
  base = JSON.stringify(online);
  const d = store.get("draft");
  if (d && d.sha === baseSha) { C = d.C; images = d.images || {}; trash = d.trash || []; }
  else {
    C = online; images = {}; trash = [];
    if (d) { store.set("draft"); return true; }
  }
}
// Menyimpan satu commit. changes: [{path, text | base64 | remove}]
async function commit(h, changes, message) {
  const tree = [];
  for (const c of changes) {
    const e = {path: c.path, mode: "100644", type: "blob"};
    if (c.remove) e.sha = null;
    else if (c.text != null) e.content = c.text;
    else e.sha = (await gh("/git/blobs", {method: "POST", body: {content: c.base64, encoding: "base64"}})).sha;
    tree.push(e);
  }
  const t = await gh("/git/trees", {method: "POST", body: {base_tree: h.tree, tree}});
  const c = await gh("/git/commits", {method: "POST", body: {message, tree: t.sha, parents: [h.commit], author: author()}});
  await gh(`/git/refs/heads/${REPO.branch}`, {method: "PATCH", body: {sha: c.sha, force: false}});
  return t.sha;
}
// Alamat noreply, supaya email pribadi tidak ikut tampil di riwayat publik.
const author = () => ({name: C.name || me.login, email: `${me.id}+${me.login}@users.noreply.github.com`});

/* ---------- Status dan dialog ---------- */
let say = "";
const dirty = () => JSON.stringify(C) !== base || trash.length > 0;
function status(msg) {
  if (msg !== undefined) say = msg;
  const d = dirty();
  $("status").textContent = say || (d ? "Ada perubahan yang belum diupload." : "Semua sudah online.");
  $("publish").disabled = $("discard").disabled = busy || !d;
}
function ask(text, yes, no = "Batal") {
  $("asktext").textContent = text; $("askyes").textContent = yes; $("askno").textContent = no;
  $("ask").returnValue = "";
  $("ask").showModal();
  return new Promise(r => { $("ask").onclose = () => r($("ask").returnValue === "yes"); });
}
$("askyes").onclick = () => $("ask").close("yes");
$("askno").onclick = () => $("ask").close("");
const tell = text => { $("askno").hidden = true; return ask(text, "Oke").finally(() => { $("askno").hidden = false; }); };

let timer;
function changed(redraw = true) {
  const live = new Set([C.photo, ...C.clients.map(c => c.logo)]);
  for (const k of Object.keys(images)) if (!live.has(k)) delete images[k];
  if (dirty()) { if (!store.set("draft", {sha: baseSha, C, images, trash})) store.set("draft", {sha: "", C: null}); }
  else store.set("draft");
  say = ""; status();
  if (redraw) draw();
  clearTimeout(timer); timer = setTimeout(refresh, 500);
}

/* ---------- Preview ---------- */
window.getDraft = () => {
  const d = copy(C);
  if (images[d.photo]) d.photo = images[d.photo];
  d.clients.forEach(c => { if (images[c.logo]) c.logo = images[c.logo]; });
  return d;
};
let size = "hp";
function fit() {
  const s = $("stage"), f = $("frame"), w = size === "hp" ? 390 : 1280, H = s.clientHeight, W = s.clientWidth;
  if (!W) return;
  const k = Math.min(1, W / w);
  f.style.width = w + "px"; f.style.height = H / k + "px";
  f.style.transform = `scale(${k}) translateX(-50%)`;
}
function refresh(there) {
  const f = $("frame");
  if (!$("stage").clientWidth) return;
  let y = 0; try { y = f.contentWindow.scrollY; } catch {}
  f.onload = () => { fit(); if (there === true) return jump(); try { f.contentWindow.scrollTo({top: y, behavior: "instant"}); } catch {} };
  if (f.src) f.contentWindow.location.reload(); else f.src = "../index.html?preview";
}
addEventListener("resize", () => { fit(); if (!$("frame").src) refresh(); });
document.querySelectorAll("[data-size]").forEach(b => b.onclick = () => {
  size = b.dataset.size;
  document.querySelectorAll("[data-size]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  fit();
});
$("pvopen").onclick = () => { $("app").classList.add("pv"); fit(); refresh(true); };
$("pvclose").onclick = () => $("app").classList.remove("pv");

/* ---------- Tampilan ---------- */
const TABS = {teks: "Teks", klien: "Klien & video", tampilan: "Warna & foto", kontak: "Kontak", riwayat: "Riwayat"};
const at = p => p.split(".").reduce((o, k) => o[k], C);
const put = (p, v) => { const k = p.split("."), l = k.pop(); k.reduce((o, x) => o[x], C)[l] = v; };
const field = (label, path, o = {}) => `<label class="f"><span>${label}</span>${o.area
  ? `<textarea data-p="${path}">${esc(at(path))}</textarea>`
  : `<input data-p="${path}" value="${esc(at(path))}" ${o.attr || ""}>`}${o.hint ? `<small class="hint">${o.hint}</small>` : ""}</label>`;
const thumb = v => `<img src="../assets/thumbs/${esc(v)}.jpg" data-raw="${RAW}assets/thumbs/${esc(v)}.jpg" alt="" loading="lazy">`;
const pic = p => esc(images[p] || (/^assets\//.test(p) ? "../" + p : ""));
const move = (list, i, n, up = "↑", down = "↓") => `<button data-a="move" data-l="${list}" data-i="${i}" data-d="-1" aria-label="Pindah lebih awal" ${i ? "" : "disabled"}>${up}</button><button data-a="move" data-l="${list}" data-i="${i}" data-d="1" aria-label="Pindah lebih akhir" ${i < n - 1 ? "" : "disabled"}>${down}</button>`;
// Gambar baru yang belum sampai di website online diambil langsung dari GitHub.
document.addEventListener("error", e => { const r = e.target.dataset?.raw; if (r) { delete e.target.dataset.raw; e.target.src = r; } }, true);

const unused = () => {
  const used = new Set([...C.grading.videos, ...C.clients.flatMap(c => c.videos), ...trash]);
  return [...files.keys()].map(f => /^assets\/videos\/(.+)\.mp4$/.exec(f)?.[1])
    .filter(v => v && !used.has(v) && !jobs.some(j => j.names.includes(v)));
};
const vids = (list, target) => {
  const wait = jobs.filter(j => j.client === target);
  return `<div class="vids">${list.map((v, i) => `<div class="vid"><div class="pic">${thumb(v)}<span class="no">${i + 1}</span></div><div class="mv">${move(target === "grade" ? "grading.videos" : `clients.${C.clients.findIndex(c => c.id === target)}.videos`, i, list.length, "←", "→")}<button data-a="unvid" data-c="${esc(target)}" data-i="${i}" aria-label="Lepas video ${i + 1}">✕</button></div></div>`).join("")}
  ${wait.flatMap(j => j.labels.map(l => `<div class="vid busy"><div class="pic">${esc(l)}<br>sedang dikompres…</div></div>`)).join("")}
  ${sending?.client === target ? `<div class="vid busy"><div class="pic" id="sendbox">${esc(sending.text)}</div></div>` : ""}</div>
  <div class="row"><button class="btn" data-a="addvid" data-c="${esc(target)}" ${sending ? "disabled" : ""}>Tambah video</button><span class="hint">Boleh pilih beberapa sekaligus. File asli langsung, tidak perlu dikompres.</span></div>`;
};

const VIEW = {
  teks: () => `
    <section class="sec"><h2>Bagian paling atas</h2>
      ${field("Nama", "name")}
      <div class="two">${field("Tulisan besar baris 1", "hero.line1", {attr: 'maxlength="14"'})}${field("Tulisan besar baris 2", "hero.line2", {attr: 'maxlength="14"'})}</div>
      ${field("Kalimat di bawahnya", "hero.sub", {area: 1})}${field("Tombol", "hero.button", {attr: 'maxlength="14"'})}</section>
    <section class="sec"><h2>Daftar karya</h2>
      <div class="two">${field("Headline baris 1", "work.line1", {attr: 'maxlength="16"'})}${field("Headline baris 2", "work.line2", {attr: 'maxlength="16"'})}</div>
      ${field("Sub headline", "work.sub", {area: 1})}</section>
    <section class="sec"><h2>Color grading</h2>
      <div class="two">${field("Headline baris 1", "grading.line1", {attr: 'maxlength="16"'})}${field("Headline baris 2", "grading.line2", {attr: 'maxlength="16"'})}</div>
      ${field("Sub headline", "grading.sub", {area: 1})}
      <label class="check"><input type="checkbox" data-k="desk" ${C.grading.desk.on ? "checked" : ""}> Tampilkan meja color grading yang bisa dimainkan pengunjung</label>
      ${field("Judul meja grading", "grading.desk.title", {attr: 'maxlength="30"'})}${field("Petunjuk meja grading", "grading.desk.sub", {area: 1})}</section>
    <section class="sec"><h2>Tentang kamu</h2>
      ${field("Kalimat besar hitam", "about.slow")}${field("Kalimat besar biru", "about.fast")}${field("Bio", "about.bio", {area: 1})}</section>
    <section class="sec"><h2>Layanan</h2><p class="hint">Judulnya juga dipakai di tulisan berjalan.</p>
      ${C.services.map((s, i) => `<div class="svc">${field("Judul", `services.${i}.title`)}${field("Penjelasan", `services.${i}.text`, {area: 1})}<div class="row"><div class="mv">${move("services", i, C.services.length)}</div><button class="link red" data-a="delsvc" data-i="${i}" ${C.services.length < 2 ? "disabled" : ""}>Hapus layanan</button></div></div>`).join("")}
      <div><button class="btn" data-a="addsvc">Tambah layanan</button></div></section>`,

  klien: () => {
    const i = C.clients.findIndex(c => c.id === openClient);
    if (openClient === "grade") return `<div><button class="link" data-a="back">← Semua klien</button></div>
      <section class="sec"><h2>Video color grading</h2>${vids(C.grading.videos, "grade")}</section>`;
    if (i >= 0) {
      const c = C.clients[i];
      return `<div><button class="link" data-a="back">← Semua klien</button></div>
      <section class="sec"><h2>${esc(c.name) || "Klien baru"}</h2>
        ${field("Nama klien", `clients.${i}.name`)}${field("Kategori", `clients.${i}.type`, {attr: 'placeholder="Contoh: Restaurant"'})}${field("Deskripsi", `clients.${i}.text`, {area: 1})}
        <label class="check"><input type="checkbox" data-k="wide" data-i="${i}" ${c.wide ? "checked" : ""}> Videonya mendatar (16:9)</label>
        <label class="check"><input type="checkbox" data-k="reel" data-i="${i}" ${C.reel.includes(c.id) ? "checked" : ""}> Tampilkan di deretan logo dekat atas website</label></section>
      <section class="sec"><h2>Logo</h2><div class="logo"><div class="box">${c.logo ? `<img src="${pic(c.logo)}" data-raw="${RAW}${esc(c.logo)}" alt="Logo ${esc(c.name)}">` : "Belum ada logo"}</div><button class="btn" data-a="logo" data-i="${i}">${c.logo ? "Ganti logo" : "Pilih logo"}</button>${c.logo ? `<button class="link" data-a="nologo" data-i="${i}">Hapus logo</button>` : ""}</div>
        <p class="hint">Pakai PNG tanpa background. Warnanya otomatis jadi putih.</p></section>
      <section class="sec"><h2>Video</h2><p class="hint">Empat video pertama yang paling dulu terlihat.</p>${vids(c.videos, c.id)}</section>
      <div><button class="link red" data-a="delclient" data-i="${i}">Hapus klien ini</button></div>`;
    }
    const left = unused(), reel = C.reel.filter(id => C.clients.some(c => c.id === id)), total = [...files.values()].reduce((a, b) => a + b, 0);
    return `<section class="sec"><h2>Klien</h2><div>${C.clients.map((c, n) => `<div class="item">${c.videos[0] ? thumb(c.videos[0]) : '<div class="none"></div>'}<button class="open" data-a="open" data-c="${esc(c.id)}"><b>${esc(c.name) || "Tanpa nama"}</b><span class="hint">${c.videos.length ? c.videos.length + " video" : "Belum ada video, belum tampil di website"}</span></button><div class="mv">${move("clients", n, C.clients.length)}</div></div>`).join("")}
      <div class="item">${C.grading.videos[0] ? thumb(C.grading.videos[0]) : '<div class="none"></div>'}<button class="open" data-a="open" data-c="grade"><b>Color grading</b><span class="hint">${C.grading.videos.length} video, bagian tersendiri</span></button></div></div>
      <div><button class="btn" data-a="addclient">Tambah klien</button></div></section>
    <section class="sec"><h2>Urutan deretan logo</h2><div>${reel.map((id, n) => `<div class="item" style="grid-template-columns:minmax(0,1fr) auto"><b>${esc(C.clients.find(c => c.id === id).name)}</b><div class="mv">${move("reel", n, reel.length)}</div></div>`).join("")}</div></section>
    ${left.length ? `<section class="sec"><h2>Video yang belum dipasang</h2><p class="hint">Video ini tersimpan, tapi tidak tampil di website.</p><div class="vids">${left.map(v => `<div class="vid"><div class="pic">${thumb(v)}</div><select data-use="${esc(v)}" aria-label="Pasang video ke klien"><option value="">Pasang ke…</option>${C.clients.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}<option value="grade">Color grading</option></select><button class="link red" data-a="trash" data-v="${esc(v)}">Hapus permanen</button></div>`).join("")}</div></section>` : ""}
    <section class="sec"><h2>Sisa ruang</h2><div class="bar"><i style="width:${Math.min(100, total / LIMIT * 100)}%"></i></div><p>${Math.round(total / MB)} MB terpakai dari batas sekitar 1.000 MB.</p></section>`;
  },

  tampilan: () => `
    <section class="sec"><h2>Warna</h2><div class="three">${field("Terang", "colors.lime", {attr: 'type="color"'})}${field("Utama", "colors.blue", {attr: 'type="color"'})}${field("Gelap", "colors.dark", {attr: 'type="color"'})}</div><p class="err" id="contrast" role="status">${contrast()}</p>
      <div><button class="link" data-a="colors">Kembalikan ke warna awal</button></div></section>
    <section class="sec"><h2>Foto kamu</h2><img class="photo" style="background:${esc(C.colors.blue)}" src="${pic(C.photo)}" data-raw="${RAW}${esc(C.photo)}" alt="Foto yang sedang dipakai"><div><button class="btn" data-a="photo">Ganti foto</button></div><p class="hint">Pakai PNG yang background-nya sudah dihapus, posisi tegak dari kepala sampai dada.</p></section>`,

  kontak: () => `
    <section class="sec"><h2>Ajakan</h2><div class="two">${field("Headline baris 1", "contact.line1", {attr: 'maxlength="18"'})}${field("Headline baris 2", "contact.line2", {attr: 'maxlength="18"'})}</div></section>
    <section class="sec"><h2>Kontak</h2><p class="hint">Yang kosong tidak ditampilkan di website.</p>
      ${field("Email", "contact.email", {attr: 'type="email" inputmode="email"'})}
      ${field("Nomor WhatsApp", "contact.whatsapp", {attr: 'inputmode="tel" placeholder="Contoh: 0812 3456 7890"'})}
      ${field("Username Instagram", "contact.instagram", {attr: 'placeholder="Tanpa @" autocapitalize="none"'})}</section>`,

  riwayat: () => `<section class="sec"><h2>Versi sebelumnya</h2><p class="hint">Pilih satu versi untuk memuatnya ke dashboard. Website baru berubah setelah kamu tekan Upload.</p><div id="log">Memuat…</div></section>`,
};

function draw() {
  $("tabs").innerHTML = Object.entries(TABS).map(([k, v]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ""}>${v}</button>`).join("");
  const top = $("panel").scrollTop;
  $("panel").innerHTML = `<div class="wrap">${VIEW[tab]()}</div>`;
  $("panel").scrollTop = top;
  if (tab === "riwayat") showLog();
}
const go = (t, c = null) => {
  tab = t; openClient = c; draw(); $("panel").scrollTop = 0;
  jump();
};
const jump = () => {
  const c = openClient, id = tab === "kontak" ? "contact" : c === "grade" ? "grading" : c ? "c-" + c : tab === "klien" ? "clients" : "top";
  try { $("frame").contentDocument.getElementById(id)?.scrollIntoView({behavior: "instant"}); } catch {}
};

function contrast() {
  const lum = h => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const {lime, blue, dark} = C.colors, bad = [];
  if (ratio(lime, dark) < 4.5) bad.push("Tulisan gelap di atas warna Terang susah dibaca.");
  if (ratio(blue, "#ffffff") < 4.5) bad.push("Tulisan putih di atas warna Utama susah dibaca.");
  if (ratio(blue, lime) < 3) bad.push("Warna Terang dan Utama terlalu mirip.");
  return bad.join(" ");
}

async function showLog() {
  try {
    const list = await gh(`/commits?path=content.js&sha=${REPO.branch}&per_page=20`);
    if (tab !== "riwayat") return;
    $("log").innerHTML = list.map((c, i) => `<div class="item" style="grid-template-columns:minmax(0,1fr) auto"><div><b>${new Date(c.commit.author.date).toLocaleString("id-ID", {dateStyle: "medium", timeStyle: "short"})}</b><br><span class="hint">${esc(c.commit.message.split("\n")[0])}</span></div>${i ? `<button class="btn" data-a="restore" data-sha="${c.sha}">Pakai versi ini</button>` : '<span class="hint">Sedang online</span>'}</div>`).join("");
  } catch (e) { if ($("log")) $("log").textContent = e.message; }
}

/* ---------- Aksi ---------- */
const slug = s => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "").slice(0, 20);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const listOf = id => id === "grade" ? C.grading.videos : C.clients.find(c => c.id === id)?.videos;

const pick = (accept, multiple) => new Promise(r => {
  const f = $("file"); f.value = ""; f.accept = accept; f.multiple = multiple;
  f.onchange = () => r([...f.files]); f.oncancel = () => r([]); f.click();
});
async function image(name, w, h) {
  const [f] = await pick("image/png,image/webp,image/jpeg", false);
  if (!f) return null;
  const im = new Image(), u = URL.createObjectURL(f);
  try { im.src = u; await im.decode(); } catch { await tell("Gambar ini tidak bisa dibuka. Coba file PNG atau JPG."); return null; } finally { URL.revokeObjectURL(u); }
  const k = Math.min(1, w / im.naturalWidth, h / im.naturalHeight), cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
  const x = cv.getContext("2d"); x.drawImage(im, 0, 0, cv.width, cv.height);
  const solid = x.getImageData(0, 0, 1, 1).data[3] > 250 && x.getImageData(cv.width - 1, 0, 1, 1).data[3] > 250;
  if (solid && !await ask("Gambar ini sepertinya masih ada background-nya, jadi akan terlihat seperti kotak. Tetap pakai?", "Tetap pakai")) return null;
  const blob = await new Promise(r => cv.toBlob(r, "image/webp", .88)), path = `${name}-${uid()}.${blob.type === "image/webp" ? "webp" : "png"}`;
  images[path] = await readData(blob);
  return path;
}

const ACT = {
  open: d => go("klien", d.c),
  back: () => go("klien"),
  move: d => { const l = at(d.l), i = +d.i, j = i + +d.d; [l[i], l[j]] = [l[j], l[i]]; changed(); document.querySelector(`[data-l="${d.l}"][data-i="${j}"][data-d="${d.d}"]`)?.focus(); },
  addsvc: () => { C.services.push({title: "Layanan baru", text: ""}); changed(); },
  delsvc: d => { C.services.splice(+d.i, 1); changed(); },
  addclient: () => {
    const id = "k" + uid();
    C.clients.push({id, name: "", type: "", text: "", wide: false, logo: "", loop: "", videos: []});
    go("klien", id); changed(); document.querySelector("#panel input").focus();
  },
  delclient: async d => {
    const c = C.clients[+d.i];
    if (!await ask(`Hapus ${c.name || "klien ini"} dari website? Videonya tetap tersimpan di "Video yang belum dipasang".`, "Hapus klien")) return;
    C.clients.splice(C.clients.indexOf(c), 1); C.reel = C.reel.filter(x => x !== c.id); go("klien"); changed();
  },
  unvid: d => { listOf(d.c).splice(+d.i, 1); changed(); },
  trash: async d => { if (await ask("Hapus video ini permanen? Setelah diupload, video ini tidak bisa dikembalikan dari dashboard.", "Hapus permanen")) { trash.push(d.v); changed(); } },
  logo: async d => { const c = C.clients[+d.i], p = await image(`assets/logos/${slug(c.name) || "logo"}`, 600, 400); if (p) { c.logo = p; changed(); } },
  nologo: d => { C.clients[+d.i].logo = ""; changed(); },
  photo: async () => { const p = await image("assets/foto", 1200, 1800); if (p) { C.photo = p; changed(); } },
  colors: () => { C.colors = {lime: "#cdf22b", blue: "#1e45fb", dark: "#120e0b"}; changed(); },
  addvid: d => addVideos(d.c),
  restore: async d => {
    if (dirty() && !await ask("Perubahan yang belum diupload akan diganti dengan versi ini. Lanjut?", "Pakai versi ini")) return;
    try {
      const f = await gh(`/contents/content.js?ref=${d.sha}`), o = fill(parseContent(b64ToText(f.content))), has = v => files.has(`assets/videos/${v}.mp4`);
      o.clients.forEach(c => { c.videos = c.videos.filter(has); }); o.grading.videos = o.grading.videos.filter(has);
      C = o; images = {}; trash = []; changed(); status("Versi lama sudah dimuat. Cek preview, lalu tekan Upload.");
    } catch (e) { tell(e.message); }
  },
};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-a],[data-tab]");
  if (!b || b.disabled || busy) return;
  if (b.dataset.tab) go(b.dataset.tab); else ACT[b.dataset.a](b.dataset);
});
$("panel").addEventListener("input", e => {
  const p = e.target.dataset.p;
  if (!p) return;
  put(p, e.target.value); changed(false);
  if ($("contrast")) $("contrast").textContent = contrast();
});
$("panel").addEventListener("change", e => {
  const t = e.target, d = t.dataset;
  if (d.k === "desk") { C.grading.desk.on = t.checked; changed(false); }
  if (d.k === "wide") { C.clients[+d.i].wide = t.checked; changed(false); }
  if (d.k === "reel") { const id = C.clients[+d.i].id; C.reel = C.reel.filter(x => x !== id); if (t.checked) C.reel.push(id); changed(false); }
  if (d.use && t.value) { listOf(t.value).push(d.use); changed(); }
  if (d.p) {
    let v = t.value.trim();
    if (d.p === "contact.whatsapp") v = v.replace(/\D/g, "").replace(/^0/, "62");
    if (d.p === "contact.instagram") v = v.replace(/^.*instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
    if (v !== t.value) { t.value = v; put(d.p, v); changed(false); }
  }
});

/* ---------- Kirim video ---------- */
async function retry(fn) {
  for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (i >= 3 || (e.status >= 400 && e.status < 500 && e.status !== 409)) throw e; await sleep(1500 * 2 ** i); }
}
async function addVideos(client) {
  const list = await pick("video/*", true);
  if (!list.length || sending) return;
  const big = list.find(f => f.size > MAX_VIDEO);
  if (big) return tell(`${big.name} terlalu besar. Batasnya 1,5 GB per video.`);
  if ([...files.values()].reduce((a, b) => a + b, 0) > LIMIT * .95) return tell("Ruang website hampir penuh. Hapus permanen beberapa video dulu.");
  const pre = client === "grade" ? "grade" : slug(C.clients.find(c => c.id === client).name) || "video";
  const all = list.reduce((a, f) => a + f.size, 0), names = [], tree = []; let sent = 0;
  sending = {client, text: "Mengirim 0%"}; draw();
  try {
    for (const f of list) {
      const n = `${pre}-${uid()}`; names.push(n);
      for (let o = 0, i = 0; o < f.size; o += PART, i++) {
        const part = f.slice(o, o + PART);
        const data = (await readData(part)).split(",")[1];
        const b = await retry(() => gh("/git/blobs", {method: "POST", body: {content: data, encoding: "base64"}}));
        tree.push({path: `${n}.${String(i).padStart(3, "0")}`, mode: "100644", type: "blob", sha: b.sha});
        sent += part.size; sending.text = `Mengirim ${Math.round(sent / all * 100)}%. Jangan tutup halaman ini.`;
        if ($("sendbox")) $("sendbox").textContent = sending.text;
      }
    }
    tree.push({path: "job.txt", mode: "100644", type: "blob", content: names.join("\n") + "\n"});
    const branch = "upload-" + uid();
    const t = await retry(() => gh("/git/trees", {method: "POST", body: {tree}}));
    const c = await retry(() => gh("/git/commits", {method: "POST", body: {message: "Video mentah dari dashboard", tree: t.sha, parents: [], author: author()}}));
    await gh("/git/refs", {method: "POST", body: {ref: "refs/heads/" + branch, sha: c.sha}});
    try { await retry(() => gh("/dispatches", {method: "POST", body: {event_type: "process-video", client_payload: {branch}}})); }
    catch (e) { await gh(`/git/refs/heads/${branch}`, {method: "DELETE"}).catch(() => {}); throw e; }
    jobs.push({branch, client, names, labels: list.map(f => f.name), t: Date.now()}); store.set("jobs", jobs);
  } catch (e) { tell("Video belum terkirim. " + e.message); }
  sending = null; draw(); watch();
}
let watching = false;
async function watch() {
  if (watching) return; watching = true;
  while (jobs.length && token) {
    await sleep(12000);
    try {
      setFiles(await head());
      for (const j of [...jobs]) {
        const done = j.names.filter(n => files.has(`assets/videos/${n}.mp4`));
        let over = done.length === j.names.length;
        if (!over) { try { await gh(`/git/ref/heads/${j.branch}`); } catch (e) { if (e.status !== 404) throw e; over = true; setFiles(await head()); } }
        const late = Date.now() - j.t > 75 * 6e4;
        if (!over && !late) continue;
        const ready = j.names.filter(n => files.has(`assets/videos/${n}.mp4`)), fail = j.labels.filter((_, i) => !ready.includes(j.names[i]));
        jobs = jobs.filter(x => x !== j); store.set("jobs", jobs);
        listOf(j.client)?.push(...ready); changed();
        if (ready.length) status(`${ready.length} video siap. Tekan Upload supaya tampil di website.`);
        if (fail.length) tell(`Video ini gagal diproses: ${fail.join(", ")}. Coba export ulang sebagai MP4, lalu tambahkan lagi.`);
      }
    } catch (e) { if (e.status === 401) break; }
  }
  watching = false;
}

/* ---------- Upload ke website ---------- */
function problem() {
  if (!C.name.trim()) return "Nama belum diisi.";
  if (!C.hero.line1.trim() || !C.hero.line2.trim()) return "Tulisan besar paling atas belum lengkap.";
  if (C.clients.some(c => !c.name.trim())) return "Ada klien yang belum diberi nama.";
  if (C.services.some(s => !s.title.trim())) return "Ada layanan yang belum diberi judul.";
  if (C.contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(C.contact.email)) return "Alamat email belum benar.";
}
function summary() {
  const o = JSON.parse(base), L = {name: "nama", hero: "bagian atas", work: "daftar karya", grading: "color grading", about: "tentang", services: "layanan", contact: "kontak", colors: "warna", photo: "foto", reel: "deretan logo", clients: "klien dan video"};
  const s = Object.keys(L).filter(k => JSON.stringify(o[k]) !== JSON.stringify(C[k])).map(k => L[k]);
  if (trash.length) s.push(`hapus ${trash.length} video`);
  return s.join(", ");
}
$("publish").onclick = async () => {
  const p = problem(); if (p) return tell(p);
  const what = summary();
  if (!await ask(`Upload perubahan ini ke website?\n\nYang berubah: ${what}.`, "Upload")) return;
  busy = true; status("Mengupload…");
  try {
    const h = await head(), now = h.list.find(f => f.path === "content.js").sha;
    if (now !== baseSha && !await ask("Website sudah diubah dari perangkat lain sejak dashboard ini dibuka. Kalau lanjut, perubahan dari sana akan tertimpa. Kamu tetap bisa mengambilnya lagi di Riwayat.", "Timpa", "Batal")) { busy = false; return status(""); }
    const text = makeContent(C), onSite = new Set(h.list.map(f => f.path));
    const changes = [{path: "content.js", text}];
    for (const [path, d] of Object.entries(images)) changes.push({path, base64: d.split(",")[1]});
    for (const v of trash) for (const f of [`assets/videos/${v}.mp4`, `assets/previews/${v}.mp4`, `assets/thumbs/${v}.jpg`]) if (onSite.has(f)) changes.push({path: f, remove: true});
    await commit(h, changes, "Dashboard: " + what);
    const n = await head(); setFiles(n); baseSha = n.list.find(f => f.path === "content.js").sha;
    base = JSON.stringify(C); trash = []; store.set("draft");
    busy = false; draw(); status("Terkirim. Menunggu website diperbarui, biasanya 1 sampai 2 menit…");
    waitLive(text);
  } catch (e) { busy = false; status(""); tell(e.status === 422 ? "Website baru saja berubah. Tekan Upload sekali lagi." : "Belum terupload. " + e.message); }
};
async function waitLive(text) {
  for (let i = 0; i < 40; i++) {
    await sleep(6000);
    try { if ((await (await fetch("../content.js?" + Date.now(), {cache: "no-store"})).text()) === text) { images = {}; return status(dirty() ? "" : "Sudah online."); } } catch {}
  }
  status("Sudah terkirim, tapi website belum berubah. Cek lagi beberapa menit lagi.");
}
$("discard").onclick = async () => {
  if (!await ask("Buang semua perubahan yang belum diupload?", "Buang perubahan")) return;
  C = JSON.parse(base); images = {}; trash = []; if (openClient !== "grade" && !C.clients.some(c => c.id === openClient)) openClient = null; changed();
};
addEventListener("beforeunload", e => { if (sending || busy) e.preventDefault(); });

/* ---------- Masuk ---------- */
$("reponame").textContent = REPO.name;
$("mklink").href = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({name: "Dashboard website", description: "Untuk mengedit website portofolio", target_name: REPO.owner, expires_in: "365", contents: "write"});
async function enter(t) {
  token = t.trim();
  me = await gh("https://api.github.com/user");
  // Tes izin menulis: blob ini tidak masuk ke website.
  await gh("/git/blobs", {method: "POST", body: {content: "tes", encoding: "utf-8"}});
  const lost = await load();
  $("login").hidden = true; $("app").hidden = false;
  draw(); status(); fit(); refresh(); watch();
  if (lost) tell("Website sudah diperbarui dari perangkat lain, jadi perubahan lama yang belum diupload di perangkat ini tidak dipakai.");
}
$("loginform").onsubmit = async e => {
  e.preventDefault();
  const t = $("token").value; $("loginerr").textContent = ""; $("loginbtn").disabled = true; $("loginbtn").textContent = "Memeriksa…";
  try {
    await enter(t); $("token").value = "";
    ($("remember").checked ? localStorage : sessionStorage).setItem("dash.token", token);
  } catch (err) { token = ""; $("loginerr").textContent = err.message; }
  $("loginbtn").disabled = false; $("loginbtn").textContent = "Masuk";
};
$("logout").onclick = async () => {
  if (sending || busy) return tell("Tunggu sampai pengiriman selesai dulu.");
  if (dirty() && !await ask("Perubahan yang belum diupload tetap tersimpan di perangkat ini. Keluar sekarang?", "Keluar")) return;
  localStorage.removeItem("dash.token"); sessionStorage.removeItem("dash.token"); location.reload();
};
const saved = localStorage.getItem("dash.token") || sessionStorage.getItem("dash.token");
if (saved) enter(saved).catch(e => { token = ""; $("login").hidden = false; $("loginerr").textContent = e.message; });
else $("login").hidden = false;
}
