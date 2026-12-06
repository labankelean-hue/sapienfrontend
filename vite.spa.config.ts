import { defineConfig } from "vite";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// Standalone SPA build for static hosting (cPanel / Apache).
// Bypasses TanStack Start/Router; mounts the react-router-dom App directly.
export default defineConfig({
  root: path.resolve(__dirname, "spa"),
  base: "/",
  publicDir: path.resolve(__dirname, "public"),
  resolve: {
    alias: [
      { find: "@tanstack/react-start/server", replacement: path.resolve(__dirname, "spa/tanstack-start-stub.ts") },
      { find: "@tanstack/react-start", replacement: path.resolve(__dirname, "spa/tanstack-start-stub.ts") },
      { find: "@/integrations/supabase/auth-middleware", replacement: path.resolve(__dirname, "spa/auth-middleware-stub.ts") },
      { find: "@/integrations/supabase/auth-attacher", replacement: path.resolve(__dirname, "spa/auth-middleware-stub.ts") },
      { find: "@", replacement: path.resolve(__dirname, "src") },
    ],
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      devOptions: { enabled: false },
      filename: "sw.js",
      manifest: false,
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        runtimeCaching: [
          {
            urlPattern: ({ request }: any) => request.mode === "navigate",
            handler: "NetworkFirst",
            options: { cacheName: "html-nav", networkTimeoutSeconds: 3 },
          },
          {
            urlPattern: /^https:\/\/fonts\.(gstatic|googleapis)\.com\//,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts",
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    outDir: path.resolve(__dirname, "dist-spa"),
    emptyOutDir: true,
    sourcemap: false,
  },
});
