import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, ArrowUpRight, Check, Clipboard, Clock, Copy, Ellipsis, FileText, Image as ImageIcon, Layers3, LayoutGrid, Link2, List, LoaderCircle, Paperclip, Search, Share2, Type, X } from "lucide-react";
import { SAMPLE_FILE_NAME, SAMPLE_FILE_TEXT, type DemoDevice, type DemoEvent } from "@shared/demo";
import { CONTENT_TTL_MS, MAX_CLIP_LENGTH, MEBIBYTE } from "@shared/room";
import { formatSize, useRoomFiles, type SharedFile } from "@/hooks/use-room-files";
import { Progress } from "@/components/ui/progress";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ThemeToggle } from "@/components/theme-toggle";
import "./room-dashboard.css";

interface Clip {
  content: string;
  updatedAt: string;
  expiresIn: { expiresAt: string | null };
}

interface DashboardProps {
  tag: string;
  device?: DemoDevice;
  sampleRequest: number;
  requestedFilter: { files: boolean };
  notice?: string;
  onNotice?: (message: string) => void;
  onDemoEvent?: (event: DemoEvent) => void;
  accessToken: string | null;
  ready: boolean;
  online: boolean;
  connectionText: string;
  busy: boolean;
  sending: boolean;
  textSharedAt: number;
  draft: string;
  clips: Clip[];
  now: number;
  gate: ReactNode;
  setDraft: (text: string) => void;
  send: () => void;
  shareRoom: () => void;
  copy: (text: string, expiry?: number) => Promise<boolean>;
  clear: () => void;
}

const filters = ["All Clips", "Text", "Files", "Images", "Links"] as const;
type Filter = typeof filters[number];
const rasterTypes = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);

function linkFrom(text: string) {
  try {
    const url = new URL(text.trim());
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !/\s/.test(text.trim())) return url;
  } catch {
    // Most clipboard entries are plain text.
  }
}

function ImagePreview({ file, tag, accessToken, fallback, download, busy }: { file: SharedFile; tag: string; accessToken: string | null; fallback: ReactNode; download: () => void; busy: boolean }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (file.fileSize > 5 * MEBIBYTE || !rasterTypes.has(file.mimetype)) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const headers: HeadersInit = accessToken ? { "x-room-access": accessToken } : {};
    void fetch("/api/download/" + tag + "/" + file.fileId, { headers, signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Preview unavailable");
        return response.blob();
      })
      .then(data => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(new Blob([data], { type: file.mimetype }));
        setSrc(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [tag, accessToken, file.fileId, file.mimetype, file.fileSize]);

  return src ? <button className="dash-image-button" aria-label={"Download " + file.fileName} disabled={busy} onClick={download}>
    <img className="dash-image" src={src} alt={file.fileName} onError={() => setSrc("")} />
  </button> : fallback;
}

function Brand() {
  return <><span className="dash-brand-mark"><Layers3 aria-hidden="true" /></span><span>ClipMe</span></>;
}

export default function RoomDashboard(props: DashboardProps) {
  return (
    <main className="room-dashboard" data-embedded={props.device}>
      <header className="dash-header">
        {props.device ? <div className="dash-brand"><Brand /></div>
          : <Link href="/" className="dash-brand" aria-label="ClipMe home"><Brand /></Link>}
        <span className="dash-header-label">Cross-device clipboard</span>
        <div className="dash-header-actions">
          <div className="dash-room">
            <span className="dash-online" data-online={props.online} role="status" title={props.connectionText}>{props.online ? <i /> : <LoaderCircle className="dash-spinner" size={14} aria-hidden="true" />}{props.online ? "Connected" : props.connectionText}</span>
            <button className="dash-code" aria-label={"Copy room code " + (props.device ? props.tag.slice(-4) : props.tag)} onClick={() => void props.copy(props.device ? props.tag.slice(-4) : props.tag)}>
              <span className="dash-code-label">Room</span> <b>{props.device ? props.tag.slice(-4) : props.tag}</b><Copy size={16} />
            </button>
          </div>
          <button className="dash-outlined" aria-label="Share room" title="Share room" disabled={!props.ready} onClick={props.shareRoom}><Share2 size={20} aria-hidden="true" /> <span>Share Room</span></button>
          <span className="dash-theme"><ThemeToggle /></span>
        </div>
      </header>
      {props.ready ? <DashboardContent {...props} /> : props.gate}
    </main>
  );
}

function DashboardContent(props: DashboardProps) {
  const { tag, accessToken, draft, clips, now, busy } = props;
  const [filter, setFilter] = useState<Filter>("All Clips");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [staged, setStaged] = useState<File>();
  const [fileSharedAt, setFileSharedAt] = useState(0);
  const [showShared, setShowShared] = useState(false);
  const [dragging, setDragging] = useState(false);
  const knownClips = useRef<Set<string> | null>(null);
  const knownFiles = useRef<Set<string> | null>(null);
  const [arrivals, setArrivals] = useState<Map<string, number>>(new Map());
  const picker = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const roomFiles = useRoomFiles({ tag, accessToken, embedded: !!props.device, onNotice: props.onNotice,
    onDemoEvent: props.onDemoEvent, onUpload: () => { setStaged(undefined); setFileSharedAt(Date.now()); } });

  useEffect(() => {
    setFilter(props.requestedFilter.files ? "Files" : "All Clips");
  }, [props.requestedFilter]);

  useEffect(() => {
    if (!props.sampleRequest) return;
    setStaged(new File([SAMPLE_FILE_TEXT], SAMPLE_FILE_NAME, { type: "text/plain" }));
  }, [props.sampleRequest]);
  useEffect(() => {
    const added: string[] = [];
    const currentClips = new Set(clips.map(clip => "clip:" + clip.updatedAt + clip.content));
    if (knownClips.current) {
      currentClips.forEach(id => { if (!knownClips.current?.has(id)) added.push(id); });
    }
    knownClips.current = currentClips;
    if (roomFiles.filesQuery.data) {
      const currentFiles = new Set(roomFiles.filesQuery.data.files.map(file => "file:" + file.fileId));
      if (knownFiles.current) {
        currentFiles.forEach(id => { if (!knownFiles.current?.has(id)) added.push(id); });
      }
      knownFiles.current = currentFiles;
    }
    if (!added.length) return;
    const timestamp = Date.now();
    setArrivals(previous => {
      const next = new Map(Array.from(previous).filter(([, until]) => until > timestamp));
      added.forEach(id => next.set(id, timestamp + 1800));
      return next;
    });
  }, [clips, roomFiles.filesQuery.data]);

  const sharedAt = Math.max(props.textSharedAt, fileSharedAt);
  useEffect(() => {
    const remaining = sharedAt + 900 - Date.now();
    if (remaining <= 0) return;
    setShowShared(true);
    const timer = window.setTimeout(() => setShowShared(false), remaining);
    return () => window.clearTimeout(timer);
  }, [sharedAt]);

  const keyword = search.trim().toLowerCase();
  const uploading = roomFiles.transfer?.action === "Uploading";
  const sending = props.sending || uploading;
  const pending = busy || !!roomFiles.transfer;
  const cannotShare = pending || (!!props.device && !props.online);
  const canPaste = !draft.trim() && !staged && !sending && !showShared;

  function stage(files: FileList | File[]) {
    if (pending || !files.length) return;
    if (files.length > 1) {
      roomFiles.notify("Choose one file at a time.", true);
      return;
    }
    if (files[0].size > roomFiles.maxFileMiB * MEBIBYTE) {
      roomFiles.notify("Choose a file up to " + roomFiles.maxFileMiB + " MB.", true);
      return;
    }
    setStaged(files[0]);
  }

  function share() {
    if (cannotShare) return;
    if (draft.trim()) props.send();
    if (staged) roomFiles.upload(staged);
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.length > MAX_CLIP_LENGTH) {
        roomFiles.notify("Text exceeds 10,000 characters.", true);
        return;
      }
      if (text) props.setDraft(text);
      else roomFiles.notify("Your clipboard has no text. You can type or drop a file here.");
    } catch {
      roomFiles.notify("Clipboard access was blocked. Paste into the editor.", true);
    }
    composer.current?.focus();
  }

  const cards = [
    ...clips.map((clip, index) => {
      const link = linkFrom(clip.content);
      return { id: "clip:" + clip.updatedAt + clip.content, type: link ? "Links" as const : "Text" as const, created: Date.parse(clip.updatedAt),
        end: Date.parse(clip.expiresIn.expiresAt ?? ""), text: clip.content, clip, link, latest: index === 0 };
    }),
    ...roomFiles.files.map(file => ({
      id: "file:" + file.fileId, type: rasterTypes.has(file.mimetype) ? "Images" as const : "Files" as const,
      created: Date.parse(file.uploadedAt), end: Date.parse(file.expiresAt), text: file.fileName, file,
    })),
  ].sort((a, b) => b.created - a.created);
  const visible = cards.filter(card => (filter === "All Clips" || card.type === filter) && card.text.toLowerCase().includes(keyword));

  return <>
    <section className="dash-hero">
      <form className="dash-composer" data-dragging={dragging} data-sending={sending} aria-busy={sending}
        onSubmit={event => { event.preventDefault(); share(); }}
        onDragOver={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={event => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          setDragging(false);
          stage(event.dataTransfer.files);
        }}>
        <h2 className="dash-composer-title">Share a clip</h2>
        <div className="dash-editor" data-attachment={!!staged} data-empty={!draft}>
          <textarea ref={composer} value={draft} aria-label="Text to share" placeholder="Type, paste or drop anything here…"
            maxLength={MAX_CLIP_LENGTH}
            onChange={event => props.setDraft(event.target.value)}
            onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); stage(event.clipboardData.files); } }}
            onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); share(); } }} />
          {staged && !roomFiles.transfer && <div className="dash-attachment"><Paperclip size={15} /><span>{staged.name}</span><button type="button" aria-label="Remove attachment" disabled={pending} onClick={() => setStaged(undefined)}><X size={16} /></button></div>}
          {roomFiles.transfer && <div className="dash-transfer" data-indeterminate={roomFiles.transfer.progress === null} role="status">
            <LoaderCircle className="dash-spinner" size={15} aria-hidden="true" />
            <span>{roomFiles.transfer.action} {roomFiles.transfer.name}</span>
            <button type="button" onClick={roomFiles.cancel}>Cancel</button>
            <Progress value={roomFiles.transfer.progress} aria-label="Transfer progress" />
          </div>}
        </div>
        <div className="dash-composer-bar">
          <div className="dash-submit">
            <kbd>{canPaste ? "Ctrl + V" : "Ctrl + Enter"}</kbd>
            <input ref={picker} type="file" hidden onChange={event => { if (event.target.files) stage(event.target.files); event.target.value = ""; }} />
            <button type="button" className="dash-attach" aria-label="Attach file" disabled={pending}
              onClick={() => picker.current?.click()}>
              <Paperclip aria-hidden="true" /><span>File</span>
            </button>
            <button type="button" onClick={canPaste ? () => void paste() : share} className="dash-primary"
              aria-label={uploading ? "Uploading…" : props.sending ? "Sending…" : canPaste ? "Paste" : "Share"}
              data-confirmed={!sending && showShared} disabled={canPaste ? pending : cannotShare || (!draft.trim() && !staged)}>
              {canPaste && <Clipboard className="dash-paste-icon" aria-hidden="true" />}
              <span>{canPaste ? "Paste" : "Share"}</span>
              <span className="dash-share-icon" aria-hidden="true">
                {sending ? <LoaderCircle className="dash-spinner" size={17} />
                  : showShared ? <Check className="dash-share-check" size={19} /> : <ArrowRight size={19} />}
              </span>
            </button>
          </div>
        </div>
        {props.sending && !uploading && <span className="sr-only" role="status">Sending text to the room</span>}
      </form>
    </section>

    <section className="dash-shared" aria-label="Shared Clipboard">
      <div className="dash-shared-bar">
        <h2>Your Clipboard</h2>
        {cards.length > 0 && <>
          <div className="dash-filters" role="group" aria-label="Filter clips">
            {filters.map(item => <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
          </div>
          <div className="dash-view-tools">
            <button aria-label="Search clipboard" aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setSearch(""); }}><Search size={19} /></button>
            <div role="group" aria-label="Clip layout">
              <button aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><LayoutGrid size={18} /></button>
              <button aria-label="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={19} /></button>
            </div>
          </div>
        </>}
      </div>
      {searchOpen && <input className="dash-search" autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Search shared clips" aria-label="Search shared clips" />}
      {roomFiles.filesQuery.isError && <p className="dash-file-error">{roomFiles.filesQuery.error.message} <button onClick={() => void roomFiles.filesQuery.refetch()}>Retry files</button></p>}
      {!visible.length ? <div className="dash-empty" data-filtered={cards.length > 0}>
        {cards.length ? <p>No clips match this view.</p> : <>
          <div className="dash-empty-art" aria-hidden="true"><span><Type /></span><span><Link2 /></span><span><ImageIcon /></span></div>
          <h3>Nothing here yet</h3>
          <p>Copied items will appear here.</p>
        </>}
      </div> :
        <div className="dash-collection" data-layout={layout}>{visible.map((card, index) => {
          const file = "file" in card ? card.file : undefined;
          const link = "link" in card ? card.link : undefined;
          const isText = card.type === "Text";
          const canClear = "latest" in card && card.latest;
          const Icon = card.type === "Images" ? ImageIcon : file ? FileText : link ? Link2 : Type;
          const fileButton = file && <button className="dash-file" aria-label={"Download " + file.fileName}
            disabled={!!roomFiles.transfer} onClick={() => roomFiles.download(file)}>
            <span className="dash-file-icon"><FileText size={25} /></span><span><strong>{file.fileName}</strong><small>{formatSize(file.fileSize)}</small></span>
          </button>;
          const left = Math.ceil(Math.max(0, card.end - now) / 1000);
          const minutes = Math.floor(left / 60);
          const age = Math.max(0, Math.floor((now - card.created) / 60_000));
          const expiry = String(minutes).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");
          return <article key={card.id} className="dash-card" data-kind={card.type} data-newest={index === 0 && filter === "All Clips"} data-arrival={(arrivals.get(card.id) ?? 0) > Math.max(now, roomFiles.now)}>
            <div className="dash-card-top">
              <span><i><Icon size={16} aria-hidden="true" /></i>{card.type === "Images" ? "Image" : file ? (/\.pdf$/i.test(file.fileName) ? "Document" : "File") : link ? "Link" : "Text"}</span>
              <div className="dash-card-actions">
                {isText && <button className="dash-copy-clip" aria-label="Copy text clip"
                  onClick={() => void props.copy(card.text, card.end)}><Copy size={14} aria-hidden="true" /> Copy</button>}
                {(!isText || canClear) && <DropdownMenu>
                  <DropdownMenuTrigger asChild><button aria-label={"Actions for " + (file?.fileName ?? (link ? "link" : "text clip"))}><Ellipsis size={19} /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {file ? <>
                      <DropdownMenuItem disabled={!!roomFiles.transfer} onSelect={() => roomFiles.download(file)}>Download</DropdownMenuItem>
                      <DropdownMenuItem disabled={roomFiles.remove.isPending} onSelect={() => roomFiles.remove.mutate(file.fileId)}>Remove file</DropdownMenuItem>
                    </> : <>
                      {!isText && <DropdownMenuItem onSelect={() => void props.copy(card.text, card.end)}>Copy</DropdownMenuItem>}
                      {canClear && <DropdownMenuItem disabled={busy} onSelect={props.clear}>Clear shared text</DropdownMenuItem>}
                    </>}
                  </DropdownMenuContent>
                </DropdownMenu>}
              </div>
            </div>
            {file ? (card.type === "Images"
              ? <ImagePreview file={file} tag={tag} accessToken={accessToken} fallback={fileButton} busy={!!roomFiles.transfer}
                download={() => roomFiles.download(file)} />
              : fileButton) : link ? <a className="dash-link" href={link.href} target="_blank" rel="noopener noreferrer"><Link2 size={17} /><span>{link.host + (link.pathname === "/" ? "" : link.pathname)}</span><ArrowUpRight size={17} /></a>
              : <p className="dash-clip-text" tabIndex={0}>{card.text}</p>}
            <div className="dash-card-footer">
              <span>{!isText && <Clock size={15} aria-hidden="true" />}{age === 0 ? "Just now" : age + " min ago"}</span>
              {isText ? <span className="dash-clip-expiry"><Clock size={13} aria-hidden="true" />{expiry} left</span> : <span>{expiry} left</span>}
            </div>
            {!isText && <div className="dash-lifetime" aria-hidden="true"><span style={{ width: Math.min(100, Math.max(0, (card.end - now) / CONTENT_TTL_MS * 100)) + "%" }} /></div>}
          </article>;
        })}</div>}
    </section>
    {props.notice && <p className="dash-embed-notice" role="status">{props.notice}</p>}
    <footer className="dash-footer"><span><Clock size={17} /> Clips automatically expire after 15 minutes.</span><span><i data-online={props.online} /> {props.online ? "Synced in real time" : props.connectionText}</span></footer>
  </>;
}
