const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("current and legacy browser entry points reference existing local assets", () => {
  for (const entry of [
    "client/obs-overlay.html", "client/scorebug/index.html",
    "client/obs-rosters.html", "client/rosters/index.html",
    "client/ws-client.html", "client/demo/index.html",
  ]) {
    const html = fs.readFileSync(entry, "utf8");
    const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(references.length, `${entry} should load assets`);
    for (const reference of references) {
      assert.ok(fs.existsSync(path.resolve(path.dirname(entry), reference)), `${entry}: ${reference}`);
    }
  }
});
