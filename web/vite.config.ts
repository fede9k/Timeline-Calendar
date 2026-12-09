import http from "node:http";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const devProxyAgent = new http.Agent({ keepAlive: false });

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env["TLC_API_PROXY_TARGET"] ?? "http://127.0.0.1:18080",
        changeOrigin: true,
        agent: devProxyAgent,
        headers: {
          Connection: "close",
        },
      },
    },
  },
});
