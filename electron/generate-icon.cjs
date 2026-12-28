const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const pngToIco = require("png-to-ico");

async function main() {
  const root = path.resolve(__dirname, "..");
  const source = path.join(root, "public", "kanalwerk-mark.svg");
  const outputDir = path.join(root, "build");
  const png = path.join(outputDir, "kanalwerk-icon.png");
  const ico = path.join(outputDir, "kanalwerk.ico");
  fs.mkdirSync(outputDir, { recursive: true });
  await sharp(source).resize(1024, 1024).png().toFile(png);
  const buffer = await pngToIco(png);
  fs.writeFileSync(ico, buffer);
  console.log("Windows-App-Symbol erstellt:", ico);
}
main().catch(error => { console.error(error); process.exit(1); });
