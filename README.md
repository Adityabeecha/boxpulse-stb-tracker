# BoxPulse — Set-Top Box Inventory & Field Tracker

A lightweight React Native (Expo) Android application backed by **Google Sheets** and **Google Apps Script** for DTH set-top box distributors to track stock handed out to field technicians and retailers.

---

## Problem Statement & Real-World Scenario

DTH set-top box distributors issue stock daily to field technicians and local retailers in two ways:
- **Individual boxes** (1–4 boxes handed over one by one), where each box carries a **Buyer No** (`NF...` barcode & `GB:` QR) and an 11-digit **CDSN No** barcode.
- **10-box master cartons**, where a single white label lists 10 paired `Buyer No` and `CDSN No` barcodes along with a bottom master QR code.

Tracking these handovers in paper registers or manual spreadsheets causes three recurring problems:
1. **Manual typing errors** across 11–13 digit Buyer & CDSN numbers.
2. **Unclear stock accountability** — losing track of which technician holds which un-installed boxes, or when boxes are transferred between technicians or returned unused.
3. **Zero-signal field conditions** — distributors and technicians often work in shops, basements, or rural areas with unstable internet.

## Objective

Provide a **fast, free, standalone Android app** that:
- Eliminates manual entry using **full-screen barcode/QR scanning** and **on-device ML Kit OCR** (reads all 10 `Buyer No` + `CDSN No` pairs from a single carton photo with Y-coordinate row alignment).
- Uses **Google Sheets** as a live, zero-cost backend (exportable to Excel `.xlsx` anytime) with an auto-formatted **Dashboard** tab.
- Keeps the workflow effortless (2–3 taps) and works **offline** via a local sync queue.

---

## Key Features

- **Home Ledger Dashboard**: Live counts of Active Stock, Installed Total, and Team Members, plus a per-person breakdown of boxes currently held.
- **Give Boxes (Single & 10-Box Carton)**:
  - **Live Full-Screen Scanner**: Auto-locks `Buyer No`, switches to 1D-only mode to capture `CDSN No`, filters out neighboring boxes outside the aiming frame, and auto-closes once captured (with an optional `Multi-Box` toggle).
  - **1-Photo Carton Reader (Free On-Device OCR + QR)**: Combines QR decoding with `@react-native-ml-kit/text-recognition` Y-coordinate row matching so all 10 `Buyer No` + `CDSN No` pairs are extracted without row-shifting.
  - **Pre-Submit Edit**: Tap any scanned box before confirming to edit its Buyer No or CDSN No.
- **Active Stock Management**:
  - **Buyer-No-First Install Scan**: Scan `Buyer No` (or `GB:` QR) to move a box into `Installed History` and remove it from `Active Stock`.
  - **Transfer**: Reassign an active box from one technician/retailer to another with an automatic audit note.
  - **Return / Delete Unused Box**: Remove an unused returned box from `Active Stock` without inflating `Installed History`.
  - **Edit Anytime**: Update Buyer No, CDSN No, assigned person, or notes on any active box.
- **People Management**: Add, edit (auto-syncs active stock names), or remove Technicians and Retailers directly in the app.
- **Offline Queue**: Queues actions when offline and syncs automatically once connectivity returns.

---

## Setup Guide

### 1. Set Up Google Sheets Backend
1. Create a new Google Sheet and open **Extensions → Apps Script**.
2. Paste the contents of [`apps-script/Code.gs`](apps-script/Code.gs) into `Code.gs` and **Save**.
3. Select **`setupSheets`** from the toolbar dropdown and click **Run** (accept permissions). This creates and styles the `Dashboard`, `Active Stock`, `People`, and `Installed History` tabs.
4. Click **Deploy → New deployment → Web app**:
   - **Execute as**: `Me`
   - **Who has access**: **`Anyone`**
5. Copy the generated Web App URL (`https://script.google.com/macros/s/.../exec`).

### 2. Configure Local Environment
```bash
npm install
cp .env.example .env
```
Open `.env` and paste your deployed Google Apps Script URL into `EXPO_PUBLIC_SCRIPT_URL` (`.env` is gitignored and never committed). You can also paste or change the URL anytime inside the app's **Settings** modal.

### 3. Run or Build Standalone Android APK
- **Build standalone Android `.apk` (recommended — includes on-device ML Kit OCR)**:
  ```bash
  npx eas-cli@latest login
  npx eas-cli@latest build -p android --profile preview
  ```
- **Local development server**:
  ```bash
  npx expo start
  ```

---

## Daily Workflow

1. **Add Team**: Open **People → + Add** to add your Technicians and Retailers (or paste them directly into the `People` tab in Google Sheets).
2. **Give Boxes**: Open **Give** (or tap the center **Scan** button), pick the Technician/Retailer, scan a box (or snap/upload a 10-box carton photo), review/edit if needed, and tap **Confirm & Give**.
3. **Clear / Transfer / Return**: Open **Active**, scan a box's `Buyer No` (or search), and tap **Installed** (moves to `Installed History`), **Transfer** (reassigns to another person), **Edit (`✎`)**, or **Return/Delete (`🗑`)**.
4. **Export to Excel**: In Google Sheets, click **File → Download → Microsoft Excel (.xlsx)**.
