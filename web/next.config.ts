import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// The laptop's LAN addresses, so a phone on the same network may use the dev server
// (scripts/dev-https.mjs serves it over https, which the camera needs).
const lanAddresses = Object.values(networkInterfaces()).flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a!.address);

// A Node server: API routes read data/app.db (built by pipeline/src/export.py).
// For the demo it runs on the presenting laptop (`npm run build && npm start`),
// which works offline.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  allowedDevOrigins: lanAddresses,
};

export default nextConfig;
