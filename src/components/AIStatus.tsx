import type { CSSProperties } from "react";
import { formatModelSize } from "../core/registry";
import { useAIState } from "../provider/LocalAIProvider";

export interface AIStatusProps {
  /** List every model with its download progress. */
  detailed?: boolean;
  className?: string;
  style?: CSSProperties;
}

const LABELS = {
  idle: "Starting…",
  initializing: "Detecting device…",
  ready: "Ready",
  error: "Unavailable",
} as const;

const styles = {
  root: {
    font: "13px/1.4 system-ui, sans-serif",
    color: "inherit",
    display: "grid",
    gap: 6,
  } as CSSProperties,
  row: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } as CSSProperties,
  dot: (ok: boolean, bad: boolean): CSSProperties => ({
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: bad ? "#d14343" : ok ? "#2f9e5b" : "#c9a227",
    flex: "none",
  }),
  muted: { opacity: 0.65 } as CSSProperties,
  bar: {
    height: 4,
    borderRadius: 2,
    background: "rgba(127,127,127,.25)",
    overflow: "hidden",
    minWidth: 80,
    flex: 1,
  } as CSSProperties,
  fill: (pct: number): CSSProperties => ({
    height: "100%",
    width: `${pct}%`,
    background: "currentColor",
    opacity: 0.6,
  }),
};

/** Compact status of the local AI runtime: backend, memory and model downloads. */
export function AIStatus({ detailed = false, className, style }: AIStatusProps) {
  const state = useAIState();
  const models = Object.values(state.models);

  return (
    <div
      className={className}
      style={{ ...styles.root, ...style }}
      role="status"
      aria-live="polite"
    >
      <div style={styles.row}>
        <span style={styles.dot(state.status === "ready", state.status === "error")} aria-hidden />
        <strong>Local AI: {LABELS[state.status]}</strong>
        {state.backend && <span style={styles.muted}>{state.backend.toUpperCase()}</span>}
        {state.memoryUsage > 0 && (
          <span style={styles.muted}>{formatModelSize(state.memoryUsage)} loaded</span>
        )}
      </div>
      {state.error && <div style={styles.muted}>{state.error.message}</div>}
      {detailed &&
        models.map((m) => {
          const pct = m.state === "ready" ? 100 : Math.round(m.progress?.progress ?? 0);
          return (
            <div key={`${m.skill}:${m.tier}`} style={styles.row}>
              <span style={styles.dot(m.state === "ready", m.state === "error")} aria-hidden />
              <span>
                {m.skill}{" "}
                <span style={styles.muted}>
                  · {m.tier} · {m.model.split("/").pop()}
                </span>
              </span>
              {m.state === "loading" && (
                <span
                  style={styles.bar}
                  role="progressbar"
                  aria-label={`${m.skill} ${m.tier} model download`}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ ...styles.fill(pct), display: "block" }} />
                </span>
              )}
              <span style={styles.muted}>
                {m.state === "error"
                  ? m.error?.message
                  : m.state === "ready"
                    ? formatModelSize(m.sizeMB)
                    : `${pct}%`}
              </span>
            </div>
          );
        })}
    </div>
  );
}
