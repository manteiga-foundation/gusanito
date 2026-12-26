// Opt in separately. The SDK and a desktop Chromium are only needed for this suite.
import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../../src/server/server.ts";

test.skipIf(!process.env.CONTROLLER_SDK)("a scanned controller can start and fire for Player One", async () => {
  const sdk = process.env.CONTROLLER_SDK!;
  const { default: decode } = await import(join(sdk, "node_modules/jsqr/dist/jsQR.js"));
  const { PNG } = await import(join(sdk, "node_modules/pngjs/lib/png.js"));
  const profile = mkdtempSync(join(tmpdir(), "gusanito-phone-"));
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH, chromiumSandbox: true, ignoreDefaultArgs: true,
    args: ["--headless", "--remote-debugging-pipe", "--no-startup-window", "--disable-background-networking",
      "--disable-sync", "--disable-component-update", "--no-first-run", "--no-pings", "--user-data-dir=" + profile,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  const server = startServer({ port: 0, staticDir: "dist-phone", hostname: "127.0.0.1" });
  const game = "http://127.0.0.1:" + server.port;
  const relay = Bun.spawn(["node", "phone/host.mjs", "127.0.0.1"], { env: { ...process.env, PORT: String(server.port) } });
  try {
    const a = await browser.newPage();
    await a.goto(game);
    await a.getByText("Phone controller", { exact: true }).click();
    await a.getByText("Connect phone", { exact: true }).click();
    const { data, width, height } = PNG.sync.read(await a.locator("dialog img:visible").screenshot());
    const link = decode(new Uint8ClampedArray(data), width, height).data;
    expect(new URL(link).hostname).toBe("127.0.0.1");
    const pad = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    await pad.goto(link);
    await pad.tap("#menu");
    await a.waitForSelector("#lobby:visible");
    const b = await browser.newPage();
    await b.goto(game + "/?room=" + await a.textContent("#room-code"));
    await b.click("#join-cta");
    await b.waitForSelector("#lobby:visible");
    expect(await b.getByText("Phone controller", { exact: true }).count()).toBe(0);
    await pad.tap("#menu");
    await b.waitForSelector('[data-seat="0"].is-ready');
    await b.click("#ready");
    await pad.tap("#weapon");
    await b.waitForFunction(() => (window as any).__wriggle.snapshot()?.seats[0].weapon === "grenade");
    await pad.locator("#fire").hover();
    await pad.mouse.down();
    await a.waitForSelector("#fire.charging");
    await a.waitForFunction(() => (window as any).__wriggle.lastFirePower() === 1);
    await pad.mouse.up();
    await b.waitForFunction(() => (window as any).__wriggle.snapshot().seats[0].reload > 0);
    await pad.tap("#leave");
    await a.getByText("Phone controller", { exact: true }).waitFor();
    expect(await b.evaluate(() => (window as any).__wriggle.snapshot().seats[1].weapon)).toBe("rocket");
  } finally {
    await browser.close();
    relay.kill();
    await relay.exited;
    server.stop(true);
    rmSync(profile, { recursive: true, force: true });
  }
}, 60000);
