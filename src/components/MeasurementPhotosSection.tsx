import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  ImagePlus,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiRequest, fetchAuthenticatedImageBlobUrl } from '../lib/api';
import { formatDateDDMMYYYY, todayISO } from '../../shared/types';
import { Button, ConfirmDialog, FieldLabel, Input, Modal } from './ui/Primitives';

export interface MeasurementPhotoRecord {
  id: string;
  doc_no: string;
  doc_date: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  notes: string;
  thumbDataUrl: string;
  created_by: string;
  created_at: string;
}

interface PendingUploadItem {
  id: string;
  file: File;
  fileName: string;
  previewUrl: string;
  notes: string;
}

/**
 * Compresses a measurement sheet photo client-side into a crisp, high-legibility JPEG
 * (max 1600px) plus a fast-loading thumbnail so handwritten numbers stay sharp while
 * uploading quickly and persisting permanently in Google Sheets.
 */
async function compressMeasurementImage(file: File): Promise<{
  imageBase64: string;
  thumbDataUrl: string;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to read image "${file.name}".`));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) throw new Error('Invalid image dimensions.');

    // Main full-res legible copy (max 1600px on longest side)
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to process image in browser.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    // Step quality down gently if needed to stay cleanly under ~750 KB
    let quality = 0.82;
    let mainDataUrl = canvas.toDataURL('image/jpeg', quality);
    while (mainDataUrl.length > 980_000 && quality > 0.45) {
      quality -= 0.1;
      mainDataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    // Compact thumbnail (max 380px) for instant gallery rendering
    const thumbScale = Math.min(1, 380 / Math.max(srcW, srcH));
    const thumbW = Math.max(1, Math.round(srcW * thumbScale));
    const thumbH = Math.max(1, Math.round(srcH * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const tCtx = thumbCanvas.getContext('2d');
    let thumbDataUrl = '';
    if (tCtx) {
      tCtx.fillStyle = '#FFFFFF';
      tCtx.fillRect(0, 0, thumbW, thumbH);
      tCtx.drawImage(img, 0, 0, thumbW, thumbH);
      thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.62);
      if (thumbDataUrl.length > 30_000) {
        thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.45);
      }
    }

    return {
      imageBase64: mainDataUrl,
      thumbDataUrl,
      width: outW,
      height: outH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function MeasurementPhotosSection({
  projectId,
  photos,
  onChanged,
  onNotify,
  externalTriggerCount = 0,
}: {
  projectId: string;
  photos: MeasurementPhotoRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
  externalTriggerCount?: number;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Upload modal state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [pendingItems, setPendingItems] = useState<PendingUploadItem[]>([]);
  const [uploadDate, setUploadDate] = useState(todayISO());
  const [sharedNotes, setSharedNotes] = useState('');
  const [uploading, setUploading] = useState(false);

  // Lightbox viewer state
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [fullBlobUrls, setFullBlobUrls] = useState<Record<string, string>>({});
  const [loadingFullId, setLoadingFullId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  // Delete confirmation
  const [confirmDelete, setConfirmDelete] = useState<MeasurementPhotoRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (externalTriggerCount > 0) {
      setUploadDate(todayISO());
      setSharedNotes('');
      setShowUploadModal(true);
    }
  }, [externalTriggerCount]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      Object.values(fullBlobUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [fullBlobUrls]);

  const activePhoto = viewerIndex !== null ? photos[viewerIndex] || null : null;

  // Fetch full-resolution image whenever lightbox photo changes
  useEffect(() => {
    if (!activePhoto) return;
    setZoom(1);
    setRotation(0);

    if (fullBlobUrls[activePhoto.id]) return;

    let cancelled = false;
    setLoadingFullId(activePhoto.id);
    fetchAuthenticatedImageBlobUrl(
      `/api/projects/${projectId}/measurement-photos/${activePhoto.id}/file`
    )
      .then(({ blobUrl }) => {
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        setFullBlobUrls((prev) => ({ ...prev, [activePhoto.id]: blobUrl }));
      })
      .catch((err) => {
        if (!cancelled) onNotify((err as Error).message, 'error');
      })
      .finally(() => {
        if (!cancelled) setLoadingFullId((curr) => (curr === activePhoto.id ? null : curr));
      });

    return () => {
      cancelled = true;
    };
  }, [activePhoto?.id, projectId]);

  // Keyboard shortcuts while lightbox is open
  useEffect(() => {
    if (viewerIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewerIndex(null);
      else if (e.key === 'ArrowRight' && photos.length > 1) {
        setViewerIndex((idx) => (idx === null ? null : (idx + 1) % photos.length));
      } else if (e.key === 'ArrowLeft' && photos.length > 1) {
        setViewerIndex((idx) => (idx === null ? null : (idx - 1 + photos.length) % photos.length));
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(3.5, Number((z + 0.4).toFixed(2))));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, Number((z - 0.4).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewerIndex, photos.length]);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const validFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (validFiles.length === 0) {
      onNotify('Please select image files (JPG, PNG, or WebP).', 'error');
      return;
    }
    const items: PendingUploadItem[] = validFiles.slice(0, 10).map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      fileName: file.name || `Measurement_${todayISO()}.jpg`,
      previewUrl: URL.createObjectURL(file),
      notes: '',
    }));
    setPendingItems((prev) => [...prev, ...items]);
    setShowUploadModal(true);
  };

  const closeUploadModal = () => {
    if (uploading) return;
    pendingItems.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPendingItems([]);
    setSharedNotes('');
    setShowUploadModal(false);
  };

  const removePendingItem = (id: string) => {
    setPendingItems((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleUploadAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingItems.length === 0) {
      onNotify('Choose at least one photo to upload.', 'error');
      return;
    }
    setUploading(true);
    let uploadedCount = 0;
    try {
      for (const item of pendingItems) {
        const compressed = await compressMeasurementImage(item.file);
        await apiRequest(`/api/projects/${projectId}/measurement-photos`, {
          method: 'POST',
          body: {
            fileName: item.fileName.replace(/\.[^.]+$/, '') + '.jpg',
            imageBase64: compressed.imageBase64,
            thumbDataUrl: compressed.thumbDataUrl,
            width: compressed.width,
            height: compressed.height,
            docDate: uploadDate,
            notes: item.notes.trim() || sharedNotes.trim(),
          },
        });
        uploadedCount += 1;
      }
      pendingItems.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setPendingItems([]);
      setSharedNotes('');
      setShowUploadModal(false);
      await onChanged();
      onNotify(
        uploadedCount === 1
          ? 'Measurement photo saved.'
          : `${uploadedCount} measurement photos saved.`
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
      if (uploadedCount > 0) {
        await onChanged();
      }
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/projects/${projectId}/measurement-photos/${confirmDelete.id}`, {
        method: 'DELETE',
      });
      if (viewerIndex !== null && photos[viewerIndex]?.id === confirmDelete.id) {
        setViewerIndex(null);
      }
      setConfirmDelete(null);
      await onChanged();
      onNotify('Measurement photo removed.');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownloadActive = () => {
    if (!activePhoto) return;
    const url = fullBlobUrls[activePhoto.id] || activePhoto.thumbDataUrl;
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = activePhoto.fileName || `${activePhoto.doc_no}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-3">
      {/* Hidden native inputs for instant gallery pick or direct mobile camera snap */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Measurement Sheet Photos Strip */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3">
          <div>
            <h4 className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-[#15803D]" />
              Measurement Sheet Photos ({photos.length})
            </h4>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Snap or upload pictures of your handwritten site measurements to view and zoom anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => cameraInputRef.current?.click()}
            >
              <Camera className="w-3.5 h-3.5" />
              Take Photo
            </Button>
            <Button
              type="button"
              variant="success"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              Upload Photos
            </Button>
          </div>
        </div>

        {photos.length === 0 ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-lg border border-dashed border-slate-300 bg-white hover:border-[#15803D] hover:bg-emerald-50/30 transition-all duration-150 active:scale-[0.99] py-6 px-4 flex flex-col items-center justify-center gap-1.5 cursor-pointer text-center"
          >
            <div className="w-9 h-9 rounded-full bg-emerald-50 text-[#15803D] flex items-center justify-center">
              <ImagePlus className="w-4 h-4" />
            </div>
            <p className="text-xs font-semibold text-slate-800">
              Tap to upload handwritten measurement photos
            </p>
            <p className="text-[11px] text-slate-500">
              Select one or multiple pictures (JPG, PNG, WebP) — saved permanently to this project
            </p>
          </button>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {photos.map((photo, idx) => (
              <div
                key={photo.id}
                className="group bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs hover:shadow-md hover:border-slate-300 transition-all duration-150 flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => setViewerIndex(idx)}
                  className="relative aspect-[4/3] w-full bg-slate-100 overflow-hidden cursor-pointer focus:outline-none active:scale-[0.99] transition-transform"
                  title="Tap to view & zoom"
                >
                  {photo.thumbDataUrl ? (
                    <img
                      src={photo.thumbDataUrl}
                      alt={photo.notes || photo.fileName}
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <Camera className="w-6 h-6" />
                    </div>
                  )}
                  <span className="absolute bottom-1.5 right-1.5 bg-slate-900/75 text-white text-[10px] font-medium px-2 py-0.5 rounded-md backdrop-blur-xs opacity-90 group-hover:opacity-100">
                    Tap to zoom
                  </span>
                </button>
                <div className="p-2.5 flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setViewerIndex(idx)}
                    className="min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {photo.notes || photo.fileName}
                    </p>
                    <p className="text-[10px] text-slate-500 font-num mt-0.5 truncate">
                      {formatDateDDMMYYYY(photo.doc_date)} · {photo.doc_no}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(photo)}
                    className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer shrink-0"
                    title="Delete photo"
                    aria-label="Delete photo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Upload Measurement Photos Modal */}
      <Modal
        open={showUploadModal}
        onClose={closeUploadModal}
        title="Add Measurement Sheet Photos"
        subtitle="Photos are automatically optimized for clarity and saved permanently to this project."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUploadAll} className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => cameraInputRef.current?.click()}
            >
              <Camera className="w-3.5 h-3.5" />
              Take Photo
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              Choose from Gallery
            </Button>
          </div>

          {pendingItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 py-8 px-4 text-center text-xs text-slate-500">
              Select one or more measurement pictures above to preview and upload.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {pendingItems.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-2 rounded-lg border border-slate-200 bg-slate-50/60"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.fileName}
                    className="w-14 h-14 rounded-md object-cover border border-slate-200 shrink-0 bg-white"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <p className="text-xs font-medium text-slate-800 truncate">
                      {idx + 1}. {item.fileName}
                    </p>
                    <Input
                      value={item.notes}
                      onChange={(e) =>
                        setPendingItems((prev) =>
                          prev.map((p) => (p.id === item.id ? { ...p, notes: e.target.value } : p))
                        )
                      }
                      placeholder="Label (e.g., Hall & Kitchen, Page 1)..."
                      className="min-h-[32px] py-1 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removePendingItem(item.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer shrink-0"
                    aria-label="Remove selected photo"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Measurement Date</FieldLabel>
              <Input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel>Common Note (Optional)</FieldLabel>
              <Input
                value={sharedNotes}
                onChange={(e) => setSharedNotes(e.target.value)}
                placeholder="e.g., 1st Floor Windows"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="secondary" onClick={closeUploadModal} disabled={uploading}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="success"
              disabled={uploading || pendingItems.length === 0}
            >
              <ImagePlus className="w-4 h-4" />
              {uploading
                ? 'Saving...'
                : pendingItems.length > 1
                ? `Save ${pendingItems.length} Photos`
                : 'Save Photo'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Full-Screen Zoom & Rotate Photo Lightbox */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-[65] bg-slate-950/92 backdrop-blur-xs flex flex-col animate-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Measurement photo viewer"
        >
          {/* Top toolbar */}
          <div className="flex items-center justify-between gap-2 px-3 sm:px-5 py-3 border-b border-white/10 text-white shrink-0">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold truncate">
                {activePhoto.notes || activePhoto.fileName}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                {formatDateDDMMYYYY(activePhoto.doc_date)} · {activePhoto.doc_no}
                {photos.length > 1 ? ` · ${(viewerIndex ?? 0) + 1} / ${photos.length}` : ''}
              </p>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.35).toFixed(2))))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer active:scale-95"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-num text-white transition-colors cursor-pointer hidden sm:inline-flex"
                title="Reset zoom"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.35).toFixed(2))))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer active:scale-95"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer active:scale-95"
                title="Rotate 90°"
                aria-label="Rotate 90 degrees"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleDownloadActive}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer active:scale-95"
                title="Download photo"
                aria-label="Download photo"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewerIndex(null)}
                className="p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer active:scale-95 ml-1"
                title="Close"
                aria-label="Close viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Image Stage */}
          <div className="relative flex-1 overflow-auto flex items-center justify-center p-4 sm:p-6">
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setViewerIndex((idx) =>
                      idx === null ? null : (idx - 1 + photos.length) % photos.length
                    )
                  }
                  className="fixed left-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 cursor-pointer transition-all active:scale-95"
                  aria-label="Previous photo"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setViewerIndex((idx) => (idx === null ? null : (idx + 1) % photos.length))
                  }
                  className="fixed right-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 cursor-pointer transition-all active:scale-95"
                  aria-label="Next photo"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}

            <div className="relative flex items-center justify-center">
              <img
                src={fullBlobUrls[activePhoto.id] || activePhoto.thumbDataUrl}
                alt={activePhoto.notes || activePhoto.fileName}
                onDoubleClick={() => setZoom((z) => (z > 1.2 ? 1 : 2))}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                }}
                className="max-h-[78vh] max-w-[92vw] object-contain rounded-lg shadow-2xl transition-transform duration-200 ease-out select-none cursor-zoom-in"
              />
              {loadingFullId === activePhoto.id && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-slate-900/80 text-white text-[11px] px-3 py-1.5 rounded-full flex items-center gap-2 border border-white/10">
                  <span className="w-3 h-3 rounded-full border-2 border-white/30 border-t-[#4ADE80] animate-spin" />
                  Loading full resolution...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete Measurement Photo?"
        message={`Remove "${confirmDelete?.notes || confirmDelete?.fileName || 'this photo'}" permanently from this project?`}
        confirmLabel="Delete Photo"
        danger
        loading={deleting}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
