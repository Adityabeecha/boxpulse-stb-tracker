/**
 * Smart barcode & QR parser for Sun Direct HSG500 set-top boxes & 10-box Master Cartons.
 *
 * Real sticker formats verified from user photos:
 *   - Single box Buyer No (1D):   NF26231843798  (2 letters + 11 digits)
 *   - Single box QR code:         GB:NF26231854282
 *   - Single box CDSN No (1D):    82364858686    (11 digits, usually starts with 8)
 *   - Master Carton QR (10 box):  "NF26231817405\rNF26231838944\r..." (or space/newline separated)
 *   - Ignored noise:              30004070 (8-digit model), 31505400269 (10-digit C/NO.),
 *                                 HSG500, L13, or any < 6 char shipping label code.
 */

const IGNORED_CODES = new Set(['30004070', 'HSG500']);

const BUYER_REGEX_EXACT = /^[A-Z]{2}\d{9,14}$/;
const BUYER_REGEX_GLOBAL = /\b[A-Z]{2}\d{9,14}\b/g;

// Sun Direct CDSN is 11 digits (e.g. 82364858686).
// 10-digit numbers starting with 31 (e.g. 31505400269) are Carton Numbers (C/NO.) and must be ignored.
const CDSN_REGEX_EXACT = /^\d{11,13}$/;
const CDSN_REGEX_GLOBAL = /\b\d{11,13}\b/g;

export function normalizeCode(str) {
  return String(str || '').trim().toUpperCase();
}

/**
 * Parses a single scanned barcode or QR string.
 * Returns one of:
 *   - { type: 'batch', boxes: [{ buyerNo, cdsnNo }, ...] }  (e.g. 10-box Master Carton QR!)
 *   - { type: 'buyer', value: 'NF...' }
 *   - { type: 'cdsn',  value: '823...' }
 *   - { type: 'unknown', value: '...' }  (only for valid >= 8 char non-Sun-Direct serials)
 *   - { type: 'ignore', value: '' }
 */
export function parseScannedCode(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return { type: 'ignore', value: '', raw };

  const upper = raw.toUpperCase();

  // 1. Check for Multi-Box Master Carton QR (contains 2+ Buyer Nos separated by \r, \n, space, comma)
  const allBuyers = Array.from(new Set(upper.match(BUYER_REGEX_GLOBAL) || []));
  const allCdsns = Array.from(new Set(upper.match(CDSN_REGEX_GLOBAL) || []));

  if (allBuyers.length >= 2) {
    const boxes = allBuyers.map((b, i) => ({
      buyerNo: b,
      cdsnNo: allCdsns[i] || '',
    }));
    return { type: 'batch', boxes, raw };
  }

  // 2. Single-token cleanup (strip known Sun Direct prefixes)
  const cleaned = upper
    .replace(/^GB\s*:\s*/i, '')
    .replace(/^BUYER\s*NO\.?\s*:\s*/i, '')
    .replace(/^CDSN\s*NO\.?\s*:\s*/i, '')
    .replace(/^C\/NO\.?\s*:\s*/i, '')
    .trim();

  if (!cleaned || IGNORED_CODES.has(cleaned)) {
    return { type: 'ignore', value: '', raw };
  }

  // Ignore Carton Numbers (C/NO.) like 31505400269 or 31485804126 (10-12 digits starting with 31)
  if (/^31\d{8,10}$/.test(cleaned)) {
    return { type: 'ignore', value: '', raw };
  }

  // 3. Exact Sun Direct Buyer No
  if (BUYER_REGEX_EXACT.test(cleaned)) {
    return { type: 'buyer', value: cleaned, raw };
  }

  // 4. Exact Sun Direct 11-13 digit CDSN No
  if (CDSN_REGEX_EXACT.test(cleaned)) {
    return { type: 'cdsn', value: cleaned, raw };
  }

  // 5. If single Buyer No was embedded with extra text (e.g. "GB:NF26231854282 / HSG500")
  if (allBuyers.length === 1) {
    return { type: 'buyer', value: allBuyers[0], raw };
  }

  // 6. Ignore short garbage shipping codes like "L13", "PCS", "30004070", or multi-word junk
  if (cleaned.length < 8 || /\s/.test(cleaned)) {
    return { type: 'ignore', value: '', raw };
  }

  return { type: 'unknown', value: cleaned, raw };
}

function getCenter(result) {
  const b = result && result.bounds;
  if (!b || !b.origin) return null;
  const w = (b.size && b.size.width) || 0;
  const h = (b.size && b.size.height) || 0;
  return { x: b.origin.x + w / 2, y: b.origin.y + h / 2 };
}

/**
 * Extracts individual paired boxes [{ buyerNo, cdsnNo }] from an array of
 * BarcodeScanningResult objects (from a single-box photo OR a 10-box master carton photo).
 */
export function extractBoxesFromPhotoResults(results = []) {
  const buyerMap = new Map(); // value -> { value, center }
  const cdsnList = []; // { value, center, used }
  const seenCdsn = new Set();
  const unknowns = [];
  let hasMasterCartonQr = false;

  for (const r of results) {
    const data = typeof r === 'string' ? r : r && r.data;
    const parsed = parseScannedCode(data);
    if (parsed.type === 'ignore') continue;

    const center = typeof r === 'object' ? getCenter(r) : null;

    // Master carton QR containing 10 Buyer Nos inside one QR
    if (parsed.type === 'batch') {
      hasMasterCartonQr = true;
      for (const b of parsed.boxes) {
        if (b.buyerNo && !buyerMap.has(b.buyerNo)) {
          buyerMap.set(b.buyerNo, { value: b.buyerNo, center: null });
        }
        if (b.cdsnNo && !seenCdsn.has(b.cdsnNo)) {
          seenCdsn.add(b.cdsnNo);
          cdsnList.push({ value: b.cdsnNo, center: null, used: false });
        }
      }
      continue;
    }

    if (parsed.type === 'buyer') {
      if (!buyerMap.has(parsed.value)) {
        buyerMap.set(parsed.value, { value: parsed.value, center });
      } else if (!buyerMap.get(parsed.value).center && center) {
        buyerMap.get(parsed.value).center = center;
      }
    } else if (parsed.type === 'cdsn') {
      if (!seenCdsn.has(parsed.value)) {
        seenCdsn.add(parsed.value);
        cdsnList.push({ value: parsed.value, center, used: false });
      }
    } else if (parsed.type === 'unknown') {
      if (!unknowns.includes(parsed.value)) unknowns.push(parsed.value);
    }
  }

  const buyers = Array.from(buyerMap.values());
  const boxes = [];

  // Pair each Buyer No with its closest unused CDSN No (by row y-coordinate / Euclidean distance)
  for (const b of buyers) {
    let bestIdx = -1;

    if (cdsnList.length === 1 && buyers.length === 1 && !cdsnList[0].used) {
      bestIdx = 0;
    } else if (b.center) {
      let bestDist = Infinity;
      for (let i = 0; i < cdsnList.length; i++) {
        if (cdsnList[i].used || !cdsnList[i].center) continue;
        const dx = b.center.x - cdsnList[i].center.x;
        const dy = (b.center.y - cdsnList[i].center.y) * 2.5; // strongly prefer same horizontal row
        const dist = Math.hypot(dx, dy);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }

    let cdsnNo = '';
    if (bestIdx !== -1) {
      cdsnNo = cdsnList[bestIdx].value;
      cdsnList[bestIdx].used = true;
    }

    boxes.push({ buyerNo: b.value, cdsnNo });
  }

  // Only add unpaired CDSN-only boxes if this wasn't already a Master Carton QR photo
  if (!hasMasterCartonQr) {
    for (const c of cdsnList) {
      if (!c.used) {
        boxes.push({ buyerNo: '', cdsnNo: c.value });
      }
    }
  }

  if (boxes.length === 0 && unknowns.length > 0) {
    for (const u of unknowns) {
      boxes.push({ buyerNo: u, cdsnNo: '' });
    }
  }

  return boxes;
}

/**
 * Fixes common OCR digit confusions inside numeric sequences (O->0, I/l->1, S->5, B->8).
 */
function fixOcrDigits(str) {
  return String(str || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/\s+/g, '');
}

/**
 * Extracts paired [{ buyerNo, cdsnNo }] from ML Kit TextRecognitionResult
 * using exact Y-coordinate (frame.top + height/2) same-row matching so missing
 * or tape-glared rows NEVER cause row-shifting!
 */
export function extractBoxesFromMlKitResult(mlResult) {
  if (!mlResult || !Array.isArray(mlResult.blocks)) return [];

  const buyers = []; // { value, y, h, left }
  const cdsns = []; // { value, y, h, left, used }
  const seenBuyers = new Set();
  const seenCdsns = new Set();

  for (const block of mlResult.blocks) {
    const lines = Array.isArray(block.lines) ? block.lines : [];
    for (const line of lines) {
      const text = String(line.text || '');
      const f = line.frame;
      const y = f ? f.top + f.height / 2 : null;
      const h = f && f.height ? f.height : 28;
      const left = f ? f.left : 0;

      // Check for Buyer No(s) on this line
      const buyerRegex = /\b(NF)\s*([0-9OoIl|]{9,14})\b/gi;
      let bm;
      while ((bm = buyerRegex.exec(text)) !== null) {
        const val = `NF${fixOcrDigits(bm[2])}`;
        if (BUYER_REGEX_EXACT.test(val) && !seenBuyers.has(val)) {
          seenBuyers.add(val);
          buyers.push({ value: val, y, h, left });
        }
      }

      // Check for labeled CDSN No on this line
      const labeledCdsn = /CDSN\s*NO\.?\s*[:.\-]?\s*([0-9OoIl|\s]{10,15})/gi;
      let cm;
      let foundCdsnOnLine = false;
      while ((cm = labeledCdsn.exec(text)) !== null) {
        const digits = fixOcrDigits(cm[1]).replace(/\D/g, '');
        if (/^\d{11,13}$/.test(digits) && !/^31\d{8,10}$/.test(digits) && !seenCdsns.has(digits)) {
          seenCdsns.add(digits);
          cdsns.push({ value: digits, y, h, left, used: false });
          foundCdsnOnLine = true;
        }
      }

      // Fallback: bare 11-digit CDSN starting with 8 on this line
      if (!foundCdsnOnLine) {
        const bareCdsn = /\b(8[0-9OoIl|]{10,12})\b/g;
        while ((cm = bareCdsn.exec(text)) !== null) {
          const digits = fixOcrDigits(cm[1]).replace(/\D/g, '');
          if (/^\d{11,13}$/.test(digits) && !seenCdsns.has(digits)) {
            seenCdsns.add(digits);
            cdsns.push({ value: digits, y, h, left, used: false });
          }
        }
      }
    }
  }

  // Sort top-to-bottom by Y coordinate
  buyers.sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  cdsns.sort((a, b) => (a.y ?? 0) - (b.y ?? 0));

  // Compute strict same-row Y tolerance from actual row spacing & line height
  const ys = (buyers.length >= 2 ? buyers : cdsns)
    .map((item) => item.y)
    .filter((v) => typeof v === 'number');
  let minRowGap = Infinity;
  for (let i = 1; i < ys.length; i++) {
    const gap = ys[i] - ys[i - 1];
    if (gap > 12 && gap < minRowGap) minRowGap = gap;
  }
  const avgH =
    buyers.length > 0
      ? buyers.reduce((s, b) => s + b.h, 0) / buyers.length
      : cdsns.length > 0
        ? cdsns.reduce((s, c) => s + c.h, 0) / cdsns.length
        : 28;

  // Same-row tolerance: max 42% of row gap (so it NEVER jumps to the row above or below!)
  const maxYDiff = Number.isFinite(minRowGap)
    ? Math.max(14, Math.min(avgH * 1.5, minRowGap * 0.42))
    : Math.max(24, avgH * 1.8);

  const boxes = [];

  for (const b of buyers) {
    let bestIdx = -1;
    let bestDy = Infinity;

    if (buyers.length === 1 && cdsns.length === 1 && !cdsns[0].used) {
      // Single box sticker: Buyer is stacked directly above CDSN
      bestIdx = 0;
    } else if (typeof b.y === 'number') {
      for (let i = 0; i < cdsns.length; i++) {
        if (cdsns[i].used || typeof cdsns[i].y !== 'number') continue;
        const dy = Math.abs(b.y - cdsns[i].y);
        if (dy <= maxYDiff && dy < bestDy) {
          bestDy = dy;
          bestIdx = i;
        }
      }
    }

    let cdsnNo = '';
    if (bestIdx !== -1) {
      cdsnNo = cdsns[bestIdx].value;
      cdsns[bestIdx].used = true;
    }

    boxes.push({ buyerNo: b.value, cdsnNo });
  }

  // If single sticker with only CDSN readable
  if (boxes.length === 0) {
    for (const c of cdsns) {
      if (!c.used) boxes.push({ buyerNo: '', cdsnNo: c.value });
    }
  }

  return boxes;
}

/**
 * Merges barcode/QR results (100% exact 10 Buyer Nos from Master Carton QR)
 * with Y-coordinate-matched OCR pairs. Never blindly shifts rows by index!
 */
export function mergeOcrAndBarcodeBoxes(ocrBoxes = [], barcodeBoxes = []) {
  if (ocrBoxes.length === 0) return barcodeBoxes;
  if (barcodeBoxes.length === 0) return ocrBoxes;

  const ocrByBuyer = new Map();
  for (const b of ocrBoxes) {
    if (b.buyerNo && b.cdsnNo) {
      ocrByBuyer.set(normalizeCode(b.buyerNo), normalizeCode(b.cdsnNo));
    }
  }

  // Prefer the exact Buyer Nos from the 10-box QR so count is ALWAYS 10,
  // and attach ONLY exact Buyer-matched CDSNs from Y-aligned OCR!
  if (barcodeBoxes.length >= ocrBoxes.length) {
    return barcodeBoxes.map((b) => {
      const normB = normalizeCode(b.buyerNo);
      let cdsn = normalizeCode(b.cdsnNo);
      if (!cdsn && normB && ocrByBuyer.has(normB)) {
        cdsn = ocrByBuyer.get(normB);
      }
      return { buyerNo: normB, cdsnNo: cdsn };
    });
  }

  return ocrBoxes;
}
