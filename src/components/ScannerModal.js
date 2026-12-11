import React, { useMemo, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';

const ALL_BARCODE_TYPES = ['qr', 'code128', 'code39', 'ean13', 'itf14', 'codabar', 'datamatrix'];
const ONE_D_ONLY_TYPES = ['code128', 'code39', 'itf14', 'codabar', 'ean13'];

/**
 * Checks whether a scanned barcode's center falls inside the central green aiming box.
 * Prevents reading neighboring boxes that are outside the green viewfinder.
 */
function isInsideAimBox(result, viewW, viewH) {
  if (!viewW || !viewH || !result) return true;

  let cx = null;
  let cy = null;

  if (result.bounds && result.bounds.origin) {
    const { x, y } = result.bounds.origin;
    const w = (result.bounds.size && result.bounds.size.width) || 0;
    const h = (result.bounds.size && result.bounds.size.height) || 0;
    cx = x + w / 2;
    cy = y + h / 2;
  } else if (Array.isArray(result.cornerPoints) && result.cornerPoints.length > 0) {
    const sum = result.cornerPoints.reduce(
      (acc, pt) => ({ x: acc.x + (pt.x || 0), y: acc.y + (pt.y || 0) }),
      { x: 0, y: 0 }
    );
    cx = sum.x / result.cornerPoints.length;
    cy = sum.y / result.cornerPoints.length;
  }

  if (cx === null || cy === null) return true;

  // Handle both normalized (0..1) and pixel coordinates safely
  const isNormalized = cx <= 1.2 && cy <= 1.2 && viewW > 50 && viewH > 50;
  const rx = isNormalized ? cx : cx / viewW;
  const ry = isNormalized ? cy : cy / viewH;

  // Ignore codes clearly outside the central aiming rectangle
  return rx >= 0.06 && rx <= 0.94 && ry >= 0.24 && ry <= 0.72;
}

export default function ScannerModal({
  visible,
  mode, // 'issue' | 'install'
  buyerNo,
  cdsnNo,
  queuedCount,
  multiMode,
  onToggleMultiMode,
  onCodeScanned, // returns true ONLY when a new valid code was accepted
  onSaveBuyerOnly,
  onResetCurrent,
  onPickPhoto,
  onClose,
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [flashPulse, setFlashPulse] = useState(false);
  const [viewSize, setViewSize] = useState({ width: 0, height: 0 });

  // In Issue mode: once Buyer No is captured, disable QR so the camera locks onto the 1D CDSN barcode.
  // In Install mode: default prefers Buyer No (QR + 1D) and ignores CDSN unless user taps "Allow CDSN".
  const activeBarcodeTypes = useMemo(() => {
    if (mode === 'issue' && buyerNo && !cdsnNo) {
      return ONE_D_ONLY_TYPES;
    }
    return ALL_BARCODE_TYPES;
  }, [mode, buyerNo, cdsnNo]);

  const handleBarcode = (result) => {
    if (!result || !result.data) return;

    // Ignore barcodes outside the green aiming box
    if (!isInsideAimBox(result, viewSize.width, viewSize.height)) {
      return;
    }

    const accepted = onCodeScanned(result.data);
    // Pulse ONLY once when a brand-new valid code is accepted (zero constant blinking!)
    if (accepted) {
      setFlashPulse(true);
      setTimeout(() => setFlashPulse(false), 240);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View
        style={styles.root}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setViewSize({ width, height });
        }}
      >
        {!permission ? (
          <View style={styles.centerBox}>
            <Text style={styles.permText}>Checking camera permission...</Text>
          </View>
        ) : !permission.granted ? (
          <View style={styles.centerBox}>
            <Ionicons name="camera-outline" size={48} color="#059669" />
            <Text style={styles.permTitle}>Camera Permission Needed</Text>
            <Text style={styles.permText}>
              Allow BoxPulse to use your camera to scan Buyer No &amp; CDSN barcodes.
            </Text>
            <TouchableOpacity style={styles.allowBtn} onPress={requestPermission}>
              <Text style={styles.allowBtnText}>Allow Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelLink} onPress={onClose}>
              <Text style={styles.cancelLinkText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: activeBarcodeTypes }}
              onBarcodeScanned={handleBarcode}
            />

            <SafeAreaView style={styles.overlay} edges={['top', 'bottom']}>
              {/* Top Controls */}
              <View style={styles.topBar}>
                <TouchableOpacity style={styles.roundBtn} onPress={onClose}>
                  <Ionicons name="close" size={24} color="#fff" />
                </TouchableOpacity>

                {mode === 'issue' ? (
                  <TouchableOpacity
                    style={[styles.modeToggle, multiMode && styles.modeToggleOn]}
                    onPress={onToggleMultiMode}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.modeToggleText}>
                      {multiMode ? `Multi-Box ON (${queuedCount})` : 'Auto Single / Carton'}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.modeToggle}>
                    <Text style={styles.modeToggleText}>Scan Buyer No to Install</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.roundBtn, torch && styles.roundBtnActive]}
                  onPress={() => setTorch((t) => !t)}
                >
                  <Ionicons name={torch ? 'flash' : 'flash-outline'} size={22} color="#fff" />
                </TouchableOpacity>
              </View>

              {/* Center Aiming Frame */}
              <View style={styles.aimWrap} pointerEvents="none">
                <View style={[styles.aimBox, flashPulse && styles.aimBoxFlash]} />
                <Text style={styles.aimHint}>
                  {mode === 'install'
                    ? 'Point at Buyer No barcode or QR code (NF...)'
                    : !buyerNo
                      ? 'Center Buyer No barcode or 10-box Carton QR inside box'
                      : 'Buyer locked! Now center the 11-digit CDSN barcode'}
                </Text>
              </View>

              {/* Clean White Bottom Sheet */}
              <View style={styles.bottomSheet}>
                {mode === 'issue' && (
                  <View style={styles.capturedRow}>
                    <View style={[styles.capChip, !!buyerNo && styles.capChipDone]}>
                      <Text style={[styles.capLabel, !!buyerNo && styles.capLabelDone]}>
                        {buyerNo ? '✓ BUYER NO (LOCKED)' : '1. BUYER NO'}
                      </Text>
                      <Text style={styles.capVal} numberOfLines={1}>
                        {buyerNo || 'Waiting...'}
                      </Text>
                    </View>
                    <View style={[styles.capChip, !!cdsnNo && styles.capChipDone]}>
                      <Text style={[styles.capLabel, !!cdsnNo && styles.capLabelDone]}>
                        {cdsnNo ? '✓ CDSN NO' : '2. CDSN NO (11 DIGITS)'}
                      </Text>
                      <Text style={styles.capVal} numberOfLines={1}>
                        {cdsnNo || (buyerNo ? 'Scanning 1D...' : 'Waiting...')}
                      </Text>
                    </View>
                  </View>
                )}

                <View style={styles.bottomActions}>
                  <TouchableOpacity
                    style={styles.galleryBtn}
                    onPress={() => {
                      onClose();
                      onPickPhoto();
                    }}
                  >
                    <Ionicons name="images-outline" size={18} color="#334155" />
                    <Text style={styles.galleryBtnText}>Gallery</Text>
                  </TouchableOpacity>

                  {mode === 'issue' && !!buyerNo && !cdsnNo && (
                    <>
                      <TouchableOpacity style={styles.resetBtn} onPress={onResetCurrent}>
                        <Text style={styles.resetBtnText}>Reset</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.skipCdsnBtn} onPress={onSaveBuyerOnly}>
                        <Text style={styles.skipCdsnText}>Save Without CDSN</Text>
                      </TouchableOpacity>
                    </>
                  )}

                  {mode === 'issue' && multiMode && queuedCount > 0 && !buyerNo && (
                    <TouchableOpacity style={styles.doneBtn} onPress={onClose}>
                      <Text style={styles.doneBtnText}>Done ({queuedCount} boxes)</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </SafeAreaView>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  centerBox: {
    flex: 1,
    backgroundColor: '#f6f7f9',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 12,
  },
  permTitle: { color: '#0f172a', fontSize: 18, fontWeight: '800' },
  permText: { color: '#64748b', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  allowBtn: {
    marginTop: 8,
    backgroundColor: '#059669',
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 14,
  },
  allowBtnText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  cancelLink: { marginTop: 8, padding: 8 },
  cancelLinkText: { color: '#64748b', fontSize: 14, fontWeight: '600' },
  overlay: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundBtnActive: { backgroundColor: '#059669' },
  modeToggle: {
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  modeToggleOn: {
    backgroundColor: '#059669',
  },
  modeToggleText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  aimWrap: { alignItems: 'center', gap: 14 },
  aimBox: {
    width: '86%',
    height: 150,
    borderWidth: 2.5,
    borderColor: '#34d399',
    borderRadius: 18,
    backgroundColor: 'rgba(52, 211, 153, 0.03)',
  },
  aimBoxFlash: {
    borderWidth: 4,
    borderColor: '#10b981',
    backgroundColor: 'rgba(16, 185, 129, 0.25)',
  },
  aimHint: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    overflow: 'hidden',
    textAlign: 'center',
  },
  bottomSheet: {
    backgroundColor: '#ffffff',
    borderRadius: 22,
    padding: 14,
    gap: 12,
  },
  capturedRow: { flexDirection: 'row', gap: 8 },
  capChip: {
    flex: 1,
    backgroundColor: '#f6f7f9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  capChipDone: { backgroundColor: '#ecfdf5' },
  capLabel: { color: '#64748b', fontSize: 9, fontWeight: '800' },
  capLabelDone: { color: '#059669' },
  capVal: { color: '#0f172a', fontSize: 13, fontWeight: '800', marginTop: 2 },
  bottomActions: { flexDirection: 'row', gap: 8 },
  galleryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#f6f7f9',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
  },
  galleryBtnText: { color: '#334155', fontSize: 13, fontWeight: '700' },
  resetBtn: {
    backgroundColor: '#fef2f2',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    justifyContent: 'center',
  },
  resetBtnText: { color: '#dc2626', fontSize: 12, fontWeight: '800' },
  skipCdsnBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipCdsnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  doneBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
});
