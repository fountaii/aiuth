import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { blog } from "./blog-plugin.ts";

export default defineConfig({
  server: {
    port: 3001,
    // The consent page must not be framed by another site.
    headers: { "content-security-policy": "frame-ancestors 'none'" },
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    blog(),
    varlockVitePlugin({ ssrInjectMode: "auto-load" }),
    tailwindcss(),
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
  ],
});
