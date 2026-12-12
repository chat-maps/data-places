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

// One call to the library: shown as code, with what it cost.
async function call(code, run) {
  const [r0, b0] = [requests, bytes];
  const t0 = performance.now();
  const out = await run();
  const ms = Math.round(performance.now() - t0);
  $("calls").hidden = false;
  $("code").textContent = code;
  const n = requests - r0;
  $("stats").textContent = `${n} request${n === 1 ? "" : "s"}, ${((bytes - b0) / 1024).toFixed(1)} KB, ${ms} ms` +
    (n === 0 ? " (everything it needed was already read)" : "") + `. This page so far: ${requests} requests, ${(bytes / 1024).toFixed(0)} KB.`;
  return out;
}

// The map: OpenFreeMap's vector tiles, through MapLibre.
const map = new maplibregl.Map({ container: "map", style: "https://tiles.openfreemap.org/styles/liberty", center: [0, 30], zoom: 1.5 });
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

// Search as you type: near the map's centre.
let typed = 0;
$("q").addEventListener("input", async () => {
  const query = $("q").value, mine = ++typed;
  const c = map.getCenter().wrap();
  const near = [Number(c.lng.toFixed(2)), Number(c.lat.toFixed(2))];
  try {
    const places = await call(`await searchPlaces(${JSON.stringify(query)}, { near: [${near}] })`, () => searchPlaces(query, { near, fetch: counted }));
    if (mine !== typed) return;
    $("results").replaceChildren(...places.map((p) => {
      const li = el("li", {},
        el("strong", { textContent: p.name }), " ", el("span", { className: "kind", textContent: p.kind }),
        p.matched ? ` (${p.matched})` : null, el("br"), el("span", { className: "context", textContent: p.context }));
      li.onclick = () => go(p.osm);
      li.onmouseenter = () => hover.show(p.bbox);
      li.onmouseleave = () => hover.clear();
      return li;
    }));
  } catch (err) {
    $("results").replaceChildren(el("li", { className: "error", textContent: err.message }));
  }
});

$("by-id").addEventListener("submit", (e) => {
  e.preventDefault();
  go($("id").value.trim());
});

// A place shown is in the address, so it can be linked to.
const go = (id) => (location.hash = id);
addEventListener("hashchange", () => show(decodeURIComponent(location.hash.slice(1))));
if (location.hash.length > 1) show(decodeURIComponent(location.hash.slice(1)));

const osmLink = (osm) => `https://www.openstreetmap.org/${{ r: "relation", w: "way", n: "node" }[osm[0]]}/${osm.slice(1)}`;

async function show(id) {
  if (!id) return;
  $("id").value = id;
  hover.clear();
  const panel = $("place");
  panel.hidden = false;
  panel.replaceChildren(el("p", { className: "note", textContent: `Looking up ${id}…` }));
  let f;
  try {
    f = await call(`await boundaryOf(${JSON.stringify(id)})`, () => boundaryOf(id, { fetch: counted }));
  } catch (err) {
    panel.replaceChildren(el("p", { className: "error", textContent: err.message }));
    return;
  }
  if (!f) {
    panel.replaceChildren(el("p", { className: "note", textContent: `${id}: no outline. ${/^n/.test(id) ? "OSM has this place only as a point." : "Nothing by that id in the boundary file."}` }));
    return;
  }
  const p = f.properties;
  await loaded;
  map.getSource("outline").setData(f);
  label.getElement().textContent = p.name ?? p.osm;
  label.setLngLat([p.centre_lon, p.centre_lat]).addTo(map);
  map.fitBounds(bounds(f.geometry), { padding: 30, duration: 800 });

  const download = el("a", { textContent: "GeoJSON", download: `${p.osm}.geojson`, href: URL.createObjectURL(new Blob([JSON.stringify(f)], { type: "application/geo+json" })) });
  panel.replaceChildren(
    el("h2", { textContent: p.name ?? p.osm }),
    el("p", { className: "note" },
      [p.kind, p.admin_level != null ? `admin level ${p.admin_level}` : null, p.population ? `population ${p.population.toLocaleString()}` : null].filter(Boolean).join(" · "), el("br"),
      el("a", { href: osmLink(p.osm), textContent: p.osm }),
      p.wikidata ? " · " : null, p.wikidata ? el("a", { href: `https://www.wikidata.org/wiki/${p.wikidata}`, textContent: p.wikidata }) : null,
      " · ", download, ` · ${f.geometry.type}`),
    p.alternatives?.length ? list(`OSM also draws ${p.wikidata} as`, p.alternatives.map((a) => ({ osm: a.osm, name: a.osm, kind: [a.kind, a.admin_level != null ? `L${a.admin_level}` : ""].filter(Boolean).join(" ") })),
      `boundaryOf("${p.wikidata}", { pick: (cands) => cands.find((c) => c.kind === "${p.alternatives[0].kind}") })`) : null,
    list("Inside", p.parents, `await parentsOf("${p.osm}")`),
    list("Next to", p.neighbours, `await neighboursOf("${p.osm}")`),
    list("Contains", p.children, `await childrenOf("${p.osm}")`),
  );
}

// A list of related places: hover to see the box, click to go there.
function list(title, places, code) {
  if (!places?.length) return null;
  return el("div", {},
    el("h2", { textContent: `${title} (${places.length})`, title: code }),
    el("ul", { className: "list" }, ...places.map((s) => {
      const li = el("li", {}, s.name ?? s.osm, " ", el("span", { className: "kind", textContent: s.kind }));
      li.onclick = () => go(s.osm);
      if (s.bbox) {
        li.onmouseenter = () => hover.show(s.bbox);
        li.onmouseleave = () => hover.clear();
      }
      return li;
    })));
}
