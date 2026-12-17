import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const source = fileURLToPath(new URL(".", import.meta.url));
const target = join(source, "../../docs");
const project = "https://github.com/htayanloo/OmniEye";
const html = readFileSync(join(source, "index.html"), "utf8")
  .replaceAll('href="/console.html">Open console', `href="${project}">View on GitHub`)
  .replaceAll('"/landing/', '"./landing/');

if (/(src|href)="\/|console\.html/.test(html)) {
  throw new Error("The static landing page still depends on the application.");
}
mkdirSync(join(target, "landing"), { recursive: true });
const assets = new Set(Array.from(html.matchAll(/(?:src|href)="\.\/landing\/([\w.-]+\.(?:webp|css|js))"/g), m => m[1]));
for (const name of assets) {
  copyFileSync(join(source, "public/landing", name), join(target, "landing", name));
}
writeFileSync(join(target, "index.html"), html);
writeFileSync(join(target, ".nojekyll"), "");
console.log(`Exported docs/index.html and ${assets.size} assets.`);
