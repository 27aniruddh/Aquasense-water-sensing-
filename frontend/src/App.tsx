import React, { useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { AquaSenseProvider, useAquaSense } from "./context/AquaSenseContext";
import { Header } from "./components/layout/Header";
import { Sidebar } from "./components/layout/Sidebar";
import { SetupWizard } from "./components/layout/SetupWizard";
import { DashboardView } from "./components/dashboard/DashboardView";
import { LiveMonitoringView } from "./components/dashboard/LiveMonitoringView";
import { DeviceConnectionView } from "./components/dashboard/DeviceConnectionView";
import { TankConfigView } from "./components/dashboard/TankConfigView";
import { AnalyticsView } from "./components/dashboard/AnalyticsView";
import { HistoryView } from "./components/dashboard/HistoryView";
import { AlertsView } from "./components/dashboard/AlertsView";
import { SettingsView } from "./components/dashboard/SettingsView";
import { ToastNotifications } from "./components/dashboard/ToastNotifications";

const AppShell: React.FC = () => {
  const { page, loading, preferences, reducedMotion } = useAquaSense();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    if (preferences && !preferences.wizard_completed) {
      setWizardOpen(true);
    }
  }, [preferences]);

  const renderPage = () => {
    if (loading) {
      return (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="glass-card h-[460px] animate-pulse xl:col-span-5" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:col-span-7">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div key={idx} className="glass-card h-28 animate-pulse" />
            ))}
          </div>
        </div>
      );
    }

    switch (page) {
      case "dashboard":
        return <DashboardView />;
      case "live":
        return <LiveMonitoringView />;
      case "device":
        return <DeviceConnectionView />;
      case "tank":
        return <TankConfigView />;
      case "analytics":
        return <AnalyticsView />;
      case "history":
        return <HistoryView />;
      case "alerts":
        return <AlertsView />;
      case "settings":
        return <SettingsView onOpenWizard={() => setWizardOpen(true)} />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <div className="min-h-screen bg-gradient-to-br from-sky-50 via-white to-cyan-50/70 text-slate-900 dark:from-navy-950 dark:via-navy-950 dark:to-ocean-950 dark:text-slate-100">
        <Header onOpenMobileNav={() => setMobileNavOpen(true)} />
        <div className="mx-auto flex max-w-[1600px]">
          <Sidebar mobileOpen={mobileNavOpen} onCloseMobile={() => setMobileNavOpen(false)} />
          <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{renderPage()}</main>
        </div>

        {wizardOpen && <SetupWizard onClose={() => setWizardOpen(false)} />}
        <ToastNotifications />
      </div>
    </MotionConfig>
  );
};

export function App() {
  return (
    <AquaSenseProvider>
      <AppShell />
    </AquaSenseProvider>
  );
}

export default App;
