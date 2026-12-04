import fs from "node:fs";
import path from "node:path";

import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const slides = read("slides.json");
const countries = read("countries.json");
const atlas = read("atlas-data.json");
const sources = read("sources.json");
const assetManifest = read("asset-manifest.json");
const errors = [];
const duplicates = values => values.filter((value, index) => values.indexOf(value) !== index);
if (slides.slides.length !== 18) errors.push(`slides=${slides.slides.length}`);
for (const [label, values] of [["slide", slides.slides.map(item => item.id)], ["object", atlas.objects.map(item => item.id)], ["source", sources.sources.map(item => item.id)]]) {
  const repeated = duplicates(values); if (repeated.length) errors.push(`${label} duplicate: ${repeated.join(",")}`);
}
const sourceIds = new Set(sources.sources.map(source => source.id));
slides.slides.forEach(slide => (slide.sourceIds || []).forEach(id => { if (!sourceIds.has(id)) errors.push(`${slide.id}: source ${id}`); }));
const objectIds = new Set(atlas.objects.map(object => object.id));
const checkCoordinates = value => Array.isArray(value) && (value.length === 2 && value.every(Number.isFinite) ? value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90 : value.every(checkCoordinates));
atlas.objects.forEach(object => {
  if (!checkCoordinates(object.geometry?.coordinates)) errors.push(`${object.id}: coordinates`);
  (object.sourceIds || []).forEach(id => { if (!sourceIds.has(id)) errors.push(`${object.id}: source ${id}`); });
  (object.relatedIds || []).forEach(id => { if (!objectIds.has(id)) errors.push(`${object.id}: related ${id}`); });
});
Object.entries(countries.countries).forEach(([iso, country]) => {
  for (const ref of [country.flag, country.headOfState?.portrait, country.headOfGovernment?.portrait, country.ruling?.emblem].filter(Boolean)) if (!fs.existsSync(path.join(root, ...ref.split("/")))) errors.push(`${iso}: missing ${ref}`);
});
assetManifest.assets.forEach(file => { if (!fs.existsSync(path.join(root, ...file.split("/")))) errors.push(`cache missing ${file}`); });
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
const standaloneBytes = fs.statSync(path.join(root, "ОТКРЫТЬ_ПРЕЗЕНТАЦИЮ.html")).size;
console.log(JSON.stringify({ slides: slides.slides.length, countries: Object.keys(countries.countries).length, objects: atlas.objects.length, sources: sources.sources.length, cached: assetManifest.assets.length, standaloneBytes }, null, 2));
