import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { DEMO_ROOM, SAMPLE_TEXT, type DemoEvent } from "@shared/demo";
import { postDemoEvent, readDemoCommand, type EmbedOptions } from "@/lib/demo-bridge";
import { MAX_CLIP_LENGTH, ROOM_TAG, type RoomEvent } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useExpiryClock } from "@/hooks/use-expiry-clock";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import QRModal from "@/components/qr-modal";
import RoomPasswordModal from "@/components/room-password-modal";

const RoomDashboard = lazy(() => import("@/components/room-dashboard"));

interface Clip {
  content: string;
  roomExpiresAt?: string;
  updatedAt: string;
  expiresIn: { expiresAt: string | null };
}

const emptyClip: Clip = { content: "", updatedAt: "", expiresIn: { expiresAt: null } };

function expiry(clip: Clip) {
  return clip.expiresIn.expiresAt ? Date.parse(clip.expiresIn.expiresAt) : 0;
}

export default function Room() {
  const [, params] = useRoute("/room/:tag");
  const tag = params?.tag?.toUpperCase() ?? "";
  if (!ROOM_TAG.test(tag)) {
    return (
      <main className="mx-auto max-w-md space-y-4 px-5 py-16 text-center">
        <h1 className="text-2xl font-bold">Invalid room code</h1>
        <p className="text-muted-foreground">Enter four letters or numbers to join a room.</p>
        <Button asChild><Link href="/">Back to home</Link></Button>
      </main>
    );
  }
  return <RoomView key={tag} tag={tag} />;
}

export function EmbeddedRoomRoute() {
  const [, params] = useRoute("/embed/:tag");
  const tag = params?.tag ?? "";
  const query = new URLSearchParams(window.location.search);
  const device = query.get("device");
  const parentOrigin = query.get("parent");
  const accessToken = new URLSearchParams(window.location.hash.slice(1)).get("access");
  if (!DEMO_ROOM.test(tag) || (device !== "mobile" && device !== "desktop") || !parentOrigin
      || !accessToken || !/^[a-f0-9]{64}$/.test(accessToken)) {
    return <main className="p-4"><p>This demo link is incomplete. Open a new demo from the portfolio.</p></main>;
  }
  return <RoomView key={tag + ":" + device} tag={tag} embed={{ device, parentOrigin, accessToken, sessionId: tag }} />;
}

function RoomView({ tag, embed }: { tag: string; embed?: EmbedOptions }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState("");
  const [textSharedAt, setTextSharedAt] = useState(0);
  const [access, setAccess] = useState<{ token: string; version: number } | null>(() =>
    embed ? { token: embed.accessToken, version: 1 } : null);
  const [history, setHistory] = useState<Clip[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [requestedFilter, requestFilter] = useState<{ files: boolean }>({ files: false });
  const [roomClosed, setRoomClosed] = useState(false);
  const [sampleRequest, setSampleRequest] = useState(0);
  const [viewVersion, setViewVersion] = useState(0);
  const [reconnectKey, setReconnectKey] = useState(0);
  const [demoNotice, setDemoNotice] = useState("");
  const hadPeer = useRef(false);
  const hasJoined = useRef(false);

  const accessToken = access?.token ?? null;
  const accessVersion = access?.version ?? 0;
  const clipKey = ["/api/clip", tag, accessVersion] as const;
  const filesKey = ["/api/files", tag] as const;
  const headers: Record<string, string> = accessToken ? { "x-room-access": accessToken } : {};
  const clipUrl = "/api/clip/" + tag;
  const clipQuery = useQuery<Clip>({
    queryKey: clipKey,
    enabled: !roomClosed,
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", clipUrl, undefined, headers, signal);
      return response.json();
    },
  });
  const latest = clipQuery.data ?? emptyClip;
  const now = Math.max(useExpiryClock(!!latest.roomExpiresAt || !!latest.content || history.length > 0), Date.now());
  const current = latest.content && expiry(latest) > now ? latest : null;
  const requirePassword = clipQuery.error instanceof ApiError && clipQuery.error.status === 401;

  function handleRoomEvent(event: RoomEvent) {
    if (embed && event.type === "clipboardUpdate" && event.actor && event.actor !== embed.device) {
      setDemoNotice("New text received");
      postDemoEvent(embed, { type: "text-received" });
    }
    if (embed && event.type === "filesChanged" && event.action === "upload" && event.actor && event.actor !== embed.device) {
      setDemoNotice("New file received");
      postDemoEvent(embed, { type: "file-received" });
    }
    if (event.type === "joined") {
      if (hasJoined.current) setHistory([]);
      hasJoined.current = true;
    }
    if (event.type === "clipboardClear") {
      setHistory([]);
      queryClient.setQueryData<Clip>(clipKey, previous => ({ ...emptyClip, roomExpiresAt: previous?.roomExpiresAt }));
    }
    if (event.type === "joined" || event.type === "clipboardUpdate" || event.type === "clipboardClear") {
      void queryClient.invalidateQueries({ queryKey: clipKey });
    }
    if (event.type === "joined" || event.type === "filesChanged") {
      void queryClient.invalidateQueries({ queryKey: filesKey });
    }
  }

  const { status, userCount, isConnected } = useWebSocket(
    !roomClosed && !requirePassword && (clipQuery.isSuccess || !!clipQuery.data) ? tag : null, accessToken, handleRoomEvent, reconnectKey,
  );

  useEffect(() => {
    if (!roomClosed && (status === "closed" || (latest.roomExpiresAt && Date.parse(latest.roomExpiresAt) <= now))) {
      setRoomClosed(true);
      setDraft("");
      setHistory([]);
      setShareOpen(false);
      queryClient.setQueryData(["/api/clip", tag, accessVersion], emptyClip);
      queryClient.removeQueries({ queryKey: ["/api/files", tag] });
    }
  }, [status, tag, accessVersion, latest.roomExpiresAt, now, roomClosed]);

  useEffect(() => {
    if (requirePassword) setHistory([]);
  }, [requirePassword]);

  useEffect(() => {
    if (!clipQuery.isSuccess) return;
    if (!latest.content) {
      setHistory([]);
      return;
    }
    if (expiry(latest) <= Date.now()) return;
    setHistory(previous => {
      if (previous.some(item => item.updatedAt === latest.updatedAt && item.content === latest.content)) return previous;
      return [latest, ...previous].slice(0, 20);
    });
  }, [clipQuery.isSuccess, latest]);

  useEffect(() => {
    if (latest.content && expiry(latest) <= now) {
      queryClient.setQueryData(["/api/clip", tag, accessVersion], current =>
        current === latest ? { ...emptyClip, updatedAt: latest.updatedAt, roomExpiresAt: latest.roomExpiresAt } : current);
    }
    setHistory(previous => {
      const active = previous.filter(item => expiry(item) > now);
      return active.length === previous.length ? previous : active;
    });
  }, [now, latest, tag, accessVersion]);

  function reportError(error: Error) {
    if (embed) setDemoNotice(error.message);
    else toast({ description: error.message, variant: "destructive" });
    postDemoEvent(embed, { type: "transfer-failed" });
    if (error instanceof ApiError && error.status === 401) {
      void queryClient.invalidateQueries({ queryKey: clipKey });
    }
  }

  const sync = useMutation({
    gcTime: 0,
    mutationFn: async (content: string) => {
      await apiRequest("POST", clipUrl, { content }, headers);
    },
    onSuccess: (_, sentText) => {
      setDraft(text => text === sentText ? "" : text);
      setTextSharedAt(Date.now());
      if (embed) setDemoNotice("Text sent to the room.");
      else toast({ description: "Text sent to the room." });
      postDemoEvent(embed, { type: "text-sent" });
      void queryClient.invalidateQueries({ queryKey: clipKey });
      sync.reset();
    },
    onError: reportError,
  });

  const clear = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", clipUrl, undefined, headers);
    },
    onSuccess: () => {
      handleRoomEvent({ type: "clipboardClear" });
      if (embed) setDemoNotice("Clipboard cleared.");
      else toast({ description: "Clipboard cleared for this room." });
    },
    onError: reportError,
  });

  async function copy(text: string, expiresAt?: number) {
    if (expiresAt && expiresAt <= Date.now()) return false;
    try {
      await navigator.clipboard.writeText(text);
      if (embed) setDemoNotice("Copied to clipboard.");
      else toast({ description: "Copied to clipboard." });
      return true;
    } catch {
      if (embed) setDemoNotice("Select the text and use your device’s Copy command.");
      else toast({ description: "Copy was blocked. Select and copy the text manually.", variant: "destructive" });
      return false;
    }
  }

  const locked = requirePassword || status === "locked";
  const ready = !roomClosed && !locked && (clipQuery.isSuccess || !!clipQuery.data);
  const earlierClips = history.filter(item =>
    expiry(item) > now && (item.updatedAt !== latest.updatedAt || item.content !== latest.content));
  const busy = sync.isPending || clear.isPending;
  const visibleClips = current ? [current, ...earlierClips] : earlierClips;
  const connectionText = isConnected
    ? userCount + (userCount === 1 ? " device connected" : " devices connected")
    : status === "full" ? "Live room full" : status === "reconnecting" ? "Reconnecting…" : "Connecting…";

  const ended = roomClosed || (clipQuery.error instanceof ApiError && clipQuery.error.status === 404);
  const demoState: Extract<DemoEvent, { type: "status" }>["state"] = ended ? "ended"
    : locked || (!ready && clipQuery.isError) ? "unavailable"
    : isConnected ? "connected" : status === "reconnecting" || status === "full" ? "reconnecting" : "connecting";
  const peer = isConnected && userCount > 1;
  const parentOrigin = embed?.parentOrigin;
  const device = embed?.device;
  const embedRef = useRef(embed);
  useEffect(() => {
    const options = embedRef.current;
    if (options) postDemoEvent(options, { type: "app-ready" });
  }, []);
  useEffect(() => {
    const options = embedRef.current;
    if (!options || !parentOrigin || !device) return;
    function sendStatus() { postDemoEvent(options, { type: "status", state: demoState, peer }); }
    function onMessage(event: MessageEvent) {
      const command = options && readDemoCommand(event, options);
      if (!command) return;
      switch (command.type) {
        case "load-sample-text":
          setDraft(SAMPLE_TEXT);
          requestFilter({ files: false });
          break;
        case "prepare-sample-file":
          setSampleRequest(value => value + 1);
          requestFilter({ files: true });
          break;
        case "show-text":
          requestFilter({ files: false });
          break;
        case "show-files":
          requestFilter({ files: true });
          break;
        case "request-status":
          sendStatus();
          break;
        case "reset-view":
          setDraft("");
          setSampleRequest(0);
          setViewVersion(value => value + 1);
          setDemoNotice("");
          requestFilter({ files: false });
          break;
      }
    }
    sendStatus();
    if (hadPeer.current !== peer) postDemoEvent(options, { type: peer ? "peer-connected" : "peer-disconnected" });
    hadPeer.current = peer;
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [demoState, peer, parentOrigin, device]);

  const gate = embed ? (
    <div className="dash-embed-gate" role="status">
      {ended ? "Session ended. Reset the portfolio demo to start again." : clipQuery.isError ? (
        <>ClipMe could not open the room. <Button variant="outline" onClick={() => { void clipQuery.refetch(); setReconnectKey(value => value + 1); }}>Retry</Button></>
      ) : "Opening room…"}
    </div>
  ) : roomClosed ? (
    <Card className="mt-6"><CardHeader><CardTitle>This room closed</CardTitle></CardHeader>
      <CardContent><Button asChild><Link href="/">Back to home</Link></Button></CardContent></Card>
  ) : locked ? (
    <p className="mt-6 flex items-center gap-2 text-sm"><Lock className="size-4" /> Room password required</p>
  ) : (
    <div role="status" className="mt-6 flex items-center gap-3 text-sm">
      {clipQuery.isError
        ? <>{clipQuery.error.message}<Button variant="outline" onClick={() => void clipQuery.refetch()}>Try again</Button></>
        : "Opening room…"}
    </div>
  );

  return <>
    <Suspense fallback={<p className="p-6 text-sm" role="status">Opening room…</p>}>
      <RoomDashboard key={viewVersion} tag={tag} accessToken={accessToken} ready={ready && (!embed || !ended)} online={isConnected}
        device={device} sampleRequest={sampleRequest} requestedFilter={requestedFilter}
        notice={embed ? demoNotice : undefined} onNotice={embed ? setDemoNotice : undefined}
        onDemoEvent={embed ? event => postDemoEvent(embed, event) : undefined}
      connectionText={connectionText} userCount={userCount} busy={busy} sending={sync.isPending} textSharedAt={textSharedAt} now={now} gate={gate}
      draft={draft} setDraft={setDraft} clips={visibleClips} copy={copy}
      send={() => { if (!busy && (!embed || isConnected) && draft.trim()) sync.mutate(draft); }}
        shareRoom={() => setShareOpen(true)} clear={() => clear.mutate()} />
    </Suspense>
    <QRModal isOpen={shareOpen} onClose={() => setShareOpen(false)} clipTag={embed ? tag.slice(-4) : tag} demoUrl={embed ? window.location.href : undefined} />
    {!embed && locked && !roomClosed && <RoomPasswordModal isOpen onClose={() => navigate("/")} roomTag={tag}
      onPasswordValid={token => {
        setAccess(previous => ({ token, version: (previous?.version ?? 0) + 1 }));
      }}
    />}
  </>;
}
