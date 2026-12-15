import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
// Fonts are bundled and served with the app: no request to a third-party font host.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import App from "./App";
import { ToastProvider } from "./components/ui/Toast";
import { AuthProvider } from "./state/AuthProvider";
import { SimulationsProvider } from "./state/SimulationsProvider";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AiStatusProvider } from "./state/useAiStatus";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <AiStatusProvider>
              <SimulationsProvider>
                <App />
              </SimulationsProvider>
            </AiStatusProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
