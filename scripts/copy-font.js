// Copies the self-hosted fonts from node_modules into public/fonts (not committed).
import fs from "node:fs";
const files = {
  "node_modules/@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff2": "archivo-black.woff2",
  "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2": "plex-mono-400.woff2",
  "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2": "plex-mono-500.woff2",
  "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-700-normal.woff2": "plex-mono-700.woff2",
};
fs.mkdirSync("public/fonts", { recursive: true });
for (const [src, dest] of Object.entries(files)) fs.copyFileSync(src, "public/fonts/" + dest);
