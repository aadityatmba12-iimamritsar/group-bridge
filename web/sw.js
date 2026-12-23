/* Keeps the page working offline and receives a chat shared from the phone's share menu.
   It holds only the page's own files, never a chat, apart from one shared file until the page opens it. */
const CACHE = "bridge-__VERSION__", FILES = __FILES__;
const at = f => new URL(f, registration.scope).href;

addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(at(f), { cache: "reload" })))).then(() => skipWaiting())));
addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith("bridge-") && n !== CACHE).map(n => caches.delete(n)))).then(() => clients.claim())));

addEventListener("fetch", e => {
  const { request: r } = e, url = new URL(r.url);
  if (r.method === "POST" && url.href === at("share")) return e.respondWith(shared(r));
  if (r.method !== "GET" || url.origin !== location.origin || !url.href.startsWith(registration.scope)) return;
  /* The page comes from the network when there is one, so an update shows at once. */
  if (r.mode === "navigate") return e.respondWith(fetch(r).catch(() => caches.match(at("./"))));
  e.respondWith(caches.match(r).then(hit => hit || fetch(r)));
});

async function shared(r) {
  const file = (await r.formData()).getAll("chat").find(f => /\.(zip|txt)$/i.test(f.name) || /zip|text\/plain/.test(f.type));
  if (file) await (await caches.open("group-bridge-shared")).put("file", new Response(file, { headers: { "x-name": encodeURIComponent(file.name), "content-type": file.type || "application/octet-stream" } }));
  return Response.redirect(at("./?shared"), 303);
}
