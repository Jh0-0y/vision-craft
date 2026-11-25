import assert from "node:assert/strict";
import { test } from "node:test";

import { navSection, SECTIONS } from "./sections.ts";

test("menu ids map to sections in order", () => {
  assert.equal(navSection("nav_images"), "images");
  assert.equal(navSection("nav_training"), "train");
  assert.equal(navSection("nav_compare"), "compare");
  assert.equal(navSection("nav_inference"), "infer");
  assert.equal(SECTIONS.length, 8);
});

test("other commands are not sections", () => {
  assert.equal(navSection("new_project"), null);
  assert.equal(navSection("images"), null);
});
