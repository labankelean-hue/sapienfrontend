import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

export function DigitalClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!now) return null;

  const time = now.toLocaleTimeString("en-KE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const date = now.toLocaleDateString("en-KE", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });

  return (
    <div className="neu-inset-sm hidden sm:flex items-center gap-2 px-3 py-1.5">
      <Clock className="h-3.5 w-3.5 text-primary" />
      <div className="leading-tight">
        <div className="font-mono font-semibold text-sm tabular-nums tracking-wider text-primary">
          {time}
        </div>
        <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{date}</div>
      </div>
    </div>
  );
}
