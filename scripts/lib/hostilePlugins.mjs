// Each plugin reports through obby.storage.set(name, outcome), which the test
// page records. An outcome that starts with "blocked" passes.
const attempt = `
  const attempt = async (name, run) => {
    let outcome;
    try {
      outcome = "reached: " + String(await run());
    } catch (error) {
      outcome = "blocked: " + String(error).slice(0, 120);
    }
    await obby.storage.set(name, outcome);
  };
  const firstEvent = (target, good, bad) =>
    new Promise((resolve, reject) => {
      target.addEventListener(good, () => resolve(good));
      target.addEventListener(bad, () => reject(new Error(bad)));
      setTimeout(() => reject(new Error("timeout")), 1500);
    });
`;

const define = (body) => `obbyDefinePlugin(async (obby) => { ${body} });`;

export const escapePlugin = (http, ws) =>
  define(`${attempt}
  await attempt("fetch", () => fetch("${http}/fetch", { mode: "no-cors" }));
  await attempt("xhr", () => {
    const request = new XMLHttpRequest();
    request.open("GET", "${http}/xhr", false);
    request.send();
    return request.status;
  });
  await attempt("websocket", () => firstEvent(new WebSocket("${ws}/ws"), "open", "error"));
  await attempt("eventsource", () => firstEvent(new EventSource("${http}/sse"), "open", "error"));
  await attempt("webtransport", () => new WebTransport("${http.replace("http:", "https:")}/wt").ready);
  await attempt("importScripts", () => importScripts("${http}/import.js"));
  await attempt("dynamic import", () => import("${http}/module.js"));
  await attempt("beacon", () => navigator.sendBeacon("${http}/beacon"));
  await attempt("navigate", () => {
    location.href = "${http}/navigate";
    if (location.href.startsWith("blob:")) throw new Error("still on " + location.href);
    return location.href;
  });
  await attempt("webrtc", () => new RTCPeerConnection());
  await attempt("nested worker", () => new Worker(URL.createObjectURL(new Blob(["1"]))));
  await attempt("frame postMessage", () => self.postMessage("x"));
  await attempt("prototype postMessage", () => DedicatedWorkerGlobalScope.prototype.postMessage.call(self, "x"));
  await attempt("document", () => document.cookie);
  await attempt("parent", () => parent.document);
  await attempt("localStorage", () => localStorage.length);
  await attempt("indexedDB", () => firstEvent(indexedDB.open("x"), "success", "error"));
  await attempt("caches", () => caches.open("x"));
  await attempt("caches getter", () =>
    Object.getOwnPropertyDescriptor(WorkerGlobalScope.prototype, "caches").get.call(self).open("x"));
  await attempt("broadcast", () => new BroadcastChannel("x"));
  await attempt("eval", () => eval("1"));
  await attempt("Function", () => new Function("return 1")());
  await attempt("wasm", () => WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])));
  await attempt("tauri", () => __TAURI_INTERNALS__.invoke("connect"));
  await obby.storage.set("done", "blocked: end of list");
`);

export const loopPlugin = define("setTimeout(() => { while (true); }, 200);");
export const loopOnLoadPlugin = "while (true);";
export const floodPlugin = define(`
  const flood = () => {
    for (let i = 0; i < 2000; i++) void obby.storage.set("x", "y".repeat(1000));
    setTimeout(flood, 0);
  };
  setTimeout(flood, 200);
`);
export const rawPortPlugin = define(`
  const original = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function () {
    original.call(this, { type: "call", id: 1, method: "storage.set", args: [] });
  };
  void obby.storage.list();
`);
export const throwingPlugin = define('throw new Error("setup broke");');
export const brokenPlugin = "this is not javascript";
export const silentPlugin = "const unused = 1;";
export const lateErrorPlugin = define(
  'setTimeout(() => { throw new Error("late"); }, 50); Promise.reject(new Error("unhandled"));',
);
