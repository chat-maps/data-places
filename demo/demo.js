// The demo page: search, look up by id, and draw what the library gives.
// It reads the library from the repo's src/, as laid out on Pages (see
// .github/workflows/pages.yml) and on any branch, through raw.githack.com.
import { searchPlaces, boundaryOf } from "../src/index.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
};

// Every request the library makes goes through this fetch, so the page can
// say how many it made and how much they read.
let requests = 0, bytes = 0;
async function counted(url, init) {
  const res = await fetch(url, init);
  requests++;
  bytes += Number(res.headers.get("content-length")) || 0;
  return res;
}

// One call to the library, logged at the bottom with what it cost: newest
// first. note(out) says what it found, as a comment after the call.
async function call(code, run, note) {
  const [r0, b0] = [requests, bytes];
  const t0 = performance.now();
  const out = await run();
  const ms = Math.round(performance.now() - t0);
  const n = requests - r0;
  const kb = (bytes - b0) / 1024;
  $("calls").prepend(el("tr", {},
    el("td", { textContent: n ? String(n) : "0 (already read)" }),
    el("td", { textContent: `${kb.toFixed(1)} KB` }),
    el("td", { textContent: `${ms} ms` }),
    el("td", {}, code, note ? el("span", { className: "comment", textContent: `  // ${note(out)}` }) : null)));
  while ($("calls").rows.length > 50) $("calls").lastChild.remove();
  return out;
}

// The map: OpenFreeMap's vector tiles, in its muted style, through MapLibre.
const map = new maplibregl.Map({ container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [0, 30], zoom: 1.5 });
map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
const empty = { type: "FeatureCollection", features: [] };
const loaded = new Promise((resolve) => map.on("load", () => {
  map.addSource("outline", { type: "geojson", data: empty });
  map.addSource("hover", { type: "geojson", data: empty });
  map.addLayer({ id: "outline-fill", type: "fill", source: "outline", paint: { "fill-color": "#0969da", "fill-opacity": 0.1 } });
  map.addLayer({ id: "outline-line", type: "line", source: "outline", paint: { "line-color": "#0969da", "line-width": 2 } });
  map.addLayer({ id: "hover-line", type: "line", source: "hover", paint: { "line-color": "#0969da", "line-width": 1.5, "line-dasharray": [3, 2] } });
  resolve();
}));
const rect = ([w, s, e, n]) => ({ type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const hover = {
  show: async (bbox) => { await loaded; map.getSource("hover").setData(rect(bbox)); },
  clear: async () => { await loaded; map.getSource("hover").setData(empty); },
};
// The box around a (Multi)Polygon's outer rings.
function bounds(geometry) {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const poly of polys) for (const [x, y] of poly[0]) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  return [[w, s], [e, n]];
}
const label = new maplibregl.Marker({ element: el("div", { className: "label" }), anchor: "left", offset: [6, 0] });

// One box for both: a name searches as you type (near the map's centre); an
// id ("Q31487", "r2062153") is looked up on Enter.
const ID = /^([Qq]|[rwn])\d+$/;
let typed = 0, timer;
$("q").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(search, 120);
});
// The first result is chosen as they come; up and down move from it
// (showing each one's box), and Enter goes to the one chosen.
$("q").addEventListener("keydown", (e) => {
  const rows = [...$("results").querySelectorAll("li[data-osm]")];
  const at = rows.findIndex((li) => li.classList.contains("active"));
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!rows.length) return;
    const next = e.key === "ArrowDown" ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0);
    rows[at]?.classList.remove("active");
    rows[next].classList.add("active");
    rows[next].scrollIntoView({ block: "nearest" });
    rows[next].onmouseenter?.();
  } else if (e.key === "Enter") {
    const q = $("q").value.trim();
    if (at < 0 && ID.test(q)) go(q);
    else (rows[at] ?? rows[0])?.click();
  }
});

async function search() {
  const query = $("q").value.trim(), mine = ++typed;
  if (ID.test(query)) {
    const li = el("li", { textContent: `Look up ${query} ↵` });
    li.dataset.osm = query;
    li.onclick = () => go(query);
    li.classList.add("active");
    $("results").replaceChildren(li);
    return;
  }
  const c = map.getCenter().wrap();
  const near = [Number(c.lng.toFixed(2)), Number(c.lat.toFixed(2))];
  try {
    const places = await call(`await searchPlaces(${JSON.stringify(query)}, { near: [${near}] })`, () => searchPlaces(query, { near, fetch: counted }),
      (places) => (places.length ? `${places.length} ${places.length === 1 ? "place" : "places"}: ${places.slice(0, 3).map((p) => (p.context ? `${p.name} (${p.context.split(", ")[0]})` : p.name)).join(", ")}${places.length > 3 ? ", …" : ""}` : "nothing"));
    if (mine !== typed) return;
    $("results").replaceChildren(...places.map((p) => {
      const li = el("li", {},
        el("strong", { textContent: p.name }), " ", el("span", { className: "kind", textContent: p.kind }),
        p.matched ? ` (${p.matched})` : null, el("br"), el("span", { className: "context", textContent: p.context }));
      li.dataset.osm = p.osm;
      found.set(p.osm, p);
      li.onclick = () => go(p.osm);
      li.onmouseenter = () => hover.show(p.bbox);
      li.onmouseleave = () => hover.clear();
      return li;
    }));
    $("results").querySelector("li[data-osm]")?.classList.add("active");
  } catch (err) {
    $("results").replaceChildren(el("li", { className: "error", textContent: err.message }));
  }
}

// The places search has given, by id: for a place with no outline (a city
// OSM has only as a point), where to go and what to call it.
const found = new Map();

// A place shown is in the address, so it can be linked to. On a phone,
// choosing one closes the keyboard and the results, and brings the map up.
const phone = matchMedia("(max-width: 800px)");
const go = (id) => {
  if (phone.matches) {
    $("q").blur();
    $("results").replaceChildren();
    $("map").scrollIntoView({ behavior: "smooth" });
  }
  location.hash === `#${id}` ? show(id) : (location.hash = id);
};

const osmLink = (osm) => `https://www.openstreetmap.org/${{ r: "relation", w: "way", n: "node" }[osm[0]]}/${osm.slice(1)}`;
let tab = "parents"; // the related list shown, kept from place to place

// A place as the log's comment names it: "Texas, United States".
function placeNote(f) {
  if (!f) return "null: no outline";
  const p = f.properties;
  const top = p.parents?.at(-1)?.name;
  return [p.name ?? p.osm, top !== p.name ? top : null].filter(Boolean).join(", ");
}

async function show(id) {
  if (!id) return;
  hover.clear();
  const panel = $("place");
  panel.replaceChildren(el("p", { className: "hint", textContent: `Looking up ${id}…` }));
  let f;
  try {
    f = await call(`await boundaryOf(${JSON.stringify(id)})`, () => boundaryOf(id, { fetch: counted }), placeNote);
  } catch (err) {
    panel.replaceChildren(el("p", { className: "error", textContent: err.message }));
    return;
  }
  if (!f) {
    await loaded;
    map.getSource("outline").setData(empty);
    label.remove();
    const s = found.get(id);
    if (!s) {
      panel.replaceChildren(el("p", { className: "hint", textContent: `${id}: no outline. ${/^n/.test(id) ? "OSM has this place only as a point." : "Nothing by that id in the boundary file."}` }));
      return;
    }
    // Known from search: go there, and label it, so the next search is
    // near it too.
    const [w, so, e, n] = s.bbox;
    label.getElement().textContent = s.name;
    label.setLngLat([(w + e) / 2, (so + n) / 2]).addTo(map);
    map.fitBounds([[w, so], [e, n]], { padding: 30, maxZoom: 11, duration: 800 });
    panel.replaceChildren(
      el("h2", { textContent: s.name }),
      el("p", { className: "note" }, [s.kind, s.context].filter(Boolean).join(" · "), el("br"),
        el("a", { href: osmLink(s.osm), textContent: s.osm }),
        s.wikidata ? " · " : null, s.wikidata ? el("a", { href: `https://www.wikidata.org/wiki/${s.wikidata}`, textContent: s.wikidata }) : null),
      el("p", { className: "hint", textContent: "No outline: OSM has this place only as a point. The map shows its search box, which is approximate." }));
    return;
  }
  const p = f.properties;
  await loaded;
  map.getSource("outline").setData(f);
  label.getElement().textContent = p.name ?? p.osm;
  label.setLngLat([p.centre_lon, p.centre_lat]).addTo(map);
  map.fitBounds(bounds(f.geometry), { padding: 30, duration: 800 });

  const download = el("a", { textContent: "GeoJSON", download: `${p.osm}.geojson`, href: URL.createObjectURL(new Blob([JSON.stringify(f)], { type: "application/geo+json" })) });
  const lists = { parents: ["Inside", p.parents], neighbours: ["Next to", p.neighbours], children: ["Contains", p.children] };
  const body = el("ul", { className: "list" });
  const buttons = Object.entries(lists).map(([key, [title, places]]) => {
    const b = el("button", { textContent: `${title} ${places?.length ?? 0}`, disabled: !places?.length });
    b.onclick = () => {
      tab = key;
      for (const x of buttons) x.setAttribute("aria-selected", x === b);
      body.replaceChildren(...(key === "parents" ? items(places) : grouped(places)));
    };
    return b;
  });
  panel.replaceChildren(...[
    el("h2", { textContent: p.name ?? p.osm }),
    el("p", { className: "note" },
      [p.kind, p.admin_level != null ? `admin level ${p.admin_level}` : null, p.population ? `population ${p.population.toLocaleString()}` : null].filter(Boolean).join(" · "), el("br"),
      el("a", { href: osmLink(p.osm), textContent: p.osm }),
      p.wikidata ? " · " : null, p.wikidata ? el("a", { href: `https://www.wikidata.org/wiki/${p.wikidata}`, textContent: p.wikidata }) : null,
      " · ", download),
    p.alternatives?.length ? el("div", { className: "alternatives" },
      el("h3", { textContent: `OSM also draws ${p.wikidata} as` }),
      el("ul", { className: "list" }, ...items(p.alternatives.map((a) => ({ osm: a.osm, name: a.osm, kind: [a.kind, a.admin_level != null ? `L${a.admin_level}` : ""].filter(Boolean).join(" ") }))))) : null,
    el("div", { className: "tabs", role: "tablist" }, ...buttons),
    body,
  ].filter(Boolean)); // no alternatives: nothing for them
  // The tab last chosen, or the first with places in it.
  const keys = Object.keys(lists);
  const open = lists[tab][1]?.length ? tab : keys.find((k) => lists[k][1]?.length);
  if (open) { const was = tab; buttons[keys.indexOf(open)].click(); tab = was; }
}

// A box's area, in square degrees of longitude at the equator: near enough to compare.
const area = ([w, s, e, n]) => (e - w) * (n - s) * Math.cos(((s + n) / 2) * Math.PI / 180);
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];

// Neighbours and children, grouped by kind: the kinds with the biggest
// places first (by their median box), and in each, by name.
// (Parents are already in order: nearest first.)
function grouped(places = []) {
  const kinds = Map.groupBy(places, (s) => s.kind);
  return [...kinds].map(([kind, xs]) => ({ kind, xs: xs.toSorted((a, b) => (a.name ?? a.osm).localeCompare(b.name ?? b.osm)), size: median(xs.map((x) => area(x.bbox))) }))
    .sort((a, b) => b.size - a.size)
    .flatMap(({ kind, xs }) => [el("li", { className: "group", textContent: `${kind.replace("_", " ")} (${xs.length})` }), ...items(xs, false)]);
}

// Related places: hover to see the box, click to go there.
const items = (places = [], kinds = true) => places.map((s) => {
  const li = el("li", {}, s.name ?? s.osm, " ", kinds ? el("span", { className: "kind", textContent: s.kind }) : null);
  li.onclick = () => go(s.osm);
  if (s.bbox) {
    li.onmouseenter = () => hover.show(s.bbox);
    li.onmouseleave = () => hover.clear();
  }
  return li;
});

addEventListener("hashchange", () => show(decodeURIComponent(location.hash.slice(1))));
if (location.hash.length > 1) show(decodeURIComponent(location.hash.slice(1)));
else $("q").focus(); // nothing to show yet: ready to type
