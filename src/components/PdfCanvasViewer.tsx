import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from './ui/Primitives';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export function PdfCanvasViewer({ data }: { data: Uint8Array }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function renderAllPages() {
      setLoading(true);
      setError('');
      try {
        // Clone buffer so pdf.js worker transfer doesn't detach the caller's Uint8Array
        loadingTask = pdfjsLib.getDocument({ data: data.slice() });
        const pdfDoc = await loadingTask.promise;
        if (cancelled) return;
        setNumPages(pdfDoc.numPages);

        const host = containerRef.current;
        if (!host) return;
        host.innerHTML = '';

        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          const viewport = page.getViewport({ scale });

          const wrapper = document.createElement('div');
          wrapper.className = 'mb-3 last:mb-0 flex justify-center';

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = 'max-w-full h-auto bg-white shadow-sm rounded border border-slate-200';

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.scale(dpr, dpr);

          wrapper.appendChild(canvas);
          host.appendChild(wrapper);

          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message || 'Could not display this PDF.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    renderAllPages();

    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [data, scale]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs">
        <span className="font-num text-slate-600">
          {loading ? 'Rendering PDF...' : `${numPages} page${numPages === 1 ? '' : 's'}`}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
            disabled={scale <= 0.6}
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </Button>
          <span className="font-num text-xs font-medium text-slate-700 w-11 text-center">
            {Math.round(scale * 100)}%
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.2).toFixed(2))))}
            disabled={scale >= 2.4}
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {error ? (
        <div className="p-6 text-center rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          {error}
        </div>
      ) : (
        <div className="w-full max-h-[68vh] overflow-auto rounded-lg border border-slate-200 bg-slate-200/70 p-2 sm:p-3">
          {loading && (
            <div className="py-10 text-center text-xs text-slate-600">Loading PDF pages...</div>
          )}
          <div ref={containerRef} />
        </div>
      )}
    </div>
  );
}
