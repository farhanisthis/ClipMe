import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Copy } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

interface QRModalProps {
  isOpen: boolean;
  onClose: () => void;
  clipTag: string;
  demoUrl?: string;
}

export default function QRModal({ isOpen, onClose, clipTag, demoUrl }: QRModalProps) {
  const { toast } = useToast();
  
  const roomUrl = demoUrl ?? new URL("/room/" + clipTag, window.location.origin).href;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(roomUrl);
      toast({
        title: "Success",
        description: "Room URL copied to clipboard!",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to copy URL to clipboard.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm w-[calc(100%-1rem)] max-h-[calc(100dvh-1rem)] overflow-auto p-3 sm:p-6 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
        <DialogHeader className="flex items-center justify-between mb-6">
          <DialogTitle>Share room {clipTag}</DialogTitle>
          <DialogDescription>{demoUrl ? "Open this link to move this demo device to another browser. It replaces this device’s connection." : "Scan with your other device’s camera or copy the room link."}</DialogDescription>
        </DialogHeader>
        
        <div className="text-center">
          <div className="bg-gray-50 dark:bg-gray-700 rounded-xl p-6 mb-4">
            <div className="flex justify-center">
              <QRCodeSVG
                value={roomUrl}
                size={128}
                level="M"
                marginSize={4}
                className="border-2 border-gray-300 dark:border-gray-600 rounded-lg bg-white p-2"
              />
            </div>
          </div>
          
          <div className="space-y-3">
            <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-3">
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Room URL:</p>
              <code className="text-sm font-mono text-gray-800 dark:text-gray-200 break-all">
                {roomUrl}
              </code>
            </div>
            <Button
              onClick={handleCopyUrl}
              className="w-full px-4 py-2 bg-primary text-white font-medium hover:bg-blue-600 flex items-center justify-center space-x-2"
            >
              <Copy className="w-4 h-4" />
              <span>Copy room link</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
