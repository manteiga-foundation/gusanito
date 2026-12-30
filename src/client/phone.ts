import { PALETTE, type ColorId, type WeaponId } from "../shared/constants.ts";
import { readStick, STICK } from "./stick.ts";

export type Mode = "Create match" | "Ready" | "Cancel ready" | "Ready for a rematch" | "Back to lobby"
  | "Play" | "Starting" | "Paused" | "Watching" | "Match over" | "Reconnecting";

interface Actions {
  menu(mode: Mode): void;
  move(dir: -1 | 0 | 1): void;
  jump(): void;
  aim(angle?: number): void;
  worm(): void;
  weapon(): void;
  charge(): void;
  release(): void;
  cancel(): void;
}

/** A neutral sample (including SDK timeout or socket loss) is never a shot. */
export class PhoneInput {
  private dir = 0;
  private aiming = false;
  private armed = true;
  private held = false;
  private last = 0;

  constructor(private actions: Actions) {}

  reset(): void {
    if (this.dir) this.actions.move(0);
    if (this.held) this.actions.cancel();
    this.dir = 0;
    this.aiming = false;
    this.armed = true;
    this.held = false;
  }

  // The SDK refreshes held input every 400 ms. Stop before the next automatic release.
  check(now = performance.now()): void {
    if (now - this.last > 900 && (this.dir || this.held)) this.reset();
  }

  input(axes: number[], fire: number): void {
    if (axes.length !== 4 || !axes.every((n) => Number.isFinite(n) && Math.abs(n) <= 1)) return this.reset();
    this.last = performance.now();
    const [x, y, dx, dy] = axes;
    const stick = readStick(x * STICK.max, y * STICK.max, this.armed);
    this.armed = stick.armed;
    if (this.dir !== stick.dir) this.actions.move(stick.dir);
    this.dir = stick.dir;
    if (stick.jump) this.actions.jump();
    const aiming = Math.hypot(dx, dy) > 0.16;
    if (aiming) this.actions.aim(Math.atan2(dy, dx));
    else if (this.aiming) this.actions.aim();
    this.aiming = aiming;
    if (this.held && !fire) this.actions.cancel();
    this.held = fire === 1;
  }

  event(mode: Mode, event: string): void {
    this.check();
    if (event === "menu") {
      this.actions.menu(mode);
    } else if (mode === "Play") {
      if (event === "charge" && this.held) this.actions.charge();
      if (event === "release" && this.held) {
        this.held = false;
        this.actions.release();
      }
      if (event === "worm") this.actions.worm();
      if (event === "weapon") this.actions.weapon();
    }
  }
}

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;

export class Phone {
  private input: PhoneInput;
  private button = document.createElement("button");
  private dialog = document.createElement("dialog");
  private status = document.createElement("p");
  private qr = new Image();
  private connect = document.createElement("button");
  private cancel = document.createElement("button");
  private stop?: () => void;
  private send?: () => void;
  private paired = false;
  private label = "P1";
  private color: ColorId = "coral";
  private mode: Mode = "Create match";
  private weapon?: WeaponId;

  constructor(actions: Actions) {
    this.input = new PhoneInput(actions);
    this.button.className = "btn small";
    this.button.onclick = () => {
      this.input.reset();
      this.dialog.showModal();
    };
    this.dialog.className = "panel";
    this.dialog.style.cssText = "color:var(--ink);text-align:center;background:var(--glass-strong);width:min(380px,94vw);padding:24px";
    const title = document.createElement("strong");
    title.textContent = "Gusanito · Phone controller";
    this.status.setAttribute("role", "status");
    this.qr.alt = "Scan to control this player";
    this.qr.style.cssText = "display:block;width:min(100%,42vh);margin:12px auto;border:10px solid white;border-radius:12px";
    this.qr.hidden = true;
    this.connect.textContent = "Connect phone";
    this.connect.className = "btn primary";
    this.connect.onclick = () => this.paired ? this.dialog.close() : void this.open();
    this.cancel.className = "btn";
    this.cancel.style.margin = "4px";
    this.cancel.onclick = () => this.close();
    this.dialog.oncancel = () => { if (!this.paired) this.close(); };
    this.dialog.append(title, this.status, this.qr, this.connect, this.cancel);
    document.body.append(this.dialog);
    this.close();
    this.show("Create match");
    window.addEventListener("pagehide", () => this.close());
    window.addEventListener("blur", () => this.input.reset());
  }

  hide(): void { this.close(); this.button.remove(); }

  get blocking(): boolean { return this.dialog.open; }
  check(): void { this.input.check(); }

  show(mode: Mode, color: ColorId = "coral", weapon?: WeaponId): void {
    if (mode !== "Create match" && !this.button.isConnected) return;
    if (this.button.isConnected && mode === this.mode && color === this.color && weapon === this.weapon) return;
    if (mode !== this.mode) this.input.reset();
    this.mode = mode;
    this.color = color;
    this.weapon = weapon;
    this.label = mode === "Create match" ? "P1" : "P1 " + PALETTE[color].label;
    if (!$("#home").hidden) $("#credit").before(this.button);
    else if (!$("#lobby").hidden) $("#leave").before(this.button);
    else if (!$("#banner").hidden) $(".banner-panel").append(this.button);
    else $(".corner").prepend(this.button);
    this.send?.();
  }

  close(error = ""): void {
    this.stop?.();
    this.stop = this.send = undefined;
    this.input.reset();
    this.paired = false;
    this.qr.hidden = true;
    this.qr.removeAttribute("src");
    this.button.textContent = error && !this.dialog.open ? "Phone offline · Retry" : "Phone controller";
    this.button.style.color = "";
    this.status.textContent = error || "Use your phone for Player One. Connect opens a local Controller+ relay on this computer. Use trusted Wi-Fi and keep the code private.";
    this.cancel.textContent = "Cancel";
    this.connect.hidden = false;
    this.connect.textContent = error ? "Retry" : "Connect phone";
    if (!error) this.dialog.close();
  }

  private async open(): Promise<void> {
    this.status.textContent = "Connecting to the local relay…";
    this.connect.hidden = true;
    let active = true;
    let cleanup: (() => void) | undefined;
    this.stop = () => { active = false; cleanup?.(); };
    const fail = () => { if (active) this.close("Connection lost. Check the local relay and try again."); };
    try {
      const path = "/relay-host.js";
      const { RelayRoom } = await import(path);
      if (!active) return;
      const res = await fetch("http://127.0.0.1:49511/pair", { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw Error();
      const room = new RelayRoom(await res.json(), WebSocket, { peer: false, localControllers: false });
      // Cancel can race the helper response. End that room without touching a later attempt.
      if (!active) {
        try { await room.session.connect(); } finally { room.close(); }
        return;
      }
      const keep = setInterval(() => room.session.command("keep"), 5000);
      cleanup = () => { clearInterval(keep); room.close(); };
      let id: string | undefined;
      const mine = (playerId: string) => active && this.paired && playerId === id;
      this.send = () => {
        if (!id || !this.paired) return;
        this.button.textContent = this.label + " · Phone";
        this.button.style.color = PALETTE[this.color].hex;
        this.status.textContent = this.label + " · Phone connected";
        room.view(id, { kind: "gusanito", playerLabel: this.label, playerColor: PALETTE[this.color].hex, mode: this.mode, weapon: this.weapon });
      };
      room.on("join", ({ playerId }: { playerId: string }) => {
        if (!active || (id && id !== playerId)) return;
        id = playerId;
        this.paired = true;
        this.qr.hidden = true;
        this.qr.removeAttribute("src");
        this.connect.textContent = "Keep playing";
        this.connect.hidden = false;
        this.cancel.textContent = "Disconnect";
        this.dialog.close();
        this.send?.();
      });
      room.on("leave", ({ playerId }: { playerId: string }) => {
        if (!mine(playerId)) return;
        this.input.reset();
        this.paired = false;
        this.connect.hidden = true;
        this.button.textContent = "Phone lost · " + this.label;
        this.status.textContent = "Waiting for your phone. Reopen its tab or disconnect to pair again.";
      });
      room.on("removed", fail);
      room.session.on("disconnected", fail);
      room.on("error", fail);
      room.on("input", ({ playerId, input }: { playerId: string; input: { axes: number[]; buttons: number[] } }) => {
        if (mine(playerId) && this.mode === "Play" && !this.blocking && document.hasFocus()) this.input.input(input.axes, input.buttons[0]);
      });
      room.on("event", ({ playerId, event, payload }: { playerId: string; event: string; payload: { mode?: string } }) => {
        if (!mine(playerId)) return;
        if (event === "controller-leave") this.close();
        else if (payload?.mode === this.mode && !this.blocking && document.hasFocus()) this.input.event(this.mode, event);
      });
      await room.session.connect();
      if (!active) return room.close();
      this.qr.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(room.qrSVG);
      await this.qr.decode();
      if (!active || id) return;
      this.qr.hidden = false;
      this.status.textContent = "Scan with your phone camera on the same Wi-Fi. Open the link in your browser to control " + this.label + ".";
    } catch {
      fail();
    }
  }
}
