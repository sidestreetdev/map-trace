import { defineConfig } from "vite";

export default defineConfig({
  // Vite then gives 404 for a missing file, as GitHub Pages does. The default gives index.html, which hides the error.
  appType: "mpa",
  build: { outDir: "dist" },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
});
