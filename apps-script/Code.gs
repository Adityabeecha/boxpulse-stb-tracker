/**
 * BoxPulse — Google Apps Script Backend (v3)
 *
 * Features:
 *   - Beautifully styled Google Sheets with a live KPI `Dashboard` tab,
 *     color-coded headers, zebra banding, proper column widths, and
 *     automatic red highlighting for overdue boxes (> 7 days).
 *   - Actions:
 *       GET  ?action=ping | init
 *       POST action=issue | issueBatch | transfer | install | addPerson | removePerson
 *
 * Setup / Update:
 *   1. Paste this file into Extensions > Apps Script > Code.gs and Save.
 *   2. Select `setupSheets` in the toolbar dropdown and click Run (beautifies all tabs!).
 *   3. Deploy > Manage deployments > Edit > Version: New version > Who has access: Anyone > Deploy.
 */

const SHEETS = {
  DASHBOARD: 'Dashboard',
  ACTIVE: 'Active Stock',
  PEOPLE: 'People',
  HISTORY: 'Installed History',
};

const HEADERS = {
  ACTIVE: ['Issued At', 'Buyer No', 'CDSN No', 'Assigned To', 'Role', 'Notes'],
  PEOPLE: ['Name', 'Role', 'Phone', 'Active'],
  HISTORY: [
    'Issued At',
    'Buyer No',
    'CDSN No',
    'Assigned To',
    'Role',
    'Notes',
    'Installed At',
    'Installed Note',
  ],
};

/**
 * Adds a custom "BoxPulse" menu inside Google Sheets for 1-click re-formatting.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('BoxPulse')
    .addItem('Format & Beautify All Sheets', 'setupSheets')
    .addToUi();
}

/**
 * Run this once from the Apps Script editor (or from the BoxPulse menu)
 * to create/beautify Dashboard, Active Stock, People, and Installed History.
 */
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const activeSheet = ensureSheet_(ss, SHEETS.ACTIVE, HEADERS.ACTIVE);
  const peopleSheet = ensureSheet_(ss, SHEETS.PEOPLE, HEADERS.PEOPLE);
  const historySheet = ensureSheet_(ss, SHEETS.HISTORY, HEADERS.HISTORY);
  const dashSheet = ensureDashboard_(ss);

  // Move Dashboard to be the very first tab
  ss.setActiveSheet(dashSheet);
  ss.moveActiveSheet(1);

  // Style data sheets
  styleDataSheet_(activeSheet, HEADERS.ACTIVE, '#0284C7', [165, 165, 160, 180, 115, 260]);
  styleDataSheet_(peopleSheet, HEADERS.PEOPLE, '#4F46E5', [200, 125, 140, 90]);
  styleDataSheet_(historySheet, HEADERS.HISTORY, '#059669', [165, 165, 160, 175, 115, 220, 165, 220]);

  // Clear any old overdue rules on Active Stock
  activeSheet.clearConditionalFormatRules();

  // Conditional formatting for Role & Active status on People
  applyPeopleRules_(peopleSheet);

  // Clean sample rows if People is empty
  if (peopleSheet.getLastRow() === 1) {
    peopleSheet.getRange(2, 1, 2, 4).setValues([
      ['Sample Technician', 'Technician', '', true],
      ['Sample Retailer', 'Retailer', '', true],
    ]);
  }
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || 'init';

    if (action === 'ping') {
      return jsonResponse_({ ok: true, version: 4, message: 'BoxPulse API v4 is live.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureAllSheets_(ss);

    return jsonResponse_({
      ok: true,
      version: 4,
      people: getPeople_(ss),
      activeStock: getActiveStock_(ss),
      installedCount: Math.max(0, ss.getSheetByName(SHEETS.HISTORY).getLastRow() - 1),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);

    const raw = (e && e.postData && e.postData.contents) || '{}';
    const payload = JSON.parse(raw);
    const action = payload.action;

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureAllSheets_(ss);

    if (action === 'issue') return jsonResponse_(handleIssue_(ss, payload));
    if (action === 'issueBatch') return jsonResponse_(handleIssueBatch_(ss, payload));
    if (action === 'transfer') return jsonResponse_(handleTransfer_(ss, payload));
    if (action === 'editStock') return jsonResponse_(handleEditStock_(ss, payload));
    if (action === 'deleteStock') return jsonResponse_(handleDeleteStock_(ss, payload));
    if (action === 'install') return jsonResponse_(handleInstall_(ss, payload));
    if (action === 'addPerson') return jsonResponse_(handleAddPerson_(ss, payload));
    if (action === 'editPerson') return jsonResponse_(handleEditPerson_(ss, payload));
    if (action === 'removePerson') return jsonResponse_(handleRemovePerson_(ss, payload));

    return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

/* ===========================
 * Action Handlers
 * =========================== */

function handleIssue_(ss, payload) {
  const buyerNo = stripQuote_(clean_(payload.buyerNo || payload.serialNumber));
  const cdsnNo = stripQuote_(clean_(payload.cdsnNo || payload.vcNumber));
  const assignedTo = clean_(payload.assignedTo);
  const role = clean_(payload.role);
  const notes = clean_(payload.notes);

  if (!buyerNo && !cdsnNo) return { ok: false, error: 'Buyer No or CDSN No is required.' };
  if (!assignedTo) return { ok: false, error: 'Please select a Technician or Retailer.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const existing = getActiveStock_(ss);

  const buyerNorm = normalize_(buyerNo);
  const cdsnNorm = normalize_(cdsnNo);

  const duplicate = existing.find(
    (row) =>
      (buyerNorm && normalize_(row.buyerNo) === buyerNorm) ||
      (cdsnNorm && normalize_(row.cdsnNo) === cdsnNorm)
  );
  if (duplicate) {
    return {
      ok: false,
      error:
        'Box already in Active Stock (Buyer: ' +
        duplicate.buyerNo +
        ', CDSN: ' +
        duplicate.cdsnNo +
        ', Assigned to: ' +
        duplicate.assignedTo +
        ').',
    };
  }

  const now = formatTimestamp_(new Date());
  const nextRow = activeSheet.getLastRow() + 1;
  activeSheet.getRange(nextRow, 2, 1, 2).setNumberFormat('@');
  activeSheet.getRange(nextRow, 1, 1, HEADERS.ACTIVE.length).setValues([
    [now, buyerNo, cdsnNo, assignedTo, role, notes],
  ]);

  return {
    ok: true,
    message: 'Box issued to ' + assignedTo + '.',
    item: { timestamp: now, buyerNo, cdsnNo, assignedTo, role, notes },
    activeStock: getActiveStock_(ss),
  };
}

function handleIssueBatch_(ss, payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const assignedTo = clean_(payload.assignedTo);
  const role = clean_(payload.role);
  const notes = clean_(payload.notes);

  if (!assignedTo) return { ok: false, error: 'Please select a Technician or Retailer.' };
  if (items.length === 0) return { ok: false, error: 'No boxes in batch.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const existing = getActiveStock_(ss);

  const existingBuyers = new Set(existing.map((r) => normalize_(r.buyerNo)).filter(Boolean));
  const existingCdsns = new Set(existing.map((r) => normalize_(r.cdsnNo)).filter(Boolean));

  const now = formatTimestamp_(new Date());
  const rowsToInsert = [];
  const skipped = [];

  for (let i = 0; i < items.length; i++) {
    const buyerNo = stripQuote_(clean_(items[i].buyerNo || items[i].serialNumber));
    const cdsnNo = stripQuote_(clean_(items[i].cdsnNo || items[i].vcNumber));
    if (!buyerNo && !cdsnNo) continue;

    const bNorm = normalize_(buyerNo);
    const cNorm = normalize_(cdsnNo);

    if ((bNorm && existingBuyers.has(bNorm)) || (cNorm && existingCdsns.has(cNorm))) {
      skipped.push(buyerNo || cdsnNo);
      continue;
    }

    if (bNorm) existingBuyers.add(bNorm);
    if (cNorm) existingCdsns.add(cNorm);

    rowsToInsert.push([now, buyerNo, cdsnNo, assignedTo, role, notes]);
  }

  if (rowsToInsert.length === 0) {
    return {
      ok: false,
      error:
        skipped.length > 0
          ? 'All ' + skipped.length + ' box(es) are already in Active Stock.'
          : 'No valid boxes to issue.',
    };
  }

  const startRow = activeSheet.getLastRow() + 1;
  activeSheet.getRange(startRow, 2, rowsToInsert.length, 2).setNumberFormat('@');
  activeSheet.getRange(startRow, 1, rowsToInsert.length, HEADERS.ACTIVE.length).setValues(rowsToInsert);

  return {
    ok: true,
    issuedCount: rowsToInsert.length,
    skippedCount: skipped.length,
    skipped: skipped,
    message:
      'Issued ' +
      rowsToInsert.length +
      ' box(es) to ' +
      assignedTo +
      (skipped.length > 0 ? ' (' + skipped.length + ' duplicate skipped)' : '') +
      '.',
    activeStock: getActiveStock_(ss),
  };
}

function handleTransfer_(ss, payload) {
  const query = clean_(payload.query);
  const newAssignedTo = clean_(payload.newAssignedTo);
  const newRole = clean_(payload.newRole) || 'Technician';
  const transferNote = clean_(payload.transferNote);

  if (!query) return { ok: false, error: 'Box Buyer No or CDSN No is required.' };
  if (!newAssignedTo) return { ok: false, error: 'Select the person to transfer this box to.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const lastRow = activeSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Active Stock is empty.' };

  const values = activeSheet.getRange(2, 1, lastRow - 1, HEADERS.ACTIVE.length).getDisplayValues();
  const targetNorm = normalize_(query);

  let matchIndex = -1;
  for (let i = 0; i < values.length; i++) {
    if (normalize_(values[i][1]) === targetNorm || normalize_(values[i][2]) === targetNorm) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    return { ok: false, error: 'No active box found matching "' + query + '".' };
  }

  const prevOwner = values[matchIndex][3];
  if (normalize_(prevOwner) === normalize_(newAssignedTo)) {
    return { ok: false, error: 'Box is already assigned to ' + newAssignedTo + '.' };
  }

  const prevNotes = clean_(values[matchIndex][5]);
  const stamp = formatTimestamp_(new Date()).slice(0, 10);
  const auditEntry =
    'Transferred from ' +
    prevOwner +
    ' on ' +
    stamp +
    (transferNote ? ' (' + transferNote + ')' : '');
  const updatedNotes = prevNotes ? prevNotes + ' | ' + auditEntry : auditEntry;

  const sheetRow = matchIndex + 2;
  activeSheet.getRange(sheetRow, 4, 1, 3).setValues([[newAssignedTo, newRole, updatedNotes]]);

  return {
    ok: true,
    message: 'Transferred from ' + prevOwner + ' to ' + newAssignedTo + '.',
    activeStock: getActiveStock_(ss),
  };
}

function handleInstall_(ss, payload) {
  const query = clean_(payload.query);
  const installedNote = clean_(payload.installedNote);

  if (!query) return { ok: false, error: 'Please scan or enter a Buyer No or CDSN No.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const historySheet = ss.getSheetByName(SHEETS.HISTORY);
  const lastRow = activeSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Active Stock is empty.' };

  const values = activeSheet.getRange(2, 1, lastRow - 1, HEADERS.ACTIVE.length).getDisplayValues();
  const targetNorm = normalize_(query);

  let matchIndex = -1;
  for (let i = 0; i < values.length; i++) {
    if (normalize_(values[i][1]) === targetNorm || normalize_(values[i][2]) === targetNorm) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    return { ok: false, error: 'No active box found matching "' + query + '".' };
  }

  const rowData = values[matchIndex];
  const installedAt = formatTimestamp_(new Date());

  const histRow = historySheet.getLastRow() + 1;
  historySheet.getRange(histRow, 2, 1, 2).setNumberFormat('@');
  historySheet.getRange(histRow, 1, 1, HEADERS.HISTORY.length).setValues([
    [
      rowData[0],
      rowData[1],
      rowData[2],
      rowData[3],
      rowData[4],
      rowData[5],
      installedAt,
      installedNote,
    ],
  ]);

  activeSheet.deleteRow(matchIndex + 2);

  return {
    ok: true,
    message: 'Marked installed and moved to Installed History.',
    moved: {
      issuedAt: rowData[0],
      buyerNo: rowData[1],
      cdsnNo: rowData[2],
      assignedTo: rowData[3],
      role: rowData[4],
      installedAt: installedAt,
    },
    activeStock: getActiveStock_(ss),
    installedCount: Math.max(0, historySheet.getLastRow() - 1),
  };
}

function handleAddPerson_(ss, payload) {
  const name = clean_(payload.name);
  const role = clean_(payload.role) || 'Technician';
  const phone = clean_(payload.phone);

  if (!name) return { ok: false, error: 'Name is required.' };

  const existing = getPeople_(ss);
  if (existing.some((p) => normalize_(p.name) === normalize_(name))) {
    return { ok: false, error: '"' + name + '" is already in the People list.' };
  }

  const peopleSheet = ss.getSheetByName(SHEETS.PEOPLE);
  const nextRow = peopleSheet.getLastRow() + 1;
  peopleSheet.getRange(nextRow, 3).setNumberFormat('@');
  peopleSheet.getRange(nextRow, 1, 1, 4).setValues([[name, role, phone, true]]);

  return {
    ok: true,
    message: 'Added ' + name + ' (' + role + ').',
    people: getPeople_(ss),
  };
}

function handleEditStock_(ss, payload) {
  const originalQuery = clean_(payload.originalQuery || payload.query);
  const buyerNo = stripQuote_(clean_(payload.buyerNo));
  const cdsnNo = stripQuote_(clean_(payload.cdsnNo));
  const assignedTo = clean_(payload.assignedTo);
  const role = clean_(payload.role) || 'Technician';
  const notes = clean_(payload.notes);

  if (!originalQuery) return { ok: false, error: 'Original box identifier is required.' };
  if (!buyerNo && !cdsnNo) return { ok: false, error: 'Buyer No or CDSN No is required.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const lastRow = activeSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Active Stock is empty.' };

  const values = activeSheet.getRange(2, 1, lastRow - 1, HEADERS.ACTIVE.length).getDisplayValues();
  const targetNorm = normalize_(originalQuery);

  let matchIndex = -1;
  for (let i = 0; i < values.length; i++) {
    if (normalize_(values[i][1]) === targetNorm || normalize_(values[i][2]) === targetNorm) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    return { ok: false, error: 'Active box "' + originalQuery + '" not found.' };
  }

  const sheetRow = matchIndex + 2;
  const keepTimestamp = values[matchIndex][0];
  const keepAssigned = assignedTo || values[matchIndex][3];
  const keepRole = assignedTo ? role : values[matchIndex][4];

  activeSheet.getRange(sheetRow, 2, 1, 2).setNumberFormat('@');
  activeSheet
    .getRange(sheetRow, 1, 1, HEADERS.ACTIVE.length)
    .setValues([[keepTimestamp, buyerNo, cdsnNo, keepAssigned, keepRole, notes]]);

  return {
    ok: true,
    message: 'Box updated.',
    activeStock: getActiveStock_(ss),
  };
}

function handleDeleteStock_(ss, payload) {
  const query = clean_(payload.query);
  if (!query) return { ok: false, error: 'Box Buyer No or CDSN No is required.' };

  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const lastRow = activeSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Active Stock is empty.' };

  const values = activeSheet.getRange(2, 1, lastRow - 1, HEADERS.ACTIVE.length).getDisplayValues();
  const targetNorm = normalize_(query);

  let matchIndex = -1;
  for (let i = 0; i < values.length; i++) {
    if (normalize_(values[i][1]) === targetNorm || normalize_(values[i][2]) === targetNorm) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    return { ok: false, error: 'Active box "' + query + '" not found.' };
  }

  // Delete directly from Active Stock WITHOUT copying to Installed History (box returned unused)
  activeSheet.deleteRow(matchIndex + 2);

  return {
    ok: true,
    message: 'Box returned and removed from Active Stock.',
    activeStock: getActiveStock_(ss),
  };
}

function handleEditPerson_(ss, payload) {
  const originalName = clean_(payload.originalName);
  const newName = clean_(payload.name);
  const newRole = clean_(payload.role) || 'Technician';
  const newPhone = clean_(payload.phone);

  if (!originalName) return { ok: false, error: 'Original name is required.' };
  if (!newName) return { ok: false, error: 'Name cannot be empty.' };

  const peopleSheet = ss.getSheetByName(SHEETS.PEOPLE);
  const lastRow = peopleSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'People list is empty.' };

  const values = peopleSheet.getRange(2, 1, lastRow - 1, HEADERS.PEOPLE.length).getDisplayValues();
  const origNorm = normalize_(originalName);
  const newNorm = normalize_(newName);

  let matchIndex = -1;
  for (let i = 0; i < values.length; i++) {
    const rowNorm = normalize_(values[i][0]);
    if (rowNorm === origNorm) {
      matchIndex = i;
    } else if (rowNorm === newNorm) {
      return { ok: false, error: '"' + newName + '" already exists in People.' };
    }
  }

  if (matchIndex === -1) {
    return { ok: false, error: 'Person "' + originalName + '" not found.' };
  }

  const sheetRow = matchIndex + 2;
  peopleSheet.getRange(sheetRow, 3).setNumberFormat('@');
  peopleSheet.getRange(sheetRow, 1, 1, 3).setValues([[newName, newRole, newPhone]]);

  // Also update Active Stock rows held by this person so everything stays in sync
  const activeSheet = ss.getSheetByName(SHEETS.ACTIVE);
  const activeLastRow = activeSheet.getLastRow();
  if (activeLastRow >= 2) {
    const activeVals = activeSheet.getRange(2, 4, activeLastRow - 1, 2).getDisplayValues();
    let changed = false;
    for (let i = 0; i < activeVals.length; i++) {
      if (normalize_(activeVals[i][0]) === origNorm) {
        activeVals[i][0] = newName;
        activeVals[i][1] = newRole;
        changed = true;
      }
    }
    if (changed) {
      activeSheet.getRange(2, 4, activeLastRow - 1, 2).setValues(activeVals);
    }
  }

  return {
    ok: true,
    message: 'Updated ' + newName + ' (' + newRole + ').',
    people: getPeople_(ss),
    activeStock: getActiveStock_(ss),
  };
}

function handleRemovePerson_(ss, payload) {
  const name = clean_(payload.name);
  if (!name) return { ok: false, error: 'Name is required.' };

  const peopleSheet = ss.getSheetByName(SHEETS.PEOPLE);
  const lastRow = peopleSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'People list is empty.' };

  const values = peopleSheet.getRange(2, 1, lastRow - 1, HEADERS.PEOPLE.length).getDisplayValues();
  const targetNorm = normalize_(name);

  for (let i = 0; i < values.length; i++) {
    if (normalize_(values[i][0]) === targetNorm) {
      peopleSheet.deleteRow(i + 2);
      return { ok: true, message: 'Removed ' + name + '.', people: getPeople_(ss) };
    }
  }

  return { ok: false, error: 'Person "' + name + '" not found.' };
}

/* ===========================
 * Sheet Beautification & Dashboard
 * =========================== */

function ensureDashboard_(ss) {
  let dash = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!dash) {
    dash = ss.insertSheet(SHEETS.DASHBOARD, 0);
  }
  dash.clear();
  dash.setTabColor('#10B981');
  dash.setHiddenGridlines(true);

  // Column widths
  dash.setColumnWidth(1, 24);
  dash.setColumnWidth(2, 220);
  dash.setColumnWidth(3, 150);
  dash.setColumnWidth(4, 150);
  dash.setColumnWidth(5, 160);

  // Hero Header Banner
  dash.getRange('B2:E2').merge();
  dash
    .getRange('B2')
    .setValue('BOXPULSE  •  SET-TOP BOX INVENTORY DASHBOARD')
    .setBackground('#0F172A')
    .setFontColor('#FFFFFF')
    .setFontFamily('Google Sans')
    .setFontSize(14)
    .setFontWeight('bold')
    .setVerticalAlignment('middle')
    .setHorizontalAlignment('left');
  dash.setRowHeight(2, 44);

  // KPI Labels (Row 4) & Formulas (Row 5)
  const kpis = [
    { col: 2, label: 'ACTIVE STOCK', formula: '=COUNTA(\'Active Stock\'!B2:B)', bg: '#E0F2FE', fg: '#0369A1' },
    { col: 3, label: 'INSTALLED TOTAL', formula: '=COUNTA(\'Installed History\'!B2:B)', bg: '#DCFCE7', fg: '#15803D' },
    { col: 4, label: 'TEAM MEMBERS', formula: '=COUNTA(People!A2:A)', bg: '#EDE9FE', fg: '#6D28D9' },
    { col: 5, label: 'TOTAL TRACKED', formula: '=B5+C5', bg: '#F1F5F9', fg: '#334155' },
  ];

  dash.setRowHeight(4, 24);
  dash.setRowHeight(5, 42);

  kpis.forEach((k) => {
    dash
      .getRange(4, k.col)
      .setValue(k.label)
      .setBackground(k.bg)
      .setFontColor(k.fg)
      .setFontSize(9)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('bottom');

    dash
      .getRange(5, k.col)
      .setFormula(k.formula)
      .setBackground(k.bg)
      .setFontColor('#0F172A')
      .setFontSize(22)
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle');

    dash
      .getRange(4, k.col, 2, 1)
      .setBorder(true, true, true, true, false, false, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
  });

  // Live Stock By Person Table
  dash.getRange('B7:E7').merge();
  dash
    .getRange('B7')
    .setValue('LIVE STOCK HELD BY TECHNICIAN / RETAILER')
    .setBackground('#1E293B')
    .setFontColor('#F8FAFC')
    .setFontSize(11)
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  dash.setRowHeight(7, 32);

  dash
    .getRange('B8')
    .setFormula(
      '=IFERROR(QUERY(\'Active Stock\'!A2:F,"select D, E, count(B), min(A) where B is not null group by D, E order by count(B) desc label D \'Person\', E \'Role\', count(B) \'Boxes Held\', min(A) \'Oldest Issued\'",0),"No active boxes currently issued.")'
    );

  dash
    .getRange('B8:E8')
    .setBackground('#334155')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setFontSize(10);
  dash.setRowHeight(8, 28);

  return dash;
}

function styleDataSheet_(sheet, headers, tabHex, widths) {
  sheet.setTabColor(tabHex);
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange
    .setValues([headers])
    .setBackground('#0F172A')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setFontSize(10)
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 34);
  sheet.setFrozenRows(1);

  for (let i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }

  // Zebra row banding
  sheet.getBandings().forEach((b) => b.remove());
  sheet
    .getRange(1, 1, Math.max(200, sheet.getMaxRows()), headers.length)
    .applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
    .setHeaderRowColor('#0F172A')
    .setFirstRowColor('#FFFFFF')
    .setSecondRowColor('#F8FAFC');

  if (!sheet.getFilter()) {
    sheet.getRange(1, 1, Math.max(2, sheet.getLastRow()), headers.length).createFilter();
  }
}

function applyActiveStockRules_(sheet) {
  const range = sheet.getRange('A2:F1000');
  const overdueRule = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND($A2<>"", $A2<TEXT(TODAY()-7,"yyyy-mm-dd"))')
    .setBackground('#FEE2E2')
    .setFontColor('#991B1B')
    .setRanges([range])
    .build();
  sheet.setConditionalFormatRules([overdueRule]);
}

function applyPeopleRules_(sheet) {
  const roleRange = sheet.getRange('B2:B500');
  const activeRange = sheet.getRange('D2:D500');

  const techRule = SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo('Technician')
    .setBackground('#DBEAFE')
    .setFontColor('#1E40AF')
    .setBold(true)
    .setRanges([roleRange])
    .build();

  const retRule = SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo('Retailer')
    .setBackground('#FEF3C7')
    .setFontColor('#92400E')
    .setBold(true)
    .setRanges([roleRange])
    .build();

  const activeRule = SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo('TRUE')
    .setBackground('#D1FAE5')
    .setFontColor('#065F46')
    .setBold(true)
    .setRanges([activeRange])
    .build();

  sheet.setConditionalFormatRules([techRule, retRule, activeRule]);
}

/* ===========================
 * Data Readers & Helpers
 * =========================== */

function getPeople_(ss) {
  const sheet = ss.getSheetByName(SHEETS.PEOPLE);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.PEOPLE.length).getDisplayValues();
  const people = [];

  for (let i = 0; i < values.length; i++) {
    const name = clean_(values[i][0]);
    const role = clean_(values[i][1]) || 'Technician';
    const phone = clean_(values[i][2]);
    const activeVal = clean_(values[i][3]).toLowerCase();

    if (!name) continue;
    if (activeVal === 'false' || activeVal === 'no' || activeVal === '0') continue;

    people.push({ name: name, role: role, phone: phone });
  }

  return people;
}

function getActiveStock_(ss) {
  const sheet = ss.getSheetByName(SHEETS.ACTIVE);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.ACTIVE.length).getDisplayValues();
  const items = [];

  for (let i = values.length - 1; i >= 0; i--) {
    const buyerNo = clean_(values[i][1]);
    const cdsnNo = clean_(values[i][2]);
    if (!buyerNo && !cdsnNo) continue;

    items.push({
      timestamp: values[i][0],
      buyerNo: buyerNo,
      cdsnNo: cdsnNo,
      serialNumber: buyerNo,
      vcNumber: cdsnNo,
      assignedTo: values[i][3],
      role: values[i][4],
      notes: values[i][5],
    });
  }

  return items;
}

function ensureAllSheets_(ss) {
  ensureSheet_(ss, SHEETS.ACTIVE, HEADERS.ACTIVE);
  ensureSheet_(ss, SHEETS.PEOPLE, HEADERS.PEOPLE);
  ensureSheet_(ss, SHEETS.HISTORY, HEADERS.HISTORY);
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function clean_(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function stripQuote_(val) {
  return val.startsWith("'") ? val.slice(1) : val;
}

function normalize_(val) {
  return clean_(val).toUpperCase();
}

function formatTimestamp_(date) {
  const tz = Session.getScriptTimeZone() || 'UTC';
  return Utilities.formatDate(date, tz, 'yyyy-MM-dd HH:mm:ss');
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
