import fs from "node:fs";
import path from "node:path";

import { fileURLToPath } from "node:url";
const project = fileURLToPath(new URL("../", import.meta.url));
const read = name => fs.readFileSync(path.join(project, name), "utf8");
const mimeByExt = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".mp3": "audio/mpeg", ".ogg": "audio/ogg" };

function inlineAssets(text) {
  const refs = [...new Set(text.match(/assets\/[A-Za-z0-9._/-]+/g) || [])];
  for (const ref of refs) {
    const file = path.join(project, ...ref.split("/"));
    if (!fs.existsSync(file)) throw new Error(`Missing referenced asset: ${ref}`);
    const mime = mimeByExt[path.extname(file).toLowerCase()];
    if (!mime) throw new Error(`Unsupported asset type: ${ref}`);
    const uri = `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
    text = text.split(ref).join(uri);
  }
  return text;
}

let index = read("index.html");
const css = inlineAssets(read("styles.css"));
const slides = inlineAssets(read("slides.json")).replace(/<\/script/giu, "<\\/script");
const countries = inlineAssets(read("countries.json")).replace(/<\/script/giu, "<\\/script");
const config = inlineAssets(read("app-config.json")).replace(/<\/script/giu, "<\\/script");
const atlasData = read("atlas-data.json").replace(/<\/script/giu, "<\\/script");
const sources = read("sources.json").replace(/<\/script/giu, "<\\/script");
const runtime = read("presentation-runtime.js");
const atlasEngine = read("atlas-engine.js");
const editorEngine = read("editor-engine.js");
const script = read("workspace-store.js") + "\n" + read("globe.js") + "\n" + read("workspace-forms.js") + "\n" + read("platform.js") + "\n" + read("presentation.js");
const map = read("assets/world-map.svg");

index = index
  .replace(/\s*<link rel="manifest" href="manifest\.webmanifest">\s*/u, "\n")
  .replace(/\s*<link rel="stylesheet" href="styles\.css(?:\?[^"]*)?">\s*/u, "\n")
  .replace(/\s*<script src="presentation-runtime\.js(?:\?[^"]*)?" defer><\/script>\s*/u, "\n")
  .replace(/\s*<script src="atlas-engine\.js(?:\?[^"]*)?" defer><\/script>\s*/u, "\n")
  .replace(/\s*<script src="editor-engine\.js(?:\?[^"]*)?" defer><\/script>\s*/u, "\n")
  .replace(/\s*<script src="presentation\.js(?:\?[^"]*)?" defer><\/script>\s*/u, "\n");

index = inlineAssets(index.replace(/<script src="(?:platform|workspace-forms|globe|workspace-store)\.js" defer><\/script>/g, ""));
const embedded = `
  <script>window.__STANDALONE_DATA__ = {
    config: ${config},
    slides: ${slides},
    countries: ${countries},
    atlas: ${atlasData},
    sources: ${sources},
    map: ${JSON.stringify(map)}
  };</script>
  <script>${runtime}</script>
  <script>${atlasEngine}</script>
  <script>${editorEngine}</script>
  <script>${script}</script>
`;

index = index
  .replace("</head>", `  <style>\n${css}\n  </style>\n</head>`)
  .replace("</body>", () => `${embedded}</body>`);

const out = path.join(project, "ОТКРЫТЬ_ПРЕЗЕНТАЦИЮ.html");
fs.writeFileSync(out, index, "utf8");
console.log(`${out}\n${fs.statSync(out).size} bytes`);
