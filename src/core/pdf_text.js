/** Extrator local de texto e URIs em arquivos PDF (sem dependências externas). */

const LATIN1_DECODER = new TextDecoder("latin1");

function decodePdfLiteralBytes(rawBytes) {
  const bytes = [];
  for (let i = 0; i < rawBytes.length; i++) {
    const ch = rawBytes[i];
    if (ch !== 92 /* \ */) {
      bytes.push(ch);
      continue;
    }
    i += 1;
    if (i >= rawBytes.length) break;
    const esc = rawBytes[i];
    if (esc === 110) bytes.push(10); // \n
    else if (esc === 114) bytes.push(13); // \r
    else if (esc === 116) bytes.push(9); // \t
    else if (esc === 98) bytes.push(8); // \b
    else if (esc === 102) bytes.push(12); // \f
    else if (esc === 10 || esc === 13) {
      if (esc === 13 && rawBytes[i + 1] === 10) i += 1;
    } else if (esc >= 48 && esc <= 55) {
      let oct = String.fromCharCode(esc);
      for (let k = 0; k < 2 && rawBytes[i + 1] >= 48 && rawBytes[i + 1] <= 55; k++) {
        i += 1;
        oct += String.fromCharCode(rawBytes[i]);
      }
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(esc);
    }
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }

  let out = "";
  for (const b of bytes) {
    out += String.fromCharCode(b);
  }
  return out;
}

function parsePdfContentStream(contentStr) {
  const lines = [];
  let current = [];
  let inText = false;
  let i = 0;

  while (i < contentStr.length) {
    const ch = contentStr[i];
    if (ch === "(" && inText) {
      let depth = 1;
      const litBytes = [];
      i += 1;
      while (i < contentStr.length && depth > 0) {
        const c = contentStr.charCodeAt(i);
        if (c === 92 /* \ */) {
          litBytes.push(c);
          if (i + 1 < contentStr.length) {
            i += 1;
            litBytes.push(contentStr.charCodeAt(i));
          }
        } else if (c === 40 /* ( */) {
          depth += 1;
          litBytes.push(c);
        } else if (c === 41 /* ) */) {
          depth -= 1;
          if (depth > 0) litBytes.push(c);
        } else {
          litBytes.push(c);
        }
        i += 1;
      }
      const decoded = decodePdfLiteralBytes(litBytes);
      if (decoded) current.push(decoded);
      continue;
    }

    if (/[A-Za-z'"]/.test(ch)) {
      let tok = "";
      while (i < contentStr.length && /[A-Za-z0-9*'"]/.test(contentStr[i])) {
        tok += contentStr[i];
        i += 1;
      }
      if (tok === "BT") {
        inText = true;
      } else if (tok === "ET") {
        if (current.length > 0) {
          lines.push(current.join(""));
          current = [];
        }
        inText = false;
      } else if (inText && (tok === "Td" || tok === "TD" || tok === "T*" || tok === "Tm" || tok === "'" || tok === '"')) {
        if (current.length > 0) {
          lines.push(current.join(""));
          current = [];
        }
      }
      continue;
    }

    i += 1;
  }

  if (current.length > 0) lines.push(current.join(""));
  return lines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

async function inflateBytes(compressed) {
  if (typeof DecompressionStream !== "function") return null;
  for (const format of ["deflate", "deflate-raw"]) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      const writePromise = writer.write(compressed).catch(() => {});
      const closePromise = writer.close().catch(() => {});
      const buf = await new Response(ds.readable).arrayBuffer();
      await Promise.all([writePromise, closePromise]);
      return new Uint8Array(buf);
    } catch {
      // Tenta outro formato
    }
  }
  return null;
}

function indexOfSubarray(haystack, needle, fromIndex = 0) {
  outer: for (let i = fromIndex; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export async function extractTextFromPdfBuffer(inputBuffer) {
  const bytes = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer);
  const rawAscii = LATIN1_DECODER.decode(bytes);

  const links = [];
  const seenLinks = new Set();
  for (const match of rawAscii.matchAll(/\/URI\s*\(([^)]+)\)/g)) {
    const uri = match[1].replace(/\\([()\\])/g, "$1").trim();
    if (/^https?:\/\//i.test(uri) && !seenLinks.has(uri)) {
      seenLinks.add(uri);
      links.push(uri);
    }
  }

  const streamNeedle = new TextEncoder().encode("stream");
  const endstreamNeedle = new TextEncoder().encode("endstream");
  const extractedChunks = [];
  let pos = 0;

  while (pos < bytes.length) {
    const startIdx = indexOfSubarray(bytes, streamNeedle, pos);
    if (startIdx === -1) break;

    let dataStart = startIdx + streamNeedle.length;
    if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2;
    else if (bytes[dataStart] === 10 || bytes[dataStart] === 13) dataStart += 1;
    else {
      pos = startIdx + 6;
      continue;
    }

    const endIdx = indexOfSubarray(bytes, endstreamNeedle, dataStart);
    if (endIdx === -1) break;

    let dataEnd = endIdx;
    if (bytes[dataEnd - 1] === 10) dataEnd -= 1;
    if (bytes[dataEnd - 1] === 13) dataEnd -= 1;

    const dictHeader = rawAscii.slice(Math.max(0, startIdx - 320), startIdx);
    const isImage = /\/Subtype\s*\/Image\b/.test(dictHeader);
    if (!isImage && dataEnd > dataStart) {
      let streamBytes = bytes.slice(dataStart, dataEnd);
      if (/\/FlateDecode\b/.test(dictHeader)) {
        const inflated = await inflateBytes(streamBytes);
        if (!inflated) {
          pos = endIdx + endstreamNeedle.length;
          continue;
        }
        streamBytes = inflated;
      }
      const streamText = LATIN1_DECODER.decode(streamBytes);
      if (streamText.includes("BT") && (streamText.includes("Tj") || streamText.includes("TJ"))) {
        const parsed = parsePdfContentStream(streamText);
        if (parsed) extractedChunks.push(parsed);
      }
    }

    pos = endIdx + endstreamNeedle.length;
  }

  const text = extractedChunks.join("\n").trim();
  return { text, links };
}
