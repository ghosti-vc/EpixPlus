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
  let caido = null; // primera respuesta 5xx: el error real si el respaldo tampoco sirve
  for (const i of orden) {
    try {
      const r = await kino.fetch(BASES[i] + path, { headers });
      const body = await cuerpo(r);
      try { kino.log("fetch " + i + " " + path.split("?")[0] + "=" + r.status); } catch (e) {}
      if (r.status === 200) { if (pref !== i) await set("base", i); return { status: 200, body }; }
      ultimo = { status: r.status, body };
      if (r.status === 403 && /vpn/i.test(body)) return ultimo;
      if (r.status >= 500) {
        // servidor caído: probar la siguiente base sin fijar esta como preferida
        if (!caido) caido = ultimo;
        continue;
      }
      if (r.status !== 0) {
        // respuesta real (401, 404, 429...). Si antes hubo un 5xx, ese es el error verdadero
        if (caido) return caido;
        if (pref !== i) await set("base", i);
        return ultimo;
      }
    } catch (e) {
      try { kino.log("fetch fallo " + i + " " + ((e && e.message) || e)); } catch (e2) {}
      ultimo = { status: 0, body: "" };
    }
  }
  if (caido) return caido;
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

let tope = 0;

async function api(path, retry = true) {
  const c = await cred();
  const ap = await aparato();
  const h = { "X-Llave": llave(), "X-Aparato": ap, "X-App-Version": VER, Accept: "*/*", "User-Agent": UA };
  if (c) h["X-Cred"] = c;
  let r = null;
  for (let i = 0; i < 3; i++) {
    r = await traer(path, h);
    if (r.status === 401 && retry) { await del("cred"); await del("sincred"); return api(path, false); }
    if (r.status === 403 || r.status >= 500 || r.status === 0) {
      if (tope && Date.now() + 1800 > tope) break;
      await kino.sleep(700 + i * 1000); continue;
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
  try { kino.log("eps t=" + wanted + " caps=" + caps.length); } catch (e) {}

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

export async function resolve(ref) {
  const t0 = Date.now();
  tope = t0 + 15500;
  const { id } = trocear(ref);
  if (!id) throw kino.error("not_found", "ref sin id");
  const headers = { "User-Agent": UA };

  let play = null, per = null, lento = false, limitado = false;
  try { play = await api("/vod/play?id=" + enc(id)); }
  catch (e) {
    if (e && e.code === "auth_required") throw e;
    if (e && e.code === "rate_limited") limitado = true;
    if (e && e.code === "timeout") lento = true;
    if (Date.now() - t0 < 6000) await kino.sleep(800);
  }

  const alternativas = [];
  if (play) for (const a of play.alternativas || [])
    if (a && a.url && !esLocal(a.url))
      alternativas.push({ label: "Servidor " + (alternativas.length + 2), url: a.url, mime: "video/mp2t", headers });
  const subtitles = play ? subs(play.subtitulos_url, play.subtitulos) : [];

  const directoPlay = !!play &&
    ((typeof play.url === "string" && /^https?:\/\//i.test(play.url) && !esLocal(play.url)) || alternativas.length > 0);

  if (!directoPlay) {
    const sinLista = (o) => !o || urlsDe(o, "", 0, []).length === 0;
    for (let i = 0; i < 6 && sinLista(per) && Date.now() - t0 < 10500; i++) {
      try { per = await api("/vod/perelman?id=" + enc(id)); }
      catch (e) { if (e && e.code === "auth_required") throw e; }
      if (sinLista(per) && Date.now() - t0 < 8500) await kino.sleep(1800);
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
    if (subtitles.length) stream.subtitles = subtitles;
    if (copias.length > 1) stream.alternatives = copias.slice(1, 9);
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
// ---------- Pantalla de entrada: aviso de VPN + diseño tipo app de TV + búsqueda ----------

function chico(it) {
  return { id: it.id, ref: it.ref, title: it.title, kind: it.kind, year: it.year, poster: it.poster };
}

const esVpn = (e) => /vpn/i.test(String((e && (e.message || "")) || "") + " " + String((e && e.userMessage) || ""));

async function cargar() {
  try {
    const rows = await home();
    let hero = null;
    const filas = [];
    for (const r of rows.slice(0, 12)) {
      const its = (r.items || []).slice(0, 16);
      if (!its.length) continue;
      if (!hero) {
        const h = its[0];
        hero = {
          id: h.id, ref: h.ref, kind: h.kind, title: h.title, image: h.backdrop,
          text: [h.kind === "series" ? "Serie" : "Película", h.year].filter(Boolean).join(" · "),
        };
      }
      filas.push({ title: r.title, items: its.map(chico) });
    }
    return { fase: "lista", hero, filas };
  } catch (e) {
    try { kino.log("pantalla: inicio falló " + String((e && (e.code || e.message)) || e)); } catch (e2) {}
    if (esVpn(e)) return { fase: "aviso", vpn: true };
    return { fase: "lista", filas: [] };
  }
}

const BUSCANDO = { ui: [{ show: "cargando" }, { hide: "resultados" }], event: "buscar" };

export async function screen({ state }) {
  state = state || {};
  const fase = state.fase;
  const buscando = state.buscando === true && fase === "lista";

  const appBar = {
    type: "AppBar", dense: true, title: buscando ? "Buscar" : "Epic+", titleEn: buscando ? "Search" : "Epic+",
    actions: buscando ? [] : [
      { type: "IconButton", icon: "search", labelText: "Buscar", labelTextEn: "Search", onPressed: "abrir_busqueda" },
    ],
  };
  if (buscando) {
    appBar.leading = { type: "IconButton", icon: "arrow_back", labelText: "Cerrar búsqueda", labelTextEn: "Close search", onPressed: "cerrar_busqueda" };
  }

  if (fase === "aviso") {
    return {
      type: "Scaffold", appBar,
      body: {
        type: "Column", padding: 24, gap: 16,
        mainAxisAlignment: "center", crossAxisAlignment: "center",
        children: [
          { type: "Icon", name: "warning", color: state.vpn ? "error" : "primary" },
          {
            type: "Text", style: "h3",
            text: state.vpn ? "Tu VPN sigue encendida. Desconéctala para utilizar el plugin." : "Desconecta tu VPN para utilizar el plugin.",
            textEn: state.vpn ? "Your VPN is still on. Turn it off to use the plugin." : "Turn off your VPN to use the plugin.",
          },
          { type: "ElevatedButton", labelText: "Aceptar", labelTextEn: "Accept", onPressed: "aceptar" },
        ],
      },
    };
  }

  if (fase !== "lista") {
    return {
      type: "Scaffold", appBar,
      body: { type: "Column", gap: 16, children: [
        { type: "Skeleton", shape: "block", height: 240 },
        { type: "CircularProgressIndicator", text: "Cargando", textEn: "Loading" },
      ] },
    };
  }

  if (buscando) {
    const res = Array.isArray(state.resultados) ? state.resultados : null;
    let cuerpo;
    if (res && res.length) {
      cuerpo = { type: "titleGrid", key: "cuadricula", items: res, columns: { compact: 4, medium: 6, expanded: 8 } };
    } else if (res) {
      cuerpo = { type: "emptyState", title: "Sin resultados", titleEn: "No results", text: "Prueba con otro nombre.", textEn: "Try another name.", icon: "search" };
    } else {
      cuerpo = { type: "emptyState", title: "Busca películas y series", titleEn: "Search movies and series", icon: "search" };
    }
    return {
      type: "Scaffold", appBar,
      body: {
        type: "Column", gap: 8, children: [
          {
            type: "TextField", key: "q", kind: "search", padding: 12, autofocus: true,
            labelText: "¿Qué quieres ver?", labelTextEn: "What do you want to watch?",
            trailingIcon: "search", trailingLabel: "Buscar", trailingLabelEn: "Search",
            onSubmitted: BUSCANDO, onTrailingTap: BUSCANDO,
          },
          { type: "Column", key: "cargando", hidden: true, padding: 24, crossAxisAlignment: "center",
            children: [{ type: "CircularProgressIndicator", text: "Buscando", textEn: "Searching" }] },
          { type: "Column", key: "resultados", flex: 1, children: [cuerpo] },
        ],
      },
    };
  }

  const filas = Array.isArray(state.filas) ? state.filas : [];
  if (!filas.length) {
    return {
      type: "Scaffold", appBar,
      body: { type: "Column", gap: 12, crossAxisAlignment: "center", mainAxisAlignment: "center", children: [
        { type: "emptyState", title: "Sin catálogo por ahora", titleEn: "No catalog right now", text: "Vuelve a intentarlo en un momento.", textEn: "Try again in a moment.", icon: "warning" },
        { type: "ElevatedButton", labelText: "Reintentar", labelTextEn: "Retry", onPressed: "recargar" },
      ] },
    };
  }

  const items = [];
  const hero = state.hero;
  if (hero && hero.image) {
    items.push({
      type: "heroCard", key: "hero", title: hero.title, text: hero.text, image: hero.image,
      h: { compact: 240, medium: 320, expanded: 320 },
      buttons: [
        { type: "ElevatedButton", icon: "play", labelText: "Ver ahora", labelTextEn: "Watch now",
          onPressed: { go: { title: { ref: hero.ref, kind: hero.kind, id: hero.id, title: hero.title } } } },
        { type: "TextButton", icon: "search", labelText: "Buscar", labelTextEn: "Search", onPressed: "abrir_busqueda" },
      ],
    });
  }
  filas.forEach((f, i) => items.push({ type: "titleRail", key: "fila" + i, title: f.title, size: "small", items: f.items }));
  return { type: "Scaffold", appBar, body: { type: "ListView", key: "inicio", items } };
}

export async function screenEvent({ name, value, caps }) {
  if (name === "open") {
    // El aviso sale solo la primera vez, o cuando el servidor rechaza por VPN.
    if ((await get("avisado")) !== "1") return { state: { fase: "aviso" } };
    return { state: await cargar() };
  }
  if (name === "aceptar") {
    await set("avisado", "1");
    return { state: await cargar() };
  }
  if (name === "recargar") return { state: await cargar() };
  if (name === "abrir_busqueda") return { state: { buscando: true, resultados: null } };
  if (name === "cerrar_busqueda") return { state: { buscando: false } };
  if (name === "buscar") {
    const q = String(value || "").trim();
    if (!q) return { ui: [{ hide: "cargando" }, { show: "resultados" }] };
    let out = [];
    try {
      out = (await search(q)).slice(0, 60).map(chico);
    } catch (e) {
      try { kino.log("pantalla: búsqueda falló " + String((e && (e.code || e.message)) || e)); } catch (e2) {}
      if (esVpn(e)) return { state: { fase: "aviso", vpn: true, buscando: false } };
    }
    return { state: { resultados: out }, ui: [{ hide: "cargando" }, { show: "resultados" }] };
  }
  return null;
}
