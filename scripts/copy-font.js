// Copies the self-hosted Manrope font from node_modules into public/fonts (not committed).
import fs from "node:fs";
const src = "node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2";
fs.mkdirSync("public/fonts", { recursive: true });
fs.copyFileSync(src, "public/fonts/manrope.woff2");
