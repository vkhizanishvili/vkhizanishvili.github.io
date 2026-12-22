// Файлы Sveltia CMS лежат на самом сайте, а не на чужом сервере (unpkg.com).
// Их готовит `npm run build:admin` — перед тестами он запускается сам (pretest).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Eleventy from "@11ty/eleventy";
import { prepareFixtureSite } from "./helpers/fixture-site.js";

let inputDir;
let outDir;
let cms;

before(async () => {
  inputDir = await prepareFixtureSite();
  outDir = await mkdtemp(path.join(os.tmpdir(), "art-site-admin-"));
  cms = path.join(outDir, "admin", "cms");
  const elev = new Eleventy(inputDir, outDir, {
    quietMode: true,
    configPath: "eleventy.config.js",
    source: "cli",
    config: (cfg) => cfg.setUseGitIgnore(false),
  });
  await elev.write();
});

after(async () => {
  await rm(inputDir, { recursive: true, force: true });
  await rm(outDir, { recursive: true, force: true });
});

test("the published site carries the admin script itself", () => {
  assert.ok(existsSync(path.join(cms, "sveltia-cms.js")), "admin/cms/sveltia-cms.js is missing");
});

test("every file the admin script refers to is published next to it", async () => {
  const js = await readFile(path.join(cms, "sveltia-cms.js"), "utf8");
  const refs = [...new Set(js.match(/assets\/[\w.-]+\.(?:js|css|woff2|wasm|png)/g))];
  assert.ok(refs.length > 0, "no references found");
  assert.deepEqual(refs.filter((f) => !existsSync(path.join(cms, f))), []);
});

test("the Russian interface and icon fonts are on the site", async () => {
  const files = await readdir(path.join(cms, "assets"));
  assert.ok(files.some((f) => /^ru-.*\.js$/.test(f)), "Russian locale");
  assert.ok(files.some((f) => /^material-symbols.*\.woff2$/.test(f)), "icons");
});
