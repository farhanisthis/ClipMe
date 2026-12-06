import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Clock, Download, FileText, Trash2, Upload } from "lucide-react";
import { DEMO_FILE_COUNT, DEMO_FILE_MIB, DEMO_ROOM_FILE_MIB, SAMPLE_FILE_NAME, SAMPLE_FILE_TEXT, type DemoEvent } from "@shared/demo";
import { MAX_FILE_MIB, MAX_ROOM_FILE_MIB, MAX_ROOM_FILES, MEBIBYTE } from "@shared/room";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useExpiryClock } from "@/hooks/use-expiry-clock";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

interface SharedFile {
  fileId: string;
  fileName: string;
  fileSize: number;
  expiresAt: string;
}

interface FileList {
  files: SharedFile[];
}

interface Transfer {
  action: "Uploading" | "Downloading";
  name: string;
  progress: number | null;
}

function formatSize(bytes: number) {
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

interface FileUploadProps {
  tag: string;
  accessToken: string | null;
  embedded?: boolean;
  sampleRequest?: number;
  onDemoEvent?: (event: DemoEvent) => void;
  onNotice?: (message: string) => void;
}

export default function EnhancedFileUpload({ tag, accessToken, embedded = false, sampleRequest = 0, onDemoEvent, onNotice }: FileUploadProps) {
  const { toast } = useToast();
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [samplePrepared, setSamplePrepared] = useState(sampleRequest > 0);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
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
    if (sampleRequest > 0) setSamplePrepared(true);
  }, [sampleRequest]);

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
        if (name === SAMPLE_FILE_NAME) setSamplePrepared(false);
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

  const panel = "rounded-3xl border-0 shadow-2xl glass dark:glass-dark animate-fadeIn";

  return (
    <div className={embedded ? "embed-file-grid" : "grid items-start gap-4 sm:gap-6 lg:grid-cols-2"}>
      <Card className={embedded ? "embed-panel embed-file-panel" : panel}>
        <CardHeader className="rounded-t-3xl border-b border-slate-200/50 bg-gradient-to-r from-indigo-50/80 to-purple-50/80 dark:border-blue-700/30 dark:from-blue-900/30 dark:to-indigo-900/30">
          <CardTitle className="flex items-center gap-3 text-lg sm:text-xl">
            <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-500 text-white shadow-lg"><Upload className="size-4" /></span>
            Upload Files
          </CardTitle>
        </CardHeader>
        <CardContent className={embedded ? "embed-file-body" : "space-y-4"}>
          <div className={(embedded ? "embed-drop " : "rounded-lg border-2 border-dashed p-5 text-center ") + (dragOver ? "border-primary bg-primary/5" : "border-border")}
            onDragOver={event => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={event => {
              event.preventDefault();
              setDragOver(false);
              if (event.dataTransfer.files.length > 1) {
                notify("Drop one file at a time.", true);
                return;
              }
              upload(event.dataTransfer.files[0]);
            }}>
            <input ref={input} type="file" hidden onChange={event => {
              upload(event.target.files?.[0]);
              event.target.value = "";
            }} />
            <Button className="rounded-xl bg-gradient-to-r from-indigo-500 to-purple-500 text-white" disabled={!!transfer} onClick={() => input.current?.click()}>
              <Upload className="mr-2 size-4" /> Choose file
            </Button>
            <p className="mt-2 text-sm text-muted-foreground">Or drop a file here. Up to {maxFileMiB} MB per file.</p>
          </div>
          {embedded && samplePrepared && (
            <div className="embed-prepared">
              <p>{SAMPLE_FILE_NAME} is ready to send.</p>
              <Button className="embed-primary" disabled={!!transfer} onClick={() =>
                upload(new File([SAMPLE_FILE_TEXT], SAMPLE_FILE_NAME, { type: "text/plain" }))}>
                Send sample file
              </Button>
            </div>
          )}
          {transfer && (
            <div role="status" className="space-y-2 rounded-md border p-3 text-sm">
              <p className="break-words">{transfer.action} {transfer.name}{transfer.progress !== null && " · " + transfer.progress + "%"}</p>
              <Progress aria-label={transfer.action} value={transfer.progress} />
              <Button variant="outline" size="sm" onClick={() => {
                request.current?.abort();
                request.current = null;
                setTransfer(null);
              }}>Cancel</Button>
            </div>
          )}
        </CardContent>
      </Card>
      <Card className={embedded ? "embed-panel embed-file-panel" : panel}>
        <CardHeader className="rounded-t-3xl border-b border-slate-200/50 bg-gradient-to-r from-emerald-50/80 to-teal-50/80 dark:border-teal-700/30 dark:from-emerald-900/30 dark:to-teal-900/30">
          <CardTitle className="flex items-center gap-3 text-lg sm:text-xl">
            <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-lg"><FileText className="size-4" /></span>
            Shared Files
          </CardTitle>
          <p className="text-sm text-muted-foreground">{formatSize(totalSize)} of {maxRoomMiB} MB · {files.length} of {maxFiles} files</p>
        </CardHeader>
        <CardContent className={embedded ? "embed-file-body" : undefined}>
          {filesQuery.isError ? (
            <div className="space-y-2 text-sm">
              <p>{filesQuery.error.message}</p>
              <Button variant="outline" size="sm" onClick={() => void filesQuery.refetch()}>Try again</Button>
            </div>
          ) : filesQuery.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">Loading files…</p>
          ) : files.length === 0 ? (
            <p className="text-sm text-muted-foreground">Files added to the room will appear here.</p>
          ) : (
            <ul className="divide-y">
              {[...files].reverse().map(file => (
                <li key={file.fileId} className="flex flex-wrap items-center gap-2 py-3">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{file.fileName}</p>
                    <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      {formatSize(file.fileSize)} · <Clock className="size-3" /> {Math.max(1, Math.ceil((Date.parse(file.expiresAt) - now) / 60_000))} min left
                    </p>
                  </div>
                  <Button variant="outline" size="icon" disabled={!!transfer} aria-label={"Download " + file.fileName}
                    onClick={() => startTransfer("Downloading", file.fileName, "/api/download/" + tag + "/" + file.fileId)}>
                    <Download className="size-4" />
                  </Button>
                  <Button variant="ghost" size="icon" disabled={remove.isPending || !!transfer}
                    aria-label={"Remove " + file.fileName} onClick={() => remove.mutate(file.fileId)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
