<div align="center">

# BoxPulse

**Fast, Offline-First Set-Top Box Inventory Tracker for DTH Distributors & Field Technicians**

[![React Native](https://img.shields.io/badge/React%20Native-Expo-059669?style=for-the-badge&logo=expo&logoColor=white)](https://expo.dev)
[![Android APK](https://img.shields.io/badge/Platform-Android%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white)](#3-build-standalone-android-apk)
[![ML Kit OCR](https://img.shields.io/badge/On--Device-ML%20Kit%20OCR-0284C7?style=for-the-badge&logo=google&logoColor=white)](#key-features)
[![Google Sheets](https://img.shields.io/badge/Backend-Google%20Sheets-0F9D58?style=for-the-badge&logo=googlesheets&logoColor=white)](#1-set-up-google-sheets-backend)
[![License](https://img.shields.io/badge/License-MIT-slate?style=for-the-badge)](LICENSE)

*Scan single boxes or 10-box master cartons in seconds • Sync live to Google Sheets • Works completely offline in the field*

</div>

---

## App Preview

<div align="center">
<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/images/home-ledger.jpg" width="250" alt="BoxPulse Home Ledger Screen" />
      <br />
      <strong>1. Home Ledger</strong><br />
      <sub>Live Active, Installed &amp; per-technician stock counts</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/give-boxes.jpg" width="250" alt="BoxPulse Give Boxes & 10-Box Carton OCR Screen" />
      <br />
      <strong>2. Give Boxes (1 or 10-Box Carton)</strong><br />
      <sub>Live scanner, 1-photo ML Kit OCR &amp; tap-to-edit</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/active-stock.jpg" width="250" alt="BoxPulse Active Stock Screen" />
      <br />
      <strong>3. Active Stock</strong><br />
      <sub>Transfer, Mark Installed, Edit, or Return unused boxes</sub>
    </td>
  </tr>
</table>
</div>

---

## End-to-End System Flow

```mermaid
flowchart LR
    A["Single Box or 10-Box Master Carton"] --> B{"Capture Method"}
    B -->|"Live Camera"| C["Full-Screen Scanner\n(Buyer No -> 1D CDSN)"]
    B -->|"1 Photo / Gallery"| D["Hybrid Engine\n(QR + ML Kit Y-Aligned OCR)"]
    C --> E["Review & Tap-to-Edit Queue"]
    D --> E
    E --> F{"Internet Available?"}
    F -->|"Yes"| G["Google Apps Script API\n(Code.gs v4)"]
    F -->|"No (Offline)"| H["Local Offline Outbox\n(Auto-Syncs Later)"]
    H --> G
    G --> I["Google Sheets\nDashboard • Active Stock • People • Installed History"]
    I --> J["Export to Excel (.xlsx) Anytime"]
```

---

## Problem Statement & Real-World Scenario

DTH set-top box distributors hand out boxes daily to field technicians and local retailers in two real-world formats:
- **Individual Boxes (1–4 boxes)**: Each sticker carries a **Buyer No** (`NF...` 1D barcode + `GB:` QR code) and an 11-digit **CDSN No** 1D barcode.
- **10-Box Master Cartons**: One white label prints 10 paired `Buyer No` and `CDSN No` barcodes in two columns plus a bottom master QR code containing all 10 Buyer Nos.

Managing these handovers in paper registers or manual spreadsheets creates recurring operational pain:
1. **Typing Errors**: Manually keying 11–13 digit Buyer & CDSN numbers is slow and error-prone.
2. **Stock Leakage**: Hard to see who currently holds un-installed boxes, handle mid-day transfers between technicians, or cleanly return unused boxes when activations don't happen.
3. **Poor Connectivity**: Field technicians and shop counters frequently hit dead zones where cloud-only web tools freeze.

## Objective

Build a **zero-cost, standalone Android mobile app** with a light, daylight-readable UI that:
- Automates single-box and 10-box carton capture via **full-screen barcode/QR scanning** and **free on-device Google ML Kit OCR**.
- Uses **Google Sheets** as a live, formatted database (with a built-in KPI **Dashboard** tab and 1-click Excel export).
- Works **offline-first** with automatic sync when back online.

---

## Key Features

| Module | Capabilities |
| :--- | :--- |
| **Home Ledger** | Live **Active**, **Installed**, and **People** counters + per-technician breakdown (tap any person to inspect their boxes). |
| **Smart Live Scanner** | Full-screen camera with green-box focus filtering (ignores adjacent boxes), automatic `Buyer No → 1D-only CDSN` lock, auto-close on capture, and an optional `Multi-Box` toggle. |
| **1-Photo 10-Box Carton OCR** | Combines QR decoding with **on-device ML Kit Y-coordinate row matching** (`@react-native-ml-kit/text-recognition`) so tape glare on one row never shifts CDSN numbers onto another box. |
| **Active Stock Actions** | **Buyer-No-first** install scan (moves to `Installed History`), **Transfer** between technicians (with audit note), **Return / Delete** unused boxes (without inflating Installed counts), and **Edit** anytime. |
| **People Manager** | Add, edit (auto-updates names on active boxes), or remove Technicians & Retailers directly from the app. |
| **Offline Queue** | Automatically queues issues, transfers, installs, edits, and returns when offline, with an interactive **Offline Outbox** and 1-tap **Sync**. |
| **Styled Google Sheets** | `setupSheets()` builds a formatted **Dashboard** tab with live formulas, wide columns, zebra striping, and color-coded role pills. |

---

## Project Structure

```text
boxpulse-stb-tracker/
├── App.js                          # Main React Native app & modals
├── app.json                        # Expo config & native permissions/plugins
├── eas.json                        # EAS Build profiles (standalone Android APK)
├── .env.example                    # Template for local Apps Script URL
├── apps-script/
│   └── Code.gs                     # Google Apps Script v4 backend & Sheet formatter
├── docs/
│   └── images/                     # App screenshots used in README
└── src/
    ├── config.js                   # Reads EXPO_PUBLIC_SCRIPT_URL from local .env
    ├── api/
    │   └── sheetsApi.js            # Google Apps Script HTTP client
    ├── components/
    │   ├── DashboardTab.js         # Home Ledger screen
    │   └── ScannerModal.js         # Full-screen camera & aim-box filter
    └── utils/
        ├── barcodeParser.js        # Sun Direct QR/1D + ML Kit Y-aligned OCR parser
        ├── offlineQueue.js         # AsyncStorage FIFO offline sync queue
        └── stockStats.js           # Dashboard aggregation helpers
```

---

## Quick Setup (5 Minutes)

### 1. Set Up Google Sheets Backend
1. Create a new Google Sheet and open **Extensions → Apps Script**.
2. Paste [`apps-script/Code.gs`](apps-script/Code.gs) into `Code.gs` and **Save**.
3. Select **`setupSheets`** from the function dropdown and click **Run** (accept permissions) to auto-create and style `Dashboard`, `Active Stock`, `People`, and `Installed History`.
4. Click **Deploy → New deployment → Web app**:
   - **Execute as**: `Me`
   - **Who has access**: **`Anyone`**
5. Copy the generated Web App URL (`https://script.google.com/macros/s/.../exec`).

### 2. Configure Local Environment
```bash
npm install
cp .env.example .env
```
Paste your Web App URL into `.env` under `EXPO_PUBLIC_SCRIPT_URL` (`.env` is gitignored and never pushed to GitHub). You can also set or change the URL anytime inside the app's **Settings** modal.

### 3. Build Standalone Android APK
Because on-device ML Kit OCR uses native Android modules, build a standalone `.apk` via EAS (free Expo account, no local Android Studio needed):
```bash
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview
```
Download the generated `.apk` directly onto your Android phone and install.

---

## Daily Field Workflow

```mermaid
sequenceDiagram
    participant D as Distributor (BoxPulse)
    participant S as Google Sheets
    participant T as Technician / Retailer

    D->>T: Hand over 1 box or 10-box carton
    D->>D: Scan live or snap 1 carton photo (QR + OCR)
    D->>S: Confirm & Give -> Saved to Active Stock
    T-->>D: Completes installation (or returns unused box)
    D->>S: Scan Buyer No -> Moved to Installed History (or Returned/Deleted)
```

1. **Add Team**: Open **People → + Add** to register your Technicians & Retailers.
2. **Give Boxes**: Open **Give** (or tap the center **Scan** button), pick the person, scan a single box or snap a 10-box carton photo, tap any row to edit if needed, and tap **Confirm & Give**.
3. **Clear / Transfer / Return**: Open **Active**, scan a box's `Buyer No` (or search), and choose **Installed**, **Transfer**, **Edit (`✎`)**, or **Return/Delete (`🗑`)**.
4. **Excel Export**: In Google Sheets, go to **File → Download → Microsoft Excel (.xlsx)** anytime.
