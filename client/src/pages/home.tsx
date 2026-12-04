import { useState } from "react";
import { useLocation } from "wouter";
import { ArrowRight, Plus } from "lucide-react";
import { ROOM_TAG } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/theme-toggle";
import { Logo } from "@/components/logo";
import CreateRoomModal from "@/components/create-room-modal";

export default function Home() {
  const [code, setCode] = useState("");
  const [pasteError, setPasteError] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [, navigate] = useLocation();

  function join(tag: string) {
    if (ROOM_TAG.test(tag)) navigate("/room/" + tag);
  }

  function pasteRoomLink(event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text").trim();
    event.preventDefault();
    const tag = text.toUpperCase();
    if (ROOM_TAG.test(tag)) {
      join(tag);
      return;
    }
    try {
      const url = new URL(text);
      const match = /^\/room\/([a-z0-9]{4})\/?$/i.exec(url.pathname);
      if (url.origin === location.origin && match) join(match[1].toUpperCase());
      else setPasteError(true);
    } catch {
      setPasteError(true);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-br from-indigo-50 via-background to-violet-50 px-4 py-14 dark:from-slate-950 dark:to-indigo-950">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <div className="w-full max-w-md space-y-7">
        <div className="space-y-2 text-center">
          <Logo size="md" showText={false} />
          <h1 className="text-5xl font-bold tracking-tight">ClipMe</h1>
          <p className="text-muted-foreground">Share text and files across devices in a temporary room.</p>
        </div>
        <Card>
          <CardContent className="space-y-5 p-5 sm:p-6">
            <form className="space-y-2" onSubmit={event => { event.preventDefault(); join(code); }}>
              <Label htmlFor="room-code">Room code</Label>
              <div className="flex gap-2">
                <Input id="room-code" value={code} placeholder="AB12" aria-describedby="join-help"
                  autoComplete="off" autoCapitalize="characters" spellCheck={false}
                  className="min-w-0 font-mono text-base uppercase tracking-widest"
                  onChange={event => {
                    setPasteError(false);
                    const next = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
                    setCode(next);
                    join(next);
                  }}
                  onPaste={pasteRoomLink}
                />
                <Button type="submit" disabled={!ROOM_TAG.test(code)}>
                  Join room <ArrowRight className="ml-2 size-4" />
                </Button>
              </div>
              <p id="join-help" className="text-sm text-muted-foreground">Enter four letters or numbers, or paste a room link.</p>
              {pasteError && <p role="alert" className="text-sm text-destructive">Paste a four-character room code or a link from this ClipMe site.</p>}
            </form>
            <div className="border-t pt-4">
              <Button variant="outline" className="w-full" onClick={() => setCreateOpen(true)}>
                <Plus className="mr-2 size-4" /> Create a room
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <CreateRoomModal isOpen={createOpen} onClose={() => setCreateOpen(false)} onRoomCreated={join} />
    </main>
  );
}
