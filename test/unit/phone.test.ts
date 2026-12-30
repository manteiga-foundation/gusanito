import { expect, test } from "bun:test";
import { PhoneInput } from "../../src/client/phone.ts";

function pad() {
  const log: string[] = [];
  const input = new PhoneInput({
    move: (dir) => log.push("move " + dir),
    jump: () => log.push("jump"),
    aim: (angle) => log.push("aim " + angle),
    charge: () => log.push("charge"),
    release: () => log.push("release"),
    cancel: () => log.push("cancel"),
    menu: (mode) => log.push(mode),
    worm: () => log.push("worm"),
    weapon: () => log.push("weapon"),
  });
  return { log, input };
}

test("a held diagonal walks and jumps once, while the other thumb aims", () => {
  const { input, log } = pad();
  input.input([0.5, -0.85, -1, 0], 0);
  input.input([0.5, -0.85, -1, 0], 0);
  input.reset();
  expect(log).toEqual(["move 1", "jump", "aim " + Math.PI, "aim " + Math.PI, "move 0"]);
});

test("only a deliberate release in play can shoot", () => {
  const { input, log } = pad();
  input.event("Play", "charge");
  input.input([0, 0, 0, 0], 1);
  input.event("Paused", "charge");
  input.event("Play", "charge");
  input.event("Play", "release");
  expect(log).toEqual(["charge", "release"]);
});

test("neutral, timeout and disconnect stop walking and cancel a charge", () => {
  for (const stop of ["neutral", "timeout", "disconnect"]) {
    const { input, log } = pad();
    input.input([-1, 0, 0, 0], 1);
    input.event("Play", "charge");
    if (stop === "neutral") input.input([0, 0, 0, 0], 0);
    if (stop === "timeout") input.check(performance.now() + 1000);
    if (stop === "disconnect") input.reset();
    input.event("Play", "release");
    expect(log).toEqual(["move -1", "charge", "move 0", "cancel"]);
  }
});
