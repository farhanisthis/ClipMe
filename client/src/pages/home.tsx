import { useState, useRef, useEffect } from "react";
import { useLocation } from "wouter";
import { ROOM_TAG } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { ThemeToggle } from "@/components/theme-toggle";
import { Logo } from "@/components/logo";

import CreateRoomModal from "@/components/create-room-modal";
import {
  Smartphone,
  Shield,
  Plus,
} from "lucide-react";

export default function Home() {
  const [clipTag, setClipTag] = useState(["", "", "", ""]);
  const [, setLocation] = useLocation();
  const [pasteError, setPasteError] = useState(false);

  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const inputRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];

  const handleRoomCreated = (roomTag: string) => {
    setLocation(`/room/${roomTag}`);
  };

  // Auto-focus first input on component mount
  useEffect(() => {
    inputRefs[0].current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fullTag = clipTag.join("");
    if (fullTag.length === 4) {
      setLocation(`/room/${fullTag}`);
    }
  };

  const handleInputChange = (index: number, value: string) => {
    setPasteError(false);
    const char = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const next = [...clipTag];
    next[index] = char;
    setClipTag(next);

    const tag = next.join("");
    if (ROOM_TAG.test(tag)) {
      setLocation(`/room/${tag}`);
    } else if (char && index < 3) {
      inputRefs[index + 1].current?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    // Handle backspace to move to previous input
    if (e.key === "Backspace" && !clipTag[index] && index > 0) {
      inputRefs[index - 1].current?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setPasteError(false);
    const text = e.clipboardData.getData("text").trim();
    const code = text.toUpperCase();

    if (/^[A-Z0-9]{1,4}$/.test(code)) {
      const next = Array.from({ length: 4 }, (_, index) => code[index] ?? "");
      setClipTag(next);
      if (ROOM_TAG.test(code)) setLocation(`/room/${code}`);
      else inputRefs[code.length].current?.focus();
      return;
    }

    try {
      const url = new URL(text);
      const match = /^\/room\/([a-z0-9]{4})\/?$/i.exec(url.pathname);
      if (url.origin === window.location.origin && match) {
        setLocation(`/room/${match[1].toUpperCase()}`);
        return;
      }
    } catch {
      // Invalid codes and links use the same message.
    }
    setPasteError(true);
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 relative overflow-hidden theme-transition ">
      {/* Enhanced Animated Background with better dark blue tones */}
      <div className="absolute inset-0 bg-gradient-to-br from-blue-50 via-purple-50 to-pink-50 dark:from-blue-950 dark:via-slate-900 dark:to-indigo-950"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(59,130,246,0.15),transparent_70%)] dark:bg-[radial-gradient(circle_at_30%_20%,rgba(96,165,250,0.12),transparent_70%)]"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_80%,rgba(168,85,247,0.15),transparent_70%)] dark:bg-[radial-gradient(circle_at_70%_80%,rgba(139,92,246,0.10),transparent_70%)]"></div>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(236,72,153,0.08),transparent_60%)] dark:bg-[radial-gradient(circle_at_50%_50%,rgba(99,102,241,0.08),transparent_60%)]"></div>
      {/* Enhanced floating particles with different sizes and animations */}
      <div
        className="absolute top-1/4 left-1/4 w-2 h-2 bg-blue-400/20 rounded-full animate-bounce"
        style={{ animationDelay: "0s", animationDuration: "3s" }}
      ></div>
      <div
        className="absolute top-1/3 right-1/3 w-1 h-1 bg-purple-400/30 rounded-full animate-bounce"
        style={{ animationDelay: "1s", animationDuration: "2s" }}
      ></div>
      <div
        className="absolute bottom-1/4 right-1/4 w-3 h-3 bg-pink-400/20 rounded-full animate-bounce"
        style={{ animationDelay: "2s", animationDuration: "4s" }}
      ></div>
      <div
        className="absolute top-3/4 left-1/3 w-1.5 h-1.5 bg-indigo-400/25 rounded-full animate-pulse"
        style={{ animationDelay: "0.5s", animationDuration: "2.5s" }}
      ></div>
      <div
        className="absolute top-1/2 right-1/5 w-2.5 h-2.5 bg-cyan-400/15 rounded-full animate-ping"
        style={{ animationDelay: "1.5s", animationDuration: "3.5s" }}
      ></div>
      {/* Theme Toggle and Create Room Button */}
      <div className="absolute top-4 right-4 z-10 sm:top-6 sm:right-6 flex items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowCreateRoomModal(true)}
          className="bg-white/60 dark:bg-gray-800/60 backdrop-blur-sm border-gray-200/50 dark:border-gray-700/50 hover:bg-white/80 dark:hover:bg-gray-800/80 transition-all duration-200"
        >
          <Plus className="w-4 h-4 mr-1" />
          Create Room
        </Button>
        <ThemeToggle />
      </div>
      <div className="max-w-md w-full relative z-10 mx-auto">
        {/* Header Section with enhanced animations */}
        <div className="text-center mb-8 sm:mb-10">
          <div className="transform hover:scale-105 transition-transform duration-300">
            <Logo size="md" showText={false} />
          </div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black bg-gradient-to-r from-indigo-600 via-purple-600 to-emerald-600 dark:from-indigo-400 dark:via-purple-400 dark:to-emerald-400 bg-clip-text text-transparent mb-4 sm:mb-6 tracking-tight">
            ClipMe
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-lg sm:text-xl leading-relaxed px-2 font-medium">
            Sync your clipboard in seconds — no login, no friction
          </p>
        </div>

        {/* Premium ClipTag Input Form */}
        <Card className="shadow-2xl border-0 glass dark:glass-dark hover:shadow-3xl transition-all duration-500 transform hover:-translate-y-2 animate-fadeIn rounded-3xl">
          <CardContent className="p-6 sm:p-8">
            <form onSubmit={handleSubmit} className="animate-slideIn ">
              <Label id="clip-tag-label" htmlFor="clip-tag-0" className="block text-base font-semibold text-gray-800 dark:text-gray-100 mb-6 text-center">
                Enter your 4-character ClipTag
              </Label>

              {/* Premium PIN-style Input Boxes */}
              <div role="group" aria-labelledby="clip-tag-label" className="flex justify-center space-x-3 sm:space-x-4 mb-6 sm:mb-8">
                {clipTag.map((char, index) => (
                  <div key={index} className="relative">
                    <Input
                      ref={inputRefs[index]}
                      id={`clip-tag-${index}`}
                      aria-label={`Room code character ${index + 1} of 4`}
                      type="text"
                      value={char}
                      onChange={(e) => handleInputChange(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      onPaste={handlePaste}
                      placeholder="?"
                      maxLength={1}
                      className="w-14 h-14 sm:w-16 sm:h-16 text-2xl sm:text-3xl font-mono font-black uppercase text-center border-2 border-slate-300 dark:border-slate-600 focus:border-indigo-500 dark:focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/20 rounded-2xl shadow-lg glass dark:glass-dark dark:text-white transition-all duration-300 hover:shadow-xl focus:shadow-2xl hover:scale-110 focus:scale-110 active:scale-95 focus:animate-glow"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      inputMode="text"
                      style={{
                        background: char
                          ? "linear-gradient(135deg, rgba(99, 102, 241, 0.1), rgba(168, 85, 247, 0.1))"
                          : undefined,
                      }}
                    />
                    {char && (
                      <div className="absolute inset-0 rounded-2xl bg-gradient-to-r from-indigo-500/10 to-purple-500/10 pointer-events-none animate-pulse"></div>
                    )}
                  </div>
                ))}
              </div>

              <div className="text-center mb-6 sm:mb-8">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Enter 4 characters (A–Z, 0–9) or paste a room link
                </p>
                <div className="flex items-center justify-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                  <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></div>
                  <span className="font-medium">
                    Auto-joins room when complete
                  </span>
                </div>
              </div>

              {pasteError && (
                <p role="alert" className="mb-3 text-center text-sm text-destructive">
                  Paste a room code or a link from this ClipMe site.
                </p>
              )}

              {/* Manual Submit Button (hidden when all filled) */}
              {clipTag.some((char) => char === "") && (
                <Button
                  type="submit"
                  className="w-full px-6 py-3 bg-primary text-white font-medium hover:bg-blue-600 transition-all duration-200"
                  disabled={clipTag.some((char) => char === "")}
                >
                  Join Room
                </Button>
              )}

              {/* Create Room Button */}
              <div className="mt-4 pt-4 border-t border-slate-200/50 dark:border-slate-600/50">
                <Button
                  type="button"
                  onClick={() => setShowCreateRoomModal(true)}
                  className="w-full px-6 py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-medium transition-all duration-200 rounded-xl"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create New Room
                </Button>
              </div>
            </form>


          </CardContent>
        </Card>

        {/* Premium Features Section */}
        <div
          className="mt-8 sm:mt-10 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 animate-fadeIn"
          style={{ animationDelay: "0.3s" }}
        >
          <Card className="border-0 glass dark:glass-dark hover:shadow-2xl transition-all duration-500 transform hover:scale-105 hover:-translate-y-1 group rounded-2xl">
            <CardContent className="p-4 sm:p-6">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 sm:w-14 sm:h-14 bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-500 rounded-2xl flex items-center justify-center shadow-xl group-hover:shadow-2xl transition-all duration-500 group-hover:scale-110 group-hover:rotate-3">
                  <Smartphone className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
                </div>
                <div className="flex-1">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base mb-1">
                    Cross-Device Sync
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-medium">
                    Works seamlessly across all devices
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-0 glass dark:glass-dark hover:shadow-2xl transition-all duration-500 transform hover:scale-105 hover:-translate-y-1 group rounded-2xl">
            <CardContent className="p-4 sm:p-6">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 sm:w-14 sm:h-14 bg-gradient-to-br from-indigo-400 via-blue-500 to-cyan-500 rounded-2xl flex items-center justify-center shadow-xl group-hover:shadow-2xl transition-all duration-500 group-hover:scale-110 group-hover:rotate-3">
                  <Shield className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
                </div>
                <div className="flex-1">
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base mb-1">
                    Private & Secure
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-medium">
                    No registration or login required
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Create Room Modal */}
        <CreateRoomModal
          isOpen={showCreateRoomModal}
          onClose={() => setShowCreateRoomModal(false)}
          onRoomCreated={handleRoomCreated}
        />
      </div>
    </div>
  );
}
