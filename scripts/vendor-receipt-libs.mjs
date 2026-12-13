// Copia versões fixadas no package-lock para OCR/PDF 100% local e compatível com MV3.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./extension-files.mjs";

export function receiptVendorFiles() {
  const files = [
    ["pdfjs-dist/legacy/build/pdf.min.mjs", "pdfjs/pdf.min.mjs"],
    ["pdfjs-dist/legacy/build/pdf.worker.min.mjs", "pdfjs/pdf.worker.min.mjs"],
    ["pdfjs-dist/LICENSE", "pdfjs/LICENSE"],
    ["tesseract.js/dist/tesseract.esm.min.js", "tesseract/tesseract.esm.min.js"],
    ["tesseract.js/dist/worker.min.js", "tesseract/worker.min.js"],
    ["tesseract.js/dist/tesseract.min.js.LICENSE.txt", "tesseract/tesseract.min.js.LICENSE.txt"],
    ["tesseract.js/dist/worker.min.js.LICENSE.txt", "tesseract/worker.min.js.LICENSE.txt"],
    ["tesseract.js/LICENSE.md", "tesseract/LICENSE.md"],
    ["tesseract.js-core/LICENSE", "tesseract/LICENSE-core"],
    ["tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract/tesseract-core-lstm.wasm.js"],
    ["tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "tesseract/tesseract-core-simd-lstm.wasm.js"],
    ["@tesseract.js-data/por/4.0.0/por.traineddata.gz", "tesseract/por.traineddata.gz"],
  ];
  for (const dir of ["standard_fonts", "wasm"]) {
    for (const file of fs.readdirSync(path.join(ROOT, "node_modules/pdfjs-dist", dir))) {
      files.push([`pdfjs-dist/${dir}/${file}`, `pdfjs/${dir}/${file}`]);
    }
  }
  return files.map(([from, to]) => [path.join(ROOT, "node_modules", from), `src/vendor/${to}`]);
}

if (process.argv.includes("--write")) {
  for (const [from, to] of receiptVendorFiles()) {
    fs.mkdirSync(path.dirname(path.join(ROOT, to)), { recursive: true });
    fs.copyFileSync(from, path.join(ROOT, to));
  }
}
