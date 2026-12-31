import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";

export const ToastNotifications: React.FC = () => {
  const { toasts, dismissToast } = useAquaSense();

  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            className={`glass-card flex items-start gap-3 p-3.5 shadow-xl ${
              t.severity === "critical"
                ? "border-red-400/50 bg-red-50/95 dark:bg-red-950/90"
                : t.severity === "warning"
                ? "border-amber-400/50 bg-amber-50/95 dark:bg-amber-950/90"
                : t.severity === "success"
                ? "border-emerald-400/50 bg-emerald-50/95 dark:bg-emerald-950/90"
                : "border-sky-300/60"
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {t.severity === "critical" || t.severity === "warning" ? (
                <AlertTriangle
                  className={`h-4 w-4 ${t.severity === "critical" ? "text-red-500" : "text-amber-500"}`}
                />
              ) : t.severity === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <Info className="h-4 w-4 text-sky-500" />
              )}
            </div>
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-bold text-slate-900 dark:text-white">{t.title}</p>
              <p className="mt-0.5 text-slate-600 dark:text-slate-300">{t.message}</p>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
