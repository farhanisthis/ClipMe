import { useEffect, useRef, useState } from "react";
import { Clock, Download, FileText, Trash2, Upload } from "lucide-react";
import { SAMPLE_FILE_NAME, SAMPLE_FILE_TEXT } from "@shared/demo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatSize, useRoomFiles, type RoomFileOptions } from "@/hooks/use-room-files";

export default function EnhancedFileUpload({ sampleRequest = 0, ...options }: RoomFileOptions & { sampleRequest?: number }) {
  const { embedded } = options;
  const [samplePrepared, setSamplePrepared] = useState(sampleRequest > 0);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { files, filesQuery, now, maxFileMiB, maxRoomMiB, maxFiles, totalSize, transfer, remove, notify, cancel, download, upload } =
    useRoomFiles({ ...options, onUpload: name => { if (name === SAMPLE_FILE_NAME) setSamplePrepared(false); } });

  useEffect(() => {
    if (sampleRequest > 0) setSamplePrepared(true);
  }, [sampleRequest]);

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
              <Button variant="outline" size="sm" onClick={cancel}>Cancel</Button>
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
                    onClick={() => download(file)}>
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
