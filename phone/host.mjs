// Optional local Controller+ relay. Only the game on this computer may ask for a QR.
import { createServer } from "node:http";
import { isIPv4 } from "node:net";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const ip = process.argv[2];
if (!isIPv4(ip) || !/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
  throw Error("Pass this computer's private Wi-Fi IPv4 address, or 127.0.0.1 for a local test.");
}
const sdk = resolve(process.env.CONTROLLER_SDK);
const { ControllerHost, serveControllerAssets } = await import(sdk + "/adapters/node-host.mjs");
const game = "http://127.0.0.1:" + Number(process.env.PORT ?? 8080);

async function serve(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  if (req.url === "/controller-license.txt") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.end(await readFile(sdk + "/LICENSE.md"));
  }
  if (req.url === "/join" || req.url === "/pad.js" || req.url === "/pad.css") {
    const file = req.url === "/join" ? "index.html" : req.url.slice(1);
    res.setHeader("Content-Type", file === "index.html" ? "text/html; charset=utf-8" : file === "pad.js" ? "text/javascript" : "text/css");
    return res.end(await readFile(new URL(file, import.meta.url)));
  }
  if (req.url.startsWith("/sdk/src/") && await serveControllerAssets(req, res)) return;
  res.writeHead(404).end();
}

let busy = false;
createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/pair" || req.headers.host !== "127.0.0.1:49511" || req.headers.origin !== game) {
    return res.writeHead(403).end();
  }
  res.setHeader("Access-Control-Allow-Origin", game);
  res.setHeader("Cache-Control", "no-store");
  if (busy) return res.writeHead(409).end();
  busy = true;
  const server = createServer((req, res) => serve(req, res).catch(() => res.destroy()));
  server.on("error", () => {
    busy = false;
    res.writeHead(503).end();
  });
  server.listen(0, ip, async () => {
    const host = new ControllerHost({
      server, origin: `http://${ip}:${server.address().port}`, allowedOrigins: [game],
      game: { id: "gusanito", name: "Gusanito", controls: {} }, maxPlayers: 1,
    });
    const end = () => {
      clearTimeout(lease);
      for (const id of host.players.keys()) host.remove(id);
      server.close();
      void host.close();
      busy = false;
    };
    // A closed tab or an interrupted request must not leave a working invitation.
    const lease = setTimeout(end, 15000);
    host.on("command", ({ command }) => {
      if (command === "end") end();
      if (command === "keep") lease.refresh();
    });
    try {
      const qrSVG = await host.qrSVG();
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ...host.credentials(), qrSVG }));
    } catch {
      end();
      res.writeHead(503).end();
    }
  });
}).listen(49511, "127.0.0.1");
