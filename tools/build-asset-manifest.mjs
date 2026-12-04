import fs from "node:fs";
import path from "node:path";

import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const core = ["index.html", "styles.css", "presentation-runtime.js", "atlas-engine.js", "editor-engine.js", "presentation.js", "platform.js", "workspace-forms.js", "globe.js", "workspace-store.js", "app-config.json", "slides.json", "countries.json", "atlas-data.json", "sources.json", "manifest.webmanifest", "service-worker.js", "asset-manifest.json", "assets/world-map.svg"];
const scanned = core.filter(file => fs.existsSync(path.join(root, file))).map(file => fs.readFileSync(path.join(root, file), "utf8")).join("\n");
const refs = [...new Set(scanned.match(/assets\/[A-Za-z0-9._/-]+/g) || [])];
const assets = [...new Set([...core, ...refs])].sort();
const missing = assets.filter(file => !fs.existsSync(path.join(root, ...file.split("/"))));
if (missing.length) throw new Error(`Missing resources: ${missing.join(", ")}`);
const manifest = { version: "geosphere-v2", generated: "2026-12-04", assets };
fs.writeFileSync(path.join(root, "asset-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${assets.length} cached resources; ${refs.length} referenced assets`);
