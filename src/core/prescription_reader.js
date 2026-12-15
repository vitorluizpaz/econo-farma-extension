/** PDF e OCR locais: nenhum documento, texto ou imagem é enviado a servidores. */
import { parsePrescriptionText } from "./prescription_parser.js";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 12_000_000;
const MAX_PAGES = 10;
const assetUrl = (path) => new URL(`../vendor/${path}`, import.meta.url).href;

function checkAbort(signal) {
  signal?.throwIfAborted();
}

export function validatePrescriptionFile(file) {
  if (file.size > MAX_BYTES) throw new Error("O arquivo deve ter no máximo 20 MB.");
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (/^image\/(?:png|jpeg)$/.test(file.type) || /\.(?:png|jpe?g)$/.test(name)) return "image";
  throw new Error("Selecione uma receita em PDF, PNG ou JPEG.");
}

export function parsePrescriptionSources(sources, warnings = []) {
  const seen = new Set();
  return sources.flatMap((text) => parsePrescriptionText(text, warnings)).filter((med) => {
    const key = [med.query, med.dosageMg, med.form, med.expectedCount, med.expectedVolumeMl, med.packUnit, med.brand].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Itens de um PDF podem vir separados por palavra ou até por glifo.
// Reconstrói linhas por posição, preservando espaços entre as colunas.
export function pdfItemsToText(items) {
  const lines = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const [, , , , x, y] = item.transform;
    const height = Math.abs(item.height || item.transform[3]) || 10;
    let line = lines.find((row) => Math.abs(row.y - y) < Math.max(2, Math.min(row.height, height) * 0.35));
    if (!line) {
      line = { y, height, items: [] };
      lines.push(line);
    }
    line.items.push({ x, width: item.width, text: item.str, height });
  }
  return lines.sort((a, b) => b.y - a.y).map((line) => {
    let end = null;
    return line.items.sort((a, b) => a.x - b.x).map((item) => {
      const separator = end !== null && item.x - end > item.height * 0.15 ? " " : "";
      end = item.x + item.width;
      return separator + item.text;
    }).join("");
  }).join("\n");
}

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

async function imageCanvas(file, signal) {
  const bitmap = await createImageBitmap(file);
  try {
    checkAbort(signal);
    if (bitmap.width * bitmap.height > 40_000_000) {
      throw new Error("Imagem muito grande. Reduza para até 40 megapixels.");
    }
    const scale = Math.min(2, Math.max(1, 1800 / bitmap.width), Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
    const canvas = makeCanvas(bitmap.width * scale, bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export async function readPrescriptionFile(file, { signal, onProgress = () => {} } = {}) {
  const kind = validatePrescriptionFile(file);
  checkAbort(signal);
  let worker;
  let loadingTask;
  let usedOcr = false;
  const texts = [];
  const links = new Set();
  const qrValues = new Set();
  // A inicialização/reconhecimento do Tesseract não aceita AbortSignal.
  // Corrida com a rejeição garante que cancelar não deixe uma promise pendurada.
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const cancel = () => {
    rejectAbort(signal.reason || new DOMException("Leitura cancelada", "AbortError"));
    worker?.terminate().catch(() => {});
    loadingTask?.destroy().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });

  const detectQr = async (canvas) => {
    if (typeof BarcodeDetector !== "function") return;
    try {
      for (const code of await new BarcodeDetector({ formats: ["qr_code"] }).detect(canvas)) {
        if (code.rawValue?.trim()) qrValues.add(code.rawValue.trim());
      }
    } catch { /* QR é complementar ao OCR. */ }
  };

  const recognize = async (canvas) => {
    usedOcr = true;
    checkAbort(signal);
    if (!worker) {
      onProgress("Preparando leitura de texto...");
      const { default: Tesseract } = await import("../vendor/tesseract/tesseract.esm.min.js");
      const creating = Tesseract.createWorker("por", 1, {
        workerPath: assetUrl("tesseract/worker.min.js"),
        corePath: assetUrl("tesseract"),
        langPath: assetUrl("tesseract"),
        workerBlobURL: false,
        cacheMethod: "none",
        logger: (event) => {
          if (!signal?.aborted && event.status === "recognizing text") {
            onProgress(`Reconhecendo texto: ${Math.round(event.progress * 100)}%`);
          }
        },
      });
      // Se o usuário cancelar durante a inicialização, encerra o worker assim que ficar pronto.
      creating.then((ready) => { if (signal?.aborted) ready.terminate().catch(() => {}); }, () => {});
      worker = await Promise.race([creating, aborted]);
      await worker.setParameters({ preserve_interword_spaces: "1" });
    }
    const result = await Promise.race([worker.recognize(canvas, { rotateAuto: true }), aborted]);
    checkAbort(signal);
    return result.data.text;
  };

  const work = async () => {
    if (kind === "image") {
      const canvas = await imageCanvas(file, signal);
      try {
        await detectQr(canvas);
        let text = await recognize(canvas);
        // Fotos podem chegar de lado, sem orientação EXIF. Testa outras orientações
        // somente quando a primeira leitura não identifica nenhum medicamento.
        for (const angle of [90, 180, 270]) {
          if (parsePrescriptionText(text).length) break;
          checkAbort(signal);
          const rotated = makeCanvas(angle === 180 ? canvas.width : canvas.height, angle === 180 ? canvas.height : canvas.width);
          try {
            const ctx = rotated.getContext("2d");
            ctx.translate(rotated.width / 2, rotated.height / 2);
            ctx.rotate(angle * Math.PI / 180);
            ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
            const candidate = await recognize(rotated);
            if (parsePrescriptionText(candidate).length) text = candidate;
          } finally { rotated.width = rotated.height = 0; }
        }
        texts.push(text);
      } finally { canvas.width = canvas.height = 0; }
    } else {
      const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = assetUrl("pdfjs/pdf.worker.min.mjs");
      checkAbort(signal);
      loadingTask = pdfjs.getDocument({
        data: new Uint8Array(await file.arrayBuffer()),
        isEvalSupported: false,
        standardFontDataUrl: assetUrl("pdfjs/standard_fonts/"),
        wasmUrl: assetUrl("pdfjs/wasm/"),
      });
      const pdf = await loadingTask.promise;
      if (pdf.numPages > MAX_PAGES) throw new Error("A receita deve ter no máximo 10 páginas. Separe o PDF em arquivos menores.");
      for (let n = 1; n <= pdf.numPages; n++) {
        checkAbort(signal);
        onProgress(`Lendo página ${n} de ${pdf.numPages}...`);
        const page = await pdf.getPage(n);
        try {
          for (const annotation of await page.getAnnotations()) {
            if (/^https?:\/\//i.test(annotation.url || "")) links.add(annotation.url);
          }
          let text = pdfItemsToText((await page.getTextContent()).items);
          // Cada página é avaliada: PDFs mistos também precisam de OCR nas páginas escaneadas.
          if (!parsePrescriptionText(text).length) {
            const original = page.getViewport({ scale: 1 });
            const scale = Math.min(3, Math.sqrt(MAX_PIXELS / (original.width * original.height)));
            const viewport = page.getViewport({ scale });
            const canvas = makeCanvas(viewport.width, viewport.height);
            try {
              await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
              await detectQr(canvas);
              const recognized = await recognize(canvas);
              text = [text, recognized].filter(Boolean).join("\n");
            } finally { canvas.width = canvas.height = 0; }
          }
          texts.push(text);
        } finally { page.cleanup(); }
      }
    }
    checkAbort(signal);
    texts.push(...[...qrValues].filter((value) => !/^https?:\/\//i.test(value)));
    const text = texts.join("\n\n").trim();
    const warnings = [];
    // QR JSON deve ser analisado isoladamente: junto ao texto OCR deixa de ser JSON válido.
    const items = parsePrescriptionSources(texts, warnings);
    return { text, items, warnings, links: [...links], qrValues: [...qrValues], usedOcr };
  };

  try {
    return await Promise.race([work(), aborted]);
  } catch (err) {
    if (err.name === "PasswordException") throw new Error("PDF protegido por senha. Envie uma cópia sem senha.", { cause: err });
    throw err;
  } finally {
    signal?.removeEventListener("abort", cancel);
    await worker?.terminate().catch(() => {});
    await loadingTask?.destroy().catch(() => {});
  }
}
