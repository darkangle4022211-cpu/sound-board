import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  // Keep earlier content-hashed bundles available to tabs opened before an update.
  build: { emptyOutDir: false },
  server: { proxy: { "/api": { target: "http://localhost:8787", ws: true } } },
});
