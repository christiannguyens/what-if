/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { aiDevProxy } from "./server/aiDevProxy.ts";

export default defineConfig(({ mode }) => {
  // Load every variable (not only VITE_*) so the dev proxy can read the
  // Anthropic credentials. They are never exposed to the browser bundle.
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), tailwindcss(), aiDevProxy(env)],
    build: {
      // Fonts are always separate files: the Content-Security-Policy (vercel.json)
      // allows fonts only from this origin, not inlined data: URIs.
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
      rolldownOptions: {
        output: {
          // Long-lived vendor chunks that change far less often than app code.
          // Higher priority wins when a module matches several groups. Recharts
          // is only reached from lazily loaded routes, so the landing page and
          // dashboard never download it.
          codeSplitting: {
            groups: [
              { name: "react", test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 30 },
              { name: "supabase", test: /node_modules[\\/]@supabase[\\/]/, priority: 20 },
              { name: "charts", test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|es-toolkit|decimal\.js-light|react-redux|@reduxjs|immer|reselect|redux)[\\/]/, priority: 10 },
            ],
          },
        },
      },
      // The charts chunk (Recharts and d3) is a single lazily loaded vendor
      // chunk of ~140 kB gzipped; splitting it further gains nothing.
      chunkSizeWarningLimit: 560,
    },
    test: {
      environment: "node",
      include: ["src/**/*.test.ts", "src/**/*.test.tsx", "server/**/*.test.ts"],
    },
  };
});
