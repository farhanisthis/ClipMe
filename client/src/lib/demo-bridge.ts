import { DEMO_CHANNEL, type DemoCommand, type DemoDevice, type DemoEvent } from "@shared/demo";

export interface EmbedOptions {
  device: DemoDevice;
  sessionId: string;
  parentOrigin: string;
  accessToken: string;
}

export function postDemoEvent(embed: EmbedOptions | undefined, event: DemoEvent) {
  if (embed && window.parent !== window) {
    window.parent.postMessage({ ...event, channel: DEMO_CHANNEL, device: embed.device, sessionId: embed.sessionId }, embed.parentOrigin);
  }
}

export function readDemoCommand(event: MessageEvent, embed: EmbedOptions): DemoCommand | undefined {
  if (window.parent === window || event.source !== window.parent || event.origin !== embed.parentOrigin) return;
  const data: unknown = event.data;
  if (!data || typeof data !== "object" || !("channel" in data) || data.channel !== DEMO_CHANNEL
      || !("sessionId" in data) || data.sessionId !== embed.sessionId || !("type" in data)) return;
  switch (data.type) {
    case "load-sample-text":
    case "prepare-sample-file":
    case "show-text":
    case "show-files":
    case "request-status":
    case "reset-view":
      return { type: data.type };
  }
}
