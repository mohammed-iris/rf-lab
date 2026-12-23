/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

// base "./" so the same build works on GitHub Pages (/rf-lab/) and in the Docker image (/).
export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 9800 },
  test: { include: ["tests/**/*.test.ts"] },
});
