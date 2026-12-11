import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { scanFromURLAsync } from 'expo-camera';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEFAULT_SCRIPT_URL, STORAGE_KEYS } from './src/config';
import {
  extractBoxesFromMlKitResult,
  extractBoxesFromPhotoResults,
  mergeOcrAndBarcodeBoxes,
  normalizeCode,
  parseScannedCode,
} from './src/utils/barcodeParser';
import { computeDashboardStats } from './src/utils/stockStats';
import { createOfflineQueue, isNetworkError } from './src/utils/offlineQueue';
import {
  addPerson,
  deleteActiveBox,
  editActiveBox,
  editPerson,
  fetchInitData,
  issueBatch,
  markBoxInstalled,
  pingApi,
  removePerson,
  transferBox,
} from './src/api/sheetsApi';
import ScannerModal from './src/components/ScannerModal';
import DashboardTab from './src/components/DashboardTab';

const PHOTO_BARCODE_TYPES = [
  'qr',
  'code128',
  'code39',
  'ean13',
  'ean8',
  'itf14',
  'codabar',
  'upc_a',
  'upc_e',
  'datamatrix',
];

const offlineQueue = createOfflineQueue(AsyncStorage);

export default function App() {
  return (
    <SafeAreaProvider>
      <BoxPulseApp />
    </SafeAreaProvider>
  );
}

function BoxPulseApp() {
  const [tab, setTab] = useState('dashboard'); // 'dashboard' | 'issue' | 'stock' | 'people'

  // Connection & settings
  const [scriptUrl, setScriptUrl] = useState(DEFAULT_SCRIPT_URL);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [statusText, setStatusText] = useState('Connecting...');
  const [isOffline, setIsOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Data
  const [people, setPeople] = useState([]);
  const [activeStock, setActiveStock] = useState([]);
  const [installedCount, setInstalledCount] = useState(0);

  // Offline Queue
  const [pendingOffline, setPendingOffline] = useState([]);
  const [flushingOffline, setFlushingOffline] = useState(false);
  const [outboxOpen, setOutboxOpen] = useState(false);

  // Give Boxes flow
  const [selectedPerson, setSelectedPerson] = useState(null);
  const [buyerNo, setBuyerNo] = useState('');
  const [cdsnNo, setCdsnNo] = useState('');
  const [notes, setNotes] = useState('');
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [batchQueue, setBatchQueue] = useState([]);
  const [editingBox, setEditingBox] = useState(null); // { index, buyerNo, cdsnNo }
  const [scanningPhoto, setScanningPhoto] = useState(false);
  const [submittingIssue, setSubmittingIssue] = useState(false);

  // Full-screen Scanner Modal
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scannerMode, setScannerMode] = useState('issue'); // 'issue' | 'install'
  const [multiScanMode, setMultiScanMode] = useState(false);
  const lastScanRef = useRef({ text: '', time: 0 });

  // Active Stock
  const [stockSearch, setStockSearch] = useState('');
  const [installModalItem, setInstallModalItem] = useState(null);
  const [installNote, setInstallNote] = useState('');
  const [submittingInstall, setSubmittingInstall] = useState(false);

  const [transferModalItem, setTransferModalItem] = useState(null);
  const [transferTarget, setTransferTarget] = useState(null);
  const [transferNote, setTransferNote] = useState('');
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  // Edit Active Box modal
  const [editStockModal, setEditStockModal] = useState(null); // { originalQuery, buyerNo, cdsnNo, assignedTo, role, notes }
  const [savingStockEdit, setSavingStockEdit] = useState(false);

  // Person Picker
  const [pickerMode, setPickerMode] = useState(null); // 'issue' | 'transfer' | 'editStock' | null
  const [pickerSearch, setPickerSearch] = useState('');

  // Add / Edit Person Modal
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [editingPersonOriginal, setEditingPersonOriginal] = useState(null); // string | null
  const [newPersonName, setNewPersonName] = useState('');
  const [newPersonRole, setNewPersonRole] = useState('Technician');
  const [newPersonPhone, setNewPersonPhone] = useState('');
  const [savingPerson, setSavingPerson] = useState(false);

  // Settings Modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_SCRIPT_URL);
  const [testingUrl, setTestingUrl] = useState(false);

  // Toast
  const [bannerMsg, setBannerMsg] = useState(null);
  const bannerTimerRef = useRef(null);

  const showToast = useCallback((text, type = 'info') => {
    setBannerMsg({ text, type });
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setBannerMsg(null), 3000);
  }, []);

  const triggerHaptic = useCallback(
    (style = 'success') => {
      if (!hapticsEnabled) return;
      if (style === 'error') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    },
    [hapticsEnabled]
  );

  const saveCache = useCallback(async (p, stock, inst) => {
    try {
      await AsyncStorage.setItem(
        STORAGE_KEYS.CACHED_STATE,
        JSON.stringify({ people: p, activeStock: stock, installedCount: inst })
      );
    } catch {}
  }, []);

  const syncData = useCallback(
    async (urlOverride, showFeedback = false) => {
      const targetUrl = (urlOverride ?? scriptUrl).trim();
      if (!targetUrl) return;

      setSyncing(true);
      setStatusText('Syncing...');

      try {
        const currentQueue = await offlineQueue.load();
        if (currentQueue.length > 0) {
          setFlushingOffline(true);
          const flushRes = await offlineQueue.flush(targetUrl);
          setPendingOffline(flushRes.remaining);
          setFlushingOffline(false);
          if (flushRes.synced > 0) showToast(`Synced ${flushRes.synced} offline action(s)`, 'success');
        }

        const data = await fetchInitData(targetUrl);
        setPeople(data.people);
        setActiveStock(data.activeStock);
        setInstalledCount(data.installedCount);
        setIsOffline(false);
        setStatusText('Synced with Sheets');
        await saveCache(data.people, data.activeStock, data.installedCount);

        const lastSavedName = await AsyncStorage.getItem(STORAGE_KEYS.LAST_PERSON);
        if (lastSavedName) {
          const found = data.people.find((p) => p.name === lastSavedName);
          if (found) setSelectedPerson(found);
        }

        if (showFeedback) showToast('Synced with Google Sheets', 'success');
      } catch (err) {
        if (isNetworkError(err)) {
          setIsOffline(true);
          setStatusText('Offline mode');
          if (showFeedback) showToast('Offline — changes will queue automatically', 'info');
        } else {
          setStatusText('Sync error');
          if (showFeedback) showToast(err.message, 'error');
        }
      } finally {
        setFlushingOffline(false);
        setSyncing(false);
      }
    },
    [scriptUrl, saveCache, showToast]
  );

  useEffect(() => {
    (async () => {
      const savedUrl = (await AsyncStorage.getItem(STORAGE_KEYS.SCRIPT_URL)) || DEFAULT_SCRIPT_URL;
      const savedHaptics = await AsyncStorage.getItem(STORAGE_KEYS.HAPTICS_ENABLED);
      const savedQueue = await offlineQueue.load();
      setScriptUrl(savedUrl);
      setDraftUrl(savedUrl);
      setPendingOffline(savedQueue);
      if (savedHaptics !== null) setHapticsEnabled(savedHaptics === 'true');

      try {
        const cachedRaw = await AsyncStorage.getItem(STORAGE_KEYS.CACHED_STATE);
        if (cachedRaw) {
          const c = JSON.parse(cachedRaw);
          if (c.people) setPeople(c.people);
          if (c.activeStock) setActiveStock(c.activeStock);
          if (typeof c.installedCount === 'number') setInstalledCount(c.installedCount);
        }
      } catch {}

      await syncData(savedUrl, false);
    })();
  }, []);

  /* ===========================
   * Batch & Scanning Logic
   * =========================== */

  const addBoxesToQueue = useCallback((newBoxes) => {
    let addedCount = 0;
    let dupCount = 0;

    setBatchQueue((prev) => {
      const next = [...prev];
      for (const box of newBoxes) {
        const bNorm = normalizeCode(box.buyerNo);
        const cNorm = normalizeCode(box.cdsnNo);
        if (!bNorm && !cNorm) continue;

        const exists = next.some(
          (q) =>
            (bNorm && normalizeCode(q.buyerNo) === bNorm) ||
            (cNorm && normalizeCode(q.cdsnNo) === cNorm)
        );
        if (exists) {
          dupCount++;
          continue;
        }
        next.push({ buyerNo: bNorm, cdsnNo: cNorm });
        addedCount++;
      }
      return next;
    });

    return { addedCount, dupCount };
  }, []);

  const handleAddCurrentToBatch = useCallback(() => {
    const cleanBuyer = normalizeCode(buyerNo);
    const cleanCdsn = normalizeCode(cdsnNo);
    if (!cleanBuyer && !cleanCdsn) return;

    const { addedCount, dupCount } = addBoxesToQueue([{ buyerNo: cleanBuyer, cdsnNo: cleanCdsn }]);
    if (dupCount > 0 && addedCount === 0) {
      triggerHaptic('error');
      showToast('Already in list', 'info');
      return;
    }

    triggerHaptic('success');
    setBuyerNo('');
    setCdsnNo('');
    lastScanRef.current = { text: '', time: 0 };
  }, [buyerNo, cdsnNo, addBoxesToQueue, triggerHaptic, showToast]);

  const handleScanFromPhoto = async (source, mode) => {
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return showToast('Camera permission needed', 'error');
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) return showToast('Gallery permission needed', 'error');
      }

      const pickerResult =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ quality: 1, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 1,
              allowsEditing: false,
            });

      if (pickerResult.canceled || !pickerResult.assets || !pickerResult.assets[0]) return;

      setScanningPhoto(true);
      const imageUri = pickerResult.assets[0].uri;

      // Run BOTH barcode/QR scan AND ML Kit Y-coordinate OCR in parallel!
      const [barcodeResults, mlKitResult] = await Promise.all([
        scanFromURLAsync(imageUri, PHOTO_BARCODE_TYPES).catch(() => []),
        TextRecognition.recognize(imageUri).catch(() => null),
      ]);

      const barcodeBoxes = extractBoxesFromPhotoResults(barcodeResults || []);
      const ocrBoxes = extractBoxesFromMlKitResult(mlKitResult);
      const boxes = mergeOcrAndBarcodeBoxes(ocrBoxes, barcodeBoxes);

      if (boxes.length === 0) {
        triggerHaptic('error');
        showToast('No Buyer No or CDSN found in photo', 'error');
        return;
      }

      triggerHaptic('success');

      if (mode === 'install') {
        const match = boxes
          .map((b) =>
            activeStock.find(
              (item) =>
                (b.buyerNo && normalizeCode(item.buyerNo) === normalizeCode(b.buyerNo)) ||
                (b.cdsnNo && normalizeCode(item.cdsnNo) === normalizeCode(b.cdsnNo))
            )
          )
          .find(Boolean);

        if (match) {
          setStockSearch(match.buyerNo || match.cdsnNo);
          setInstallNote('');
          setInstallModalItem(match);
        } else {
          showToast('Box from photo not found in Active Stock', 'error');
        }
        return;
      }

      const { addedCount } = addBoxesToQueue(boxes);
      const withCdsn = boxes.filter((b) => Boolean(b.cdsnNo)).length;
      showToast(
        `Read ${addedCount} box${addedCount > 1 ? 'es' : ''}` +
          (withCdsn > 0 ? ` (${withCdsn} with CDSN)` : '') +
          ' from photo!',
        'success'
      );
    } catch (err) {
      triggerHaptic('error');
      showToast('Photo scan error: ' + (err.message || String(err)), 'error');
    } finally {
      setScanningPhoto(false);
    }
  };

  const handleCodeScanned = useCallback(
    (rawData) => {
      const now = Date.now();
      const rawTrim = String(rawData || '').trim();
      if (!rawTrim) return false;

      if (lastScanRef.current.text === rawTrim && now - lastScanRef.current.time < 1000) {
        return false;
      }

      const parsed = parseScannedCode(rawTrim);
      if (parsed.type === 'ignore') return false;

      // 1. Mark Installed mode — ALWAYS prioritize Buyer No (NF... / GB:NF... QR), ignore CDSN noise!
      if (scannerMode === 'install') {
        if (parsed.type === 'cdsn') {
          return false; // Wait for Buyer No barcode or GB:NF... QR instead of CDSN
        }
        const lookupCode =
          parsed.type === 'batch' ? parsed.boxes[0] && parsed.boxes[0].buyerNo : parsed.value;
        if (!lookupCode) return false;

        lastScanRef.current = { text: rawTrim, time: now };
        triggerHaptic('success');
        setScannerVisible(false);
        setStockSearch(lookupCode);
        const norm = normalizeCode(lookupCode);
        const match = activeStock.find(
          (item) => normalizeCode(item.buyerNo) === norm || normalizeCode(item.cdsnNo) === norm
        );
        if (match) {
          setInstallNote('');
          setInstallModalItem(match);
        } else {
          triggerHaptic('error');
          showToast(`"${lookupCode}" not in Active Stock`, 'error');
        }
        return true;
      }

      // 2. Master Carton QR (10 individual boxes in 1 QR!) -> auto-add all 10 & auto-close!
      if (parsed.type === 'batch' && parsed.boxes.length > 0) {
        lastScanRef.current = { text: rawTrim, time: now };
        addBoxesToQueue(parsed.boxes);
        setBuyerNo('');
        setCdsnNo('');
        triggerHaptic('success');
        setScannerVisible(false);
        showToast(`Carton scanned: ${parsed.boxes.length} individual boxes added!`, 'success');
        return true;
      }

      // 3. Single Box Buyer No -> lock it (do NOT fluctuate/overwrite once locked!)
      if (parsed.type === 'buyer') {
        if (buyerNo) return false; // already locked for current box
        lastScanRef.current = { text: rawTrim, time: now };
        setBuyerNo(parsed.value);
        triggerHaptic('success');
        return true;
      }

      // 4. Single Box 11-digit CDSN No -> pair with Buyer No, auto-add, & auto-close (or reset in Multi mode)!
      if (parsed.type === 'cdsn') {
        if (!buyerNo) {
          // Wait until Buyer No is scanned first so pairing is 100% accurate
          return false;
        }
        lastScanRef.current = { text: rawTrim, time: now };
        addBoxesToQueue([{ buyerNo, cdsnNo: parsed.value }]);
        setBuyerNo('');
        setCdsnNo('');
        triggerHaptic('success');

        if (multiScanMode) {
          showToast(`Added ${buyerNo}! Scan next box.`, 'success');
        } else {
          setScannerVisible(false);
          showToast(`Box scanned: ${buyerNo} • ${parsed.value}`, 'success');
        }
        return true;
      }

      return false;
    },
    [scannerMode, activeStock, buyerNo, multiScanMode, addBoxesToQueue, triggerHaptic, showToast]
  );

  const handleSaveBuyerOnly = useCallback(() => {
    if (!buyerNo) return;
    addBoxesToQueue([{ buyerNo, cdsnNo: '' }]);
    setBuyerNo('');
    setCdsnNo('');
    triggerHaptic('success');
    if (!multiScanMode) {
      setScannerVisible(false);
    }
    showToast(`Added ${buyerNo} (without CDSN)`, 'info');
  }, [buyerNo, multiScanMode, addBoxesToQueue, triggerHaptic, showToast]);

  const openScanner = (mode) => {
    setScannerMode(mode);
    setScannerVisible(true);
  };

  /* ===========================
   * Actions (Online + Offline Queue)
   * =========================== */

  const handlePersonPicked = async (person) => {
    if (pickerMode === 'transfer') {
      setTransferTarget(person);
    } else if (pickerMode === 'editStock') {
      setEditStockModal((prev) =>
        prev ? { ...prev, assignedTo: person.name, role: person.role } : prev
      );
    } else {
      setSelectedPerson(person);
      await AsyncStorage.setItem(STORAGE_KEYS.LAST_PERSON, person.name);
    }
    setPickerMode(null);
    setPickerSearch('');
  };

  const allBoxesToIssue = useMemo(() => {
    const list = [...batchQueue];
    const b = normalizeCode(buyerNo);
    const c = normalizeCode(cdsnNo);
    if (b || c) {
      const exists = list.some(
        (q) => (b && normalizeCode(q.buyerNo) === b) || (c && normalizeCode(q.cdsnNo) === c)
      );
      if (!exists) list.push({ buyerNo: b, cdsnNo: c });
    }
    return list;
  }, [batchQueue, buyerNo, cdsnNo]);

  const handleIssueSubmit = async () => {
    if (!selectedPerson) return showToast('Select who is taking the box first', 'error');
    if (allBoxesToIssue.length === 0) return showToast('Scan at least 1 box first', 'error');

    const payload = {
      items: allBoxesToIssue,
      assignedTo: selectedPerson.name,
      role: selectedPerson.role,
      notes: notes.trim(),
    };

    setSubmittingIssue(true);
    try {
      const res = await issueBatch(scriptUrl, payload);
      if (res.activeStock) {
        setActiveStock(res.activeStock);
        saveCache(people, res.activeStock, installedCount);
      }
      setIsOffline(false);
      setStatusText('Synced with Sheets');
      triggerHaptic('success');
      showToast(res.message || `Given ${allBoxesToIssue.length} box(es)`, 'success');

      setBatchQueue([]);
      setBuyerNo('');
      setCdsnNo('');
      setNotes('');
      setShowManualEntry(false);
    } catch (err) {
      if (isNetworkError(err)) {
        const updatedQueue = await offlineQueue.enqueue(
          'issueBatch',
          payload,
          `Give ${allBoxesToIssue.length} box(es) to ${selectedPerson.name}`
        );
        setPendingOffline(updatedQueue);
        setIsOffline(true);
        setStatusText('Offline mode');

        const nowStr = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const optimistic = allBoxesToIssue.map((it) => ({
          timestamp: nowStr,
          buyerNo: it.buyerNo,
          cdsnNo: it.cdsnNo || `QR-${it.buyerNo}`,
          assignedTo: selectedPerson.name,
          role: selectedPerson.role,
          notes: 'Pending Sync',
        }));
        const nextStock = [...optimistic, ...activeStock];
        setActiveStock(nextStock);
        saveCache(people, nextStock, installedCount);

        setBatchQueue([]);
        setBuyerNo('');
        setCdsnNo('');
        setNotes('');
        triggerHaptic('success');
        showToast(`Saved offline (${allBoxesToIssue.length} box)`, 'info');
      } else {
        triggerHaptic('error');
        showToast(err.message, 'error');
      }
    } finally {
      setSubmittingIssue(false);
    }
  };

  const handleConfirmInstall = async () => {
    if (!installModalItem) return;
    const payload = {
      query: installModalItem.buyerNo || installModalItem.cdsnNo,
      installedNote: installNote.trim(),
    };

    setSubmittingInstall(true);
    try {
      const res = await markBoxInstalled(scriptUrl, payload);
      setActiveStock(res.activeStock || []);
      const nextInst =
        typeof res.installedCount === 'number' ? res.installedCount : installedCount + 1;
      setInstalledCount(nextInst);
      saveCache(people, res.activeStock || [], nextInst);
      setInstallModalItem(null);
      setInstallNote('');
      setStockSearch('');
      triggerHaptic('success');
      showToast('Marked installed', 'success');
    } catch (err) {
      if (isNetworkError(err)) {
        const updatedQueue = await offlineQueue.enqueue(
          'install',
          payload,
          `Install ${payload.query}`
        );
        setPendingOffline(updatedQueue);
        const nextStock = activeStock.filter((x) => x.buyerNo !== installModalItem.buyerNo);
        setActiveStock(nextStock);
        setInstalledCount((c) => c + 1);
        saveCache(people, nextStock, installedCount + 1);
        setInstallModalItem(null);
        setInstallNote('');
        showToast('Saved offline — will sync when online', 'info');
      } else {
        triggerHaptic('error');
        showToast(err.message, 'error');
      }
    } finally {
      setSubmittingInstall(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!transferModalItem || !transferTarget) return showToast('Select a person', 'error');

    const payload = {
      query: transferModalItem.buyerNo || transferModalItem.cdsnNo,
      newAssignedTo: transferTarget.name,
      newRole: transferTarget.role,
      transferNote: transferNote.trim(),
    };

    setSubmittingTransfer(true);
    try {
      const res = await transferBox(scriptUrl, payload);
      setActiveStock(res.activeStock || []);
      saveCache(people, res.activeStock || [], installedCount);
      setTransferModalItem(null);
      setTransferTarget(null);
      setTransferNote('');
      triggerHaptic('success');
      showToast(`Transferred to ${transferTarget.name}`, 'success');
    } catch (err) {
      if (isNetworkError(err)) {
        const updatedQueue = await offlineQueue.enqueue(
          'transfer',
          payload,
          `Transfer ${payload.query} -> ${transferTarget.name}`
        );
        setPendingOffline(updatedQueue);
        const nextStock = activeStock.map((x) =>
          x.buyerNo === transferModalItem.buyerNo
            ? { ...x, assignedTo: transferTarget.name, role: transferTarget.role }
            : x
        );
        setActiveStock(nextStock);
        saveCache(people, nextStock, installedCount);
        setTransferModalItem(null);
        setTransferTarget(null);
        setTransferNote('');
        showToast('Transfer queued offline', 'info');
      } else {
        triggerHaptic('error');
        showToast(err.message, 'error');
      }
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleSaveStockEdit = async () => {
    if (!editStockModal) return;
    const cleanB = normalizeCode(editStockModal.buyerNo);
    const cleanC = normalizeCode(editStockModal.cdsnNo);
    if (!cleanB && !cleanC) return showToast('Enter Buyer No or CDSN No', 'error');

    const payload = {
      originalQuery: editStockModal.originalQuery,
      buyerNo: cleanB,
      cdsnNo: cleanC,
      assignedTo: editStockModal.assignedTo,
      role: editStockModal.role,
      notes: (editStockModal.notes || '').trim(),
    };

    setSavingStockEdit(true);
    try {
      const res = await editActiveBox(scriptUrl, payload);
      setActiveStock(res.activeStock || []);
      saveCache(people, res.activeStock || [], installedCount);
      setEditStockModal(null);
      triggerHaptic('success');
      showToast('Box details updated', 'success');
    } catch (err) {
      if (isNetworkError(err)) {
        const updatedQueue = await offlineQueue.enqueue(
          'editStock',
          payload,
          `Edit ${cleanB || cleanC}`
        );
        setPendingOffline(updatedQueue);
        const nextStock = activeStock.map((x) =>
          (x.buyerNo || x.cdsnNo) === editStockModal.originalQuery
            ? {
                ...x,
                buyerNo: cleanB,
                cdsnNo: cleanC || (cleanB ? `QR-${cleanB}` : ''),
                assignedTo: payload.assignedTo,
                role: payload.role,
                notes: payload.notes,
              }
            : x
        );
        setActiveStock(nextStock);
        saveCache(people, nextStock, installedCount);
        setEditStockModal(null);
        showToast('Edit saved offline — will sync later', 'info');
      } else {
        triggerHaptic('error');
        showToast(err.message, 'error');
      }
    } finally {
      setSavingStockEdit(false);
    }
  };

  const handleDeleteActiveBox = (item) => {
    const query = item.buyerNo || item.cdsnNo;
    Alert.alert(
      'Return / Delete Box?',
      `Remove ${query} from ${item.assignedTo}?\n\nIt will be deleted from Active Stock (NOT added to Installed History) so you can reuse this box.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Return & Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await deleteActiveBox(scriptUrl, { query });
              setActiveStock(res.activeStock || []);
              saveCache(people, res.activeStock || [], installedCount);
              triggerHaptic('success');
              showToast('Box returned & removed from Active Stock', 'success');
            } catch (err) {
              if (isNetworkError(err)) {
                const updatedQueue = await offlineQueue.enqueue(
                  'deleteStock',
                  { query },
                  `Return/Delete ${query}`
                );
                setPendingOffline(updatedQueue);
                const nextStock = activeStock.filter((x) => (x.buyerNo || x.cdsnNo) !== query);
                setActiveStock(nextStock);
                saveCache(people, nextStock, installedCount);
                showToast('Return queued offline', 'info');
              } else {
                triggerHaptic('error');
                showToast(err.message, 'error');
              }
            }
          },
        },
      ]
    );
  };

  const handleAddOrEditPerson = async () => {
    const name = newPersonName.trim();
    if (!name) return showToast('Enter a name', 'error');

    setSavingPerson(true);
    try {
      if (editingPersonOriginal) {
        const payload = {
          originalName: editingPersonOriginal,
          name,
          role: newPersonRole,
          phone: newPersonPhone.trim(),
        };
        const res = await editPerson(scriptUrl, payload);
        setPeople(res.people || []);
        if (res.activeStock) setActiveStock(res.activeStock);
        saveCache(res.people || [], res.activeStock || activeStock, installedCount);
        if (selectedPerson && selectedPerson.name === editingPersonOriginal) {
          setSelectedPerson({ name, role: newPersonRole, phone: newPersonPhone.trim() });
          AsyncStorage.setItem(STORAGE_KEYS.LAST_PERSON, name).catch(() => {});
        }
        setEditingPersonOriginal(null);
        setAddPersonOpen(false);
        triggerHaptic('success');
        showToast(`Updated ${name}`, 'success');
      } else {
        const payload = { name, role: newPersonRole, phone: newPersonPhone.trim() };
        const res = await addPerson(scriptUrl, payload);
        setPeople(res.people || []);
        saveCache(res.people || [], activeStock, installedCount);
        setNewPersonName('');
        setNewPersonPhone('');
        setAddPersonOpen(false);
        triggerHaptic('success');
        showToast(`Added ${name}`, 'success');
      }
    } catch (err) {
      if (isNetworkError(err)) {
        if (editingPersonOriginal) {
          const payload = {
            originalName: editingPersonOriginal,
            name,
            role: newPersonRole,
            phone: newPersonPhone.trim(),
          };
          const updatedQueue = await offlineQueue.enqueue('editPerson', payload, `Edit ${name}`);
          setPendingOffline(updatedQueue);
          const nextPeople = people.map((p) =>
            p.name === editingPersonOriginal
              ? { name, role: newPersonRole, phone: newPersonPhone.trim() }
              : p
          );
          setPeople(nextPeople);
          saveCache(nextPeople, activeStock, installedCount);
          setEditingPersonOriginal(null);
          setAddPersonOpen(false);
          showToast('Person edit queued offline', 'info');
        } else {
          const payload = { name, role: newPersonRole, phone: newPersonPhone.trim() };
          const updatedQueue = await offlineQueue.enqueue('addPerson', payload, `Add ${name}`);
          setPendingOffline(updatedQueue);
          const nextPeople = [...people, payload];
          setPeople(nextPeople);
          saveCache(nextPeople, activeStock, installedCount);
          setNewPersonName('');
          setNewPersonPhone('');
          setAddPersonOpen(false);
          showToast('Added offline — will sync later', 'info');
        }
      } else {
        triggerHaptic('error');
        showToast(err.message, 'error');
      }
    } finally {
      setSavingPerson(false);
    }
  };

  const handleRemovePerson = (person) => {
    Alert.alert('Remove Person', `Remove "${person.name}" from People?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await removePerson(scriptUrl, { name: person.name });
            setPeople(res.people || []);
            saveCache(res.people || [], activeStock, installedCount);
            if (selectedPerson && selectedPerson.name === person.name) setSelectedPerson(null);
            showToast(`Removed ${person.name}`, 'info');
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      },
    ]);
  };

  const handleSaveSettings = async () => {
    const cleaned = draftUrl.trim();
    setScriptUrl(cleaned);
    await AsyncStorage.setItem(STORAGE_KEYS.SCRIPT_URL, cleaned);
    await AsyncStorage.setItem(STORAGE_KEYS.HAPTICS_ENABLED, String(hapticsEnabled));
    setSettingsOpen(false);
    await syncData(cleaned, true);
  };

  const handleTestUrl = async () => {
    setTestingUrl(true);
    try {
      await pingApi(draftUrl.trim());
      showToast('Connected to Google Sheets!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setTestingUrl(false);
    }
  };

  /* ===========================
   * Computed
   * =========================== */

  const dashboardStats = useMemo(
    () => computeDashboardStats(activeStock, people, installedCount),
    [activeStock, people, installedCount]
  );

  const filteredStock = useMemo(() => {
    const q = normalizeCode(stockSearch);
    if (!q) return activeStock;
    return activeStock.filter(
      (item) =>
        normalizeCode(item.buyerNo).includes(q) ||
        normalizeCode(item.cdsnNo).includes(q) ||
        normalizeCode(item.assignedTo).includes(q) ||
        normalizeCode(item.role).includes(q)
    );
  }, [activeStock, stockSearch]);

  const filteredPeople = useMemo(() => {
    const q = normalizeCode(pickerSearch);
    if (!q) return people;
    return people.filter(
      (p) => normalizeCode(p.name).includes(q) || normalizeCode(p.role).includes(q)
    );
  }, [people, pickerSearch]);

  /* ===========================
   * Render
   * =========================== */

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style="dark" />

      {/* Clean Light Header */}
      <View style={styles.header}>
        {tab === 'dashboard' ? (
          <View style={styles.headerLeft}>
            <View style={styles.logoBadge}>
              <Text style={styles.logoLetter}>B</Text>
            </View>
            <View>
              <Text style={styles.headerTitle}>BoxPulse</Text>
              <Text style={[styles.headerSub, isOffline && { color: '#d97706' }]}>
                ● {statusText}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={styles.pageTitle}>
            {tab === 'issue'
              ? 'Give Boxes'
              : tab === 'stock'
                ? 'Active Stock'
                : `People (${people.length})`}
          </Text>
        )}

        <View style={styles.headerRight}>
          {tab === 'people' ? (
            <TouchableOpacity
              style={styles.addHeaderPill}
              onPress={() => {
                setEditingPersonOriginal(null);
                setNewPersonName('');
                setNewPersonRole('Technician');
                setNewPersonPhone('');
                setAddPersonOpen(true);
              }}
            >
              <Text style={styles.addHeaderPillText}>+ Add</Text>
            </TouchableOpacity>
          ) : tab === 'stock' ? (
            <TouchableOpacity
              style={styles.photoHeaderBtn}
              onPress={() => handleScanFromPhoto('gallery', 'install')}
              disabled={scanningPhoto}
            >
              <Ionicons name="images-outline" size={16} color="#0284c7" />
              <Text style={styles.photoHeaderText}>
                {scanningPhoto ? '...' : 'Photo Install'}
              </Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={styles.iconCircle}
                onPress={() => syncData(scriptUrl, true)}
                disabled={syncing}
              >
                {syncing ? (
                  <ActivityIndicator size="small" color="#059669" />
                ) : (
                  <Ionicons name="sync" size={18} color="#334155" />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconCircle}
                onPress={() => {
                  setDraftUrl(scriptUrl);
                  setSettingsOpen(true);
                }}
              >
                <Ionicons name="settings-outline" size={18} color="#334155" />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Offline Queue Strip */}
      {pendingOffline.length > 0 && (
        <View style={styles.offlineBanner}>
          <TouchableOpacity style={styles.offlineLeft} onPress={() => setOutboxOpen(true)}>
            <Ionicons name="cloud-offline-outline" size={16} color="#92400e" />
            <Text style={styles.offlineText}>
              {pendingOffline.length} offline queued • Tap to view
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.offlineSyncBtn}
            onPress={() => syncData(scriptUrl, true)}
            disabled={flushingOffline || syncing}
          >
            <Text style={styles.offlineSyncBtnText}>{flushingOffline ? '...' : 'Sync'}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Toast */}
      {bannerMsg && (
        <View
          style={[
            styles.toast,
            bannerMsg.type === 'success' && styles.toastSuccess,
            bannerMsg.type === 'error' && styles.toastError,
            bannerMsg.type === 'info' && styles.toastInfo,
          ]}
        >
          <Text style={styles.toastText}>{bannerMsg.text}</Text>
        </View>
      )}

      {/* Main Content */}
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {tab === 'dashboard' && (
          <DashboardTab
            stats={dashboardStats}
            syncing={syncing}
            onRefresh={() => syncData(scriptUrl, false)}
            onQuickIssue={() => setTab('issue')}
            onQuickInstall={() => {
              setTab('stock');
              openScanner('install');
            }}
            onSelectPersonStock={(name) => {
              setStockSearch(name);
              setTab('stock');
            }}
          />
        )}

        {tab === 'issue' && (
          <ScrollView
            style={styles.flex1}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* 1. Giving To Selector */}
            <TouchableOpacity
              style={styles.selectCard}
              onPress={() => setPickerMode('issue')}
              activeOpacity={0.75}
            >
              <View style={styles.avatarTech}>
                <Text style={styles.avatarTechTxt}>
                  {selectedPerson ? selectedPerson.name.slice(0, 1).toUpperCase() : '?'}
                </Text>
              </View>
              <View style={styles.flex1}>
                <Text style={styles.selectHint}>Giving to</Text>
                <Text
                  style={[styles.selectVal, !selectedPerson && { color: '#94a3b8' }]}
                  numberOfLines={1}
                >
                  {selectedPerson
                    ? `${selectedPerson.name} • ${selectedPerson.role}`
                    : 'Tap to select Technician or Retailer'}
                </Text>
              </View>
              <Ionicons name="chevron-down" size={18} color="#94a3b8" />
            </TouchableOpacity>

            {/* 2. Primary Scan CTA */}
            <TouchableOpacity
              style={styles.bigCta}
              onPress={() => openScanner('issue')}
              activeOpacity={0.85}
            >
              <Ionicons name="scan" size={22} color="#ffffff" />
              <Text style={styles.bigCtaText}>Scan Box Barcode / QR</Text>
            </TouchableOpacity>

            {/* Photo Options */}
            <View style={styles.row2}>
              <TouchableOpacity
                style={[styles.softPill, scanningPhoto && styles.btnDisabled]}
                onPress={() => handleScanFromPhoto('camera', 'issue')}
                disabled={scanningPhoto}
              >
                <Ionicons name="camera-outline" size={17} color="#0284c7" />
                <Text style={styles.softPillText}>Multi-QR Photo</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.softPill, scanningPhoto && styles.btnDisabled]}
                onPress={() => handleScanFromPhoto('gallery', 'issue')}
                disabled={scanningPhoto}
              >
                <Ionicons name="images-outline" size={17} color="#0284c7" />
                <Text style={styles.softPillText}>Upload Photo</Text>
              </TouchableOpacity>
            </View>

            {scanningPhoto && (
              <View style={styles.scanningRow}>
                <ActivityIndicator size="small" color="#059669" />
                <Text style={styles.scanningText}>Reading barcodes from photo...</Text>
              </View>
            )}

            {/* 3. Scanned Queue Card */}
            {allBoxesToIssue.length > 0 && (
              <View style={styles.whiteCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.readyTitle}>
                    READY TO GIVE ({allBoxesToIssue.length})
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setBatchQueue([]);
                      setBuyerNo('');
                      setCdsnNo('');
                    }}
                  >
                    <Text style={styles.clearLink}>Clear</Text>
                  </TouchableOpacity>
                </View>

                {allBoxesToIssue.map((item, idx) => {
                  const missingCdsn = !item.cdsnNo;
                  return (
                    <TouchableOpacity
                      key={`${item.buyerNo}-${item.cdsnNo}-${idx}`}
                      style={[styles.queuedItem, missingCdsn && styles.queuedItemWarn]}
                      activeOpacity={0.75}
                      onPress={() =>
                        setEditingBox({
                          index: idx,
                          buyerNo: item.buyerNo || '',
                          cdsnNo: item.cdsnNo || '',
                        })
                      }
                    >
                      <View style={styles.flex1}>
                        <Text style={styles.qBuyer}>{item.buyerNo || 'Tap to enter Buyer No'}</Text>
                        <Text style={[styles.qCdsn, missingCdsn && styles.qCdsnWarn]}>
                          {item.cdsnNo ? `CDSN: ${item.cdsnNo}` : 'CDSN missing — Tap to edit'}
                        </Text>
                      </View>
                      <Ionicons
                        name="create-outline"
                        size={17}
                        color={missingCdsn ? '#d97706' : '#64748b'}
                        style={{ marginRight: 8 }}
                      />
                      <TouchableOpacity
                        style={styles.qRemove}
                        onPress={() => {
                          if (idx < batchQueue.length) {
                            setBatchQueue((prev) => prev.filter((_, i) => i !== idx));
                          } else {
                            setBuyerNo('');
                            setCdsnNo('');
                          }
                        }}
                      >
                        <Ionicons name="close" size={16} color="#94a3b8" />
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Progressive Disclosure: Manual Entry */}
            <TouchableOpacity
              style={styles.manualLinkWrap}
              onPress={() => setShowManualEntry((v) => !v)}
            >
              <Text style={styles.manualLinkText}>
                {showManualEntry ? 'Hide manual entry' : '+ Type number manually or add note'}
              </Text>
            </TouchableOpacity>

            {showManualEntry && (
              <View style={styles.whiteCard}>
                <TextInput
                  style={styles.input}
                  value={buyerNo}
                  onChangeText={setBuyerNo}
                  placeholder="Buyer No (e.g. NF26231843798)"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="characters"
                  autoCorrect={false}
                />
                <TextInput
                  style={styles.input}
                  value={cdsnNo}
                  onChangeText={setCdsnNo}
                  placeholder="CDSN No (optional)"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="characters"
                  autoCorrect={false}
                />
                <TextInput
                  style={styles.input}
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Note (optional)"
                  placeholderTextColor="#94a3b8"
                />
                {(buyerNo || cdsnNo) && (
                  <TouchableOpacity style={styles.addAnotherBtn} onPress={handleAddCurrentToBatch}>
                    <Text style={styles.addAnotherText}>+ Add Another Box</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Final Confirm CTA */}
            {allBoxesToIssue.length > 0 && (
              <TouchableOpacity
                style={[styles.bigCta, submittingIssue && styles.btnDisabled]}
                onPress={handleIssueSubmit}
                disabled={submittingIssue}
              >
                {submittingIssue ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.bigCtaText}>
                    Confirm &amp; Give {allBoxesToIssue.length} Box
                    {allBoxesToIssue.length > 1 ? 'es' : ''}
                    {selectedPerson ? ` to ${selectedPerson.name.split(' ')[0]}` : ''}
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </ScrollView>
        )}

        {tab === 'stock' && (
          <View style={styles.flex1}>
            <View style={styles.stockTop}>
              <View style={styles.searchPill}>
                <Ionicons name="search" size={18} color="#94a3b8" />
                <TextInput
                  style={styles.searchInput}
                  value={stockSearch}
                  onChangeText={setStockSearch}
                  placeholder="Search Buyer, CDSN, or Person..."
                  placeholderTextColor="#94a3b8"
                  autoCorrect={false}
                />
                {!!stockSearch && (
                  <TouchableOpacity onPress={() => setStockSearch('')}>
                    <Ionicons name="close-circle" size={18} color="#94a3b8" />
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.searchScanBtn}
                  onPress={() => openScanner('install')}
                >
                  <Ionicons name="scan" size={18} color="#ffffff" />
                </TouchableOpacity>
              </View>
            </View>

            <FlatList
              data={filteredStock}
              keyExtractor={(item, idx) => `${item.buyerNo}-${item.cdsnNo}-${idx}`}
              contentContainerStyle={styles.listContent}
              refreshControl={
                <RefreshControl
                  refreshing={syncing}
                  onRefresh={() => syncData(scriptUrl, false)}
                  tintColor="#059669"
                />
              }
              ListEmptyComponent={
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyText}>No active boxes found.</Text>
                </View>
              }
              renderItem={({ item }) => {
                const initial = (item.assignedTo || '?').slice(0, 1).toUpperCase();
                const isRet = item.role === 'Retailer';
                return (
                  <View style={styles.stockCard}>
                    <View style={styles.stockPersonRow}>
                      <View
                        style={[
                          styles.smallAvatar,
                          isRet ? { backgroundColor: '#fffbeb' } : { backgroundColor: '#f0f9ff' },
                        ]}
                      >
                        <Text
                          style={[
                            styles.smallAvatarTxt,
                            isRet ? { color: '#d97706' } : { color: '#0284c7' },
                          ]}
                        >
                          {initial}
                        </Text>
                      </View>
                      <View style={styles.flex1}>
                        <Text style={styles.stockPerson}>{item.assignedTo || 'Unassigned'}</Text>
                        <Text style={styles.stockMeta}>
                          {item.role || 'Technician'} • {(item.timestamp || '').slice(0, 10)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.cardMiniIcon}
                        onPress={() =>
                          setEditStockModal({
                            originalQuery: item.buyerNo || item.cdsnNo,
                            buyerNo: item.buyerNo || '',
                            cdsnNo:
                              item.cdsnNo && item.cdsnNo.startsWith('QR-') ? '' : item.cdsnNo || '',
                            assignedTo: item.assignedTo || '',
                            role: item.role || 'Technician',
                            notes: item.notes || '',
                          })
                        }
                      >
                        <Ionicons name="create-outline" size={18} color="#64748b" />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.cardMiniIcon}
                        onPress={() => handleDeleteActiveBox(item)}
                      >
                        <Ionicons name="trash-outline" size={18} color="#ef4444" />
                      </TouchableOpacity>
                    </View>

                    <View style={styles.codeStrip}>
                      <View style={styles.flex1}>
                        <Text style={styles.codeLbl}>BUYER NO</Text>
                        <Text style={styles.codeVal}>{item.buyerNo || '—'}</Text>
                      </View>
                      <View style={styles.flex1}>
                        <Text style={styles.codeLbl}>CDSN NO</Text>
                        <Text style={styles.codeVal}>
                          {item.cdsnNo && item.cdsnNo.startsWith('QR-')
                            ? 'QR-ONLY'
                            : item.cdsnNo || '—'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.row2}>
                      <TouchableOpacity
                        style={styles.transferBtn}
                        onPress={() => {
                          setTransferTarget(null);
                          setTransferNote('');
                          setTransferModalItem(item);
                        }}
                      >
                        <Ionicons name="swap-horizontal" size={15} color="#0284c7" />
                        <Text style={styles.transferBtnText}>Transfer</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.installedBtn}
                        onPress={() => {
                          setInstallNote('');
                          setInstallModalItem(item);
                        }}
                      >
                        <Ionicons name="checkmark" size={16} color="#ffffff" />
                        <Text style={styles.installedBtnText}>Installed</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />
          </View>
        )}

        {tab === 'people' && (
          <ScrollView
            style={styles.flex1}
            contentContainerStyle={styles.scrollContent}
            refreshControl={
              <RefreshControl
                refreshing={syncing}
                onRefresh={() => syncData(scriptUrl, false)}
                tintColor="#059669"
              />
            }
          >
            {people.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>
                  No people added yet. Tap + Add at the top right.
                </Text>
              </View>
            ) : (
              <View style={styles.contactCard}>
                {people.map((p, idx) => {
                  const initial = (p.name || '?').slice(0, 1).toUpperCase();
                  const isRet = p.role === 'Retailer';
                  return (
                    <View
                      key={`${p.name}-${idx}`}
                      style={[styles.contactRow, idx > 0 && styles.contactBorder]}
                    >
                      <View
                        style={[
                          styles.avatarTech,
                          isRet && { backgroundColor: '#fffbeb' },
                        ]}
                      >
                        <Text
                          style={[styles.avatarTechTxt, isRet && { color: '#d97706' }]}
                        >
                          {initial}
                        </Text>
                      </View>
                      <View style={styles.flex1}>
                        <Text style={styles.stockPerson}>{p.name}</Text>
                        <Text style={styles.stockMeta}>
                          {p.role}
                          {p.phone ? ` • ${p.phone}` : ''}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.delIcon}
                        onPress={() => {
                          setEditingPersonOriginal(p.name);
                          setNewPersonName(p.name);
                          setNewPersonRole(p.role || 'Technician');
                          setNewPersonPhone(p.phone || '');
                          setAddPersonOpen(true);
                        }}
                      >
                        <Ionicons name="create-outline" size={18} color="#0284c7" />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.delIcon}
                        onPress={() => handleRemovePerson(p)}
                      >
                        <Ionicons name="trash-outline" size={18} color="#94a3b8" />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* Clean White Bottom Navigation Bar with Elevated Center Scan FAB */}
      <View style={styles.bottomNav}>
        <TouchableOpacity style={styles.navItem} onPress={() => setTab('dashboard')}>
          <Ionicons
            name={tab === 'dashboard' ? 'home' : 'home-outline'}
            size={21}
            color={tab === 'dashboard' ? '#059669' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, tab === 'dashboard' && styles.navLabelActive]}>Home</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.navItem} onPress={() => setTab('issue')}>
          <Ionicons
            name={tab === 'issue' ? 'layers' : 'layers-outline'}
            size={21}
            color={tab === 'issue' ? '#059669' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, tab === 'issue' && styles.navLabelActive]}>Give</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.centerFab}
          onPress={() => {
            setTab('issue');
            openScanner('issue');
          }}
          activeOpacity={0.85}
        >
          <Ionicons name="scan" size={24} color="#ffffff" />
        </TouchableOpacity>

        <TouchableOpacity style={styles.navItem} onPress={() => setTab('stock')}>
          <Ionicons
            name={tab === 'stock' ? 'cube' : 'cube-outline'}
            size={21}
            color={tab === 'stock' ? '#059669' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, tab === 'stock' && styles.navLabelActive]}>
            Active ({activeStock.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.navItem} onPress={() => setTab('people')}>
          <Ionicons
            name={tab === 'people' ? 'people' : 'people-outline'}
            size={21}
            color={tab === 'people' ? '#059669' : '#94a3b8'}
          />
          <Text style={[styles.navLabel, tab === 'people' && styles.navLabelActive]}>People</Text>
        </TouchableOpacity>
      </View>

      {/* Full-Screen Camera Modal */}
      <ScannerModal
        visible={scannerVisible}
        mode={scannerMode}
        buyerNo={buyerNo}
        cdsnNo={cdsnNo}
        queuedCount={batchQueue.length}
        multiMode={multiScanMode}
        onToggleMultiMode={() => setMultiScanMode((m) => !m)}
        onCodeScanned={handleCodeScanned}
        onSaveBuyerOnly={handleSaveBuyerOnly}
        onResetCurrent={() => {
          setBuyerNo('');
          setCdsnNo('');
          lastScanRef.current = { text: '', time: 0 };
        }}
        onPickPhoto={() => handleScanFromPhoto('gallery', scannerMode)}
        onClose={() => setScannerVisible(false)}
      />

      {/* Edit Individual Scanned Box Modal */}
      <Modal visible={!!editingBox} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Edit Scanned Box</Text>
            <TextInput
              style={styles.input}
              value={editingBox ? editingBox.buyerNo : ''}
              onChangeText={(t) =>
                setEditingBox((prev) => (prev ? { ...prev, buyerNo: t } : prev))
              }
              placeholder="Buyer No (e.g. NF26231843798)"
              placeholderTextColor="#94a3b8"
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <TextInput
              style={styles.input}
              value={editingBox ? editingBox.cdsnNo : ''}
              onChangeText={(t) =>
                setEditingBox((prev) => (prev ? { ...prev, cdsnNo: t } : prev))
              }
              placeholder="CDSN No (11 digits)"
              placeholderTextColor="#94a3b8"
              keyboardType="number-pad"
              autoCorrect={false}
            />
            <View style={styles.row2}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setEditingBox(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={() => {
                  if (!editingBox) return;
                  const cleanB = normalizeCode(editingBox.buyerNo);
                  const cleanC = normalizeCode(editingBox.cdsnNo);
                  if (editingBox.index < batchQueue.length) {
                    setBatchQueue((prev) =>
                      prev.map((row, i) =>
                        i === editingBox.index ? { buyerNo: cleanB, cdsnNo: cleanC } : row
                      )
                    );
                  } else {
                    setBuyerNo(cleanB);
                    setCdsnNo(cleanC);
                  }
                  setEditingBox(null);
                  showToast('Box updated', 'success');
                }}
              >
                <Text style={styles.modalPrimaryText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Edit Active Box Modal */}
      <Modal visible={!!editStockModal} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Edit Active Box</Text>
            <TouchableOpacity
              style={styles.modalSelect}
              onPress={() => setPickerMode('editStock')}
            >
              <Text style={styles.pickerRowText}>
                {editStockModal && editStockModal.assignedTo
                  ? `${editStockModal.assignedTo} (${editStockModal.role})`
                  : 'Select person...'}
              </Text>
              <Ionicons name="chevron-down" size={16} color="#94a3b8" />
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              value={editStockModal ? editStockModal.buyerNo : ''}
              onChangeText={(t) =>
                setEditStockModal((prev) => (prev ? { ...prev, buyerNo: t } : prev))
              }
              placeholder="Buyer No"
              placeholderTextColor="#94a3b8"
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <TextInput
              style={styles.input}
              value={editStockModal ? editStockModal.cdsnNo : ''}
              onChangeText={(t) =>
                setEditStockModal((prev) => (prev ? { ...prev, cdsnNo: t } : prev))
              }
              placeholder="CDSN No (optional)"
              placeholderTextColor="#94a3b8"
              keyboardType="number-pad"
              autoCorrect={false}
            />
            <TextInput
              style={styles.input}
              value={editStockModal ? editStockModal.notes : ''}
              onChangeText={(t) =>
                setEditStockModal((prev) => (prev ? { ...prev, notes: t } : prev))
              }
              placeholder="Notes (optional)"
              placeholderTextColor="#94a3b8"
            />
            <View style={styles.row2}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setEditStockModal(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalPrimaryBtn, savingStockEdit && styles.btnDisabled]}
                onPress={handleSaveStockEdit}
                disabled={savingStockEdit}
              >
                {savingStockEdit ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.modalPrimaryText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Add / Edit Person Popup Modal */}
      <Modal visible={addPersonOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingPersonOriginal ? 'Edit Person' : 'Add Person'}
            </Text>
            <TextInput
              style={styles.input}
              value={newPersonName}
              onChangeText={setNewPersonName}
              placeholder="Full Name"
              placeholderTextColor="#94a3b8"
            />
            <View style={styles.row2}>
              {['Technician', 'Retailer'].map((r) => (
                <TouchableOpacity
                  key={r}
                  style={[styles.roleChip, newPersonRole === r && styles.roleChipActive]}
                  onPress={() => setNewPersonRole(r)}
                >
                  <Text
                    style={[
                      styles.roleChipText,
                      newPersonRole === r && styles.roleChipTextActive,
                    ]}
                  >
                    {r}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={newPersonPhone}
              onChangeText={setNewPersonPhone}
              placeholder="Phone (optional)"
              placeholderTextColor="#94a3b8"
              keyboardType="phone-pad"
            />
            <View style={styles.row2}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => {
                  setEditingPersonOriginal(null);
                  setAddPersonOpen(false);
                }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalPrimaryBtn, savingPerson && styles.btnDisabled]}
                onPress={handleAddOrEditPerson}
                disabled={savingPerson}
              >
                {savingPerson ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.modalPrimaryText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Person Picker Modal */}
      <Modal visible={!!pickerMode} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {pickerMode === 'transfer' ? 'Transfer To' : 'Select Person'}
            </Text>
            <TextInput
              style={styles.input}
              value={pickerSearch}
              onChangeText={setPickerSearch}
              placeholder="Search name..."
              placeholderTextColor="#94a3b8"
            />
            <FlatList
              data={filteredPeople}
              keyExtractor={(item, idx) => `${item.name}-${idx}`}
              style={{ maxHeight: 280 }}
              ListEmptyComponent={
                <Text style={styles.emptyText}>No people yet. Add in People tab.</Text>
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.pickerRow}
                  onPress={() => handlePersonPicked(item)}
                >
                  <Text style={styles.pickerRowText}>{item.name}</Text>
                  <Text style={styles.pickerRowRole}>{item.role}</Text>
                </TouchableOpacity>
              )}
            />
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => {
                setPickerMode(null);
                setPickerSearch('');
              }}
            >
              <Text style={styles.cancelBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Transfer Modal */}
      <Modal visible={!!transferModalItem} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Transfer Box</Text>
            {transferModalItem && (
              <Text style={styles.modalSub}>
                {transferModalItem.buyerNo} • Currently with {transferModalItem.assignedTo}
              </Text>
            )}
            <TouchableOpacity
              style={styles.modalSelect}
              onPress={() => setPickerMode('transfer')}
            >
              <Text style={[styles.pickerRowText, !transferTarget && { color: '#94a3b8' }]}>
                {transferTarget
                  ? `${transferTarget.name} (${transferTarget.role})`
                  : 'Select new holder...'}
              </Text>
              <Ionicons name="chevron-down" size={16} color="#94a3b8" />
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              value={transferNote}
              onChangeText={setTransferNote}
              placeholder="Note (optional)"
              placeholderTextColor="#94a3b8"
            />
            <View style={styles.row2}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setTransferModalItem(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={handleConfirmTransfer}
                disabled={submittingTransfer}
              >
                {submittingTransfer ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.modalPrimaryText}>Transfer</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Mark Installed Modal */}
      <Modal visible={!!installModalItem} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Mark Installed?</Text>
            {installModalItem && (
              <Text style={styles.modalSub}>
                {installModalItem.buyerNo} • {installModalItem.assignedTo}
              </Text>
            )}
            <TextInput
              style={styles.input}
              value={installNote}
              onChangeText={setInstallNote}
              placeholder="Customer name / note (optional)"
              placeholderTextColor="#94a3b8"
            />
            <View style={styles.row2}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setInstallModalItem(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={handleConfirmInstall}
                disabled={submittingInstall}
              >
                {submittingInstall ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.modalPrimaryText}>Confirm</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Offline Outbox Modal */}
      <Modal visible={outboxOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Offline Outbox ({pendingOffline.length})</Text>
            <FlatList
              data={pendingOffline}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 260 }}
              renderItem={({ item, index }) => (
                <View style={styles.pickerRow}>
                  <Text style={styles.pickerRowText}>
                    {index + 1}. {item.summary}
                  </Text>
                </View>
              )}
            />
            <View style={styles.row2}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setOutboxOpen(false)}>
                <Text style={styles.cancelBtnText}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={async () => {
                  setOutboxOpen(false);
                  await syncData(scriptUrl, true);
                }}
              >
                <Text style={styles.modalPrimaryText}>Sync Now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Settings Modal */}
      <Modal visible={settingsOpen} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Settings</Text>
            <TextInput
              style={[styles.input, { minHeight: 64 }]}
              value={draftUrl}
              onChangeText={setDraftUrl}
              placeholder="Google Apps Script URL"
              placeholderTextColor="#94a3b8"
              multiline
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.rowBetween}>
              <Text style={styles.pickerRowText}>Vibrate on scan</Text>
              <Switch
                value={hapticsEnabled}
                onValueChange={setHapticsEnabled}
                trackColor={{ false: '#cbd5e1', true: '#059669' }}
              />
            </View>
            <View style={styles.row2}>
              <TouchableOpacity style={styles.cancelBtn} onPress={handleTestUrl} disabled={testingUrl}>
                <Text style={styles.cancelBtnText}>{testingUrl ? '...' : 'Test'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setSettingsOpen(false)}>
                <Text style={styles.cancelBtnText}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalPrimaryBtn} onPress={handleSaveSettings}>
                <Text style={styles.modalPrimaryText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const CARD_SHADOW = {
  shadowColor: '#0f172a',
  shadowOpacity: 0.05,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f6f7f9' },
  flex1: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: { color: '#ffffff', fontSize: 16, fontWeight: '900' },
  headerTitle: { color: '#0f172a', fontSize: 18, fontWeight: '800' },
  headerSub: { color: '#059669', fontSize: 11, fontWeight: '600' },
  pageTitle: { color: '#0f172a', fontSize: 22, fontWeight: '800' },
  headerRight: { flexDirection: 'row', gap: 8 },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    ...CARD_SHADOW,
  },
  addHeaderPill: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  addHeaderPillText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  photoHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    ...CARD_SHADOW,
  },
  photoHeaderText: { color: '#0284c7', fontSize: 12, fontWeight: '700' },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fffbeb',
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  offlineLeft: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  offlineText: { color: '#92400e', fontSize: 12, fontWeight: '700' },
  offlineSyncBtn: {
    backgroundColor: '#d97706',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  offlineSyncBtnText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  toast: {
    marginHorizontal: 20,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  toastSuccess: { backgroundColor: '#059669' },
  toastError: { backgroundColor: '#dc2626' },
  toastInfo: { backgroundColor: '#0284c7' },
  toastText: { color: '#ffffff', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  scrollContent: { padding: 20, paddingBottom: 36, gap: 14 },
  selectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 14,
    ...CARD_SHADOW,
  },
  avatarTech: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#f0f9ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarTechTxt: { color: '#0284c7', fontSize: 15, fontWeight: '800' },
  selectHint: { color: '#64748b', fontSize: 11, fontWeight: '600' },
  selectVal: { color: '#0f172a', fontSize: 15, fontWeight: '700', marginTop: 1 },
  bigCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    backgroundColor: '#059669',
    borderRadius: 18,
    paddingVertical: 17,
    shadowColor: '#059669',
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  bigCtaText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  row2: { flexDirection: 'row', gap: 10 },
  softPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingVertical: 13,
    ...CARD_SHADOW,
  },
  softPillText: { color: '#334155', fontSize: 13, fontWeight: '700' },
  scanningRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  scanningText: { color: '#059669', fontSize: 12, fontWeight: '700' },
  whiteCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 16,
    gap: 10,
    ...CARD_SHADOW,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  readyTitle: { color: '#059669', fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
  clearLink: { color: '#dc2626', fontSize: 12, fontWeight: '700' },
  queuedItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f6f7f9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  queuedItemWarn: {
    backgroundColor: '#fffbeb',
  },
  qBuyer: { color: '#0f172a', fontSize: 14, fontWeight: '800' },
  qCdsn: { color: '#64748b', fontSize: 11, marginTop: 1 },
  qCdsnWarn: { color: '#d97706', fontWeight: '700' },
  qRemove: { padding: 6 },
  manualLinkWrap: { alignItems: 'center', paddingVertical: 4 },
  manualLinkText: { color: '#64748b', fontSize: 13, fontWeight: '700' },
  input: {
    backgroundColor: '#f6f7f9',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#0f172a',
    fontSize: 15,
  },
  addAnotherBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#f0f9ff',
  },
  addAnotherText: { color: '#0284c7', fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.6 },
  stockTop: { paddingHorizontal: 20, paddingBottom: 12 },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    ...CARD_SHADOW,
  },
  searchInput: { flex: 1, color: '#0f172a', fontSize: 14, paddingVertical: 6 },
  searchScanBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: { paddingHorizontal: 20, paddingBottom: 28, gap: 12 },
  stockCard: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 15,
    gap: 12,
    ...CARD_SHADOW,
  },
  stockPersonRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardMiniIcon: { padding: 6 },
  smallAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallAvatarTxt: { fontSize: 14, fontWeight: '800' },
  stockPerson: { color: '#0f172a', fontSize: 15, fontWeight: '700' },
  stockMeta: { color: '#64748b', fontSize: 12, marginTop: 1 },
  codeStrip: {
    flexDirection: 'row',
    backgroundColor: '#f6f7f9',
    borderRadius: 12,
    padding: 10,
    gap: 10,
  },
  codeLbl: { color: '#64748b', fontSize: 10, fontWeight: '700' },
  codeVal: { color: '#0f172a', fontSize: 13, fontWeight: '800', marginTop: 2 },
  transferBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#f0f9ff',
    paddingVertical: 10,
    borderRadius: 12,
  },
  transferBtnText: { color: '#0284c7', fontSize: 13, fontWeight: '800' },
  installedBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#059669',
    paddingVertical: 10,
    borderRadius: 12,
  },
  installedBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  contactCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    overflow: 'hidden',
    ...CARD_SHADOW,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  contactBorder: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  delIcon: { padding: 6 },
  emptyCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    ...CARD_SHADOW,
  },
  emptyText: { color: '#64748b', fontSize: 14, textAlign: 'center' },
  bottomNav: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  navLabel: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  navLabelActive: { color: '#059669' },
  centerFab: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -24,
    borderWidth: 4,
    borderColor: '#f6f7f9',
    shadowColor: '#059669',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#ffffff',
    borderRadius: 22,
    padding: 20,
    gap: 12,
  },
  modalTitle: { color: '#0f172a', fontSize: 18, fontWeight: '800' },
  modalSub: { color: '#64748b', fontSize: 13 },
  modalSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f6f7f9',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  pickerRowText: { color: '#0f172a', fontSize: 15, fontWeight: '600' },
  pickerRowRole: { color: '#64748b', fontSize: 12, fontWeight: '600' },
  roleChip: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#f6f7f9',
    alignItems: 'center',
  },
  roleChipActive: { backgroundColor: '#ecfdf5' },
  roleChipText: { color: '#64748b', fontSize: 13, fontWeight: '700' },
  roleChipTextActive: { color: '#059669' },
  cancelBtn: {
    backgroundColor: '#f1f5f9',
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { color: '#334155', fontSize: 14, fontWeight: '700' },
  modalPrimaryBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
});
