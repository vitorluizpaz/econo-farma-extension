/** Extrator de produtos via JSON-LD, __NEXT_DATA__ e cards DOM (Panvel / Droga Raia). */

const INSTALLMENT_RE = /\d+\s*x\s*(?:de\s*)?R\$\s*[\d.,]+/gi;
const PROMO_PRICE_NOISE_RE =
  /(?:economize|desconto(?:\s+de)?|cashback|ganhe|frete(?:\s+gr[aá]tis)?(?:\s+a\s+partir|\s+acima)?(?:\s+de)?)\s*R\$\s*[\d.,]+/gi;
const MULTI_UNIT_PROMO_RE =
  /(?<![\d.,])(?:a\s+partir\s+de\s+)?(?:[2-9]|\d{2,})\s*(?:por|un(?:id(?:ades?)?)?|caixas?)\s*(?:de\s*)?R\$\s*[\d.,]+(?:\s*cada)?/gi;
const BRL_PRICE_RE = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/g;
const OUT_OF_STOCK_RE = /\b(?:produto\s+indispon[ií]vel|avise-?me\s+quando\s+chegar|sem\s+estoque|esgotado)\b/i;

function extractRawBrlValues(text) {
  const prices = [];
  for (const match of String(text || "").matchAll(BRL_PRICE_RE)) {
    const val = Number(match[1].replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(val) && val > 0) {
      prices.push(Number(val.toFixed(2)));
    }
  }
  return prices;
}

export function parseBrlPrices(text) {
  const normalized = String(text || "")
    .replace(/(\d)\s*,\s*(\d{2})\b/g, "$1,$2")
    .replace(/(\d)\s*\.\s*(\d{3})\b/g, "$1.$2");
  const cleaned = normalized
    .replace(INSTALLMENT_RE, " ")
    .replace(PROMO_PRICE_NOISE_RE, " ");

  const singleUnitCleaned = cleaned.replace(MULTI_UNIT_PROMO_RE, " ");
  return extractRawBrlValues(singleUnitCleaned);
}

function coercePrice(value) {
  if (typeof value === "boolean" || value == null) return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Number(value.toFixed(2));
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (text.includes("R$")) {
      const prices = parseBrlPrices(text);
      return prices.length > 0 ? prices[0] : null;
    }
    const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : null;
  }
  return null;
}

function isUnavailable(node) {
  return /(?:OutOfStock|SoldOut|Discontinued|PreOrder|BackOrder)$/i.test(String(node.availability || "")) ||
    node.available === false || node.inStock === false || node.isAvailable === false ||
    node.stock === 0 || node.stockQuantity === 0;
}

function extractOfferPrice(node) {
  if (isUnavailable(node)) return null;
  const offers = node.offers;
  if (Array.isArray(offers)) {
    const prices = offers
      .filter((offer) => offer && typeof offer === "object")
      .map(extractOfferPrice)
      .filter((price) => price != null);
    return prices.length > 0 ? Math.min(...prices) : null;
  }
  if (offers && typeof offers === "object") return extractOfferPrice(offers);
  for (const key of [
    "bestPrice",
    "priceTo",
    "valueTo",
    "sellingPrice",
    "finalPrice",
    "discountPrice",
    "salePrice",
    "offerPrice",
    "lowPrice",
    "price",
    "value",
  ]) {
    if (key in node) {
      const price = coercePrice(node[key]);
      if (price != null) return price;
    }
  }
  return null;
}

function resolveUrl(baseUrl, rawUrl) {
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) return baseUrl;
  try {
    const resolved = new URL(cleaned, `${baseUrl.replace(/\/+$/, "")}/`);
    if (resolved.protocol === "http:" || resolved.protocol === "https:") {
      return resolved.toString();
    }
  } catch {
    // URL inválida
  }
  return baseUrl;
}

export function extractProductsFromJson(payload, baseUrl) {
  const products = [];

  function walk(node) {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (isUnavailable(node)) return;

    const name = node.name || node.productName || node.title;
    const price = extractOfferPrice(node);
    const rawUrl = node.url || node.link || node.canonicalUrl || node.urlKey || "";
    if (typeof name === "string" && name.trim() && price != null) {
      const extraContext = [node.brand, node.manufacturer, node.presentation, node.subtitle]
        .filter((v) => typeof v === "string" && v.trim() && v.length <= 120)
        .join(" ");
      const cleanName = name.replace(/\s+/g, " ").trim();
      products.push({
        name: cleanName,
        price,
        url: resolveUrl(baseUrl, rawUrl),
        context: extraContext ? `${cleanName} ${extraContext.replace(/\s+/g, " ").trim()}` : "",
      });
    }
    for (const child of Object.values(node)) {
      walk(child);
    }
  }

  walk(payload);
  return products;
}

function validProductHref(href) {
  const cleaned = String(href || "").trim();
  if (!cleaned || /^(#|javascript:|tel:|mailto:)/i.test(cleaned)) return "";
  return cleaned;
}

function stripPriceNoise(text) {
  return String(text || "")
    .replace(INSTALLMENT_RE, " ")
    .replace(PROMO_PRICE_NOISE_RE, " ")
    .replace(BRL_PRICE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getSpacedText(el) {
  if (!el) return "";
  if (el.childNodes && el.childNodes.length > 0) {
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const t = String(node.nodeValue || "").trim();
        if (t) parts.push(t);
        return;
      }
      if (node.nodeType === 1) {
        const tag = node.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;
        for (const child of node.childNodes || []) walk(child);
      }
    };
    walk(el);
    if (parts.length > 0) return parts.join(" ").replace(/\s+/g, " ").trim();
  }
  return String(el.textContent || "").replace(/\s+/g, " ").trim();
}

function collectAttributeContext(card, anchor) {
  const seen = new Set();
  const extra = [];
  const pushVal = (raw) => {
    const val = String(raw || "").replace(/\s+/g, " ").trim();
    if (val.length >= 6 && val.length <= 180 && !seen.has(val.toLowerCase())) {
      seen.add(val.toLowerCase());
      extra.push(val);
    }
  };
  pushVal(anchor.getAttribute("title"));
  pushVal(anchor.getAttribute("aria-label"));
  for (const img of card.querySelectorAll("img[alt]")) {
    pushVal(img.getAttribute("alt"));
  }
  return extra;
}

function hasDisjointPricedLinks(card) {
  const hrefs = new Set();
  for (const a of card.querySelectorAll("a[href]")) {
    const valid = validProductHref(a.getAttribute("href"));
    if (valid) hrefs.add(valid);
  }
  if (hrefs.size < 2) return false;

  const leafHrefs = new Set();
  let leafBlocks = 0;
  const candidates = card.querySelectorAll("article, li, div, section, a[href]");
  for (const cand of candidates) {
    const candText = getSpacedText(cand);
    if (!candText.includes("R$")) continue;
    if (stripPriceNoise(candText).length < 12) continue;

    const ownHrefs = new Set();
    if (cand.tagName === "A") {
      const h = validProductHref(cand.getAttribute("href"));
      if (h) ownHrefs.add(h);
    } else {
      for (const a of cand.querySelectorAll("a[href]")) {
        const h = validProductHref(a.getAttribute("href"));
        if (h) ownHrefs.add(h);
      }
    }
    if (ownHrefs.size === 0) continue;

    let hasSmaller = false;
    for (const desc of cand.querySelectorAll("article, li, div, section, a[href]")) {
      const descText = getSpacedText(desc);
      if (!descText.includes("R$") || stripPriceNoise(descText).length < 12) continue;
      if (desc.tagName === "A") {
        if (validProductHref(desc.getAttribute("href"))) {
          hasSmaller = true;
          break;
        }
      } else {
        for (const a of desc.querySelectorAll("a[href]")) {
          if (validProductHref(a.getAttribute("href"))) {
            hasSmaller = true;
            break;
          }
        }
        if (hasSmaller) break;
      }
    }
    if (!hasSmaller) {
      leafBlocks += 1;
      for (const h of ownHrefs) leafHrefs.add(h);
      if (leafBlocks >= 2 && leafHrefs.size >= 2) return true;
    }
  }
  return false;
}

function directPriceChildrenCount(container) {
  let count = 0;
  for (const child of container.children || []) {
    const tag = child.tagName;
    if (tag !== "ARTICLE" && tag !== "LI" && tag !== "DIV" && tag !== "A") continue;
    const txt = child.textContent || "";
    if (txt.includes("R$") && (tag === "A" || child.querySelector("a[href]"))) {
      count += 1;
    }
  }
  return count;
}

function isMultiProductWrapper(card) {
  let pricedSemanticItems = 0;
  for (const item of card.querySelectorAll("article, li")) {
    if ((item.textContent || "").includes("R$") && item.querySelector("a[href]")) {
      pricedSemanticItems += 1;
      if (pricedSemanticItems >= 2) return true;
    }
  }
  if (card.querySelectorAll("h2, h3").length >= 2) {
    return true;
  }
  if (directPriceChildrenCount(card) >= 2) return true;
  for (const child of card.children || []) {
    const tag = child.tagName;
    if ((tag === "DIV" || tag === "UL" || tag === "SECTION") && directPriceChildrenCount(child) >= 2) {
      return true;
    }
  }
  return hasDisjointPricedLinks(card);
}

export function deduplicateProducts(products) {
  const seen = new Set();
  const unique = [];
  for (const prod of products) {
    const key = `${prod.name.toLowerCase()}|${prod.price}|${prod.url}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(prod);
    }
  }
  return unique;
}

function resolveTitleFromPicked(picked, attrTexts, fallbackText) {
  if (picked) {
    const firstWord = picked.split(/\s+/)[0].toLowerCase();
    const richer = attrTexts.find(
      (t) =>
        t.length > picked.length + 4 &&
        (picked.endsWith("...") || picked.endsWith("…") || t.toLowerCase().includes(firstWord))
    );
    return richer || picked;
  }
  if (attrTexts.length > 0) return attrTexts[0];
  return stripPriceNoise(fallbackText);
}

function extractSlugContext(href) {
  const cleaned = String(href || "").trim().split(/[?#]/)[0];
  if (!cleaned) return "";
  const segments = cleaned.replace(/^https?:\/\/[^/]+/i, "").split("/").filter(Boolean);
  const last = (segments.pop() || "").replace(/\.(?:html?|php|aspx?)$/i, "");
  if (!last || /^(?:p|produto|\d+)$/i.test(last)) return "";
  const words = last.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return words.length >= 6 ? words : "";
}

function buildProductFromCardData({ cardText, pickedTitle, anchorText, attrTexts, href }, baseUrl) {
  if (OUT_OF_STOCK_RE.test(cardText || "")) {
    return null;
  }
  const prices = parseBrlPrices(cardText);
  if (prices.length === 0) return null;

  const title = resolveTitleFromPicked(pickedTitle, attrTexts || [], anchorText || "");
  if (!title || title.length < 4) return null;

  const baseContext = stripPriceNoise(cardText);
  const slugContext = extractSlugContext(href);
  const extraParts = [...(attrTexts || [])];
  if (slugContext) extraParts.push(slugContext);
  const extraContext = extraParts
    .filter((t) => !baseContext.toLowerCase().includes(t.toLowerCase()))
    .join(" ");

  return {
    name: title,
    price: Math.min(...prices),
    url: resolveUrl(baseUrl, href || ""),
    context: extraContext ? `${baseContext} ${extraContext}`.trim() : baseContext,
  };
}

export function extractProductsFromSnapshot(snapshot, baseUrl) {
  const products = [];
  if (!snapshot) return products;
  const cardProducts = [];
  const cardUrls = new Set();
  for (const card of snapshot.cards || []) {
    const url = resolveUrl(baseUrl, card.href || "");
    if (url !== baseUrl) cardUrls.add(url.split("?")[0].replace(/\/+$/, ""));
    const product = buildProductFromCardData(card, baseUrl);
    if (product) cardProducts.push(product);
  }

  for (const raw of snapshot.jsonTexts || []) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) continue;
    try {
      const payload = JSON.parse(trimmed);
      products.push(...extractProductsFromJson(payload, baseUrl).filter(
        (product) => !cardUrls.has(product.url.split("?")[0].replace(/\/+$/, ""))
      ));
    } catch {
      // Ignora JSON inválido
    }
  }

  return deduplicateProducts([...products, ...cardProducts]);
}

export function extractProductsFromDocument(doc, baseUrl) {
  const products = [];
  if (!doc) return products;

  const scripts = doc.querySelectorAll("script#__NEXT_DATA__, script[type*='ld+json' i]");
  for (const script of scripts) {
    const raw = (script.textContent || "").trim();
    if (!raw) continue;
    try {
      const payload = JSON.parse(raw);
      products.push(...extractProductsFromJson(payload, baseUrl));
    } catch {
      // Ignora JSON inválido
    }
  }

  for (const card of doc.querySelectorAll("article, li, div, a[href]")) {
    if (card.closest("header, nav, footer")) continue;
    const cardText = getSpacedText(card);
    if (!cardText.includes("R$") || cardText.length > 1800) continue;

    const anchor = card.tagName === "A" ? card : card.querySelector("a[href]");
    if (!anchor || isMultiProductWrapper(card)) continue;

    let pickedTitle = "";
    for (const selector of [
      "h2",
      "h3",
      "h4",
      "[class*='title' i]",
      "[class*='name' i]",
      "[data-testid*='name' i]",
      "[data-testid*='title' i]",
    ]) {
      const el = card.querySelector(selector);
      if (el) {
        const txt = stripPriceNoise(getSpacedText(el));
        if (txt.length >= 4) {
          pickedTitle = txt;
          break;
        }
      }
    }

    const product = buildProductFromCardData(
      {
        cardText,
        pickedTitle,
        anchorText: getSpacedText(anchor),
        attrTexts: collectAttributeContext(card, anchor),
        href: anchor.getAttribute("href") || "",
      },
      baseUrl
    );
    if (product) products.push(product);
  }

  return deduplicateProducts(products);
}

function normAscii(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function hasQueryMatch(products, query) {
  const qToken = normAscii(query).trim().split(/\s+/)[0];
  if (!qToken) return false;
  return products.some(
    (p) => normAscii(p.name).includes(qToken) || normAscii(p.context).includes(qToken)
  );
}

const SEARCH_SCROLL_OFFSETS = [0, 650, 1300, 1950, 2600, 3250, 0];

/** Returns progressive scrollY positions so lazy-rendered cards below the fold hydrate. */
export function computeSearchScrollOffset(attempt) {
  const idx = Math.max(0, Number(attempt || 0));
  return SEARCH_SCROLL_OFFSETS[idx % SEARCH_SCROLL_OFFSETS.length];
}

/**
 * Decides when the browser tab polling loop can stop without prematurely aborting
 * before target presentation cards below the fold or slow SPA prices render.
 */
export function shouldFinishSearchWait({
  hasSpec,
  specMatched,
  hasQuery,
  pendingPrices,
  attempt,
  stableQueryPolls,
  stagnantPolls,
}) {
  if (specMatched) return true;
  if (pendingPrices || !hasQuery) return false;
  if (hasSpec) {
    return attempt >= 6 && stagnantPolls >= 3;
  }
  return stableQueryPolls >= 2 && attempt >= 3;
}

/** Builds ordered browser search queries from specific to broad fallbacks. */
export function buildBrowserTerms(spec) {
  if (!spec) return [];
  const terms = [];
  const pushTerm = (value) => {
    const cleaned = String(value || "").replace(/\s+/g, " ").trim();
    if (cleaned && !terms.includes(cleaned)) terms.push(cleaned);
  };

  if (spec.browserQuery) {
    if (spec.packUnit === "dose" && Number(spec.expectedCount) > 0) {
      pushTerm(`${spec.browserQuery} ${spec.expectedCount} doses`);
    }
    pushTerm(spec.browserQuery);
    if (/\bgotas\b/i.test(spec.browserQuery)) {
      pushTerm(spec.browserQuery.replace(/\bgotas\b/gi, ""));
    }
    if (spec.browserQuery.includes(",")) {
      pushTerm(spec.browserQuery.replace(/,/g, "."));
    }
  }

  const count = Number(spec.expectedCount);
  if (Number.isFinite(count) && count > 0 && spec.browserQuery) {
    pushTerm(`${spec.browserQuery} ${count}`);
  }

  const form = String(spec.form || "").trim();
  if (form && spec.query && spec.dosageValue) {
    const formFreeBase = `${spec.query} ${spec.dosageValue}`;
    if (Number.isFinite(count) && count > 0) {
      pushTerm(`${formFreeBase} ${count}`);
    }
    pushTerm(formFreeBase);
  }

  const is1000Mg =
    /\b1000\s*mg\b/i.test(`${spec.label || ""} ${spec.dosageMg || ""}`) ||
    String(spec.dosageMg || "").trim() === "1000";
  if (is1000Mg && spec.query) {
    pushTerm(`${spec.query} 1g`);
  }

  pushTerm(spec.query);
  return terms;
}
