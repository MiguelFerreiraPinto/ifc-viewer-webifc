// Copia os binários .wasm do web-ifc para public/wasm, garantindo que o
// navegador use exatamente a mesma versão do glue code JS instalado.
const fs = require("fs");
const path = require("path");

const srcDir = path.join(__dirname, "..", "node_modules", "web-ifc");
const destDir = path.join(__dirname, "..", "public", "wasm");

const files = ["web-ifc.wasm", "web-ifc-mt.wasm"];

fs.mkdirSync(destDir, { recursive: true });

for (const file of files) {
  const src = path.join(srcDir, file);
  const dest = path.join(destDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`Copiado ${file} -> public/wasm/`);
  } else {
    console.warn(`Aviso: ${src} não encontrado.`);
  }
}
