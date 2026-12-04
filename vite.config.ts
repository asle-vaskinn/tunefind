import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    // Allow requests through the cloudflared quick tunnel.
    allowedHosts: [".trycloudflare.com"],
  },
});
