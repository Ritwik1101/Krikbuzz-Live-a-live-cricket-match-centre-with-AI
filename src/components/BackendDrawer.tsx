import { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { fetchBackendFiles } from '../api.ts';
import type { BackendFile } from '../types.ts';

interface BackendDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function BackendDrawer({ open, onClose }: BackendDrawerProps) {
  const [files, setFiles] = useState<BackendFile[]>([]);
  const [selected, setSelected] = useState<string>('backend/main.py');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void fetchBackendFiles()
      .then((res) => {
        setFiles(res.files);
        if (res.files.length > 0 && !res.files.some((f) => f.name === selected)) {
          setSelected(res.files[0].name);
        }
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;
  const activeFile = files.find((f) => f.name === selected) ?? files[0];

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.name.split('/').pop() ?? activeFile.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40"
      role="dialog"
      aria-modal="true"
      aria-label="Python FastAPI backend mirror"
    >
      <div className="flex-1" onClick={onClose} />
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Python FastAPI Backend Mirror</h2>
            <p className="text-xs text-slate-500">
              Identical REST, WebSocket replay, auth, and in-memory fan-out hub.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close backend code drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-6 py-3">
          <div className="flex gap-1 overflow-x-auto">
            {files.map((f) => (
              <button
                key={f.name}
                type="button"
                onClick={() => setSelected(f.name)}
                className={`rounded px-2.5 py-1 font-mono text-xs whitespace-nowrap shrink-0 ${
                  activeFile?.name === f.name
                    ? 'bg-white font-semibold text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.name}
              </button>
            ))}
          </div>

          {activeFile && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto bg-slate-950 p-5">
          {loading ? (
            <p className="font-mono text-xs text-slate-400">Loading backend files...</p>
          ) : (
            <pre className="font-mono text-xs leading-relaxed text-slate-100">
              {activeFile?.content ?? 'No files available.'}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
