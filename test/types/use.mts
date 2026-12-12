// Compiled (not run) by test/types.test.mjs: what a TypeScript user writes.
import { boundaryOf, searchPlaces, parentsOf, type BoundaryFeature, type Place } from "../../types/index.js";

const f: BoundaryFeature | null = await boundaryOf("Q31487", { pick: (c) => c.find((x) => x.kind === "district") });
if (f) {
  const name: string | null = f.properties.name;
  const alt: string | undefined = f.properties.alternatives?.[0]?.osm;
  const ring: number[][] = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
  const centre: [number, number] = [f.properties.centre_lon, f.properties.centre_lat];
  void [name, alt, ring, centre];
}
const [p]: Place[] = await searchPlaces("kitchener", { near: [-80.5, 43.4], filter: (x) => x.kind === "city" });
const west: number = p.bbox[0];
const label: number | undefined = (await parentsOf(p.osm))?.[0]?.centre[1];
void [west, label];
// @ts-expect-error: not an option
await boundaryOf("r1", { pik: () => null });
// @ts-expect-error: a place's osm id is a string
await boundaryOf(2062153);
