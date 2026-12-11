/**
 * Google Apps Script Web App API Client
 * Backward-compatible with both v1 (serialNumber/vcNumber) and v2 (buyerNo/cdsnNo + issueBatch).
 */

async function parseJsonSafe(res) {
  const text = await res.text();
  const trimmed = text.trim();

  if (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<!DOCTYPE html') ||
    trimmed.startsWith('<html')
  ) {
    if (trimmed.includes('accounts.google.com') || trimmed.includes('ServiceLogin')) {
      throw new Error(
        'Google Apps Script requires login. Open Apps Script > Deploy > Manage deployments > Edit > set "Who has access" to "Anyone" and redeploy.'
      );
    }
    throw new Error(
      'Apps Script returned HTML instead of JSON. Make sure Code.gs is deployed as a Web App.'
    );
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error('Invalid JSON response from Apps Script: ' + trimmed.slice(0, 120));
  }
}

function normalizeStockList(list = []) {
  return list.map((row) => ({
    timestamp: row.timestamp || '',
    buyerNo: row.buyerNo || row.serialNumber || '',
    cdsnNo: row.cdsnNo || row.vcNumber || '',
    assignedTo: row.assignedTo || '',
    role: row.role || '',
    notes: row.notes || '',
  }));
}

async function apiGet(baseUrl, query = '') {
  if (!baseUrl) throw new Error('Apps Script URL is not configured.');
  const sep = baseUrl.includes('?') ? '&' : '?';
  const url = query ? `${baseUrl}${sep}${query}` : baseUrl;

  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from Apps Script`);
  }
  return parseJsonSafe(res);
}

async function apiPost(baseUrl, payload) {
  if (!baseUrl) throw new Error('Apps Script URL is not configured.');

  const res = await fetch(baseUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from Apps Script`);
  }
  return parseJsonSafe(res);
}

export async function pingApi(baseUrl) {
  const data = await apiGet(baseUrl, 'action=ping');
  if (!data.ok) throw new Error(data.error || 'Ping failed');
  return data;
}

export async function fetchInitData(baseUrl) {
  const data = await apiGet(baseUrl, 'action=init');
  if (!data.ok) throw new Error(data.error || 'Failed to load data');
  return {
    people: data.people || [],
    activeStock: normalizeStockList(data.activeStock || []),
    installedCount: data.installedCount || 0,
  };
}

function protectLeadingZeros(val) {
  return /^0\d+$/.test(val) ? `'${val}` : val;
}

export async function issueBox(baseUrl, { buyerNo, cdsnNo, assignedTo, role, notes }) {
  const safeBuyer = (buyerNo || '').trim().toUpperCase();
  const safeCdsn = (cdsnNo || '').trim().toUpperCase();
  // Unique fallback when only the carton QR (Buyer No) is scanned so 20 QR-only boxes never collide
  const cdsnForSheet = safeCdsn || (safeBuyer ? `QR-${safeBuyer}` : '');

  // Send both v2 (buyerNo/cdsnNo) and v1 (serialNumber/vcNumber) fields for full compatibility
  const data = await apiPost(baseUrl, {
    action: 'issue',
    buyerNo: protectLeadingZeros(safeBuyer),
    cdsnNo: protectLeadingZeros(cdsnForSheet),
    serialNumber: protectLeadingZeros(safeBuyer),
    vcNumber: protectLeadingZeros(cdsnForSheet),
    assignedTo,
    role,
    notes,
  });
  if (!data.ok) throw new Error(data.error || 'Failed to issue box');
  return {
    ...data,
    activeStock: data.activeStock ? normalizeStockList(data.activeStock) : undefined,
  };
}

/**
 * Issues 1 to 20+ boxes to a single Technician/Retailer.
 * Uses fast single-request `issueBatch` if Code.gs is updated, and gracefully falls back
 * to sequential `issue` calls if running against v1 Code.gs.
 */
export async function issueBatch(baseUrl, { items, assignedTo, role, notes }) {
  const cleanedItems = items
    .map((it) => {
      const b = (it.buyerNo || '').trim().toUpperCase();
      const c = (it.cdsnNo || '').trim().toUpperCase();
      const cForSheet = c || (b ? `QR-${b}` : '');
      return {
        buyerNo: b,
        cdsnNo: cForSheet,
        serialNumber: b,
        vcNumber: cForSheet,
      };
    })
    .filter((it) => it.buyerNo || it.cdsnNo);

  if (cleanedItems.length === 0) {
    throw new Error('Add at least one box to issue.');
  }

  const batchRes = await apiPost(baseUrl, {
    action: 'issueBatch',
    items: cleanedItems,
    assignedTo,
    role,
    notes,
  });

  if (batchRes.ok) {
    return {
      ...batchRes,
      activeStock: normalizeStockList(batchRes.activeStock || []),
    };
  }

  // Fallback for older deployed Code.gs that doesn't have `issueBatch` yet
  if (batchRes.error && batchRes.error.includes('Unknown action')) {
    let issuedCount = 0;
    const skipped = [];
    let latestStock = null;

    for (const it of cleanedItems) {
      try {
        const res = await issueBox(baseUrl, {
          buyerNo: it.buyerNo,
          cdsnNo: it.cdsnNo,
          assignedTo,
          role,
          notes,
        });
        issuedCount++;
        if (res.activeStock) latestStock = res.activeStock;
      } catch (err) {
        if (err.message && err.message.includes('already in Active Stock')) {
          skipped.push(it.buyerNo || it.cdsnNo);
        } else {
          throw err;
        }
      }
    }

    if (issuedCount === 0 && skipped.length > 0) {
      throw new Error(`All ${skipped.length} box(es) are already in Active Stock.`);
    }

    return {
      ok: true,
      issuedCount,
      skippedCount: skipped.length,
      skipped,
      message: `Issued ${issuedCount} box(es) to ${assignedTo}${
        skipped.length > 0 ? ` (${skipped.length} duplicate skipped)` : ''
      }.`,
      activeStock: latestStock || (await fetchInitData(baseUrl)).activeStock,
    };
  }

  throw new Error(batchRes.error || 'Failed to issue batch');
}

export async function transferBox(
  baseUrl,
  { query, newAssignedTo, newRole, transferNote }
) {
  const cleanQuery = String(query || '')
    .trim()
    .replace(/^GB\s*:\s*/i, '')
    .trim();

  const data = await apiPost(baseUrl, {
    action: 'transfer',
    query: cleanQuery,
    newAssignedTo,
    newRole,
    transferNote,
  });

  if (!data.ok) {
    if (data.error && data.error.includes('Unknown action')) {
      throw new Error(
        'Transfer requires the latest Code.gs (v3). Paste apps-script/Code.gs into Apps Script and deploy a New version.'
      );
    }
    throw new Error(data.error || 'Failed to transfer box');
  }

  return {
    ...data,
    activeStock: normalizeStockList(data.activeStock || []),
  };
}

export async function markBoxInstalled(baseUrl, { query, installedNote }) {
  const cleanQuery = String(query || '')
    .trim()
    .replace(/^GB\s*:\s*/i, '')
    .trim();
  const data = await apiPost(baseUrl, {
    action: 'install',
    query: cleanQuery,
    installedNote,
  });
  if (!data.ok) throw new Error(data.error || 'Failed to mark box installed');
  return {
    ...data,
    activeStock: normalizeStockList(data.activeStock || []),
  };
}

export async function addPerson(baseUrl, { name, role, phone }) {
  const data = await apiPost(baseUrl, {
    action: 'addPerson',
    name,
    role,
    phone,
  });
  if (!data.ok) throw new Error(data.error || 'Failed to add person');
  return data;
}

export async function editActiveBox(
  baseUrl,
  { originalQuery, buyerNo, cdsnNo, assignedTo, role, notes }
) {
  const safeBuyer = (buyerNo || '').trim().toUpperCase();
  const safeCdsn = (cdsnNo || '').trim().toUpperCase();
  const cdsnForSheet = safeCdsn || (safeBuyer ? `QR-${safeBuyer}` : '');

  const data = await apiPost(baseUrl, {
    action: 'editStock',
    originalQuery: String(originalQuery || '').trim(),
    buyerNo: protectLeadingZeros(safeBuyer),
    cdsnNo: protectLeadingZeros(cdsnForSheet),
    assignedTo,
    role,
    notes,
  });

  if (!data.ok) {
    if (data.error && data.error.includes('Unknown action')) {
      throw new Error(
        'Edit box requires Code.gs v4. Paste apps-script/Code.gs and deploy a New version.'
      );
    }
    throw new Error(data.error || 'Failed to update box');
  }

  return {
    ...data,
    activeStock: normalizeStockList(data.activeStock || []),
  };
}

export async function deleteActiveBox(baseUrl, { query }) {
  const cleanQuery = String(query || '').trim();
  const data = await apiPost(baseUrl, {
    action: 'deleteStock',
    query: cleanQuery,
  });

  if (!data.ok) {
    if (data.error && data.error.includes('Unknown action')) {
      throw new Error(
        'Return/Delete box requires Code.gs v4. Paste apps-script/Code.gs and deploy a New version.'
      );
    }
    throw new Error(data.error || 'Failed to remove box');
  }

  return {
    ...data,
    activeStock: normalizeStockList(data.activeStock || []),
  };
}

export async function editPerson(baseUrl, { originalName, name, role, phone }) {
  const data = await apiPost(baseUrl, {
    action: 'editPerson',
    originalName,
    name,
    role,
    phone,
  });

  if (!data.ok) {
    if (data.error && data.error.includes('Unknown action')) {
      throw new Error(
        'Edit person requires Code.gs v4. Paste apps-script/Code.gs and deploy a New version.'
      );
    }
    throw new Error(data.error || 'Failed to update person');
  }

  return {
    ...data,
    activeStock: data.activeStock ? normalizeStockList(data.activeStock) : undefined,
  };
}

export async function removePerson(baseUrl, { name }) {
  const data = await apiPost(baseUrl, {
    action: 'removePerson',
    name,
  });
  if (!data.ok) throw new Error(data.error || 'Failed to remove person');
  return data;
}
