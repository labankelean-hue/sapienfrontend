import { motion } from "framer-motion";
import { LucideIcon } from "lucide-react";

interface Props {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  phase?: string;
}

export function PagePlaceholder({ title, subtitle, icon: Icon, phase = "Coming in a later phase" }: Props) {
  return (
    <div className="max-w-6xl mx-auto">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6"
      >
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="text-muted-foreground mt-1">{subtitle}</p>}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.05 }}
        className="neu p-12 flex flex-col items-center justify-center text-center min-h-[420px]"
      >
        <div className="neu-primary w-20 h-20 rounded-3xl flex items-center justify-center mb-6">
          <Icon className="h-9 w-9" />
        </div>
        <h2 className="text-xl font-semibold mb-2">{title} module</h2>
        <p className="text-sm text-muted-foreground max-w-md">
          Foundation is ready. This screen is scaffolded and secured with role-based access.
          Full functionality lands in the next build phase.
        </p>
        <div className="mt-6 neu-inset-sm px-4 py-2 text-xs uppercase tracking-wider text-primary font-semibold">
          {phase}
        </div>
      </motion.div>
    </div>
  );
}
