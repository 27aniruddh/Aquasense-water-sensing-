import React, { useMemo, useState } from "react";
import {
  Bell,
  Bluetooth,
  BluetoothConnected,
  Droplets,
  Menu,
  Moon,
  Settings,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useAquaSense } from "../../context/AquaSenseContext";
import { formatRelativeTime } from "../../utils/waterCalc";

interface HeaderProps {
  onOpenMobileNav: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onOpenMobileNav }) => {
  const {
    activeDevice,
    serial,
    bleConnected,
    directWsConnected,
    latestReading,
    notifications,
    markAllNotificationsRead,
    effectiveTheme,
    toggleTheme,
    setPage,
    scanAndConnectBle,
    pushToast,
    demo,
  } = useAquaSense();

  const [bellOpen, setBellOpen] = useState(false);
  const [bleScanPending, setBleScanPending] = useState(false);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications]
  );

  const isWifiOnline =
    directWsConnected ||
    (activeDevice?.status === "connected" && !["ble", "serial"].includes(activeDevice.connection_type));
  const usbOnline = latestReading?.connection_type === "serial" &&
    (serial.busy || activeDevice?.status === "connected");
  const isAnyOnline = demo.enabled || usbOnline || bleConnected || isWifiOnline;

  const handleBluetoothConnect = async () => {
    if (bleConnected) {
      setPage("device");
      return;
    }

    setBleScanPending(true);
    try {
      await scanAndConnectBle();
      setPage("device");
    } catch (error) {
      const chooserDismissed = error instanceof Error && error.name === "NotFoundError";
      setPage("device");
      pushToast({
        title: chooserDismissed ? "No ESP32 Selected" : "Bluetooth Connection Failed",
        message: chooserDismissed
          ? "Select an AquaSense device in the Bluetooth picker, or make sure the ESP32 is powered and advertising."
          : error instanceof Error
          ? error.message
          : "The Bluetooth device picker could not be opened.",
        severity: chooserDismissed ? "info" : "critical",
      });
    } finally {
      setBleScanPending(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-sky-200/70 bg-white/80 backdrop-blur-md dark:border-sky-500/15 dark:bg-navy-950/85">
      {demo.enabled && (
        <div className="bg-amber-500/95 px-4 py-1 text-center text-xs font-semibold tracking-wide text-slate-950">
          SIMULATION MODE ACTIVE — Simulated tank readings are isolated from live hardware & database history
        </div>
      )}

      <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Mobile Menu + Animated Droplet Brand */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            className="rounded-xl p-2 text-slate-600 hover:bg-sky-50 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setPage("dashboard")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-400 text-white shadow-md shadow-sky-500/25">
              <Droplets className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                Aqua<span className="text-sky-500">Sense</span>
              </span>
              <p className="hidden text-[11px] text-slate-500 dark:text-slate-400 sm:block">
                Smart Ultrasonic Tank Telemetry
              </p>
            </div>
          </button>
        </div>

        {/* Center/Right: Status + Wi-Fi / BLE Quick Connect + Time + Actions */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Connection Status Pill */}
          <div
            className={`hidden md:flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
              demo.enabled
                ? "border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : isAnyOnline
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                demo.enabled
                  ? "bg-amber-400 animate-pulse"
                  : isAnyOnline
                  ? "bg-emerald-500 animate-pulse"
                  : "bg-slate-400"
              }`}
            />
            <span>
              {demo.enabled
                ? "Simulation"
                : usbOnline
                ? "USB Connected"
                : bleConnected
                ? "BLE Connected"
                : isWifiOnline
                ? "ESP32 Connected"
                : "Disconnected"}
            </span>
          </div>

          {/* Last Updated Time */}
          <div className="hidden xl:flex flex-col items-end text-right leading-tight">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Last Update</span>
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {formatRelativeTime(latestReading?.timestamp || activeDevice?.last_seen)}
            </span>
          </div>

          {/* Wi-Fi & Bluetooth Connection Shortcut Buttons */}
          <button
            type="button"
            onClick={() => setPage("device")}
            title="Wi-Fi Device Connection"
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              isWifiOnline
                ? "border-sky-400/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                : "border-slate-200 bg-white text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {isWifiOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Wi-Fi</span>
          </button>

          <button
            type="button"
            onClick={() => void handleBluetoothConnect()}
            disabled={bleScanPending}
            aria-label={bleScanPending ? "Opening Bluetooth device picker" : "Connect ESP32 via Bluetooth"}
            title={bleScanPending ? "Opening Bluetooth device picker" : "Connect ESP32 via Bluetooth"}
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-wait disabled:opacity-60 ${
              bleConnected
                ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                : "border-slate-200 bg-white text-slate-600 hover:border-cyan-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            }`}
          >
            {bleConnected ? (
              <BluetoothConnected className="h-3.5 w-3.5" />
            ) : (
              <Bluetooth className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{bleScanPending ? "Scanning..." : "BLE"}</span>
          </button>

          {/* Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setBellOpen((o) => !o)}
              aria-label="Notifications"
              className="relative rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {bellOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-sky-200 bg-white p-3 shadow-2xl dark:border-slate-700 dark:bg-navy-900">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Notifications
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void markAllNotificationsRead()}
                      className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      Mark read
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBellOpen(false);
                        setPage("alerts");
                      }}
                      className="text-xs font-medium text-slate-500 hover:underline"
                    >
                      View all
                    </button>
                  </div>
                </div>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.slice(0, 8).map((n) => (
                      <div
                        key={n.id}
                        className={`rounded-xl border p-2.5 text-xs ${
                          n.is_read
                            ? "border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40"
                            : "border-sky-200 bg-sky-50/70 dark:border-sky-500/30 dark:bg-sky-900/20"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-100">
                          <span>{n.title}</span>
                          <span className="text-[10px] font-normal text-slate-400">
                            {formatRelativeTime(n.created_at)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-300">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() => void toggleTheme()}
            aria-label="Toggle light or dark theme"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            {effectiveTheme === "dark" ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-sky-600" />
            )}
          </button>

          {/* Settings Shortcut */}
          <button
            type="button"
            onClick={() => setPage("settings")}
            aria-label="Open Settings"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
