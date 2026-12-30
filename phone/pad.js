import { Session } from "/sdk/src/client.mjs";
import { NEUTRAL } from "/sdk/src/controls.mjs";

const $ = (id) => document.getElementById(id);
const invite = location.hash ? location.href : sessionStorage.getItem("invite");
history.replaceState(null, "", "/join");
let session, mode, expiry, input = NEUTRAL();
const fingers = new Map();

function reset() {
  fingers.clear();
  $("fire").classList.remove("held");
  input = NEUTRAL();
  for (const knob of document.querySelectorAll(".pad b")) knob.style.transform = "";
  session?.neutralize();
}

function screen(next, hint = "") {
  if (next !== mode) reset();
  mode = next;
  $("play").hidden = next !== "Play";
  $("lobby").hidden = next === "Play";
  $("menu").hidden = !["Create match", "Ready", "Cancel ready", "Ready for a rematch", "Back to lobby"].includes(next);
  $("menu").textContent = next;
  $("status").textContent = $("menu").hidden ? next : "Phone connected";
  $("hint").textContent = hint;
}

function end(message) {
  clearTimeout(expiry);
  session?.close();
  $("player").textContent = "";
  sessionStorage.removeItem("invite");
  sessionStorage.removeItem("resume");
  screen(message, "Scan a fresh code on the computer to connect.");
  $("leave").hidden = true;
}

try {
  session = Session.fromQR(invite, {
    name: "Phone", peer: false, relayMove: false, features: [],
    resume: invite === sessionStorage.getItem("invite") ? sessionStorage.getItem("resume") : null,
  });
  if (session.endpoint !== "ws://" + location.host + "/ws") throw Error();
  session.on("welcome", () => {
    clearTimeout(expiry);
    expiry = undefined;
    sessionStorage.setItem("invite", invite);
    sessionStorage.setItem("resume", session.resume);
  });
  session.on("view", ({ view }) => {
    if (view.kind !== "gusanito") return;
    $("player").textContent = view.playerLabel + " · Phone";
    document.body.style.setProperty("--team", view.playerColor);
    $("weapon").textContent = "Weapon · " + (view.weapon ?? "");
    screen(view.mode, view.mode === "Create match" ? "Choose a name on the computer." :
      view.mode.includes("Ready") ? "The round starts when everyone is ready." : "Watch the computer.");
  });
  session.on("disconnected", () => {
    if (session.closed) return;
    if (!session.reconnect) return end("Disconnected");
    screen("Reconnecting…");
    expiry ??= setTimeout(() => end("Disconnected"), 300000);
  });
  await session.connect();
} catch {
  end("Could not connect");
}

function action(event) { session.event(event, { mode }); }
for (const id of ["menu", "worm", "weapon"]) $(id).onclick = () => action(id);
$("leave").onclick = () => { action("controller-leave"); end("Disconnected"); };

for (const id of ["walk", "aim", "fire"]) {
  const pad = $(id);
  const move = (e) => {
    if (fingers.get(id) !== e.pointerId) return;
    if (id === "fire") {
      if (document.elementFromPoint(e.clientX, e.clientY) !== pad) stop(e);
      return;
    }
    const r = pad.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2;
    const y = e.clientY - r.top - r.height / 2;
    const radius = r.width / 4;
    const scale = Math.max(radius, Math.hypot(x, y));
    const axis = id === "walk" ? 0 : 2;
    input.axes[axis] = x / scale;
    input.axes[axis + 1] = y / scale;
    pad.firstElementChild.style.transform = `translate(${radius * x / scale}px,${radius * y / scale}px)`;
    session.input(input);
  };
  pad.onpointerdown = (e) => {
    if (fingers.has(id) || mode !== "Play") return;
    pad.setPointerCapture(e.pointerId);
    fingers.set(id, e.pointerId);
    if (id !== "fire") return move(e);
    pad.classList.add("held");
    input.buttons[0] = 1;
    session.input(input, true);
    action("charge");
  };
  pad.onpointermove = move;
  const stop = (e) => {
    if (fingers.get(id) !== e.pointerId) return;
    fingers.delete(id);
    if (id === "fire") {
      if (e.type === "pointerup" && document.elementFromPoint(e.clientX, e.clientY) === pad) action("release");
      pad.classList.remove("held");
      input.buttons[0] = 0;
    } else {
      const axis = id === "walk" ? 0 : 2;
      input.axes[axis] = input.axes[axis + 1] = 0;
      pad.firstElementChild.style.transform = "";
    }
    session.input(input, true);
  };
  pad.onpointerup = pad.onpointercancel = pad.onlostpointercapture = stop;
}
addEventListener("blur", reset);
addEventListener("pagehide", () => session?.close());
addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
document.addEventListener("visibilitychange", reset);
document.addEventListener("contextmenu", (e) => e.preventDefault());
