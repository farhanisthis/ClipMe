import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ClipboardPaste, Clock, Copy, Download, Edit3, Eye, FileText, Lock, RefreshCw, Share2, Trash2, Users, Wifi, WifiOff } from "lucide-react";
import { DEMO_ROOM, SAMPLE_TEXT, type DemoEvent } from "@shared/demo";
import { postDemoEvent, readDemoCommand, type EmbedOptions } from "@/lib/demo-bridge";
import { EmbeddedRoom } from "@/components/embedded-room";
import { MAX_CLIP_LENGTH, ROOM_TAG, type RoomEvent } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useExpiryClock } from "@/hooks/use-expiry-clock";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import EnhancedFileUpload from "@/components/enhanced-file-upload";
import QRModal from "@/components/qr-modal";
import RoomPasswordModal from "@/components/room-password-modal";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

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
    return <main className="clipme-embed"><p>This demo link is incomplete. Open a new demo from the portfolio.</p></main>;
  }
  return <RoomView key={tag + ":" + device} tag={tag} embed={{ device, parentOrigin, accessToken, sessionId: tag }} />;
}

function RoomView({ tag, embed }: { tag: string; embed?: EmbedOptions }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState("");
  const [access, setAccess] = useState<{ token: string; version: number } | null>(() =>
    embed ? { token: embed.accessToken, version: 1 } : null);
  const [history, setHistory] = useState<Clip[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [showFileSharing, setShowFileSharing] = useState(false);
  const [roomClosed, setRoomClosed] = useState(false);
  const [sampleRequest, setSampleRequest] = useState(0);
  const [viewVersion, setViewVersion] = useState(0);
  const [reconnectKey, setReconnectKey] = useState(0);
  const [demoNotice, setDemoNotice] = useState("");
  const [arrival, setArrival] = useState(0);
  const hadPeer = useRef(false);
  const draftRef = useRef<HTMLTextAreaElement>(null);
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
      setArrival(value => value + 1);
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
      draftRef.current?.focus();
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
      if (embed) setDemoNotice("Text selected. Use Copy on your device.");
      else toast({ description: "Copy was blocked. Select and copy the text manually.", variant: "destructive" });
      return false;
    }
  }

  async function pasteAndSend() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast({ description: "Your clipboard is empty." });
      } else if (text.length > MAX_CLIP_LENGTH) {
        toast({ description: "Text exceeds 10,000 characters. Shorten it before sending.", variant: "destructive" });
      } else {
        setDraft(text);
        sync.mutate(text);
      }
    } catch {
      draftRef.current?.focus();
      toast({ description: "Clipboard access was blocked. Paste into the text field.", variant: "destructive" });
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
          setShowFileSharing(false);
          break;
        case "prepare-sample-file":
          setSampleRequest(value => value + 1);
          setShowFileSharing(true);
          break;
        case "show-text":
          setShowFileSharing(false);
          break;
        case "show-files":
          setShowFileSharing(true);
          break;
        case "request-status":
          sendStatus();
          break;
        case "reset-view":
          setDraft("");
          setSampleRequest(0);
          setViewVersion(value => value + 1);
          setDemoNotice("");
          setShowFileSharing(false);
          break;
      }
    }
    sendStatus();
    if (hadPeer.current !== peer) postDemoEvent(options, { type: peer ? "peer-connected" : "peer-disconnected" });
    hadPeer.current = peer;
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [demoState, peer, parentOrigin, device]);

  if (embed) {
    return <EmbeddedRoom
      device={embed.device} code={tag.slice(-4)} status={{ type: "status", state: demoState, peer }}
      draft={draft} setDraft={setDraft} clips={visibleClips} showingFiles={showFileSharing}
      showFiles={setShowFileSharing} busy={busy} alert={demoNotice} arrival={arrival}
      send={() => { if (!busy && isConnected && draft.trim()) { setArrival(0); sync.mutate(draft); } }}
      clear={() => clear.mutate()} copy={clip => copy(clip.content, expiry(clip))}
      retry={() => { void clipQuery.refetch(); setReconnectKey(value => value + 1); }}
      files={<EnhancedFileUpload key={viewVersion} tag={tag} accessToken={accessToken}
        embedded sampleRequest={sampleRequest} onNotice={setDemoNotice} onDemoEvent={event => postDemoEvent(embed, event)} />}
    />;
  }

  return (
    <div className="min-h-screen relative overflow-hidden theme-transition">
      {/* Enhanced Animated Background with better dark blue tones */}
      <div className="absolute inset-0 bg-gradient-to-br from-blue-50 via-purple-50 to-pink-50 dark:from-blue-950 dark:via-slate-900 dark:to-indigo-950"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_80%,rgba(120,119,198,0.08),transparent_50%)] dark:bg-[radial-gradient(circle_at_20%_80%,rgba(96,165,250,0.08),transparent_50%)]"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(255,119,198,0.08),transparent_50%)] dark:bg-[radial-gradient(circle_at_80%_20%,rgba(139,92,246,0.06),transparent_50%)]"></div>
      {/* Enhanced Header with better dark blue tones */}
      <header className="bg-white/85 dark:bg-slate-900/90 backdrop-blur-lg border-b border-gray-200/50 dark:border-blue-800/30 px-3 sm:px-4 py-3 sm:py-4 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center space-x-2 sm:space-x-4 min-w-0 flex-1">
            <Button
              variant="ghost"
              size="sm"
              asChild
              className="p-1.5 sm:p-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-all duration-200 flex-shrink-0"
            >
              <Link href="/" aria-label="Back to home"><ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" /></Link>
            </Button>
            <div className="flex items-center space-x-3 sm:space-x-4 min-w-0">
              <Logo size="sm" showText={false} className="mb-0 flex-shrink-0" />
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-black bg-gradient-to-r from-indigo-600 to-purple-600 dark:from-indigo-400 dark:to-purple-400 bg-clip-text text-transparent truncate">
                  ClipMe
                </h1>
                <div className="flex items-center gap-2">
                  <span className="hidden sm:inline text-sm text-slate-600 dark:text-slate-300 font-medium">
                    Room:
                  </span>
                  <button
                    type="button"
                    aria-label={"Copy room code " + tag}
                    onClick={() => void copy(tag)}
                    className="group flex items-center gap-1 bg-gradient-to-r from-indigo-100 to-purple-100 dark:from-blue-800/40 dark:to-indigo-800/40 px-2 py-1 rounded-lg hover:from-indigo-200 hover:to-purple-200 dark:hover:from-blue-700/50 dark:hover:to-indigo-700/50 transition-all duration-200"
                  >
                    <span className="font-mono font-bold text-sm sm:text-base text-indigo-700 dark:text-indigo-300">
                      {tag}
                    </span>
                    <Copy className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-1 sm:space-x-2 flex-shrink-0">
            {ready && (
              <Button variant="outline" size="sm" className="gap-2" onClick={() => setShareOpen(true)}>
                <Share2 className="size-4" /> <span>Share room</span>
              </Button>
            )}
            {ready && <div role="status" className="flex items-center gap-1 text-xs bg-white/60 dark:bg-gray-800/60 backdrop-blur-sm px-2 py-1 rounded-lg border border-gray-200/50 dark:border-gray-700/50">
              {isConnected ? (
                <Wifi className="w-3 h-3 text-green-500" />
              ) : (
                <WifiOff className="w-3 h-3 text-red-500" />
              )}
              <div className="flex items-center gap-1 text-blue-600 dark:text-blue-400">
                <Users className="w-3 h-3" />
                <span aria-hidden="true">{userCount}</span>
                <span className="sr-only">{connectionText}</span>
              </div>
            </div>}
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Enhanced Main Content with mobile optimization */}
      <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 lg:py-8 relative z-10">
        {roomClosed ? (
          <Card>
            <CardHeader><CardTitle>This room closed</CardTitle></CardHeader>
            <CardContent><Button asChild><Link href="/">Back to home</Link></Button></CardContent>
          </Card>
        ) : locked ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Lock className="size-4" /> Room password required</div>
        ) : !ready ? (
          <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
            {clipQuery.isError ? (
              <>{clipQuery.error.message}<Button variant="outline" onClick={() => void clipQuery.refetch()}>Try again</Button></>
            ) : "Opening room…"}
          </div>
        ) : (
          <>
            {/* Privacy Notice Banner */}
            <div className="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 border border-amber-200 dark:border-amber-800/50 px-3 sm:px-4 py-2 sm:py-3 rounded-lg mb-4 sm:mb-6">
              <div className="flex items-center gap-2 text-xs sm:text-sm text-amber-700 dark:text-amber-300">
                <Clock className="w-4 h-4 flex-shrink-0" />
                <span className="font-medium">Temporary Storage</span>
                <span>
                  Shared text and files expire after 15 minutes.
                </span>
              </div>
            </div>

            <div className="w-full">
              {!isConnected && <p className="mb-3 text-center text-sm text-muted-foreground">{connectionText}</p>}
              <div className="flex justify-center mb-6 gap-4">
                <button
                  className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-2 transition-all duration-300 ${
                    !showFileSharing
                      ? "bg-gradient-to-r from-indigo-500 to-purple-500 text-white"
                      : "bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200"
                  }`}
                  type="button"
                  aria-pressed={!showFileSharing}
                  onClick={() => setShowFileSharing(false)}
                >
                  <Edit3 className="w-4 h-4" /> Text Sharing
                </button>
                <button
                  className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-2 transition-all duration-300 ${
                    showFileSharing
                      ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-white"
                      : "bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200"
                  }`}
                  type="button"
                  aria-pressed={showFileSharing}
                  onClick={() => setShowFileSharing(true)}
                >
                  <FileText className="w-4 h-4" /> File Sharing
                </button>
              </div>

              {!showFileSharing && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
                  {/* Premium Sender Window */}
                  <Card className="shadow-2xl border-0 glass dark:glass-dark hover:shadow-3xl transition-all duration-500 transform hover:-translate-y-1 order-1 lg:order-1 rounded-3xl animate-fadeIn">
                    <CardHeader className="bg-gradient-to-r from-indigo-50/80 to-purple-50/80 dark:from-blue-900/30 dark:to-indigo-900/30 border-b border-slate-200/50 dark:border-blue-700/30 rounded-t-3xl">
                      <CardTitle className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center">
                        <div className="w-8 h-8 bg-gradient-to-br from-indigo-500 to-purple-500 rounded-xl flex items-center justify-center mr-3 shadow-lg">
                          <Edit3 className="w-4 h-4 text-white" />
                        </div>
                        <span>Sender Window</span>
                      </CardTitle>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 font-medium">
                        Paste or type your text here
                      </p>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-6 lg:p-8">
                      <div className="relative">
                        <Label htmlFor="clip-draft" className="sr-only">Text to share</Label>
                        <Textarea
                          id="clip-draft"
                          maxLength={MAX_CLIP_LENGTH}
                          ref={draftRef}
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          placeholder="Paste your clipboard content here..."
                          className="w-full h-52 sm:h-60 lg:h-72 p-4 sm:p-6 border-2 border-slate-300 dark:border-slate-600 rounded-2xl focus:outline-none focus:ring-4 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400 resize-none text-sm sm:text-base leading-relaxed glass dark:glass-dark dark:text-white dark:placeholder-slate-400 transition-all duration-300 hover:border-slate-400 dark:hover:border-slate-500 hover:shadow-lg font-medium"
                        />
                        <div className="absolute bottom-4 right-4 text-xs font-medium text-slate-500 dark:text-blue-200 bg-white/80 dark:bg-blue-800/60 px-2 py-1 rounded-lg backdrop-blur-sm">
                          {draft.length} chars
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mt-4 sm:mt-6 gap-4 sm:gap-0">
                        <div className="text-sm text-slate-600 dark:text-blue-200 flex items-center gap-2 font-medium">
                          <div className="w-2 h-2 bg-indigo-500 rounded-full animate-pulse"></div>
                          {sync.isPending ? "Syncing…" : "Ready to sync"}
                        </div>
                        <div className="flex flex-col sm:flex-row w-full sm:w-auto space-y-3 sm:space-y-0 sm:space-x-3">
                          <Button
                            onClick={() => void pasteAndSend()}
                            disabled={busy}
                            variant="outline"
                            className="w-full sm:w-auto px-4 py-3 flex items-center justify-center space-x-2 border-2 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500 dark:text-emerald-400 dark:hover:bg-emerald-900/20 transition-all duration-300 hover:scale-105 hover:shadow-lg font-semibold rounded-xl"
                          >
                            {sync.isPending ? (
                              <RefreshCw className="w-4 h-4 animate-spin" />
                            ) : (
                              <ClipboardPaste className="w-4 h-4" />
                            )}
                            <span>Paste & Sync</span>
                          </Button>
                          <Button
                            onClick={() => sync.mutate(draft)}
                            disabled={!draft.trim() || busy}
                            className="w-full sm:w-auto px-6 py-3 bg-gradient-to-r from-indigo-500 to-purple-500 hover:from-indigo-600 hover:to-purple-600 text-white font-semibold flex items-center justify-center space-x-2 transition-all duration-300 hover:scale-105 hover:shadow-xl rounded-xl"
                          >
                            {sync.isPending ? (
                              <RefreshCw className="w-4 h-4 animate-spin" />
                            ) : (
                              <RefreshCw className="w-4 h-4" />
                            )}
                            <span>Sync Now</span>
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                      {/* Enhanced Content History Window */}
                  <div className="space-y-3 sm:space-y-4 order-2 lg:order-2">
                    {/* Fetch Button */}
                    <Card
                      className="shadow-2xl border-0 glass dark:glass-dark hover:shadow-3xl transition-all duration-500 transform hover:-translate-y-1 rounded-3xl animate-fadeIn"
                      style={{ animationDelay: "0.2s" }}
                    >
                      <CardHeader className="bg-gradient-to-r from-emerald-50/80 to-teal-50/80 dark:from-blue-900/30 dark:to-teal-900/20 border-b border-slate-200/50 dark:border-blue-700/30 rounded-t-3xl">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center">
                            <div className="w-8 h-8 bg-gradient-to-br from-emerald-500 to-teal-500 rounded-xl flex items-center justify-center mr-3 shadow-lg">
                              <Eye className="w-4 h-4 text-white" />
                            </div>
                            <span>Content History</span>
                          </CardTitle>
                          {current && (
                            <Button
                              onClick={() => clear.mutate()}
                              disabled={busy}
                              variant="ghost"
                              size="sm"
                              className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50"
                              aria-label="Clear room clipboard"
                            >
                              {clear.isPending ? (
                                <RefreshCw className="w-4 h-4 animate-spin" />
                              ) : (
                                <Trash2 className="w-4 h-4" />
                              )}
                              <span className="ml-1 hidden sm:inline">
                                {clear.isPending
                                  ? "Deleting..."
                                  : "Clear clip"}
                              </span>
                            </Button>
                          )}
                        </div>
                        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 font-medium">
                          New clips appear here automatically. Each clip expires 15 minutes after it is sent.
                        </p>
                      </CardHeader>
                      <CardContent className="p-4 sm:p-6 lg:p-8">
                        <Button
                          onClick={() => void clipQuery.refetch()}
                          disabled={clipQuery.isFetching}
                          className="w-full px-6 py-4 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-semibold flex items-center justify-center space-x-2 transition-all duration-300 hover:scale-105 hover:shadow-xl text-base rounded-2xl"
                        >
                          {clipQuery.isFetching ? (
                            <RefreshCw className="w-5 h-5 animate-spin" />
                          ) : (
                            <Download className="w-5 h-5" />
                          )}
                          <span>Fetch Latest Content</span>
                        </Button>
                      </CardContent>
                    </Card>

                    {/* Enhanced Content History */}
                    {visibleClips.length === 0 ? (
                      <Card className="shadow-2xl border border-gray-200/50 dark:border-gray-700/50 bg-white/90 dark:bg-gray-800/90 backdrop-blur-md">
                        <CardContent className="p-4 sm:p-6">
                          <div className="text-center text-gray-500 dark:text-gray-400 py-8">
                            <div className="w-16 h-16 mx-auto mb-4 bg-gray-100 dark:bg-gray-700 rounded-full flex items-center justify-center">
                              <Eye className="w-8 h-8 text-gray-400" />
                            </div>
                            <p className="text-sm sm:text-base">
                              No shared clips yet.
                            </p>
                            <p className="text-xs sm:text-sm mt-1">
                              Send some text from this device or another device in the room.
                            </p>
                          </div>
                        </CardContent>
                      </Card>
                    ) : (
                      <div className="space-y-3 sm:space-y-4">
                        {visibleClips.map(item => (
                          <Card
                            key={item.updatedAt + item.content}
                            className="shadow-2xl border border-gray-200/50 dark:border-gray-700/50 bg-white/90 dark:bg-gray-800/90 backdrop-blur-md hover:shadow-3xl transition-all duration-300 transform hover:-translate-y-0.5"
                          >
                            <CardContent className="p-3 sm:p-4">
                              <div className="space-y-3">
                                <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-gray-200/50 bg-gray-50 p-3 text-sm leading-relaxed text-gray-900 dark:border-gray-600/50 dark:bg-gray-700 dark:text-gray-100 sm:p-4">
                                  {item.content}
                                </p>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <Clock className="size-3" />
                                    Expires in {Math.max(1, Math.ceil((expiry(item) - now) / 60_000))} min
                                  </p>
                                  <Button size="sm" variant="outline" onClick={() => void copy(item.content, expiry(item))}>
                                    <Copy className="mr-2 size-4" /> Copy
                                  </Button>
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div hidden={!showFileSharing}>
                <EnhancedFileUpload tag={tag} accessToken={accessToken} />
              </div>
            </div>
          </>
        )}
      </main>

      <QRModal isOpen={shareOpen} onClose={() => setShareOpen(false)} clipTag={tag} />
      {locked && !roomClosed && <RoomPasswordModal isOpen onClose={() => navigate("/")} roomTag={tag}
        onPasswordValid={token => {
          setAccess(previous => ({ token, version: (previous?.version ?? 0) + 1 }));
        }}
      />}
    </div>
  );
}
