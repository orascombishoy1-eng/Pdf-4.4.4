import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Trash2,
  Eye,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Undo2,
  Redo2,
  Check,
  AlertTriangle,
  CheckCircle2,
  ListRestart,
  Eraser,
  ArrowRight,
  RefreshCw,
  HelpCircle,
} from 'lucide-react';
import { CropRegion, UiLang } from '../types/crop';
import { t } from '../utils/i18n';
import {
  applyRenameMappingsSafely,
  formatWithExtension,
  getCropExtension,
  ImageSlotItem,
  loadRenameDraft,
  moveImageSlotsByDirection,
  moveImageSlotsToTarget,
  moveTextareaLines,
  RenameValidationIssueType,
  saveRenameDraft,
  validateRenameMapping,
} from '../utils/renameManager';

interface RenameManagerModalProps {
  lang: UiLang;
  projectKey: string;
  crops: CropRegion[];
  canUndoLastRename: boolean;
  onUndoLastRename: () => void;
  onCommitRenames: (updatedCrops: CropRegion[], backupSnapshot: CropRegion[]) => void;
  onClose: () => void;
}

interface TextHistoryEntry {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export const RenameManagerModal: React.FC<RenameManagerModalProps> = ({
  lang,
  projectKey,
  crops,
  canUndoLastRename,
  onUndoLastRename,
  onCommitRenames,
  onClose,
}) => {
  const cropMap = useMemo(() => new Map(crops.map((c) => [c.id, c])), [crops]);

  // Restore saved temporary draft if compatible with current crops, otherwise auto-match 1:1
  const initialState = useMemo(() => {
    const draft = loadRenameDraft(projectKey);
    if (draft) {
      const usedIds = new Set<string>();
      const restoredSlots: (ImageSlotItem | null)[] = [];
      for (const id of draft.slotImageIds) {
        if (id === null) {
          restoredSlots.push(null);
        } else if (cropMap.has(id) && !usedIds.has(id)) {
          usedIds.add(id);
          const crop = cropMap.get(id)!;
          restoredSlots.push({
            imageId: crop.id,
            originalIndex: crops.findIndex((c) => c.id === crop.id),
            crop,
          });
        }
      }
      // Append any brand-new crops added to the PDF workspace after this draft was saved
      const removedSet = new Set(Array.isArray(draft.removedImageIds) ? draft.removedImageIds : []);
      const brandNewCrops = crops.filter((c) => !usedIds.has(c.id) && !removedSet.has(c.id));
      for (const nc of brandNewCrops) {
        const emptyIdx = restoredSlots.indexOf(null);
        const slotItem: ImageSlotItem = {
          imageId: nc.id,
          originalIndex: crops.findIndex((c) => c.id === nc.id),
          crop: nc,
        };
        if (emptyIdx >= 0) restoredSlots[emptyIdx] = slotItem;
        else restoredSlots.push(slotItem);
      }

      const validOrAppended = restoredSlots.length > 0;
      if (validOrAppended) {
        const defaultColWidths: [number, number, number, number] =
          Array.isArray(draft.colWidths) && draft.colWidths.length === 4
            ? draft.colWidths
            : [230, 250, 140, 84];
        return {
          newNamesText: draft.newNamesText,
          slots: restoredSlots,
          colWidths: defaultColWidths,
          rowHeightPx: typeof draft.rowHeightPx === 'number' ? draft.rowHeightPx : 68,
        };
      }
    }
    return {
      newNamesText: crops.map((c) => c.name).join('\n'),
      slots: crops.map((crop, idx) => ({
        imageId: crop.id,
        originalIndex: idx,
        crop,
      })) as (ImageSlotItem | null)[],
      colWidths: [230, 250, 140, 84] as [number, number, number, number],
      rowHeightPx: 68,
    };
  }, [projectKey, crops, cropMap]);

  // Independent Name Editor state + Undo/Redo history
  const [newNamesText, setNewNamesText] = useState<string>(initialState.newNamesText);
  const textHistoryRef = useRef<TextHistoryEntry[]>([
    { text: initialState.newNamesText, selectionStart: 0, selectionEnd: 0 },
  ]);
  const textHistoryIdxRef = useRef<number>(0);
  const [textUndoMeta, setTextUndoMeta] = useState({ canUndo: false, canRedo: false });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Independent Image Slots state (Columns 2, 3, 4 ONLY)
  const [imageSlots, setImageSlots] = useState<(ImageSlotItem | null)[]>(initialState.slots);
  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(new Set());
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [draggedRowIndex, setDraggedRowIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  // Table layout resizing (column widths + row heights)
  const [colWidths, setColWidths] = useState<[number, number, number, number]>(initialState.colWidths);
  const [rowHeightPx, setRowHeightPx] = useState<number>(initialState.rowHeightPx);
  const tableWrapperRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  // Lightbox Zoom/Pan Preview state (bound by fixed ImageID)
  const [previewImageId, setPreviewImageId] = useState<string | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1);
  const [previewPan, setPreviewPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const previewDragRef = useRef<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  // Final Preview Confirmation & Progress state
  const [showMobileShortcuts, setShowMobileShortcuts] = useState(false);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [extraNamesPromptOpen, setExtraNamesPromptOpen] = useState(false);
  const [confirmPreviewOpen, setConfirmPreviewOpen] = useState(false);
  const [isExecutingRename, setIsExecutingRename] = useState(false);
  const [renameProgress, setRenameProgress] = useState<{ done: number; total: number } | null>(null);
  const [renameErrorMsg, setRenameErrorMsg] = useState<string | null>(null);

  // Sync image slot crop data if parent crops update while keeping custom order/removals
  useEffect(() => {
    setImageSlots((prev) =>
      prev.map((slot) => {
        if (!slot) return null;
        const fresh = cropMap.get(slot.imageId);
        return fresh ? { ...slot, crop: fresh } : null;
      })
    );
  }, [cropMap]);

  // Temporary Save: persist working draft in localStorage on every change
  useEffect(() => {
    const activeIds = new Set(
      imageSlots.filter((s): s is ImageSlotItem => s !== null).map((s) => s.imageId)
    );
    saveRenameDraft(projectKey, {
      newNamesText,
      slotImageIds: imageSlots.map((s) => (s ? s.imageId : null)),
      removedImageIds: crops.filter((c) => !activeIds.has(c.id)).map((c) => c.id),
      colWidths,
      rowHeightPx,
      updatedAt: Date.now(),
    });
  }, [projectKey, crops, newNamesText, imageSlots, colWidths, rowHeightPx]);

  // Derived lines (preserving exact order, spaces, and empty lines)
  const nameLines = useMemo(() => newNamesText.split('\n'), [newNamesText]);
  const rowCount = Math.max(nameLines.length, imageSlots.length);

  // Keep imageSlots padded logically for rendering while preserving true array
  const validation = useMemo(
    () => validateRenameMapping(nameLines, imageSlots),
    [nameLines, imageSlots]
  );

  // Count how many original crops were temporarily deleted from this mapping table
  const activeIdSet = useMemo(
    () => new Set(imageSlots.filter((s): s is ImageSlotItem => s !== null).map((s) => s.imageId)),
    [imageSlots]
  );
  const removedCrops = useMemo(
    () => crops.filter((c) => !activeIdSet.has(c.id)),
    [crops, activeIdSet]
  );

  const previewCrop = useMemo(
    () => (previewImageId ? cropMap.get(previewImageId) || null : null),
    [previewImageId, cropMap]
  );

  // Push entry to textarea Undo/Redo stack
  const pushTextHistory = (entry: TextHistoryEntry) => {
    const sliced = textHistoryRef.current.slice(0, textHistoryIdxRef.current + 1);
    const last = sliced[sliced.length - 1];
    if (last && last.text === entry.text) {
      sliced[sliced.length - 1] = entry;
      textHistoryRef.current = sliced;
    } else {
      sliced.push(entry);
      if (sliced.length > 120) sliced.shift();
      textHistoryRef.current = sliced;
      textHistoryIdxRef.current = sliced.length - 1;
    }
    setTextUndoMeta({
      canUndo: textHistoryIdxRef.current > 0,
      canRedo: textHistoryIdxRef.current < textHistoryRef.current.length - 1,
    });
  };

  const applyTextareaSnapshot = (entry: TextHistoryEntry) => {
    setNewNamesText(entry.text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(entry.selectionStart, entry.selectionEnd);
    });
    setTextUndoMeta({
      canUndo: textHistoryIdxRef.current > 0,
      canRedo: textHistoryIdxRef.current < textHistoryRef.current.length - 1,
    });
  };

  const handleTextUndo = () => {
    if (textHistoryIdxRef.current <= 0) return;
    textHistoryIdxRef.current -= 1;
    applyTextareaSnapshot(textHistoryRef.current[textHistoryIdxRef.current]);
  };

  const handleTextRedo = () => {
    if (textHistoryIdxRef.current >= textHistoryRef.current.length - 1) return;
    textHistoryIdxRef.current += 1;
    applyTextareaSnapshot(textHistoryRef.current[textHistoryIdxRef.current]);
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const selStart = e.target.selectionStart ?? val.length;
    const selEnd = e.target.selectionEnd ?? val.length;
    setNewNamesText(val);
    pushTextHistory({ text: val, selectionStart: selStart, selectionEnd: selEnd });
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Alt + ArrowUp / ArrowDown: move active/selected lines ONLY inside textarea
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const res = moveTextareaLines(
        newNamesText,
        start,
        end,
        e.key === 'ArrowUp' ? 'up' : 'down'
      );
      if (res.moved) {
        setNewNamesText(res.text);
        pushTextHistory({
          text: res.text,
          selectionStart: res.selectionStart,
          selectionEnd: res.selectionEnd,
        });
        requestAnimationFrame(() => {
          const target = textareaRef.current;
          if (!target) return;
          target.setSelectionRange(res.selectionStart, res.selectionEnd);
        });
      }
      return;
    }

    // Ctrl+Z / Cmd+Z: Textarea Undo
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) handleTextRedo();
      else handleTextUndo();
      return;
    }

    // Ctrl+Y / Cmd+Y: Textarea Redo
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopPropagation();
      handleTextRedo();
      return;
    }

    // Keep arrow keys inside textarea isolated from modal/background
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.stopPropagation();
    }
  };

  // Pad imageSlots to match rowIndex safely before moving
  const ensureSlotLength = (slots: (ImageSlotItem | null)[], minLen: number) => {
    if (slots.length >= minLen) return [...slots];
    return [...slots, ...Array.from({ length: minLen - slots.length }, () => null)];
  };

  const getTargetIndicesForRowAction = (rowIdx: number): number[] => {
    const slot = imageSlots[rowIdx];
    if (slot && selectedImageIds.has(slot.imageId)) {
      const indices: number[] = [];
      imageSlots.forEach((s, idx) => {
        if (s && selectedImageIds.has(s.imageId)) indices.push(idx);
      });
      return indices;
    }
    return [rowIdx];
  };

  const moveRowImageSlots = (rowIdx: number, direction: 'up' | 'down') => {
    const padded = ensureSlotLength(imageSlots, rowCount);
    const targetIndices = getTargetIndicesForRowAction(rowIdx);
    const res = moveImageSlotsByDirection(padded, targetIndices, direction);
    if (!res.moved) return;

    setImageSlots(res.slots);
    const activeSlot = imageSlots[rowIdx];
    if (activeSlot) {
      const nextPos = res.slots.findIndex((s) => s?.imageId === activeSlot.imageId);
      if (nextPos >= 0) {
        setFocusedRowIndex(nextPos);
        requestAnimationFrame(() => {
          rowRefs.current[nextPos]?.focus({ preventScroll: false });
        });
      }
    }
  };

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Only operate when focus is within the table wrapper and NOT inside an input/textarea
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
      return;
    }

    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (focusedRowIndex === null) return;
      e.preventDefault();
      e.stopPropagation();
      moveRowImageSlots(focusedRowIndex, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }

    if (!e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      if (rowCount === 0) return;
      const cur = focusedRowIndex ?? 0;
      const next = e.key === 'ArrowUp' ? Math.max(0, cur - 1) : Math.min(rowCount - 1, cur + 1);
      setFocusedRowIndex(next);
      rowRefs.current[next]?.focus({ preventScroll: false });
    }
  };

  const handleDropOnRow = (targetIdx: number) => {
    if (draggedRowIndex === null) return;
    const padded = ensureSlotLength(imageSlots, Math.max(rowCount, targetIdx + 1));
    const draggedIndices = getTargetIndicesForRowAction(draggedRowIndex);
    const res = moveImageSlotsToTarget(padded, draggedIndices, targetIdx);
    setDraggedRowIndex(null);
    setDropTargetIndex(null);
    if (res.moved) {
      setImageSlots(res.slots);
      setFocusedRowIndex(targetIdx);
    }
  };

  const handleDeleteSlotAt = (rowIdx: number) => {
    const slot = imageSlots[rowIdx];
    if (!slot) return;
    setImageSlots((prev) => prev.map((s, idx) => (idx === rowIdx ? null : s)));
    setSelectedImageIds((prev) => {
      const next = new Set(prev);
      next.delete(slot.imageId);
      return next;
    });
  };

  const handleBulkDeleteSelectedSlots = () => {
    if (selectedImageIds.size === 0) return;
    setImageSlots((prev) => prev.map((s) => (s && selectedImageIds.has(s.imageId) ? null : s)));
    setSelectedImageIds(new Set());
  };

  const handleRestoreRemovedImages = () => {
    if (removedCrops.length === 0) return;
    setImageSlots((prev) => {
      const next = [...prev];
      const queue = removedCrops.map((crop) => ({
        imageId: crop.id,
        originalIndex: crops.findIndex((c) => c.id === crop.id),
        crop,
      }));
      // Fill null slots first so positions align smoothly, then append remaining
      for (let i = 0; i < next.length && queue.length > 0; i++) {
        if (next[i] === null) {
          next[i] = queue.shift()!;
        }
      }
      return [...next, ...queue];
    });
  };

  const handleResetOriginalOrder = () => {
    const originalSlots: (ImageSlotItem | null)[] = crops.map((crop, idx) => ({
      imageId: crop.id,
      originalIndex: idx,
      crop,
    }));
    setImageSlots(originalSlots);
    setSelectedImageIds(new Set());
    setFocusedRowIndex(null);
  };

  const handleFillCurrentNames = () => {
    const activeNames = imageSlots
      .map((s) => (s ? s.crop.name : ''))
      .join('\n');
    setNewNamesText(activeNames);
    pushTextHistory({ text: activeNames, selectionStart: 0, selectionEnd: 0 });
  };

  const handleClearNames = () => {
    setNewNamesText('');
    pushTextHistory({ text: '', selectionStart: 0, selectionEnd: 0 });
    textareaRef.current?.focus({ preventScroll: true });
  };

  // Column width resize handler
  const startColumnResize = (colIdx: 0 | 1 | 2 | 3, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = colWidths[colIdx];
    const isRtl = document.documentElement.dir === 'rtl' || lang === 'ar';

    const onMove = (ev: PointerEvent) => {
      const rawDelta = ev.clientX - startX;
      const delta = isRtl ? -rawDelta : rawDelta;
      const nextW = Math.max(76, Math.min(520, startWidth + delta));
      setColWidths((prev) => {
        const copy: [number, number, number, number] = [...prev] as [number, number, number, number];
        copy[colIdx] = nextW;
        return copy;
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Open final confirmation preview (or extra-names choice dialog if names exceed active images)
  const handleRequestConfirmRename = () => {
    setShowValidationErrors(true);
    setRenameErrorMsg(null);
    if (validation.isValid) {
      setConfirmPreviewOpen(true);
      return;
    }
    if (validation.canProceedWithExtraConfirmation) {
      setExtraNamesPromptOpen(true);
    }
  };

  // Execute rename safely with backup + progress indicator
  const handleExecuteRename = async () => {
    const canCommit = validation.isValid || validation.canProceedWithExtraConfirmation;
    if (!canCommit || isExecutingRename) return;
    setIsExecutingRename(true);
    setRenameErrorMsg(null);
    const total = validation.mappings.length;
    setRenameProgress({ done: 0, total });

    const snapshot = crops.map((c) => ({ ...c }));
    try {
      // Visual stepped progress feedback for batch rename confirmation
      const stepChunk = Math.max(1, Math.ceil(total / 6));
      for (let processed = stepChunk; processed < total; processed += stepChunk) {
        setRenameProgress({ done: Math.min(processed, total), total });
        await new Promise((r) => setTimeout(r, 25));
      }

      const { updatedCrops, backupSnapshot } = applyRenameMappingsSafely(
        crops,
        validation.mappings
      );
      setRenameProgress({ done: total, total });
      onCommitRenames(updatedCrops, backupSnapshot);
      setConfirmPreviewOpen(false);
      onClose();
    } catch (err) {
      // Restore backup snapshot safely if anything threw
      onCommitRenames(snapshot, snapshot);
      setRenameErrorMsg(
        err instanceof Error ? err.message : t(lang, 'renameGenericError')
      );
    } finally {
      setIsExecutingRename(false);
    }
  };

  // Isolate Escape key inside modal layers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (previewImageId) {
        setPreviewImageId(null);
      } else if (confirmPreviewOpen && !isExecutingRename) {
        setConfirmPreviewOpen(false);
      } else if (extraNamesPromptOpen) {
        setExtraNamesPromptOpen(false);
      } else if (!isExecutingRename) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [previewImageId, confirmPreviewOpen, extraNamesPromptOpen, isExecutingRename, onClose]);

  const formatIssueSummary = (type: RenameValidationIssueType, rowIndices: number[], detail?: string) => {
    const rowsList = rowIndices.map((r) => r + 1).join('، ');
    switch (type) {
      case 'no_images':
        return t(lang, 'renameErrNoImages');
      case 'empty_name':
        return `${t(lang, 'renameErrEmptyNames')} (${rowsList})`;
      case 'invalid_chars':
        return `${t(lang, 'renameErrInvalidChars')} (${rowsList})`;
      case 'duplicate_name':
        return `${t(lang, 'renameErrDuplicates')} (${rowsList})`;
      case 'count_mismatch':
        return `${t(lang, 'renameErrCountMismatch')}${detail ? ` (${detail})` : ''}`;
    }
  };

  const allPopulatedIds = imageSlots.filter((s): s is ImageSlotItem => s !== null).map((s) => s.imageId);
  const allSelected =
    allPopulatedIds.length > 0 && allPopulatedIds.every((id) => selectedImageIds.has(id));
  const tableMinWidthPx = 48 + colWidths[0] + colWidths[1] + colWidths[2] + colWidths[3];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'renameManagerTitle')}
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-1.5 mode-sm:p-4 sm:p-4"
      onClick={() => {
        if (!isExecutingRename) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-6xl h-[96dvh] mode-sm:h-[92vh] sm:h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Header */}
        <div className="px-3 mode-sm:px-5 py-2 mode-sm:py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm mode-sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {t(lang, 'renameManagerTitle')}
            </h2>
            <p className="hidden mode-sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
              {t(lang, 'renameManagerSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Middle Body on Mobile/Short Viewports so the Image Mapping Table can never be crushed to 0px */}
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
          {/* 2. Top Section: Multi-line New Names Editor + Shortcut Guide */}
          <div className="px-3 mode-sm:px-5 py-2 mode-sm:py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 shrink-0">
            <div className="grid grid-cols-1 mode-lg:grid-cols-12 gap-2.5 mode-lg:gap-3 items-stretch">
              <div className="mode-lg:col-span-8 flex flex-col gap-1.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label
                    htmlFor="rename-new-names-textarea"
                    className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    {t(lang, 'newNamesEditorLabel')}
                    <span className="ms-1.5 font-mono tabular-nums font-normal text-slate-500">
                      ({nameLines.length} {t(lang, 'linesCountLabel')})
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={handleTextUndo}
                      disabled={!textUndoMeta.canUndo}
                      title={`${t(lang, 'undo')} (Ctrl+Z)`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>{t(lang, 'undo')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleTextRedo}
                      disabled={!textUndoMeta.canRedo}
                      title={`${t(lang, 'redo')} (Ctrl+Y)`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Redo2 className="w-3 h-3" />
                      <span>{t(lang, 'redo')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleFillCurrentNames}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{t(lang, 'fillCurrentNames')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearNames}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                    >
                      <Eraser className="w-3 h-3" />
                      <span>{t(lang, 'clearNames')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMobileShortcuts((v) => !v)}
                      aria-expanded={showMobileShortcuts}
                      title={t(lang, 'renameShortcutsTitle')}
                      className={`mode-lg:hidden inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                        showMobileShortcuts
                          ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <HelpCircle className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <textarea
                  ref={textareaRef}
                  id="rename-new-names-textarea"
                  value={newNamesText}
                  onChange={handleTextareaChange}
                  onKeyDown={handleTextareaKeyDown}
                  rows={3}
                  spellCheck={false}
                  dir="auto"
                  placeholder={t(lang, 'newNamesPlaceholder')}
                  className="w-full px-3 py-2 text-xs font-mono leading-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y min-h-[76px] mode-lg:min-h-[104px] max-h-48 mode-lg:max-h-56"
                />
              </div>

              {/* Shortcut & Independence Help Panel */}
              <div
                className={`${
                  showMobileShortcuts ? 'flex' : 'hidden'
                } mode-lg:flex mode-lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex-col justify-between gap-2 text-xs`}
              >
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {t(lang, 'renameShortcutsTitle')}
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[11px] text-slate-600 dark:text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <span>{t(lang, 'shortcutMoveLineUp')}</span>
                      <kbd dir="ltr" className="px-1.5 py-0.5 font-mono rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        Alt + ↑
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>{t(lang, 'shortcutMoveLineDown')}</span>
                      <kbd dir="ltr" className="px-1.5 py-0.5 font-mono rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        Alt + ↓
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>{t(lang, 'shortcutTextUndoRedo')}</span>
                      <kbd dir="ltr" className="px-1.5 py-0.5 font-mono rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        Ctrl + Z / Y
                      </kbd>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2 leading-relaxed">
                  {t(lang, 'renameIndependenceNote')}
                </p>
              </div>
            </div>
          </div>

          {/* 3. Table Controls & Validation Status Strip */}
          <div className="px-3 mode-sm:px-5 py-1.5 mode-sm:py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 bg-white dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                {t(lang, 'renameTableTitle')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {t(lang, 'activeNamesLabel')}: {validation.nonEmptyNameCount}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {t(lang, 'activeImagesLabel')}: {validation.activeImageCount}
              </span>
              {validation.isValid ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{t(lang, 'mappingReady')}</span>
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{t(lang, 'mappingNeedsAttention')}</span>
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedImageIds.size > 0 && (
                <div className="flex items-center gap-1 pe-2 border-e border-slate-200 dark:border-slate-700">
                  <span className="text-[11px] font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {selectedImageIds.size} {t(lang, 'selectedCountSuffix')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const firstSelectedIdx = imageSlots.findIndex(
                        (s) => s && selectedImageIds.has(s.imageId)
                      );
                      if (firstSelectedIdx >= 0) moveRowImageSlots(firstSelectedIdx, 'up');
                    }}
                    title={`${t(lang, 'moveUp')} (Alt+↑)`}
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const firstSelectedIdx = imageSlots.findIndex(
                        (s) => s && selectedImageIds.has(s.imageId)
                      );
                      if (firstSelectedIdx >= 0) moveRowImageSlots(firstSelectedIdx, 'down');
                    }}
                    title={`${t(lang, 'moveDown')} (Alt+↓)`}
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDeleteSelectedSlots}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t(lang, 'removeFromMapping')}</span>
                  </button>
                </div>
              )}

              {removedCrops.length > 0 && (
                <button
                  type="button"
                  onClick={handleRestoreRemovedImages}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>
                    {t(lang, 'restoreRemovedImages')} ({removedCrops.length})
                  </span>
                </button>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="whitespace-nowrap">{t(lang, 'rowHeightLabel')}:</span>
                <input
                  type="range"
                  min={52}
                  max={144}
                  value={rowHeightPx}
                  onChange={(e) => setRowHeightPx(Number(e.target.value))}
                  aria-label={t(lang, 'rowHeightLabel')}
                  className="w-20 accent-blue-600 cursor-pointer"
                />
                <span className="font-mono tabular-nums w-9 text-end">{rowHeightPx}px</span>
              </div>
            </div>
          </div>

          {/* Validation Alert Banner */}
          {(showValidationErrors || validation.issues.some((i) => i.type === 'duplicate_name' || i.type === 'invalid_chars')) &&
            !validation.isValid && (
              <div className="px-3 mode-sm:px-5 py-1.5 mode-sm:py-2 border-b border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 space-y-1 shrink-0">
                {validation.issues.map((issue, idx) => (
                  <div key={`${issue.type}-${idx}`} className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{formatIssueSummary(issue.type, issue.rowIndices, issue.detail)}</span>
                  </div>
                ))}
              </div>
            )}

          {/* 4. Image Management Table (4 Core Columns + Row Selection Lead) */}
          <div
            ref={tableWrapperRef}
            onKeyDown={handleTableKeyDown}
            className="flex-1 min-h-[260px] overflow-auto outline-none bg-white dark:bg-slate-900"
          >
            {rowCount === 0 ? (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400 text-xs space-y-1">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  {t(lang, 'noCropsYet')}
                </p>
                <p>{t(lang, 'renameEmptyHint')}</p>
              </div>
            ) : (
              <table
                className="w-full text-xs border-collapse table-fixed"
                style={{ minWidth: `${tableMinWidthPx}px` }}
              >
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="w-12 px-2 py-2.5 text-center border-e border-slate-200 dark:border-slate-700">
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={() => {
                          if (allSelected) setSelectedImageIds(new Set());
                          else setSelectedImageIds(new Set(allPopulatedIds));
                        }}
                        aria-label={t(lang, 'colSelect')}
                      />
                      <span className="font-mono text-[11px]">#</span>
                    </div>
                  </th>

                  {/* Column 1: New Image Name (Controlled exclusively by textarea) */}
                  <th
                    style={{ width: `${colWidths[0]}px` }}
                    className="relative px-3 py-2.5 text-start font-semibold border-e border-slate-200 dark:border-slate-700 select-none"
                  >
                    <span className="truncate block">{t(lang, 'colNewImageName')}</span>
                    <div
                      onPointerDown={(e) => startColumnResize(0, e)}
                      className="absolute top-0 bottom-0 end-0 w-1.5 cursor-col-resize hover:bg-blue-500/40"
                    />
                  </th>

                  {/* Column 2: Current Image Name + Fixed ID (Moves with rows) */}
                  <th
                    style={{ width: `${colWidths[1]}px` }}
                    className="relative px-3 py-2.5 text-start font-semibold border-e border-slate-200 dark:border-slate-700 select-none"
                  >
                    <span className="truncate block">{t(lang, 'colCurrentImageName')}</span>
                    <div
                      onPointerDown={(e) => startColumnResize(1, e)}
                      className="absolute top-0 bottom-0 end-0 w-1.5 cursor-col-resize hover:bg-blue-500/40"
                    />
                  </th>

                  {/* Column 3: Image Preview Thumbnail (Moves with rows) */}
                  <th
                    style={{ width: `${colWidths[2]}px` }}
                    className="relative px-3 py-2.5 text-center font-semibold border-e border-slate-200 dark:border-slate-700 select-none"
                  >
                    <span className="truncate block">{t(lang, 'colImagePreview')}</span>
                    <div
                      onPointerDown={(e) => startColumnResize(2, e)}
                      className="absolute top-0 bottom-0 end-0 w-1.5 cursor-col-resize hover:bg-blue-500/40"
                    />
                  </th>

                  {/* Column 4: Delete from temporary mapping list (Moves with rows) */}
                  <th
                    style={{ width: `${colWidths[3]}px` }}
                    className="relative px-3 py-2.5 text-center font-semibold select-none"
                  >
                    <span className="truncate block">{t(lang, 'colDelete')}</span>
                    <div
                      onPointerDown={(e) => startColumnResize(3, e)}
                      className="absolute top-0 bottom-0 end-0 w-1.5 cursor-col-resize hover:bg-blue-500/40"
                    />
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {Array.from({ length: rowCount }, (_, rowIdx) => {
                  const rawLine = nameLines[rowIdx] ?? '';
                  const slot = imageSlots[rowIdx] ?? null;
                  const rowErrs = validation.rowErrors[rowIdx] || [];
                  const isSelected = slot ? selectedImageIds.has(slot.imageId) : false;
                  const isFocused = focusedRowIndex === rowIdx;
                  const isDropTarget = dropTargetIndex === rowIdx && draggedRowIndex !== null && draggedRowIndex !== rowIdx;
                  const ext = slot ? getCropExtension(slot.crop.format) : '';
                  const previewOutName =
                    slot && rawLine.trim() ? formatWithExtension(rawLine, ext) : rawLine;

                  return (
                    <tr
                      key={`row-${rowIdx}`}
                      ref={(el) => {
                        rowRefs.current[rowIdx] = el;
                      }}
                      tabIndex={0}
                      data-image-id={slot?.imageId || ''}
                      draggable={slot !== null}
                      onFocus={() => setFocusedRowIndex(rowIdx)}
                      onClick={() => setFocusedRowIndex(rowIdx)}
                      onDragStart={(e) => {
                        if (!slot) {
                          e.preventDefault();
                          return;
                        }
                        setDraggedRowIndex(rowIdx);
                        setFocusedRowIndex(rowIdx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', slot.imageId);
                      }}
                      onDragOver={(e) => {
                        if (draggedRowIndex === null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropTargetIndex !== rowIdx) setDropTargetIndex(rowIdx);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnRow(rowIdx);
                      }}
                      onDragEnd={() => {
                        setDraggedRowIndex(null);
                        setDropTargetIndex(null);
                      }}
                      style={{ height: `${rowHeightPx}px` }}
                      className={`outline-none transition-colors ${
                        isDropTarget
                          ? 'bg-blue-100/80 dark:bg-blue-900/40 ring-2 ring-inset ring-blue-500'
                          : isFocused
                          ? 'bg-blue-50/70 dark:bg-blue-950/35 ring-1 ring-inset ring-blue-400/70'
                          : isSelected
                          ? 'bg-slate-100/80 dark:bg-slate-800/70'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {/* Selection & Row Index */}
                      <td
                        className="px-2 py-1 text-center border-e border-slate-100 dark:border-slate-800"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={!slot}
                            checked={isSelected}
                            onChange={() => {
                              if (!slot) return;
                              setSelectedImageIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(slot.imageId)) next.delete(slot.imageId);
                                else next.add(slot.imageId);
                                return next;
                              });
                            }}
                            aria-label={`${t(lang, 'colSelect')} ${rowIdx + 1}`}
                          />
                          <span className="font-mono tabular-nums text-slate-400">
                            {rowIdx + 1}
                          </span>
                        </div>
                      </td>

                      {/* Column 1: Independent New Image Name */}
                      <td className="px-3 py-1.5 border-e border-slate-100 dark:border-slate-800 align-middle">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span
                              dir="auto"
                              className={`font-mono text-xs truncate ${
                                rowErrs.length > 0
                                  ? 'text-red-700 dark:text-red-300 font-semibold'
                                  : rawLine.trim()
                                  ? 'text-slate-900 dark:text-slate-100 font-semibold'
                                  : 'text-slate-400 italic'
                              }`}
                              title={previewOutName || rawLine}
                            >
                              {rawLine.trim() ? previewOutName : t(lang, 'emptyNamePlaceholder')}
                            </span>
                          </div>
                          {rowErrs.length > 0 && (
                            <span className="text-[10px] text-red-600 dark:text-red-400 truncate">
                              {rowErrs.includes('duplicate_name')
                                ? t(lang, 'dupTag')
                                : rowErrs.includes('invalid_chars')
                                ? t(lang, 'invalidCharsTag')
                                : rowErrs.includes('empty_name')
                                ? t(lang, 'emptyTag')
                                : t(lang, 'mismatchTag')}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Column 2: Current Image Name + Fixed ImageID + Reorder Controls */}
                      <td className="px-3 py-1.5 border-e border-slate-100 dark:border-slate-800 align-middle">
                        {slot ? (
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                              <div className="min-w-0">
                                <div
                                  dir="auto"
                                  className="font-medium text-slate-800 dark:text-slate-100 truncate"
                                  title={formatWithExtension(slot.crop.name, ext)}
                                >
                                  {formatWithExtension(slot.crop.name, ext)}
                                </div>
                                <div className="text-[10px] font-mono tabular-nums text-slate-400 truncate">
                                  {t(lang, 'filterPage')} {slot.crop.pageNumber} · {slot.crop.outputWidthPx}×{slot.crop.outputHeightPx} · #{slot.imageId.slice(-5)}
                                </div>
                              </div>
                            </div>
                            <div
                              className="flex items-center gap-0.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={rowIdx === 0}
                                onClick={() => moveRowImageSlots(rowIdx, 'up')}
                                title={`${t(lang, 'moveUp')} (Alt+↑)`}
                                aria-label={`${t(lang, 'moveUp')} ${slot.crop.name}`}
                                className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={rowIdx >= rowCount - 1}
                                onClick={() => moveRowImageSlots(rowIdx, 'down')}
                                title={`${t(lang, 'moveDown')} (Alt+↓)`}
                                aria-label={`${t(lang, 'moveDown')} ${slot.crop.name}`}
                                className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">
                            {t(lang, 'emptyImageSlot')}
                          </span>
                        )}
                      </td>

                      {/* Column 3: Image Preview Thumbnail */}
                      <td className="px-3 py-1 border-e border-slate-100 dark:border-slate-800 text-center align-middle">
                        {slot ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewImageId(slot.imageId);
                              setPreviewZoom(1);
                              setPreviewPan({ x: 0, y: 0 });
                            }}
                            title={t(lang, 'clickToZoomPreview')}
                            className="inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 checkerboard-bg overflow-hidden p-0.5 hover:border-blue-500 transition-colors"
                            style={{
                              height: `${Math.max(36, rowHeightPx - 14)}px`,
                              maxWidth: `${Math.max(56, colWidths[2] - 24)}px`,
                              minWidth: '40px',
                            }}
                          >
                            {slot.crop.thumbnailDataUrl ? (
                              <img
                                src={slot.crop.thumbnailDataUrl}
                                alt={slot.crop.name}
                                referrerPolicy="no-referrer"
                                className="max-w-full max-h-full w-auto h-auto object-contain"
                              />
                            ) : (
                              <Eye className="w-4 h-4 text-slate-400" />
                            )}
                          </button>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-700">—</span>
                        )}
                      </td>

                      {/* Column 4: Temporary Delete from Mapping */}
                      <td
                        className="px-3 py-1 text-center align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {slot ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteSlotAt(rowIdx)}
                            title={t(lang, 'removeFromMappingTooltip')}
                            aria-label={`${t(lang, 'removeFromMapping')} ${slot.crop.name}`}
                            className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-700">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        </div>

        {/* 5. Footer Controls */}
        <div className="px-3 mode-sm:px-5 py-2 mode-sm:py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetOriginalOrder}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <ListRestart className="w-3.5 h-3.5" />
              <span>{t(lang, 'resetOriginalOrder')}</span>
            </button>

            {canUndoLastRename && (
              <button
                type="button"
                onClick={onUndoLastRename}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{t(lang, 'undoCommittedRename')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              {t(lang, 'cancel')}
            </button>
            <button
              type="button"
              onClick={handleRequestConfirmRename}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{t(lang, 'confirmRenameBtn')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Independent Zoomable & Pannable Lightbox Image Preview */}
      {previewCrop && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewCrop.name}
          className="fixed inset-0 z-[60] bg-slate-950/85 flex items-center justify-center p-3 sm:p-6"
          onClick={() => setPreviewImageId(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-4xl h-[86dvh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {formatWithExtension(previewCrop.name, getCropExtension(previewCrop.format))}
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  ({previewCrop.outputWidthPx} × {previewCrop.outputHeightPx} px)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))}
                  aria-label={t(lang, 'zoomOut')}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="font-mono tabular-nums text-xs px-1.5 min-w-[46px] text-center">
                  {Math.round(previewZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
                  aria-label={t(lang, 'zoomIn')}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewZoom(1);
                    setPreviewPan({ x: 0, y: 0 });
                  }}
                  aria-label={t(lang, 'resetView')}
                  className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewImageId(null)}
                  aria-label={t(lang, 'close')}
                  className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 ms-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.15 : -0.15;
                setPreviewZoom((z) => Math.max(0.25, Math.min(4, +(z + delta).toFixed(2))));
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                previewDragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origPanX: previewPan.x,
                  origPanY: previewPan.y,
                };
              }}
              onPointerMove={(e) => {
                const drag = previewDragRef.current;
                if (!drag) return;
                setPreviewPan({
                  x: drag.origPanX + (e.clientX - drag.startX),
                  y: drag.origPanY + (e.clientY - drag.startY),
                });
              }}
              onPointerUp={() => {
                previewDragRef.current = null;
              }}
              onPointerCancel={() => {
                previewDragRef.current = null;
              }}
              className="flex-1 min-h-0 overflow-hidden checkerboard-bg flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
            >
              {previewCrop.thumbnailDataUrl && (
                <img
                  src={previewCrop.thumbnailDataUrl}
                  alt={previewCrop.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  style={{
                    transform: `translate(${previewPan.x}px, ${previewPan.y}px) scale(${previewZoom})`,
                  }}
                  className="max-w-[90%] max-h-[90%] object-contain shadow-lg transition-transform duration-75"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Extra Unmatched Names Confirmation Modal */}
      {extraNamesPromptOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t(lang, 'extraNamesModalTitle')}
          className="fixed inset-0 z-[60] bg-slate-950/75 flex items-center justify-center p-3 sm:p-5"
          onClick={() => setExtraNamesPromptOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-lg max-h-[82dvh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {t(lang, 'extraNamesModalTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setExtraNamesPromptOpen(false)}
                aria-label={t(lang, 'close')}
                className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3 overflow-y-auto min-h-0">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(lang, 'extraNamesModalDesc')}
              </p>

              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 divide-y divide-amber-200/70 dark:divide-amber-900/50 max-h-56 overflow-y-auto">
                {validation.extraUnmatchedNames.map((item) => (
                  <div
                    key={item.rowIndex}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300 shrink-0">
                      {t(lang, 'extraNamesLinePrefix')} {item.rowIndex + 1}
                    </span>
                    <span
                      dir="auto"
                      className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate"
                      title={item.text}
                    >
                      {item.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setExtraNamesPromptOpen(false);
                  textareaRef.current?.focus({ preventScroll: true });
                }}
                className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                {t(lang, 'extraNamesGoBackBtn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setExtraNamesPromptOpen(false);
                  setConfirmPreviewOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t(lang, 'extraNamesContinueBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Final Confirmation Preview Modal (Current -> New Name with Progress) */}
      {confirmPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t(lang, 'confirmPreviewModalTitle')}
          className="fixed inset-0 z-[60] bg-slate-950/75 flex items-center justify-center p-3 sm:p-5"
          onClick={() => {
            if (!isExecutingRename) setConfirmPreviewOpen(false);
          }}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-2xl max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {t(lang, 'confirmPreviewModalTitle')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t(lang, 'confirmPreviewModalDesc')} ({validation.mappings.length})
                </p>
              </div>
              <button
                type="button"
                disabled={isExecutingRename}
                onClick={() => setConfirmPreviewOpen(false)}
                aria-label={t(lang, 'close')}
                className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {renameErrorMsg && (
              <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{renameErrorMsg}</span>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-3 py-2 text-start font-semibold">{t(lang, 'colImagePreview')}</th>
                    <th className="px-3 py-2 text-start font-semibold">{t(lang, 'colCurrentImageName')}</th>
                    <th className="px-2 py-2 text-center w-8" />
                    <th className="px-3 py-2 text-start font-semibold">{t(lang, 'colNewImageName')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {validation.mappings.map((m) => (
                    <tr key={m.imageId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2">
                        <div className="w-10 h-10 rounded border border-slate-200 dark:border-slate-700 checkerboard-bg flex items-center justify-center overflow-hidden p-0.5">
                          {m.crop.thumbnailDataUrl && (
                            <img
                              src={m.crop.thumbnailDataUrl}
                              alt={m.crop.name}
                              referrerPolicy="no-referrer"
                              className="max-w-full max-h-full object-contain"
                            />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">
                        {m.currentFileName}
                      </td>
                      <td className="px-2 py-2 text-center text-slate-400">
                        <ArrowRight className="w-3.5 h-3.5 mx-auto rtl:rotate-180" />
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                        {m.newFileName}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {renameProgress && (
              <div className="px-4 sm:px-5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span>{t(lang, 'renameProgressLabel')}</span>
                  <span className="font-mono tabular-nums">
                    {renameProgress.done} / {renameProgress.total}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{
                      width: `${Math.round((renameProgress.done / Math.max(1, renameProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex justify-end gap-2">
              <button
                type="button"
                disabled={isExecutingRename}
                onClick={() => setConfirmPreviewOpen(false)}
                className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={isExecutingRename}
                onClick={handleExecuteRename}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t(lang, 'executeRenameBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
