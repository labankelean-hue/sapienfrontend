import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

export function OfflineNotice({ title }: { title: string }) {
  return (
    <div className="neu p-8 text-center space-y-2">
      <WifiOff className="h-6 w-6 mx-auto text-[color:var(--warning)]" />
      <p className="font-semibold">You are offline</p>
      <p className="text-sm text-muted-foreground">
        {title} is not cached on this device, so nothing is shown or changed here until the
        connection returns. Queued offline work is unaffected.
      </p>
    </div>
  );
}
