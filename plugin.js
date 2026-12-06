const BASES = ["https://playlatam.site", "https://api.entrada-sur.workers.dev"];
const UA = "Ranger/4.9.4-17294ac0";
const VER = "186";
const HLS = "application/vnd.apple.mpegurl";
const enc = encodeURIComponent;

function llave() {
  return kino.secret("llave");
}

const get = async (k) => { try { return await kino.storage.get(k); } catch (e) { return null; } };
const set = async (k, v) => { try { await kino.storage.set(k, v); } catch (e) {} };
const del = async (k) => { try { await kino.storage.remove(k); } catch (e) {} };

const saneado = (r) => String(r).replace(/[^A-Za-z0-9._~-]/g, "-").slice(0, 128);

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
  try {
    const u = kino.crypto.uuid().replace(/-/g, "");
    if (u && u.length >= 32) return u.slice(0, 32);
  } catch (e) {}
  let s = "";
  const abc = "0123456789abcdef";
  for (let i = 0; i < 32; i++) s += abc.charAt(Math.floor(Math.random() * 16));
  return s;
}

async function aparato() {
  let a = await get("aparato");
  if (!a || String(a).length !== 32) { a = marca(); await set("aparato", a); }
  return a;
}

function textoDeHtml(h) {
  const m = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(h);
  const t = m ? m[1] : h;
  return t.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

async function traer(path, headers) {
  const pref = Number(await get("base"));
  const orden = [0, 1];
  if (pref === 0 || pref === 1) orden.sort((a, b) => (a === pref ? -1 : b === pref ? 1 : 0));
  let ultimo = null;
  for (const i of orden) {
    const url = BASES[i] + path;
    let caido = false;
    try {
      const r = await kino.fetch(url, { headers });
      const body = await r.text();
      try { kino.log("fetch " + i + " " + path.split("?")[0] + "=" + r.status); } catch (e) {}
      if (r.status === 200) { if (pref !== i) await set("base", i); return { status: 200, body }; }
      ultimo = { status: r.status, body };
      if (r.status === 403 && /vpn/i.test(body)) return ultimo;
      if (r.status !== 0) { if (pref !== i) await set("base", i); return ultimo; }
      caido = true;
    } catch (e) { caido = true; ultimo = { status: 0, body: "" }; }
    if (!caido) continue;
    try {
      const p = await kino.browser.page(url, { timeoutMs: 11000 });
      const body = textoDeHtml(p.html);
      try { kino.log("page " + i + " st=" + p.status + " len=" + String(p.html || "").length); } catch (e) {}
      if (p.status === 200 && body.trim().startsWith("{")) { if (pref !== i) await set("base", i); return { status: 200, body }; }
      ultimo = { status: p.status || 0, body };
    } catch (e) {
      try { kino.log("page fallo " + ((e && e.code) || e)); } catch (e2) {}
    }
  }
  if (ultimo) return ultimo;
  throw kino.error("unavailable", "ninguna base respondió");
}

async function cred() {
  const saved = await get("cred");
  if (saved) {
    try {
      const c = JSON.parse(saved);
      if (c && c.caduca * 1000 > Date.now() + 60000) return c.cred || "";
    } catch (e) {}
  }
  const sin = Number(await get("sincred"));
  if (sin && sin > Date.now()) return "";
  const ap = await aparato();
  try {
    const r = await traer("/registrar", {
      headers: { "X-Llave": llave(), "X-Aparato": ap, "X-App-Version": VER, Accept: "*/*", "User-Agent": UA },
    });
    try { kino.log("registrar estado=" + r.status); } catch (e) {}
    if (r.status === 200) {
      const j = JSON.parse(r.body);
      if (j && j.credencial) {
        const dias = Math.max(1, Number(j.dura_dias) || 180);
        await set("cred", JSON.stringify({ cred: j.credencial, caduca: Math.floor(Date.now() / 1000) + dias * 86400 - 3600 }));
        await del("sincred");
        return j.credencial;
      }
    }
  } catch (e) {
    try { kino.log("registrar fallo " + ((e && e.message) || e)); } catch (e2) {}
  }
  await set("sincred", Date.now() + 6 * 3600 * 1000);
  return "";
}

async function api(path, retry = true) {
  const c = await cred();
  const ap = await aparato();
  const h = { "X-Llave": llave(), "X-Aparato": ap, "X-App-Version": VER, Accept: "*/*", "User-Agent": UA };
  if (c) h["X-Cred"] = c;
  let r = null;
  for (let i = 0; i < 2; i++) {
    r = await traer(path, h);
    if (r.status === 401 && retry) { await del("cred"); await del("sincred"); return api(path, false); }
    if (r.status === 403 || r.status >= 500 || r.status === 0) { await kino.sleep(600 + i * 900); continue; }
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

export async function home() {
  const c = await get("home");
  if (c) {
    try {
      const o = JSON.parse(c);
      if (o && o.rows && o.rows.length && Date.now() - o.ts < 20 * 60 * 1000) return o.rows;
    } catch (e) {}
  }
  const rows = [];
  try {
    const j = await api("/vod/inicio");
    for (const f of j.filas || []) {
      const its = (Array.isArray(f.items) ? f.items : [])
        .filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie"))
        .slice(0, 20).map(item);
      if (its.length) rows.push({ id: "row-" + rows.length, title: f.titulo || f.seccion || "Destacados", genre: its[0].kind === "series" ? "series" : "peliculas", items: its });
      if (rows.length >= 20) break;
    }
  } catch (e) {
    try { kino.log("inicio falló " + String((e && (e.code || e.message)) || e)); } catch (e2) {}
  }
  if (!rows.length) {
    const j = await api("/vod/buscar?q=la");
    const items = (j.items || []).filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie")).slice(0, 40).map(item);
    if (!items.length) throw kino.error("unavailable", "sin catálogo", {
      userMessage: "PlayLatam no responde ahora mismo; vuelve a intentarlo en un momento.",
    });
    rows.push({ id: "r0", title: "Populares", genre: "peliculas", items });
  }
  await set("home", JSON.stringify({ ts: Date.now(), rows }));
  return rows;
}

export async function search(query) {
  const q = String((query && query.q) || (typeof query === "string" ? query : "") || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  const its = (j.items || []).filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie")).slice(0, 100).map(item);
  try { kino.log("buscar q=" + q + " items=" + (j.items || []).length + " validos=" + its.length); } catch (e) {}
  return its;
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

  try { kino.log("eps t=" + wanted + " caps=" + caps.length + " orden=" + caps.slice(0, 5).map((c) => c.n).join(",")); } catch (e) {}
  try { kino.log("cap ejemplo " + JSON.stringify(caps[0] || {}).slice(0, 300)); } catch (e) {}

  const dur = {};
  for (const c of caps) {
    const m = Number(c.duracion_min || c.duracion || c.minutos || 0);
    if (m > 0) dur[c.id] = m;
  }
  await set("dur", JSON.stringify(dur));

  return {
    series: {
      title: x.nombre,
      overview: x.sinopsis,
      poster: x.cartel || cartel(id),
      backdrop: x.fondo || fondo(id),
      genres: genresOf(x.generos),
      year: x.anio || undefined,
    },
    episodes: caps.map((c) => ({
      id: saneado("e|" + c.id),
      ref: "e|" + c.id,
      season: wanted,
      number: Number(c.n),
      title: c.nombre || "Capítulo " + c.n,
      still: fondo(c.id),
      runtimeMinutes: dur[c.id] || undefined,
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

function subs(list, langs) {
  const out = [];
  for (let i = 0; i < (list || []).length; i++) {
    const u = String(list[i] || "");
    if (!u) continue;
    const url = u.startsWith("http") ? u : BASES[0] + (u.startsWith("/") ? u : "/" + u);
    out.push({ lang: (langs || [])[i] || "es", url, format: /\.vtt(\?|$)/.test(url) ? "vtt" : "srt" });
  }
  return out;
}

const esLocal = (u) => /^https?:\/\/(127\.|localhost|0\.0\.0\.0|10\.|192\.168\.)/i.test(u);
const mimeDe = (u) => (/\.m3u8(\?|$)/i.test(u) ? HLS : /\.mp4(\?|$)/i.test(u) ? "video/mp4" : "video/mp2t");

function urlsDe(o, key, depth, out) {
  if (depth > 4 || o == null) return out;
  if (typeof o === "string") {
    if (/^https?:\/\//i.test(o) && !esLocal(o)) out.push({ key, url: o });
  } else if (Array.isArray(o)) {
    o.forEach((v, i) => urlsDe(v, key + "[" + i + "]", depth + 1, out));
  } else if (typeof o === "object") {
    Object.keys(o).forEach((k) => urlsDe(o[k], key ? key + "." + k : k, depth + 1, out));
  }
  return out;
}

async function duracionDe(id) {
  try {
    const d = JSON.parse((await get("dur")) || "{}");
    const m = Number(d[id] || 0);
    if (m > 0) return Math.round(m * 60000);
  } catch (e) {}
  return undefined;
}

export async function resolve(ref) {
  const t0 = Date.now();
  const { id } = trocear(ref);
  if (!id) throw kino.error("not_found", "ref sin id");
  const headers = { "User-Agent": UA };

  let play = null, per = null, lento = false, limitado = false;
  try { play = await api("/vod/play?id=" + enc(id)); }
  catch (e) {
    if (e && e.code === "auth_required") throw e;
    if (e && e.code === "rate_limited") limitado = true;
    if (e && e.code === "timeout") lento = true;
  }

  const alternativas = [];
  if (play) for (const a of play.alternativas || [])
    if (a && a.url && !esLocal(a.url))
      alternativas.push({ label: "Servidor " + (alternativas.length + 2), url: a.url, mime: "video/mp2t", headers });
  const subtitles = play ? subs(play.subtitulos_url, play.subtitulos) : [];

  const directoPlay = !!play &&
    ((typeof play.url === "string" && /^https?:\/\//i.test(play.url) && !esLocal(play.url)) || alternativas.length > 0);

  if (!directoPlay) {
    try { per = await api("/vod/perelman?id=" + enc(id)); }
    catch (e) {
      if (e && e.code === "auth_required") throw e;
      if (e && e.code === "rate_limited") limitado = true;
      if (e && e.code === "timeout") lento = true;
    }
    const sinLista = (o) => !o || urlsDe(o, "", 0, []).length === 0;
    const pendiente = (o) => !!o && typeof o.estado === "string" && /prepar|proces|espera|pend|cola|gener|carg|intent|subi/i.test(o.estado);
    for (let i = 0; i < 5 && sinLista(per) && pendiente(per) && Date.now() - t0 < 13000; i++) {
      await kino.sleep(3000);
      try { per = await api("/vod/perelman?id=" + enc(id)); }
      catch (e) { if (e && e.code === "auth_required") throw e; break; }
    }
  }

  let hls = null;
  if (per && typeof per.lista === "string" && /^https?:\/\//i.test(per.lista) && !esLocal(per.lista)) hls = per.lista;
  if (!hls && per) {
    const c = urlsDe(per, "", 0, []);
    const m = c.find((x) => /\.m3u8(\?|$)/i.test(x.url)) || c[0];
    if (m) hls = m.url;
  }
  let directo = null;
  if (play && typeof play.url === "string" && /^https?:\/\//i.test(play.url) && !esLocal(play.url)) directo = play.url;
  if (!directo && play) {
    const c = urlsDe(play, "", 0, []).filter((x) => !/subtitulo/i.test(x.key) && !/alternativ/i.test(x.key));
    const m = c.find((x) => /\.m3u8(\?|$)/i.test(x.url)) || c[0];
    if (m) directo = m.url;
  }

  const copias = [];
  const agrega = (label, url) => {
    if (url && !esLocal(url) && !copias.some((x) => x.url === url)) copias.push({ label, url, mime: mimeDe(url), headers });
  };
  agrega("HLS", hls);
  agrega("Directo", directo);
  alternativas.forEach((a) => agrega(a.label, a.url));

  if (copias.length) {
    const p = copias[0];
    const stream = { url: p.url, mime: p.mime, headers, label: p.label };
    const dur = await duracionDe(id);
    if (dur) stream.durationMs = dur;
    if (subtitles.length) stream.subtitles = subtitles;
    if (copias.length > 1) stream.alternatives = copias.slice(1, 9);
    try { kino.log("copias=" + copias.length + " dur=" + (dur || 0)); } catch (e) {}
    return stream;
  }
  throw kino.error("unavailable", lento ? "tardó" : limitado ? "limitado" : "sin enlace", {
    userMessage: lento
      ? "PlayLatam está tardando mucho; vuelve a intentarlo en un momento."
      : limitado
        ? "PlayLatam está limitando las peticiones; espera unos segundos."
        : "Esta copia no tiene enlace ahora mismo; prueba otra vez en un rato.",
  });
}