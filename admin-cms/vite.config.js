// Собирает Sveltia CMS в готовые файлы, чтобы админка открывалась с самого сайта
// и не зависела от unpkg.com. Eleventy кладёт результат в /admin/cms/.
//
// Запуск: npm run build:admin. Перед тестами (а значит, и при каждой публикации)
// он запускается сам — см. pretest в package.json.
//
// Обновить админку: npm install --save-exact @sveltia/cms@latest
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here("."),
  base: "./", // адреса — относительно скрипта, где бы ни лежал сайт
  logLevel: "warn",
  build: {
    outDir: here("../.cache/admin-cms"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 5000,
    rolldownOptions: {
      input: here("main.js"),
      output: { entryFileNames: "sveltia-cms.js" },
    },
  },
});
