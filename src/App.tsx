import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { AppShell } from "./layouts/AppShell";
import { LandingPage } from "./features/landing/LandingPage";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import { NotFoundPage } from "./features/NotFoundPage";
import { Spinner } from "./components/ui/Display";

// Heavier, chart-rich routes are split out of the initial bundle.
const NewSimulationPage = lazy(() => import("./features/wizard/NewSimulationPage"));
const SimulationPage = lazy(() => import("./features/simulation/SimulationPage"));
const AnalyticsPage = lazy(() => import("./features/analytics/AnalyticsPage"));
const SettingsPage = lazy(() => import("./features/settings/SettingsPage"));
const GlossaryPage = lazy(() => import("./features/glossary/GlossaryPage"));

function Loading() {
  return (
    <div className="flex h-64 items-center justify-center">
      <Spinner label="Loading" />
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/app" element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="new" element={<Suspense fallback={<Loading />}><NewSimulationPage /></Suspense>} />
        <Route path="sim/:id" element={<Suspense fallback={<Loading />}><SimulationPage /></Suspense>} />
        <Route path="analytics" element={<Suspense fallback={<Loading />}><AnalyticsPage /></Suspense>} />
        <Route path="settings" element={<Suspense fallback={<Loading />}><SettingsPage /></Suspense>} />
        <Route path="glossary" element={<Suspense fallback={<Loading />}><GlossaryPage /></Suspense>} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage standalone />} />
    </Routes>
  );
}
