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
    test: {
      environment: "node",
      include: ["src/**/*.test.ts"],
    },
  };
});
