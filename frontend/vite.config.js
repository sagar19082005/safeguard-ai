import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import fs from "node:fs";
import path from "node:path";

// Check if trusted backend certs exist
const defaultCertPath = path.resolve(__dirname, "../backend/certs/server.crt");
const defaultKeyPath = path.resolve(__dirname, "../backend/certs/server.key");

const certificatePath = process.env.VITE_HTTPS_CERT || (fs.existsSync(defaultCertPath) ? defaultCertPath : null);
const privateKeyPath = process.env.VITE_HTTPS_KEY || (fs.existsSync(defaultKeyPath) ? defaultKeyPath : null);

// Enable HTTPS only if explicitly requested via environment variable or --https CLI argument
const useHttps =
  process.env.HTTPS === "true" ||
  process.env.VITE_HTTPS === "true" ||
  process.argv.includes("--https");

const httpsConfig = useHttps && certificatePath && privateKeyPath && fs.existsSync(certificatePath) && fs.existsSync(privateKeyPath)
  ? {
      cert: fs.readFileSync(certificatePath),
      key: fs.readFileSync(privateKeyPath),
    }
  : undefined;

export default defineConfig({
  plugins: [
    react(),
    ...(useHttps && !httpsConfig ? [basicSsl()] : []),
  ],
  server: {
    host: "0.0.0.0", // Listen on all network interfaces for LAN / mobile device access
    port: 5173,
    strictPort: true,
    https: useHttps ? (httpsConfig || true) : undefined,
    allowedHosts: true, // Allow all hosts including ngrok public tunnel domains (.ngrok-free.app, .ngrok.io)
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        secure: false,
      },
      "/static": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
