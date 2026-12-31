import React from "react";

interface MetricCardProps {
  label: string;
  value: string;
  sublabel?: string;
  icon: React.ReactNode;
  accent?: "sky" | "cyan" | "emerald" | "amber" | "red" | "slate";
}

const ACCENTS: Record<NonNullable<MetricCardProps["accent"]>, string> = {
  sky: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
  cyan: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-300",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-300",
  red: "bg-red-500/12 text-red-600 dark:text-red-300",
  slate: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
};

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  sublabel,
  icon,
  accent = "sky",
}) => (
  <div className="glass-card flex items-start justify-between gap-3 p-4 transition hover:-translate-y-0.5">
    <div className="min-w-0">
      <p className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
        <span key={value} className="sensor-update inline-block tabular-nums">{value}</span>
      </p>
      {sublabel && (
        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">{sublabel}</p>
      )}
    </div>
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ACCENTS[accent]}`}>
      {icon}
    </div>
  </div>
);
