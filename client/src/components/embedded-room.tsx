import type { ReactNode } from "react";
import { ArrowUpRight, Clock, Copy, FileText, Layers3, RefreshCw, Type, Wifi, WifiOff } from "lucide-react";
import { CONTENT_TTL_MS, MAX_CLIP_LENGTH } from "@shared/room";
import type { DemoDevice, DemoEvent } from "@shared/demo";
import "./embedded-room.css";

export interface EmbeddedClip {
  content: string;
  updatedAt: string;
  expiresIn: { expiresAt: string | null };
}
type Status = Extract<DemoEvent, { type: "status" }>;

interface EmbeddedRoomProps {
  device: DemoDevice;
  code: string;
  status: Status;
  draft: string;
  now: number;
  clips: EmbeddedClip[];
  files: ReactNode;
  showingFiles: boolean;
  showFiles: (files: boolean) => void;
  setDraft: (text: string) => void;
  send: () => void;
  copy: (clip: EmbeddedClip) => Promise<boolean>;
  busy: boolean;
  alert: string;
  arrival: number;
  retry: () => void;
  clear: () => void;
}

export function EmbeddedRoom(props: EmbeddedRoomProps) {
  const { status, clips, showingFiles, draft, busy, arrival, device } = props;
  const [latest, ...earlier] = clips;
  const state = {
    connecting: "Connecting…",
    connected: "Connected",
    reconnecting: "Reconnecting…",
    unavailable: "Connection unavailable",
    ended: "Session ended",
  }[status.state];
  const disabled = status.state !== "connected";

  function clipView(clip: EmbeddedClip) {
    const remaining = Math.max(0, Date.parse(clip.expiresIn.expiresAt ?? "") - props.now);
    const seconds = Math.ceil(remaining / 1000);
    const lifetime = Math.min(100, remaining / CONTENT_TTL_MS * 100);
    return (
      <div className="embed-clip">
        <span className="embed-clip-kind"><Type size={13} /> Text</span>
        <p tabIndex={0}>{clip.content}</p>
        <div className="embed-clip-actions">
          <span><Clock size={13} /> {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} left</span>
          <button className="embed-secondary" type="button" onClick={async event => {
          const text = event.currentTarget.closest(".embed-clip")?.querySelector("p");
          if (await props.copy(clip) || !text?.isConnected) return;
          const range = document.createRange();
          range.selectNodeContents(text);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }}
          aria-label="Copy clip"><Copy size={14} /> Copy</button>
        </div>
        <div className="embed-lifetime" aria-hidden="true"><span style={{ width: lifetime + "%" }} /></div>
      </div>
    );
  }

  return (
    <main className="clipme-embed" data-device={device} aria-label={"ClipMe " + (device === "mobile" ? "phone" : "laptop")}>
      <header className="embed-header">
        <div className="embed-brand">
          <span className="embed-mark"><Layers3 size={19} aria-hidden="true" /></span>
          <div><h1>Clip<em>Me</em></h1><p>Room <b>{props.code}</b></p></div>
        </div>
        <div className="embed-status" role="status" data-connected={!disabled}>
          {disabled ? <WifiOff size={15} /> : <Wifi size={15} />}
          <span>{state}</span>{status.peer && <span className="embed-peer">· Peer ready</span>}
        </div>
      </header>
      <div className="embed-tabs" role="group" aria-label="Sharing mode">
        <button aria-pressed={!showingFiles} onClick={() => props.showFiles(false)}><Type size={14} aria-hidden="true" /> Text Sharing</button>
        <button aria-pressed={showingFiles} onClick={() => props.showFiles(true)}><FileText size={14} /> Files</button>
      </div>
      {status.state === "connecting" ? (
        <div className="embed-skeleton" role="status" aria-label="Opening temporary room"><span /><span /></div>
      ) : status.state === "ended" || status.state === "unavailable" ? (
        <div className="embed-panel embed-action">
          <p>{status.state === "ended" ? "Reset the portfolio demo to start a new room." : "ClipMe could not connect. The server may still be waking up."}</p>
          {status.state === "unavailable" && <button className="embed-secondary" onClick={props.retry}><RefreshCw size={14} /> Retry</button>}
        </div>
      ) : (
        <>
          {status.state === "reconnecting" && <div className="embed-footer"><button className="embed-secondary" onClick={props.retry}><RefreshCw size={14} /> Retry connection</button></div>}
          <div className="embed-grid" hidden={showingFiles}>
            <section className="embed-panel embed-send" aria-label="Send text">
              <label htmlFor="embed-draft"><span className="embed-panel-icon"><Type size={15} aria-hidden="true" /></span> Send text</label>
              <div className="embed-composer"><textarea id="embed-draft" value={draft} onChange={event => props.setDraft(event.target.value)}
                maxLength={MAX_CLIP_LENGTH} placeholder="Type or paste text" /></div>
              <button className="embed-primary" type="button" onClick={props.send} disabled={disabled || busy || !draft.trim()}>
                {busy ? "Working…" : "Sync now"} <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            </section>
            <section className="embed-panel embed-receive" aria-label="Received content">
              <div className="embed-panel-heading">
                <h2><span className="embed-panel-icon"><Layers3 size={15} aria-hidden="true" /></span> Recent content</h2>
                {latest && <button className="embed-secondary" disabled={disabled || busy} onClick={props.clear}>Clear</button>}
              </div>
              {latest ? (
                <div key={latest.updatedAt} className={arrival ? "embed-arrival" : undefined}>{clipView(latest)}</div>
              ) : <p className="embed-empty">Text shared in this room appears here.</p>}
              {earlier.length > 0 && <details className="embed-history">
                <summary>Earlier clips ({earlier.length})</summary>
                <ul>{earlier.map(clip => <li key={clip.updatedAt + clip.content}>{clipView(clip)}</li>)}</ul>
              </details>}
            </section>
          </div>
          <div className="embed-files" hidden={!showingFiles}>{props.files}</div>
        </>
      )}
      <footer className="embed-footer">
        <details><summary>Temporary storage</summary><p>Text and files expire within 15 minutes. The demo room closes after 30 minutes.</p></details>
        {props.alert && <span role="status" aria-live="polite">{props.alert}</span>}
      </footer>
    </main>
  );
}
