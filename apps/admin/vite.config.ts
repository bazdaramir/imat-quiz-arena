import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/admin/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  server: {
    port: 5173,
    // During development the API runs on the bot (pnpm dev / demo:admin).
    proxy: { "/api": "http://localhost:3000" },
  },
});
