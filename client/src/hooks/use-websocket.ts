import { useEffect, useRef, useState } from "react";
import type { RoomEvent } from "@shared/room";

type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "locked" | "closed" | "full";

export function useWebSocket(
  room: string | null,
  accessToken: string | null = null,
  onEvent?: (event: RoomEvent) => void,
  retryKey = 0,
) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [userCount, setUserCount] = useState(0);
  const [lastMessage, setLastMessage] = useState<RoomEvent | null>(null);
  const eventHandler = useRef(onEvent);

  useEffect(() => {
    eventHandler.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!room) return;
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let joinDeadline: number | undefined;
    let attempts = 0;
    setStatus("connecting");

    function reconnect() {
      setStatus("reconnecting");
      const delay = Math.min(1000 * 2 ** attempts++, 15_000);
      retry = window.setTimeout(connect, delay);
    }

    function connect() {
      window.clearTimeout(retry);
      if (disposed) return;
      if (!navigator.onLine) {
        setStatus("reconnecting");
        return;
      }

      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(protocol + "//" + location.host + "/ws");
      socket = ws;
      joinDeadline = window.setTimeout(() => ws.close(), 10_000);
      ws.onopen = () => ws.send(JSON.stringify({ type: "join", room, accessToken }));

      ws.onmessage = event => {
        if (disposed) return;
        let data: RoomEvent;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data.type === "joined") {
          window.clearTimeout(joinDeadline);
          attempts = 0;
          setStatus("connected");
          setUserCount(data.count);
        } else if (data.type === "userCount") {
          setUserCount(data.count);
        } else {
          setLastMessage(data);
        }
        eventHandler.current?.(data);
      };

      ws.onclose = event => {
        window.clearTimeout(joinDeadline);
        if (disposed) return;
        setUserCount(0);
        if (event.code === 4401) setStatus("locked");
        else if (event.code === 4404 || event.code === 4410) setStatus("closed");
        else if (event.code === 4409) {
          setStatus("full");
          retry = window.setTimeout(connect, 10_000);
        } else {
          reconnect();
        }
      };
    }

    function handleOnline() {
      if (!socket || socket.readyState === WebSocket.CLOSED) connect();
    }
    window.addEventListener("online", handleOnline);
    connect();

    return () => {
      disposed = true;
      window.clearTimeout(retry);
      window.clearTimeout(joinDeadline);
      window.removeEventListener("online", handleOnline);
      socket?.close();
    };
  }, [room, accessToken, retryKey]);

  return { status, isConnected: !!room && status === "connected", userCount, lastMessage };
}
