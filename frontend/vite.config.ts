import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  test: { environment: "node", restoreMocks: true },
  build: { outDir: "dist", emptyOutDir: true },
});
