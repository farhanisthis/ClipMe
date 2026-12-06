import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DEMO_FILE_COUNT, DEMO_FILE_MIB, DEMO_ROOM_FILE_MIB, type DemoEvent } from "@shared/demo";
import { MAX_FILE_MIB, MAX_ROOM_FILE_MIB, MAX_ROOM_FILES, MEBIBYTE } from "@shared/room";
import { useExpiryClock } from "@/hooks/use-expiry-clock";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

export interface SharedFile {
  fileId: string;
  fileName: string;
  fileSize: number;
  expiresAt: string;
  uploadedAt: string;
  mimetype: string;
}

interface FileList {
  files: SharedFile[];
}

interface Transfer {
  action: "Uploading" | "Downloading";
  name: string;
  progress: number | null;
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < MEBIBYTE) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / MEBIBYTE).toFixed(1) + " MB";
}

function responseError(blob: Blob, status: number) {
  return blob.text().then(text => {
    try {
      return new Error(JSON.parse(text).message || "Transfer failed (" + status + ").");
    } catch {
      return new Error("Transfer failed (" + status + ").");
    }
  });
}

export interface RoomFileOptions {
  tag: string;
  accessToken: string | null;
  embedded?: boolean;
  onDemoEvent?: (event: DemoEvent) => void;
  onNotice?: (message: string) => void;
  onUpload?: (name: string) => void;
}

export function useRoomFiles({ tag, accessToken, embedded = false, onDemoEvent, onNotice, onUpload }: RoomFileOptions) {
  const { toast } = useToast();
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const request = useRef<XMLHttpRequest | null>(null);
  const headers: Record<string, string> = accessToken ? { "x-room-access": accessToken } : {};
  const filesKey = ["/api/files", tag, !!accessToken] as const;
  const filesQuery = useQuery<FileList>({
    queryKey: filesKey,
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", "/api/files/" + tag, undefined, headers, signal);
      return response.json();
    },
  });
  const now = Math.max(useExpiryClock(!!filesQuery.data?.files.length), Date.now());
  const files = filesQuery.data?.files.filter(file => Date.parse(file.expiresAt) > now) ?? [];
  const maxFileMiB = embedded ? DEMO_FILE_MIB : MAX_FILE_MIB;
  const maxRoomMiB = embedded ? DEMO_ROOM_FILE_MIB : MAX_ROOM_FILE_MIB;
  const maxFiles = embedded ? DEMO_FILE_COUNT : MAX_ROOM_FILES;
  const totalSize = files.reduce((total, file) => total + file.fileSize, 0);

  useEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);

  useEffect(() => {
    if (filesQuery.data?.files.some(file => Date.parse(file.expiresAt) <= now)) {
      queryClient.setQueryData<FileList>(["/api/files", tag, !!accessToken], data =>
        data && { ...data, files: data.files.filter(file => Date.parse(file.expiresAt) > now) });
    }
  }, [now, tag, accessToken, filesQuery.data]);

  function notify(message: string, error = false) {
    if (onNotice) onNotice(message);
    else toast({ description: message, variant: error ? "destructive" : "default" });
  }

  const remove = useMutation({
    mutationFn: async (fileId: string) => {
      await apiRequest("DELETE", "/api/file/" + tag + "/" + fileId, undefined, headers);
    },
    onSuccess: (_, fileId) => {
      queryClient.setQueryData<FileList>(filesKey, data =>
        data && { ...data, files: data.files.filter(file => file.fileId !== fileId) });
      void queryClient.invalidateQueries({ queryKey: filesKey });
      notify("File removed from the room.");
    },
    onError: error => notify(error.message, true),
  });

  function startTransfer(action: Transfer["action"], name: string, url: string, body?: FormData) {
    if (request.current) return;
    const xhr = new XMLHttpRequest();
    request.current = xhr;
    xhr.open(body ? "POST" : "GET", url);
    xhr.responseType = "blob";
    xhr.timeout = 120_000;
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    setTransfer({ action, name, progress: 0 });

    function finish() {
      if (request.current !== xhr) return false;
      request.current = null;
      setTransfer(null);
      return true;
    }

    function fail(message: string) {
      if (finish()) {
        notify(message, true);
        onDemoEvent?.({ type: "transfer-failed" });
      }
    }

    const progressTarget = body ? xhr.upload : xhr;
    progressTarget.onprogress = event => {
      const progress = event.lengthComputable ? Math.round(100 * event.loaded / event.total) : null;
      setTransfer({ action, name, progress });
    };
    xhr.onerror = () => fail("Connection lost. Try the transfer again.");
    xhr.ontimeout = () => fail("Transfer timed out. Try again on a stable connection.");
    xhr.onload = async () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        fail((await responseError(xhr.response, xhr.status)).message);
        if (xhr.status === 404) void queryClient.invalidateQueries({ queryKey: filesKey });
        return;
      }
      if (!finish()) return;
      if (body) {
        void queryClient.invalidateQueries({ queryKey: filesKey });
        onUpload?.(name);
        notify("File shared with the room.");
        onDemoEvent?.({ type: "file-sent" });
        return;
      }
      const objectUrl = URL.createObjectURL(xhr.response);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    };
    xhr.send(body);
  }

  function upload(file?: File) {
    if (!file || request.current) return;
    if (file.size > maxFileMiB * MEBIBYTE) {
      notify("Choose a file up to " + maxFileMiB + " MB.", true);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    startTransfer("Uploading", file.name, "/api/upload/" + tag, form);
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
    setTransfer(null);
  }

  function download(file: SharedFile) {
    startTransfer("Downloading", file.fileName, "/api/download/" + tag + "/" + file.fileId);
  }

  return { files, filesQuery, now, maxFileMiB, maxRoomMiB, maxFiles, totalSize, transfer, remove, notify, cancel, download, upload };
}
