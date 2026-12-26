import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { nextTabIndex } from "../engine/a11y";
import { buildExport, EXPORT_FORMATS, type ExportFormat } from "../engine/export";
import type { SpringParams } from "../engine/spring";

type CopyStatus = "idle" | "copied" | "failed";

/** Code export: one tab per platform, a metadata badge and one-click copy. */
export default function ExportPanel({ params, impulse }: { params: SpringParams; impulse: number }) {
  const [format, setFormat] = useState<ExportFormat>("linear");
  const [status, setStatus] = useState<CopyStatus>("idle");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { code, meta } = useMemo(() => buildExport(format, params, { initialVelocity: impulse }), [format, params, impulse]);
  const label = EXPORT_FORMATS.find((f) => f.id === format)!.label;

  // The confirmation belongs to the snippet that was copied, so it clears when the snippet changes.
  useEffect(() => setStatus("idle"), [code]);
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), 1600);
    return () => clearTimeout(timer);
  }, [status]);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextTabIndex(EXPORT_FORMATS.findIndex((f) => f.id === format), e.key, EXPORT_FORMATS.length);
    if (next === null) return;
    e.preventDefault();
    setFormat(EXPORT_FORMATS[next]!.id);
    tabRefs.current[next]?.focus();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };

  return (
    <section className="panel" aria-label="Code export">
      <div className="panel-head export-head">
        <span className="panel-title">Code export</span>
        <div className="tabs" role="tablist" aria-label="Export format" onKeyDown={onTabKey}>
          {EXPORT_FORMATS.map((f, i) => (
            <button
              key={f.id}
              ref={(el) => { tabRefs.current[i] = el; }}
              id={`export-tab-${f.id}`}
              className="tab"
              role="tab"
              aria-selected={format === f.id}
              aria-controls="export-panel"
              tabIndex={format === f.id ? 0 : -1}
              onClick={() => setFormat(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-body" id="export-panel" role="tabpanel" aria-labelledby={`export-tab-${format}`}>
        <pre className="code" tabIndex={0} aria-label={`${label} code`}>{code}</pre>
        <div className="export-foot">
          <span className="export-meta num">
            {meta.map((m) => <span key={m}>{m}</span>)}
          </span>
          <span className="sr-only" role="status">
            {status === "copied" ? `${label} code copied to clipboard` : status === "failed" ? "Clipboard unavailable. Select the code to copy it" : ""}
          </span>
          <button className={`btn${status === "copied" ? " confirmed" : ""}`} onClick={copy} aria-label={`Copy ${label} code`}>
            {status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy"}
          </button>
        </div>
      </div>
    </section>
  );
}
