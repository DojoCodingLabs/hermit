import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The Device lab screen (HM-SET-10) must render in the preview harness: its route is listed, and every name the screen
// imports from the adapters is one the one stub file exports. Nothing here runs the screen or touches a device.
const here = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(join(here, path), "utf8");

test("the Device lab is a preview route", () => {
  assert.match(read("src/routes.ts"), /import S_device_lab from "\.\.\/\.\.\/src\/app\/device-lab";/);
  assert.match(read("src/routes.ts"), /"device-lab": S_device_lab,/);
});

test("the stub adapters export every adapter name the Device lab screen imports", () => {
  const screen = read("../src/app/device-lab.tsx");
  const exported = new Set([...read("src/stubs/adapters.ts").matchAll(/export\s+(?:async\s+)?(?:const|let|function|class)\s+(\w+)/g)].map((m) => m[1]));
  const fromAdapters = /from\s*"\.\.\/adapters(?:\/[\w-]+)?";/;
  // Only named imports can be checked name by name; a namespace or default import would hide what the screen uses.
  const lines = screen.split("\n").filter((line) => fromAdapters.test(line));
  for (const line of lines) assert.match(line, /^import\s*(?:type\s*)?\{[^}]*\}\s*from/, `named imports only: ${line}`);
  const imported = [...screen.matchAll(/import\s*(type\s*)?\{([^}]*)\}\s*from\s*"\.\.\/adapters(?:\/[\w-]+)?";/g)]
    .filter((m) => !m[1])
    .flatMap((m) => m[2].split(","))
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "))
    .map((name) => name.split(/\s+as\s+/)[0]);
  assert.ok(imported.length > 0, "the screen imports from the adapters");
  const missing = imported.filter((name) => !exported.has(name));
  assert.deepEqual(missing, []);
});

// The Device lab part of the stub, from its heading comment to the end of the file.
const lab = () => {
  const stub = read("src/stubs/adapters.ts");
  const start = stub.indexOf("// Device lab (HM-SET-10)");
  assert.ok(start >= 0, "the stub has a Device lab section");
  return stub.slice(start);
};

test("the Device lab runs on a fixed clock, so its report shot is the same every day", () => {
  assert.doesNotMatch(lab(), /Date\.now\(\)/);
  assert.match(lab(), /LAB_CLOCK\.now/);
});

test("the Device lab's sleep takes the port's StopSignal", () => {
  assert.match(lab(), /\(ms: number, signal: StopSignal\)/);
});

test("the Device lab's allowed cores come from the made-up phone, not a literal", () => {
  assert.doesNotMatch(lab(), /allowedCores:\s*\d/);
  assert.match(lab(), /allowedCores:\s*labHardware\.allowedCpus\.length/);
});
