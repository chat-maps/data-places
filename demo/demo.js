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

// The map.
const map = L.map("map").setView([30, 0], 2);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const drawn = L.featureGroup().addTo(map);
const hover = L.featureGroup().addTo(map);
const box = ([w, s, e, n]) => L.latLngBounds([s, w], [n, e]);

// Search as you type: near the map's centre.
let typed = 0;
$("q").addEventListener("input", async () => {
  const query = $("q").value, mine = ++typed;
  const c = map.getCenter();
  const near = [Number(c.lng.toFixed(2)), Number(c.lat.toFixed(2))];
  try {
    const places = await call(`await searchPlaces(${JSON.stringify(query)}, { near: [${near}] })`, () => searchPlaces(query, { near, fetch: counted }));
    if (mine !== typed) return;
    $("results").replaceChildren(...places.map((p) => {
      const li = el("li", {},
        el("strong", { textContent: p.name }), " ", el("span", { className: "kind", textContent: p.kind }),
        p.matched ? ` (${p.matched})` : null, el("br"), el("span", { className: "context", textContent: p.context }));
      li.onclick = () => go(p.osm);
      li.onmouseenter = () => hover.clearLayers().addLayer(L.rectangle(box(p.bbox), { weight: 1, fill: false, dashArray: "4" }));
      li.onmouseleave = () => hover.clearLayers();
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
  hover.clearLayers();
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
  drawn.clearLayers().addLayer(L.geoJSON(f, { style: { weight: 2, color: "#0969da", fillOpacity: 0.1 } }));
  drawn.addLayer(L.circleMarker([p.centre_lat, p.centre_lon], { radius: 4, weight: 1 }).bindTooltip(p.name ?? p.osm, { permanent: true, direction: "right" }));
  map.fitBounds(drawn.getBounds(), { padding: [20, 20] });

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
        li.onmouseenter = () => hover.clearLayers().addLayer(L.rectangle(box(s.bbox), { weight: 1, fill: false, dashArray: "4" }));
        li.onmouseleave = () => hover.clearLayers();
      }
      return li;
    })));
}
