const BASES = ["https://playlatam.site", "https://api.entrada-sur.workers.dev"];
const UA = "Dalvik/2.1.0 (Linux; U; Android 12; SM-G970U1 Build/SP1A.210812.016)";
const UA_CDN = "Ranger/4.9.4-17294ac0";
const VER = "188";
const HLS = "application/vnd.apple.mpegurl";
const TS = "video/mp2t";
// llave derivada del certificado de firma de la app; la estática ya no autoriza
const LLAVE = "0ce65fed3e6c7f3ccb16656814fcacc0";

const get = async (k) => { try { return await kino.storage.get(k); } catch (e) { return null; } };
const set = async (k, v) => { try { await kino.storage.set(k, v); } catch (e) {} };
const del = async (k) => { try { await kino.storage.remove(k); } catch (e) {} };

const saneado = (r) => String(r).replace(/[^A-Za-z0-9._~-]/g, "-").slice(0, 128);
const enc = encodeURIComponent;
const esLocal = (u) => /^https?:\/\/(127\.|localhost|0\.0\.0\.0|10\.|192\.168\.)/i.test(u);

function trocear(ref) {
  const s = String(ref);
  if (s.indexOf("|") >= 0) {
    const p = s.split("|");
    return { tipo: p[0], id: p[1], temp: p[2] };
  }
  return { tipo: s.charAt(0), id: s.slice(2), temp: undefined };
}

const GENRES = {
  "acción": "accion", "accion": "accion", "aventura": "aventura", "animación": "animacion",
  "anime": "anime", "ciencia ficción": "ciencia-ficcion", "comedia": "comedia", "crimen": "crimen",
  "documental": "documental", "drama": "drama", "familia": "familia", "fantasía": "fantasia",
  "guerra": "guerra", "historia": "historia", "infantil": "infantil", "misterio": "misterio",
  "música": "musica", "romance": "romance", "suspense": "suspense", "terror": "terror", "western": "western",
};
const genresOf = (l) => [...new Set((l || []).map((g) => GENRES[String(g).toLowerCase()]).filter(Boolean))].slice(0, 5);

function marca() {
  const abc = "0123456789abcdef";
  let s = "";
  for (let i = 0; i < 8; i++) s += abc.charAt(Math.floor(Math.random() * 16));
  return s;
}

async function aparato() {
  let a = await get("aparato");
  if (!a || String(a).length !== 8) { a = marca(); await set("aparato", a); }
  return a;
}

async function cuerpo(r) {
  try { if (r && typeof r.text === "function") return await r.text(); } catch (e) {}
  if (r && typeof r.text === "string") return r.text;
  if (r && typeof r.body === "string") return r.body;
  return "";
}

async function traer(path, headers) {
  const pref = Number(await get("base"));
  const orden = [0, 1];
  if (pref === 0 || pref === 1) orden.sort((a, b) => (a === pref ? -1 : b === pref ? 1 : 0));
  let ultimo = null;
  let caido = null;
  for (const i of orden) {
    try {
      const r = await kino.fetch(BASES[i] + path, { headers });
      const body = await cuerpo(r);
      if (r.status === 200) { if (pref !== i) await set("base", i); return { status: 200, body }; }
      ultimo = { status: r.status, body };
      if (r.status === 403 && /vpn/i.test(body)) return ultimo;
      if (r.status >= 500) { if (!caido) caido = ultimo; continue; }
      if (r.status !== 0) { if (caido) return caido; if (pref !== i) await set("base", i); return ultimo; }
    } catch (e) { ultimo = { status: 0, body: "" }; }
  }
  if (caido) return caido;
  if (ultimo) return ultimo;
  throw kino.error("unavailable", "ninguna base respondió");
}

async function registrar() {
  const ap = await aparato();
  const h = { "X-Llave": LLAVE, "X-Aparato": ap, "X-App-Version": VER, Accept: "*/*", "User-Agent": UA };
  const r = await traer("/registrar", h);
  if (r.status !== 200) return "";
  let j = null;
  try { j = JSON.parse(r.body); } catch (e) { return ""; }
  if (!j || !j.credencial) return "";
  const dias = Number(j.dura_dias) || 1;
  await set("cred", JSON.stringify({ c: j.credencial, exp: Math.floor(Date.now() / 1000) + dias * 86400 }));
  return j.credencial;
}

async function cred() {
  const saved = await get("cred");
  if (saved) {
    try {
      const c = JSON.parse(saved);
      if (c && c.exp * 1000 > Date.now() + 120000) return c.c;
    } catch (e) {}
  }
  return registrar();
}

let tope = 0;

async function api(path, retry = true) {
  const c = await cred();
  const ap = await aparato();
  const h = { "X-App-Version": VER, Accept: "*/*", "User-Agent": UA };
  if (c) h["X-Cred"] = c; else h["X-Llave"] = LLAVE;
  h["X-Aparato"] = ap;
  let r = null;
  for (let i = 0; i < 3; i++) {
    r = await traer(path, h);
    if (r.status === 401 && retry) { await del("cred"); return api(path, false); }
    if (r.status === 503 && /boleto/i.test(r.body)) break;
    if (r.status === 403 || r.status >= 500 || r.status === 0) {
      if (tope && Date.now() + 1800 > tope) break;
      await kino.sleep(700 + i * 1000);
      continue;
    }
    break;
  }
  if (r.status === 401) throw kino.error("auth_required", "credencial rechazada");
  if (r.status === 403) {
    if (/vpn/i.test(r.body)) throw kino.error("unavailable", "vpn", { userMessage: "Apaga la VPN y vuelve a intentarlo" });
    throw kino.error("unavailable", "403");
  }
  if (r.status === 404) throw kino.error("not_found", "404 " + path.split("?")[0]);
  if (r.status === 429) throw kino.error("rate_limited");
  if (r.status !== 200) throw kino.error("unavailable", "la fuente respondió " + r.status);
  try { return JSON.parse(r.body); } catch (e) { throw kino.error("unavailable", "respuesta no json"); }
}

const cartel = (id) => BASES[0] + "/vod/cartel/" + enc(id) + ".jpg";
const fondo = (id) => BASES[0] + "/vod/fondo/" + enc(id) + ".jpg";

function item(x) {
  const serie = x.tipo === "serie";
  const ref = (serie ? "s|" : "p|") + x.id;
  return {
    id: saneado(ref),
    ref,
    title: x.nombre,
    kind: serie ? "series" : "movie",
    year: x.anio || undefined,
    poster: x.cartel || cartel(x.id),
    backdrop: fondo(x.id),
    genres: genresOf(x.generos),
  };
}

const soloTitulos = (l) => (Array.isArray(l) ? l : []).filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie"));

export async function home() {
  const c = await get("home");
  if (c) {
    try {
      const o = JSON.parse(c);
      if (o && o.rows && o.rows.length && Date.now() - o.ts < 20 * 60 * 1000) return o.rows;
    } catch (e) {}
  }
  const rows = [];
  const j = await api("/vod/inicio");
  for (const f of j.filas || []) {
    const its = soloTitulos(f.items).slice(0, 20).map(item);
    if (!its.length) continue;
    const bruto = f.titulo || f.seccion || "Destacados";
    rows.push({ id: "row-" + rows.length, title: bruto, genre: its[0].kind === "series" ? "series" : "peliculas", ref: "g|" + bruto, items: its });
    if (rows.length >= 20) break;
  }
  if (!rows.length) throw kino.error("unavailable", "sin catálogo");
  await set("home", JSON.stringify({ ts: Date.now(), rows }));
  return rows;
}

export async function search(query) {
  const q = String((query && query.q) || (typeof query === "string" ? query : "") || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  return soloTitulos(j.items).slice(0, 100).map(item);
}

export async function browse(ref) {
  const { id } = trocear(ref);
  const q = String(id || ref || "").trim();
  if (!q) return { items: [], next: null };
  try {
    const j = await api("/vod/inicio");
    const filas = Array.isArray(j.filas) ? j.filas : [];
    const fila = filas.find((f) => String(f.titulo || f.seccion || "") === q)
      || filas.find((f) => String(f.seccion || "") === q);
    if (fila) {
      const its = soloTitulos(fila.items).map(item);
      if (its.length) return { items: its, next: null };
    }
  } catch (e) {}
  const j2 = await api("/vod/buscar?q=" + enc(q));
  return { items: soloTitulos(j2.items).slice(0, 100).map(item), next: null };
}

export async function episodes(ref) {
  const { id, temp } = trocear(ref);
  if (!id) throw kino.error("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") throw kino.error("not_found", "no es una serie");
  const temporadas = (Array.isArray(x.temporadas) ? x.temporadas : [])
    .filter((t) => t && Number.isFinite(Number(t.n)))
    .sort((a, b) => Number(a.n) - Number(b.n));
  const nums = temporadas.map((t) => Number(t.n));
  let wanted = temp ? Number(temp) : nums[0];
  if (!nums.includes(wanted)) wanted = nums[0];
  const capsDe = (o, n) => {
    const ts = Array.isArray(o && o.temporadas) ? o.temporadas : [];
    const t = ts.find((q) => q && Number(q.n) === n);
    if (t && Array.isArray(t.capitulos) && t.capitulos.length) return t.capitulos;
    if (o && Array.isArray(o.capitulos) && o.capitulos.length) return o.capitulos;
    return [];
  };
  let caps = capsDe(x, wanted);
  if (!caps.length) {
    const tSel = temporadas.find((t) => Number(t.n) === wanted);
    if (tSel && tSel.id && String(tSel.id) !== String(id)) {
      const y = await api("/vod/titulo?id=" + enc(tSel.id));
      caps = capsDe(y, wanted);
    }
  }
  caps = caps.filter((c) => c && Number.isFinite(Number(c.n))).sort((a, b) => Number(a.n) - Number(b.n));
  return {
    series: {
      title: x.nombre,
      overview: x.sinopsis,
      poster: x.cartel || cartel(id),
      backdrop: x.fondo || fondo(id),
      genres: genresOf(x.generos),
      year: x.anio || undefined,
      runtimeMinutes: Number(x.duracion_min || x.duracion || 0) || undefined,
    },
    episodes: caps.map((c) => ({
      id: saneado("e|" + c.id),
      ref: "e|" + c.id,
      season: wanted,
      number: Number(c.n),
      title: c.nombre || "Capítulo " + c.n,
      still: fondo(c.id),
      runtimeMinutes: Number(c.duracion_min || c.duracion || 0) || undefined,
    })),
    seasons: temporadas.map((t) => ({
      id: "s" + t.n,
      ref: "s|" + id + "|" + t.n,
      title: "Temporada " + t.n,
      number: Number(t.n),
      current: Number(t.n) === wanted,
    })),
  };
}

function utf8(s) {
  let o = "";
  for (const ch of String(s)) {
    let c = ch.codePointAt(0);
    if (c < 128) o += String.fromCharCode(c);
    else if (c < 2048) o += String.fromCharCode(192 | (c >> 6), 128 | (c & 63));
    else if (c < 65536) o += String.fromCharCode(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
    else o += String.fromCharCode(240 | (c >> 18), 128 | ((c >> 12) & 63), 128 | ((c >> 6) & 63), 128 | (c & 63));
  }
  return o;
}

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64(s) {
  let o = "";
  for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i);
    const b = i + 1 < s.length ? s.charCodeAt(i + 1) : NaN;
    const c = i + 2 < s.length ? s.charCodeAt(i + 2) : NaN;
    o += ABC.charAt(a >> 2);
    o += ABC.charAt(((a & 3) << 4) | (isNaN(b) ? 0 : b >> 4));
    o += isNaN(b) ? "=" : ABC.charAt(((b & 15) << 2) | (isNaN(c) ? 0 : c >> 6));
    o += isNaN(c) ? "=" : ABC.charAt(c & 63);
  }
  return o;
}

function absoluta(u, base) {
  if (/^https:/i.test(u)) return u;
  if (/^http:/i.test(u)) return "https:" + u.slice(5);
  const m = /^(https?:)\/\/([^\/]+)/i.exec(base);
  if (!m) return u;
  if (u.charAt(0) === "/") return m[1] + "//" + m[2] + u;
  return base.slice(0, base.lastIndexOf("/") + 1) + u;
}

function reescribir(txt, base) {
  const sal = [];
  for (const linea of String(txt).split(/\r?\n/)) {
    const t = linea.trim();
    if (!t) { sal.push(linea); continue; }
    if (t.charAt(0) === "#") {
      sal.push(linea.replace(/URI="([^"]+)"/g, (m, u) => 'URI="' + absoluta(u, base) + '"'));
      continue;
    }
    sal.push(absoluta(t, base));
  }
  return sal.join("\n");
}

function nuevoHandle() {
  let s = "";
  const abc = "0123456789abcdefghijklmnopqrstuvwxyz";
  for (let i = 0; i < 10; i++) s += abc.charAt(Math.floor(Math.random() * abc.length));
  return "h" + Date.now().toString(36) + s;
}

async function guardarPlaylist(url, base) {
  const r = await kino.fetch(url, { headers: { "User-Agent": UA_CDN } });
  if (r.status !== 200) return null;
  const txt = await cuerpo(r);
  if (!/^#EXTM3U/.test(txt.trim())) return null;
  const nuevo = utf8(reescribir(txt, base || url));
  const h = nuevoHandle();
  await set("s:" + h, JSON.stringify({ b: nuevo, ts: 0 }));
  return { source: "plugin", url, handle: h, size: nuevo.length, mime: HLS };
}

async function guardarTS(url, cab) {
  let size = 0;
  try {
    const h = await kino.fetch(url, { headers: Object.assign({ "User-Agent": UA_CDN }, cab || {}), method: "HEAD" });
    size = Number(h.headers && h.headers.get ? h.headers.get("content-length") : 0) || 0;
  } catch (e) {}
  if (!size) return null;
  const hd = nuevoHandle();
  await set("s:" + hd, JSON.stringify({ u: url, ts: 1, size, cab: cab || null }));
  return { source: "plugin", url, handle: hd, size, mime: TS };
}

export async function resolve(ref) {
  const t0 = Date.now();
  tope = t0 + 15500;
  const { id } = trocear(ref);
  if (!id) throw kino.error("not_found", "ref sin id");

  let play = null;
  try { play = await api("/vod/play?id=" + enc(id)); } catch (e) {
    if (e && e.code === "auth_required") throw e;
    if (Date.now() - t0 < 6000) await kino.sleep(600);
  }

  let lista = "";
  for (let i = 0; i < 6 && Date.now() - t0 < 12000; i++) {
    try {
      const per = await api("/vod/perelman?id=" + enc(id));
      if (per && typeof per.lista === "string" && /^https?:\/\//i.test(per.lista)) { lista = per.lista; break; }
    } catch (e) { if (e && e.code === "auth_required") throw e; }
    await kino.sleep(1200);
  }
  if (lista) {
    const s = await guardarPlaylist(lista);
    if (s) return s;
  }

  const urls = [];
  if (play && typeof play.url === "string" && !esLocal(play.url)) urls.push({ u: play.url, c: play.cabeceras });
  for (const a of (play && play.alternativas) || []) {
    if (a && a.url && !esLocal(a.url)) urls.push({ u: a.url, c: a.cabeceras });
  }
  for (const x of urls) {
    if (/\.m3u8(\?|$)/i.test(x.u)) {
      const s = await guardarPlaylist(x.u);
      if (s) return s;
    } else {
      const s = await guardarTS(x.u, x.c);
      if (s) return s;
    }
  }
  throw kino.error("unavailable", "sin enlace", {
    userMessage: "Esta copia no tiene enlace ahora mismo; prueba otra vez en un rato.",
  });
}

export async function read(p) {
  const h = String((p && (p.handle || p.id)) || "");
  const off = Math.max(0, Number(p && (p.offset !== undefined ? p.offset : p.start)) || 0);
  const len = Math.max(1, Math.min(1048576, Number(p && (p.length !== undefined ? p.length : p.len)) || 0));
  if (!h) throw kino.error("not_found", "handle vacío");
  const rec = await get("s:" + h);
  if (!rec) throw kino.error("not_found", "handle desconocido");
  let o = null;
  try { o = JSON.parse(rec); } catch (e) { throw kino.error("not_found", "handle roto"); }
  if (o.ts) {
    const cab = Object.assign({ "User-Agent": UA_CDN }, o.cab || {});
    cab.Range = "bytes=" + off + "-" + (off + len - 1);
    const r = await kino.fetch(o.u, { headers: cab });
    if (r.status !== 200 && r.status !== 206) throw kino.error("unavailable", "segmento " + r.status);
    return { bytes: r.base64() };
  }
  const txt = String(o.b || "");
  return { bytes: b64(txt.slice(off, off + len)) };
}