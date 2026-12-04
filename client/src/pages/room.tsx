import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ClipboardPaste, Clock, Copy, Lock, RefreshCw, Share2, Trash2, Wifi, WifiOff } from "lucide-react";
import { MAX_CLIP_LENGTH, ROOM_TAG, type RoomEvent } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useExpiryClock } from "@/hooks/use-expiry-clock";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import EnhancedFileUpload from "@/components/enhanced-file-upload";
import QRModal from "@/components/qr-modal";
import RoomPasswordModal from "@/components/room-password-modal";
import { ThemeToggle } from "@/components/theme-toggle";

interface Clip {
  content: string;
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

function RoomView({ tag }: { tag: string }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState("");
  const [access, setAccess] = useState<{ token: string; version: number } | null>(null);
  const [history, setHistory] = useState<Clip[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [roomClosed, setRoomClosed] = useState(false);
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
  const now = useExpiryClock(!!latest.content || history.length > 0);
  const current = latest.content && expiry(latest) > Math.max(now, Date.now()) ? latest : null;
  const requirePassword = clipQuery.error instanceof ApiError && clipQuery.error.status === 401;

  function handleRoomEvent(event: RoomEvent) {
    if (event.type === "joined") {
      if (hasJoined.current) setHistory([]);
      hasJoined.current = true;
    }
    if (event.type === "clipboardClear") {
      setHistory([]);
      queryClient.setQueryData(clipKey, emptyClip);
    }
    if (event.type === "joined" || event.type === "clipboardUpdate" || event.type === "clipboardClear") {
      void queryClient.invalidateQueries({ queryKey: clipKey });
    }
    if (event.type === "joined" || event.type === "filesChanged") {
      void queryClient.invalidateQueries({ queryKey: filesKey });
    }
  }

  const { status, userCount, isConnected } = useWebSocket(
    !roomClosed && !requirePassword && (clipQuery.isSuccess || !!clipQuery.data) ? tag : null, accessToken, handleRoomEvent,
  );

  useEffect(() => {
    if (status === "closed") {
      setRoomClosed(true);
      setDraft("");
      setHistory([]);
      setShareOpen(false);
      queryClient.setQueryData(["/api/clip", tag, accessVersion], emptyClip);
      queryClient.removeQueries({ queryKey: ["/api/files", tag] });
    }
  }, [status, tag, accessVersion]);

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
        current === latest ? { ...emptyClip, updatedAt: latest.updatedAt } : current);
    }
    setHistory(previous => {
      const active = previous.filter(item => expiry(item) > now);
      return active.length === previous.length ? previous : active;
    });
  }, [now, latest, tag, accessVersion]);

  function reportError(error: Error) {
    toast({ description: error.message, variant: "destructive" });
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
      toast({ description: "Text sent to the room." });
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
      toast({ description: "Clipboard cleared for this room." });
    },
    onError: reportError,
  });

  async function copy(text: string, expiresAt?: number) {
    if (expiresAt && expiresAt <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(text);
      toast({ description: "Copied to clipboard." });
    } catch {
      toast({ description: "Copy was blocked. Select and copy the text manually.", variant: "destructive" });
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
  const connectionText = isConnected
    ? userCount + (userCount === 1 ? " device connected" : " devices connected")
    : status === "full" ? "Live room full" : status === "reconnecting" ? "Reconnecting…" : "Connecting…";

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-background to-violet-50 dark:from-slate-950 dark:to-indigo-950">
      <header className="border-b bg-background/90">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
          <Button asChild variant="ghost" size="icon" aria-label="Back to home">
            <Link href="/"><ArrowLeft className="size-4" /></Link>
          </Button>
          <div className="mr-auto">
            <h1 className="text-lg font-semibold">ClipMe room</h1>
            <button type="button" onClick={() => void copy(tag)} aria-label={"Copy room code " + tag}
              className="flex items-center gap-2 rounded font-mono text-sm tracking-widest text-muted-foreground hover:text-foreground">
              {tag}<Copy className="size-3" />
            </button>
          </div>
          {ready && (
            <Button onClick={() => setShareOpen(true)}>
              <Share2 className="mr-2 size-4" /> Share room
            </Button>
          )}
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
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
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
              <p className="flex items-center gap-2"><Clock className="size-4" /> Shared text and files expire after 15 minutes.</p>
              <p role="status" className="flex items-center gap-2">
                {isConnected ? <Wifi className="size-4 text-emerald-600 dark:text-emerald-400" /> : <WifiOff className="size-4" />}
                {connectionText}
              </p>
            </div>
            <Tabs defaultValue="text">
              <TabsList className="mb-4">
                <TabsTrigger value="text">Clipboard</TabsTrigger>
                <TabsTrigger value="files">Files</TabsTrigger>
              </TabsList>
              <TabsContent value="text" className="grid items-start gap-4 data-[state=inactive]:hidden md:grid-cols-2">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
                    <CardTitle>Latest clip</CardTitle>
                    <Button variant="ghost" size="icon" aria-label="Refresh clipboard" disabled={clipQuery.isFetching}
                      onClick={() => void clipQuery.refetch()}>
                      <RefreshCw className={clipQuery.isFetching ? "size-4 animate-spin" : "size-4"} />
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {current ? (
                      <>
                        <p className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-4 text-sm">
                          {current.content}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm text-muted-foreground">
                            Expires in {Math.max(1, Math.ceil((expiry(current) - now) / 60_000))} min
                          </p>
                          <div className="flex items-center gap-2">
                            <Button variant="ghost" size="sm" disabled={busy} onClick={() => clear.mutate()}>
                              <Trash2 className="mr-2 size-4" /> Clear clip
                            </Button>
                            <Button size="sm" onClick={() => void copy(current.content, expiry(current))}>
                              <Copy className="mr-2 size-4" /> Copy
                            </Button>
                          </div>
                        </div>
                      </>
                    ) : <p className="text-sm text-muted-foreground">Send some text from this device or another device in the room.</p>}
                    {earlierClips.length > 0 && (
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">Earlier clips on this device</summary>
                        <ul className="mt-2 space-y-2">
                          {earlierClips.map(item => (
                            <li key={item.updatedAt + item.content} className="flex items-start justify-between gap-2 border-t py-2">
                              <p className="max-h-28 overflow-auto whitespace-pre-wrap break-words">{item.content}</p>
                              <Button variant="ghost" size="sm" onClick={() => void copy(item.content, expiry(item))}>Copy</Button>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Send text</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <Label htmlFor="clip-draft" className="sr-only">Text to share</Label>
                    <Textarea id="clip-draft" ref={draftRef} value={draft} maxLength={MAX_CLIP_LENGTH}
                      onChange={event => setDraft(event.target.value)} placeholder="Type or paste text"
                      className="min-h-36" />
                    {draft.length >= MAX_CLIP_LENGTH - 500 && (
                      <p className="text-right text-xs text-muted-foreground">{draft.length.toLocaleString()} / 10,000</p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => void pasteAndSend()}>
                        <ClipboardPaste className="mr-2 size-4" /> Paste and send
                      </Button>
                      <Button disabled={busy || !draft.trim()} onClick={() => sync.mutate(draft)}>
                        {sync.isPending ? "Sending…" : "Send text"}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="files" forceMount className="data-[state=inactive]:hidden">
                <EnhancedFileUpload tag={tag} accessToken={accessToken} />
              </TabsContent>
            </Tabs>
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
