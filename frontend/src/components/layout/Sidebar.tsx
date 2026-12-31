import React from "react";
import {
  Activity,
  BarChart3,
  BellRing,
  BluetoothSearching,
  Clock,
  LayoutDashboard,
  Settings,
  Sliders,
  X,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import type { NavPage } from "../../types/aquasense";

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "live", label: "Live Monitoring", icon: Activity },
  { id: "device", label: "Device Connection", icon: BluetoothSearching },
  { id: "tank", label: "Tank Configuration", icon: Sliders },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "history", label: "History", icon: Clock },
  { id: "alerts", label: "Alerts", icon: BellRing },
  { id: "settings", label: "Settings", icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, onCloseMobile }) => {
  const { page, setPage, alerts, demo, setDemoEnabled } = useAquaSense();
  const activeAlertsCount = alerts.filter((a) => !a.resolved_at && !a.acknowledged).length;

  const content = (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <div className="mb-4 flex items-center justify-between lg:hidden">
          <span className="font-display text-base font-bold text-slate-900 dark:text-white">
            Navigation
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-1.5" aria-label="Primary Sidebar Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPage(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-gradient-to-r from-sky-500 to-cyan-500 text-white shadow-md shadow-sky-500/20"
                    : "text-slate-600 hover:bg-sky-50 hover:text-sky-700 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-sky-300"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === "alerts" && activeAlertsCount > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      active ? "bg-white/25 text-white" : "bg-red-500/15 text-red-600 dark:text-red-300"
                    }`}
                  >
                    {activeAlertsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Quick Demo Simulation Toggle Card */}
      <div className="mt-6 rounded-2xl border border-sky-200/70 bg-gradient-to-br from-sky-50 to-cyan-50/70 p-3.5 dark:border-sky-500/20 dark:from-slate-900 dark:to-navy-900">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">Demo Simulation</span>
          <button
            type="button"
            role="switch"
            aria-checked={demo.enabled}
            onClick={() => setDemoEnabled(!demo.enabled)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
              demo.enabled ? "bg-amber-500" : "bg-slate-300 dark:bg-slate-700"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 translate-y-0.5 rounded-full bg-white shadow transition-transform ${
                demo.enabled ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {demo.enabled
            ? "Simulated test controls active. Live hardware untouched."
            : "Test tank animations & alerts safely without hardware."}
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-sky-200/70 bg-white/65 backdrop-blur-md dark:border-sky-500/15 dark:bg-navy-950/70 lg:block">
        <div className="sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">{content}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onCloseMobile} />
          <aside className="relative z-10 w-72 bg-white shadow-2xl dark:bg-navy-950">
            {content}
          </aside>
        </div>
      )}
    </>
  );
};
