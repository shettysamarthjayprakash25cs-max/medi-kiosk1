import { useEffect } from 'react';
import { Download, ExternalLink, FileText, X } from 'lucide-react';
import type { GeneratedPdfResult } from '../lib/pdfGenerator';

interface PdfPreviewModalProps {
  pdf: GeneratedPdfResult | null;
  onClose: () => void;
}

export function PdfPreviewModal({ pdf, onClose }: PdfPreviewModalProps) {
  useEffect(() => {
    return () => {
      if (pdf?.blobUrl) {
        URL.revokeObjectURL(pdf.blobUrl);
      }
    };
  }, [pdf]);

  if (!pdf) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="PDF Document Preview"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl h-[88vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-5 h-5 text-blue-700 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">{pdf.title}</h3>
              <p className="text-xs text-slate-500 font-mono truncate">{pdf.fileName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={pdf.blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Tab
            </a>
            <button
              type="button"
              onClick={pdf.download}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-100 relative overflow-hidden flex flex-col">
          <iframe
            src={pdf.blobUrl}
            title={pdf.title}
            className="w-full h-full border-0 flex-1 bg-white"
          />
          <div className="sm:hidden p-3 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-600">
              Mobile browser? Tap Download PDF to save or open directly.
            </span>
            <button
              type="button"
              onClick={pdf.download}
              className="px-3.5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
            >
              Save PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
