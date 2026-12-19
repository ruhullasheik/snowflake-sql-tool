// Runs syntax.py in the background, so a long check does not freeze the page.
// Pyodide is Python built for the browser. Nothing here is sent anywhere.

import { loadPyodide } from "./vendor/pyodide/pyodide.mjs";

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function load() {
  const [python, sqlglot, code] = await Promise.all([
    loadPyodide(),
    read("vendor/sqlglot-30.41.0-py3-none-any.whl"),
    read("syntax.py"),
  ]);
  python.unpackArchive(sqlglot, "wheel");
  python.FS.writeFile("syntax.py", code);
  return python.pyimport("syntax").check;
}

const loading = load();
loading.then(
  () => postMessage({ ready: true }),
  (error) => {
    console.error(error);
    postMessage({ error: "The syntax checker could not be loaded. Check your connection and try again." });
  },
);

addEventListener("message", async ({ data: { id, sql } }) => {
  const check = await loading;
  try {
    postMessage({ id, result: JSON.parse(check(sql)) });
  } catch (error) {
    console.error(error);
    postMessage({ error: "The syntax checker stopped, so this query could not be checked." });
  }
});
