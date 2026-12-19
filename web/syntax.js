// The page's side of syntax-worker.js.

let checker = null;
let lastId = 0;

function start() {
  const worker = new Worker("syntax-worker.js", { type: "module" });
  const started = { worker, ready: false, waiting: new Map() };
  const stop = (message) => {
    worker.terminate();
    checker = null; // The next check starts again.
    for (const { reject } of started.waiting.values()) reject(new Error(message));
  };
  worker.addEventListener("error", () => stop("The syntax checker could not be started. Reload the page and try again."));
  worker.addEventListener("message", ({ data }) => {
    if (data.error) return stop(data.error);
    if (data.ready) started.ready = true;
    started.waiting.get(data.id)?.resolve(data.result);
    started.waiting.delete(data.id);
  });
  return started;
}

export const isStarted = () => checker !== null;

/** Whether the next check can start at once. */
export const isReady = () => checker?.ready ?? false;

/** Load Python and SQLGlot. This is about 6 MB the first time, and takes a few seconds. */
export function prepare() {
  checker ??= start();
}

/** Parse the SQL and return {errors, unchecked}. */
export function parse(sql) {
  prepare();
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    checker.waiting.set(id, { resolve, reject });
    checker.worker.postMessage({ id, sql });
  });
}
