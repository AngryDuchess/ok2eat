// `npm run dev:https`: the dev server over https, reachable from a phone on the same
// network. Browsers only give the camera to secure pages (https or localhost), so
// http://<laptop-ip>:3000 can't scan. This makes a self-signed certificate for
// localhost and the laptop's current LAN addresses (remade when they change) and
// starts `next dev` with it. The phone shows a certificate warning once: tap
// Advanced → Proceed. Development only.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import selfsigned from "selfsigned";

const DIR = new URL("../certificates/", import.meta.url);
const KEY = new URL("dev-key.pem", DIR);
const CERT = new URL("dev-cert.pem", DIR);
const HOSTS = new URL("dev-hosts.json", DIR);

const ips = Object.values(networkInterfaces()).flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a.address).sort();
const hosts = ["localhost", "127.0.0.1", ...ips];

const current = existsSync(HOSTS) ? JSON.parse(await readFile(HOSTS, "utf-8")) : [];
if (!existsSync(KEY) || !existsSync(CERT) || current.join() !== hosts.join()) {
  const notAfter = new Date();
  notAfter.setDate(notAfter.getDate() + 365); // phones reject very long-lived certificates
  const pems = await selfsigned.generate([{ name: "commonName", value: "ingredient-check dev" }], {
    keySize: 2048,
    algorithm: "sha256", // the default, sha1, is rejected by current browsers
    notAfterDate: notAfter,
    extensions: [
      { name: "basicConstraints", cA: false, critical: true },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: [
        { type: 2, value: "localhost" },
        ...["127.0.0.1", ...ips].map((ip) => ({ type: 7, ip })),
      ] },
    ],
  });
  await mkdir(DIR, { recursive: true });
  await writeFile(KEY, pems.private);
  await writeFile(CERT, pems.cert);
  await writeFile(HOSTS, JSON.stringify(hosts));
  console.log(`Made a certificate for ${hosts.join(", ")}`);
}

const port = process.env.PORT ?? "3000";
console.log("\nOn your phone (same Wi-Fi), open:");
for (const ip of ips) console.log(`   https://${ip}:${port}`);
console.log("and accept the certificate warning once (Advanced → Proceed).\n");

const next = spawn(process.execPath, [
  "node_modules/next/dist/bin/next", "dev", "-p", port,
  "--experimental-https",
  "--experimental-https-key", "certificates/dev-key.pem",
  "--experimental-https-cert", "certificates/dev-cert.pem",
], { stdio: "inherit" });
next.on("exit", (code) => process.exit(code ?? 0));
