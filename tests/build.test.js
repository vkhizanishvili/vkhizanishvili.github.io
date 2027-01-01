// Сборочные тесты: собирают сайт через программный API Eleventy и проверяют
// получившийся HTML.
//
// Сайт собирается не из src как есть, а из образцовой копии (tests/helpers/fixture-site.js).
// Публикация запускает эти тесты перед каждой сборкой, так что правки в админке
// не должны их ломать.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Eleventy from "@11ty/eleventy";
import sharp from "sharp";
import { FIXTURES, prepareFixtureSite } from "./helpers/fixture-site.js";

const NBSP = " ";
let inputDir;
let outDir;

async function build({ pathPrefix, site, about, theme } = {}) {
  const elev = new Eleventy(inputDir, outDir, {
    quietMode: true,
    configPath: "eleventy.config.js",
    // Как у команды `eleventy --input=…`: переданная папка главнее, чем
    // dir.input из eleventy.config.js (иначе Eleventy молча соберёт src).
    source: "cli",
    pathPrefix,
    config(cfg) {
      // Копия лежит в .cache, а Eleventy пропускает всё, что в .gitignore
      cfg.setUseGitIgnore(false);
      if (site) cfg.addGlobalData("site", site);
      if (about) cfg.addGlobalData("about", about);
      if (theme !== undefined) cfg.addGlobalData("theme", theme);
    },
  });
  const pages = await elev.toJSON();
  return Object.fromEntries(pages.map((p) => [p.url, p.content]));
}

const count = (html, re) => (html.match(re) || []).length;

function card(html, id) {
  const start = html.indexOf(`id="w-${id}"`);
  assert.ok(start > -1, `card ${id} not found`);
  const end = html.indexOf("</article>", start);
  return html.slice(start, end);
}

let site;
let pages;

before(async () => {
  inputDir = await prepareFixtureSite();
  outDir = await mkdtemp(path.join(os.tmpdir(), "art-site-test-"));
  site = JSON.parse(await readFile(`${FIXTURES}/site.json`, "utf8"));
  pages = await build();
});

after(async () => {
  await rm(inputDir, { recursive: true, force: true });
  await rm(outDir, { recursive: true, force: true });
});

test("gallery shows every published painting and hides drafts", () => {
  const html = pages["/"];
  assert.equal(count(html, /<article class="card"/g), 8);
  assert.ok(!html.includes("Набросок"), "draft must not be rendered");
});

test("cards carry data attributes for the future cart", () => {
  const c = card(pages["/"], "utro-u-reki");
  assert.match(c, /data-id="utro-u-reki"/);
  assert.match(c, /data-title="Утро у реки"/);
  assert.match(c, /data-price="45000"/);
  assert.match(c, /data-status="available"/);
  assert.match(c, /data-series="water"/);
});

test("cards follow the price and status rules", () => {
  const html = pages["/"];
  assert.ok(card(html, "utro-u-reki").includes(`45${NBSP}000${NBSP}₽`));
  const sold = card(html, "kryshi");
  assert.ok(sold.includes("Продана"));
  assert.ok(!sold.includes(`24${NBSP}000`), "sold painting must hide its price");
  assert.ok(card(html, "tramvay").includes("Цена по запросу"));
  assert.ok(card(html, "pauza").includes("В частной коллекции"));
  const reserved = card(html, "otrazheniya");
  assert.ok(reserved.includes("Забронирована") && reserved.includes(`32${NBSP}000${NBSP}₽`));
});

test("paintings are sorted: manual order first, then newest", () => {
  const html = pages["/"];
  const ids = [...html.matchAll(/<article class="card"[^>]*data-id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids[0], "vecherniy-prospekt"); // order: 1
  assert.equal(ids[1], "utro-u-reki"); // newest without order
  assert.equal(ids.at(-1), "tramvay"); // oldest
});

test("filters list only series that have published works", () => {
  const html = pages["/"];
  assert.match(html, /data-filter="all"/);
  for (const id of ["water", "city", "silence"]) assert.match(html, new RegExp(`data-filter="${id}"`));
  assert.ok(!html.includes('data-filter="portraits"'));
  assert.ok(html.includes("Реки, заводи и отражения"), "series description is rendered");
});

test("images are responsive webp served from /img/", () => {
  const c = card(pages["/"], "utro-u-reki");
  assert.match(c, /srcset="\/img\/[^"]+\.webp \d+w/);
  assert.match(c, /width="\d+" height="\d+"/);
  assert.match(c, /<template class="card__details">[\s\S]*Утро у реки — фото 3/, "extra photos in details");
});

test("the gallery has two paintings per row on phones and four on desktops", async () => {
  const css = await readFile("src/assets/css/style.css", "utf8");
  const columns = [...css.matchAll(/(@media \(min-width: (\d+)px\) \{\s*)?\.grid \{[^}]*?grid-template-columns: repeat\((\d+), minmax\(0, 1fr\)\)/g)];
  assert.deepEqual(columns.map((m) => [m[2] ?? "phone", m[3]]), [["phone", "2"], ["960", "4"]]);
  // Браузер выбирает файл по sizes: он должен совпадать с шириной колонки, иначе качается лишнее
  assert.match(card(pages["/"], "utro-u-reki"), /sizes="\(min-width: 1360px\) 290px, \(min-width: 960px\) 21vw, 45vw"/);
});

test("thumbnails show only when a painting has more than one photo", () => {
  const html = pages["/"];
  // «Утро у реки» — три фото, «Белый шум» — одно
  assert.match(card(html, "utro-u-reki"), /<ul class="details__photos">/);
  assert.match(card(html, "beliy-shum"), /<ul class="details__photos" hidden>/);
});

test("order button is absent while disabled", () => {
  const html = pages["/"];
  assert.equal(count(html, /class="btn-order"/g), 0);
  assert.ok(!html.includes("t.me/"));
});

test("order button links to Telegram when enabled, only for available works", async () => {
  const enabled = { ...site, order_button: { ...site.order_button, enabled: true, telegram: "@test_artist" } };
  const html = (await build({ site: enabled }))["/"];
  // 5 доступных: утро, заводь, проспект, трамвай, белый шум
  assert.equal(count(html, /class="btn-order"/g), 5);
  const expected = `https://t.me/test_artist?text=${encodeURIComponent("Здравствуйте! Хочу купить картину «Утро у реки»")}`;
  assert.ok(card(html, "utro-u-reki").includes(expected));
  assert.ok(!card(html, "kryshi").includes("btn-order"));
  assert.ok(!card(html, "otrazheniya").includes("btn-order"));
});

test("about page renders bio, sections and only filled contacts", () => {
  const html = pages["/about/"];
  assert.ok(html.includes("<strong>Имя Фамилия</strong>"), "bio markdown rendered");
  assert.match(html, /<h2[^>]*>Выставки<\/h2>/);
  assert.match(html, /<li>2025 — «Свет и вода»/);
  assert.ok(html.includes('href="mailto:hello@example.com"'));
  assert.ok(html.includes('href="https://t.me/your_username"'));
  assert.ok(html.includes("Москва"));
  assert.ok(!html.includes("tel:"), "empty phone must not render");
  assert.ok(!html.includes("wa.me"), "empty whatsapp must not render");
  assert.ok(!html.includes("vk.com"), "empty vk must not render");
  assert.match(html, /<img[^>]+srcset="\/img\/[^"]+\.webp/, "author photo is processed");
});

test("footer links to contacts only when the about page has them", async () => {
  assert.match(pages["/"], /<a href="\/about\/#contacts">Контакты<\/a>/);

  const fixture = JSON.parse(await readFile(`${FIXTURES}/about.json`, "utf8"));
  const empty = { email: "", phone: "", telegram: "", whatsapp: "", instagram: "", vk: "", city: "" };
  const built = await build({ about: { ...fixture, contacts: empty, links: [] } });
  assert.ok(!built["/about/"].includes('id="contacts"'), "no contacts section");
  for (const url of ["/", "/about/"]) assert.ok(!built[url].includes("#contacts"), `no dead contacts link on ${url}`);
});

const contactOn = () => ({
  ...site,
  contact_form: { enabled: true, endpoint: "https://functions.yandexcloud.net/abc", fallback_email: "v.art@yandex.ru" },
});

test("privacy page is built from its settings", () => {
  const html = pages["/privacy/"];
  assert.ok(html, "no /privacy/ page");
  assert.ok(html.includes(">Политика обработки данных (образец)</h1>"), "heading from settings");
  assert.ok(html.includes("<strong>политики</strong>"), "markdown rendered");
});

test("footer links to the privacy page only when the contact form is on", async () => {
  assert.ok(!pages["/"].includes('href="/privacy/"'));
  const built = await build({ site: contactOn() });
  for (const url of ["/", "/about/"]) {
    const footer = built[url].slice(built[url].indexOf("<footer"));
    assert.ok(footer.includes('href="/privacy/"'), `footer of ${url} links to the policy`);
  }
});

test("contact form is absent while switched off", () => {
  assert.ok(!pages["/"].includes('class="contact"'));
});

test("the contact form asks for a message when it is empty", async () => {
  const html = (await build({ site: contactOn() }))["/"];
  assert.ok(html.includes('data-for="message"'), "hint element for the message");
  assert.ok(html.includes("Напишите сообщение"));
});

test("contact form is rendered when configured", async () => {
  const html = (await build({ site: contactOn() }))["/"];
  for (const part of [
    'data-endpoint="https://functions.yandexcloud.net/abc"',
    'data-mail-user="v.art"',
    'data-mail-domain="yandex.ru"',
    ">Связаться с автором</button>",
    'name="name"',
    'name="contact"',
    'name="message"',
    'name="website"',
    'href="/privacy/"',
    "Спасибо! Имя Фамилия ответит вам по указанному контакту.",
  ]) {
    assert.ok(html.includes(part), part);
  }
});

/** Блок формы `<section class="about__write">…</section>` со страницы «Об авторе» или null. */
function writeSection(html) {
  const start = html.indexOf('<section class="about__write"');
  return start === -1 ? null : html.slice(start, html.indexOf("</section>", start));
}

test("about page has an open contact form when configured", async () => {
  const section = writeSection((await build({ site: contactOn() }))["/about/"]);
  assert.ok(section, "write section on the about page");
  for (const part of ['data-mode="inline"', ">Написать мне</h2>", 'name="name"', 'name="contact"', 'name="message"', 'name="website"', 'href="/privacy/"', 'data-for="message"']) {
    assert.ok(section.includes(part), part);
  }
  assert.ok(!section.includes('data-action="contact"'), "no button that opens the form");
  const form = section.match(/<form class="contact__form"[^>]*>/)?.[0];
  assert.ok(form, "form element");
  assert.ok(!/\shidden(\s|>|=)/.test(form), `form is open: ${form}`);
});

test("about page has no form while switched off", () => {
  assert.equal(writeSection(pages["/about/"]), null);
  assert.ok(!pages["/about/"].includes('class="contact"'));
});

test("the painting popup keeps its button form", async () => {
  const html = (await build({ site: contactOn() }))["/"];
  assert.ok(/<div class="contact"[^>]*data-mode="popup"/.test(html), "popup mode in the lightbox");
  assert.ok(html.includes('data-action="contact"'), "button that opens the form");
  assert.ok(!html.includes('class="about__write"'), "no page form on the gallery");
});

test("the fallback address never appears whole", async () => {
  const built = await build({ site: contactOn() });
  for (const [url, html] of Object.entries(built)) assert.ok(!html.includes("v.art@yandex.ru"), url);
});

test("navigation marks the current page", () => {
  assert.match(pages["/"], /<a href="\/" aria-current="page">Работы<\/a>/);
  assert.match(pages["/about/"], /<a href="\/about\/" aria-current="page">Об авторе<\/a>/);
});

test("pages have SEO and Open Graph tags", () => {
  const html = pages["/"];
  assert.match(html, /<html lang="ru">/);
  assert.match(html, /<title>Имя Фамилия — Живопись и графика<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]+">/);
  assert.match(html, /<meta property="og:title"/);
  assert.match(html, /<meta property="og:image" content="[^"]+\.jpeg">/);
  assert.match(pages["/about/"], /<title>Об авторе — Имя Фамилия<\/title>/);
});

test("sitemap and robots are generated", () => {
  assert.ok(pages["/sitemap.xml"].includes("/about/</loc>"));
  assert.ok(pages["/robots.txt"].includes("Disallow: /admin/"));
});

test("path prefix for github.io/<repo>/ is applied to links, styles and images", async () => {
  const html = (await build({ pathPrefix: "/my-repo/" }))["/"];
  assert.match(html, /href="\/my-repo\/about\/"/);
  assert.match(html, /href="\/my-repo\/assets\/css\/style\.css"/);
  assert.match(html, /srcset="\/my-repo\/img\//);
  assert.match(html, /src="\/my-repo\/assets\/js\/gallery\.js"/);
  assert.ok(!/srcset="\/img\//.test(html), "no unprefixed image urls (including inside <template>)");
});

// --- Оформление из админки --------------------------------------------------

const preloadHref = (html) => html.match(/<link rel="preload" href="([^"]+)"[^>]*as="font"/)?.[1];

test("pages link the theme stylesheet after the main one", () => {
  for (const url of ["/", "/about/"]) {
    const html = pages[url];
    const main = html.indexOf('href="/assets/css/style.css"');
    const theme = html.indexOf('href="/assets/css/theme.css"');
    assert.ok(main > -1 && theme > main, `${url}: theme.css after style.css`);
  }
});

test("default theme keeps today's look", () => {
  const css = pages["/assets/css/theme.css"];
  assert.ok(css, "theme.css is built");
  for (const part of ["--bg: #ffffff", "--text: #1b1b1b", '"Onest"', "--base-size: 100%"]) assert.ok(css.includes(part), part);
  assert.equal(preloadHref(pages["/"]), "/assets/fonts/onest-cyrillic.woff2");
});

test("admin theme reaches the stylesheet", async () => {
  const built = await build({ theme: { background: "#1D1D1F", text: "#f2f2f2", heading_font: "playfair-display", body_font: "inter", size: "large" } });
  const css = built["/assets/css/theme.css"];
  for (const part of ["--bg: #1d1d1f", '"Playfair Display"', '"Inter"', "--base-size: 112.5%"]) assert.ok(css.includes(part), part);
  assert.ok(!css.includes("Onest"), "only the chosen fonts");
  assert.equal(preloadHref(built["/"]), "/assets/fonts/inter-cyrillic.woff2");
});

test("a missing theme file falls back to defaults", async () => {
  const css = (await build({ theme: null }))["/assets/css/theme.css"];
  for (const part of ["--bg: #ffffff", "--text: #1b1b1b", '"Onest"']) assert.ok(css.includes(part), part);
});

// --- Логотип в шапке ---------------------------------------------------------

const headerLogo = (html) => html.match(/<a class="site-header__logo"[^>]*>([\s\S]*?)<\/a>/)[1].trim();

async function putUpload(name, data) {
  const file = path.join(inputDir, "uploads", "fixture", name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return `/uploads/fixture/${name}`;
}

test("the header shows the name when there is no logo", () => {
  assert.equal(headerLogo(pages["/"]), "Имя Фамилия");
});

test("a logo replaces the name in the header on every page", async () => {
  const png = sharp({ create: { width: 1000, height: 250, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).webp();
  const logo = await putUpload("logo.webp", await png.toBuffer());
  const built = await build({ site: { ...site, logo } });
  for (const url of ["/", "/about/", "/privacy/"]) {
    const inner = headerLogo(built[url]);
    assert.match(inner, /^<img [^>]*src="\/img\/[^"]+\.webp"[^>]*>$/, url);
    assert.ok(inner.includes('alt="Имя Фамилия"'), "the name stays for screen readers");
    assert.match(inner, /width="800" height="200"/);
  }
  assert.ok(built["/"].includes("<title>Имя Фамилия — "), "the browser tab keeps the name");
});

test("an SVG logo stays SVG", async () => {
  const logo = await putUpload("logo.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100"/></svg>');
  assert.match(headerLogo((await build({ site: { ...site, logo } }))["/"]), /^<img [^>]*src="\/img\/[^"]+\.svg"/);
});

test("a broken logo falls back to the name", async () => {
  const built = await build({ site: { ...site, logo: "/uploads/fixture/net-takogo.webp" } });
  assert.equal(headerLogo(built["/"]), "Имя Фамилия");
});
