import assert from "node:assert/strict";
import { test } from "node:test";
import { driverLoopUnit } from "../src/lib/driver-translations.ts";

test("driver loop counts use the Polish singular, paucal and plural", () => {
  const expected = ["kółek", "kółko", "kółka", "kółka", "kółka", "kółek", "kółek", "kółek"];
  expected.forEach((word, count) => assert.equal(driverLoopUnit("pl", count), word));
  for (const count of [12, 13, 14, 21, 112]) assert.equal(driverLoopUnit("pl", count), "kółek");
  for (const count of [22, 23, 24]) assert.equal(driverLoopUnit("pl", count), "kółka");
});

test("driver loop labels follow the selected driver language", () => {
  for (const [count, word] of [[1, "рейс"], [3, "рейса"], [7, "рейсов"], [12, "рейсов"], [21, "рейс"]]) {
    assert.equal(driverLoopUnit("ru", count), word);
  }
});
