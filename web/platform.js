/* Lets the Group bridge page run on an ordinary website.
   On claude.ai the page asks its host for storage, the viewer's id and Claude. Here the same three
   come from this file: chats go into this browser's IndexedDB, and Claude is reached either
   with the visitor's own API key or by copy and paste through their own Claude chat. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const fail = (code, message) => Object.assign(new Error(message || code), { code });

  /* ---- storage: one table of documents, found by path or by the list they sit in ---- */
  const parentOf = p => p.slice(0, p.lastIndexOf("/"));
  const opened = new Promise((done, no) => {
    const r = indexedDB.open("group-bridge", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("docs", { keyPath: "path" }).createIndex("parent", "parent");
    r.onsuccess = () => done(r.result);
    r.onerror = () => no(r.error);
  });
  opened.catch(() => {});

  async function run(mode, work) {
    const idb = await opened;
    return new Promise((done, no) => {
      const tx = idb.transaction("docs", mode), req = work(tx.objectStore("docs"));
      const stop = () => { const e = tx.error || req.error; no(fail(e?.name === "QuotaExceededError" ? "quota_exceeded" : "failed", e?.message)); };
      tx.oncomplete = () => done(req.result);
      tx.onerror = tx.onabort = stop;
    });
  }

  const watchers = new Map();
  const wire = "BroadcastChannel" in self ? new BroadcastChannel("group-bridge") : null;
  const shot = row => ({ id: row.path.slice(row.path.lastIndexOf("/") + 1), exists: true, data: () => row.data });
  const list = async parent => ({ docs: (await run("readonly", s => s.index("parent").getAll(parent))).map(shot), metadata: { fromCache: false } });
  const tellAll = parent => { for (const w of watchers.get(parent) || []) list(parent).then(w.next, w.error); };
  if (wire) wire.onmessage = e => tellAll(e.data);
  const changed = parent => { tellAll(parent); wire?.postMessage(parent); };

  let asked = false;
  const doc = path => ({
    async get() { const row = await run("readonly", s => s.get(path)); return row ? shot(row) : { id: path, exists: false, data: () => undefined }; },
    async set(data) {
      if (!asked) { asked = true; navigator.storage?.persist?.().catch(() => {}); }
      await run("readwrite", s => s.put({ path, parent: parentOf(path), data: JSON.parse(JSON.stringify(data)) }));
      changed(parentOf(path));
    },
    async delete() { await run("readwrite", s => s.delete(path)); changed(parentOf(path)); },
  });
  const db = {
    doc,
    collection: path => ({
      doc: id => doc(path + "/" + id),
      get: () => list(path),
      onSnapshot(next, error = () => {}) {
        const w = { next, error };
        watchers.set(path, (watchers.get(path) || new Set()).add(w));
        list(path).then(next, error);
        return () => watchers.get(path).delete(w);
      },
    }),
  };

  /* ---- the visitor's own key, if they add one ---- */
  const KEY = "bridge-claude", MODELS = ["claude-sonnet-5-6", "claude-haiku-5-5", "claude-opus-5-6"];
  const read = box => { try { return JSON.parse(box().getItem(KEY)); } catch { return null; } };
  const local = () => localStorage, session = () => sessionStorage;
  let mine = read(session) || read(local);
  const forget = () => { for (const box of [local, session]) try { box().removeItem(KEY); } catch {} };

  function paintKey() { $("claude").className = mine ? "main" : ""; $("claude").setAttribute("aria-label", mine ? "Claude key, added" : "Claude key, not added"); }
  $("claude").onclick = () => {
    $("key").value = ""; $("key").placeholder = mine ? "Key ending " + mine.key.slice(-4) : "sk-ant-";
    $("model").value = mine?.model || MODELS[0]; $("stay").checked = !!read(local);
    $("keyoff").hidden = !mine; $("keysays").textContent = "";
    $("keys").showModal();
  };
  $("keyform").onsubmit = e => {
    e.preventDefault();
    const key = $("key").value.trim() || mine?.key || "";
    if (!/^sk-ant-[\w-]{10,}$/.test(key)) { $("keysays").textContent = "That doesn't look like a Claude API key. It starts with sk-ant-."; return; }
    mine = { key, model: MODELS.includes($("model").value) ? $("model").value : MODELS[0] };
    forget();
    try { ($("stay").checked ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(mine)); } catch {}
    $("key").value = ""; paintKey(); $("keys").close();
  };
  $("keyoff").onclick = () => { mine = null; forget(); paintKey(); $("keys").close(); };
  $("keyno").onclick = () => $("keys").close();
  paintKey();

  /* ---- asking Claude with that key ---- */
  const CODES = { 401: "bad_key", 403: "bad_key", 404: "bad_model", 413: "prompt_too_large", 429: "rate_limited", 529: "overloaded" };
  async function request(body, signal, onText) {
    let res;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal, referrerPolicy: "no-referrer",
        headers: { "content-type": "application/json", "x-api-key": mine.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({ ...body, stream: true }),
      });
    } catch (e) { throw fail(signal?.aborted ? "cancelled" : "offline", e.message); }
    if (!res.ok) {
      const said = (await res.json().catch(() => null))?.error?.message || "";
      throw fail(/credit balance/i.test(said) ? "no_credit" : /too long|too large/i.test(said) ? "prompt_too_large" : CODES[res.status] || "failed", said);
    }
    const blocks = [], reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "", stop = "", ended = false;
    const take = e => {
      if (e.type === "content_block_start") blocks[e.index] = { ...e.content_block, ...(e.content_block.type === "tool_use" ? { input: "" } : {}) };
      else if (e.type === "content_block_delta") {
        const b = blocks[e.index], d = e.delta;
        if (d.type === "text_delta") { b.text += d.text; onText?.(blocks.filter(x => x?.type === "text").map(x => x.text).join("")); }
        else if (d.type === "input_json_delta") b.input += d.partial_json;
        else if (d.type === "thinking_delta") b.thinking += d.thinking;
        else if (d.type === "signature_delta") b.signature = (b.signature || "") + d.signature;
      }
      else if (e.type === "message_delta") stop = e.delta.stop_reason || stop;
      else if (e.type === "message_stop") ended = true;
      else if (e.type === "error") throw fail(e.error?.type === "overloaded_error" ? "overloaded" : "failed", e.error?.message);
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        rest += value;
        const lines = rest.split("\n"); rest = lines.pop();
        for (const l of lines) if (l.startsWith("data:")) take(JSON.parse(l.slice(5)));
      }
    } catch (e) { reader.cancel().catch(() => {}); throw e.code && typeof e.code === "string" ? e : fail(signal?.aborted ? "cancelled" : "offline", e.message); }
    if (!ended) throw fail("offline", "The answer stopped early.");
    for (const b of blocks) if (b.type === "tool_use") b.input = b.input ? JSON.parse(b.input) : {};
    if (stop === "refusal") throw fail("refused");
    return { blocks, stop };
  }

  async function withKey(input, { signal, onText, tools } = {}) {
    const messages = typeof input === "string" ? [{ role: "user", content: input }] : [...input];
    const body = { model: mine.model, max_tokens: 16000 };
    if (tools) body.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    let before = "";
    for (let turn = 0; ; turn++) {
      const { blocks, stop } = await request({ ...body, messages, ...(tools && turn > 7 ? { tool_choice: { type: "none" } } : {}) }, signal, t => onText?.({ text: before + t }));
      const text = blocks.filter(b => b.type === "text").map(b => b.text).join("");
      if (stop !== "tool_use") {
        if (!text.trim()) throw fail("empty_completion");
        return { text: before + text, truncated: stop === "max_tokens" };
      }
      if (text) before += text + "\n\n";
      messages.push({ role: "assistant", content: blocks });
      messages.push({ role: "user", content: await Promise.all(blocks.filter(b => b.type === "tool_use").map(async b => {
        try { return { type: "tool_result", tool_use_id: b.id, content: String(await tools.find(t => t.name === b.name).execute(b.input)) }; }
        catch (e) { return { type: "tool_result", tool_use_id: b.id, is_error: true, content: String(e.message || e) }; }
      })) });
    }
  }

  /* ---- asking Claude by copy and paste ---- */
  const flat = input => typeof input === "string" ? input : input.map((m, i) => m.role === "assistant" ? "Your earlier answer:\n" + m.content : (i ? "Question:\n" : "") + m.content).join("\n\n");
  const parsed = text => { const a = text.indexOf("{"), b = text.lastIndexOf("}"); try { const v = JSON.parse(text.slice(a, b + 1)); return v && typeof v === "object" ? v : null; } catch { return null; } };
  function byHand(input, { signal } = {}, json) {
    const text = flat(input), part = /\nThis is part (\d+) of (\d+), in time order\./.exec(text);
    $("handhead").textContent = part ? "Ask Claude, part " + part[1] + " of " + part[2] : /^These are notes on \d+ parts/.test(text) ? "Ask Claude to join the parts" : "Ask Claude";
    $("handcopy").textContent = "Copy the request"; $("handsays").textContent = ""; $("handback").value = "";
    $("handtext").hidden = true; $("handtext").value = "";
    $("hand").showModal();
    return new Promise((done, no) => {
      const end = (f, v) => { signal?.removeEventListener("abort", stop); $("hand").onclose = null; if ($("hand").open) $("hand").close(); $("handback").value = $("handtext").value = ""; f(v); };
      const stop = () => end(no, fail("cancelled"));
      signal?.addEventListener("abort", stop);
      $("hand").onclose = $("handno").onclick = stop;
      $("handcopy").onclick = async () => {
        try { await navigator.clipboard.writeText(text); $("handcopy").textContent = "Copied"; }
        catch { $("handtext").hidden = false; $("handtext").value = text; $("handtext").select(); $("handsays").textContent = "Copying was blocked. Copy the text in the box instead."; }
      };
      $("handform").onsubmit = e => {
        e.preventDefault();
        const back = $("handback").value.trim(), value = json ? parsed(back) : back;
        if (!back) $("handsays").textContent = "Paste Claude's reply first.";
        else if (!value) $("handsays").textContent = "Part of the reply is missing. Copy Claude's whole answer, from the first { to the last }.";
        else end(done, value);
      };
    });
  }

  const sample = async (input, opts) => mine ? withKey(input, opts) : { text: await byHand(input, opts, false), truncated: false };
  sample.json = async (input, opts) => {
    if (!mine) return byHand(input, opts, true);
    const v = parsed((await withKey(input, opts)).text);
    if (!v) throw fail("invalid_json");
    return v;
  };
  sample.limits = async () => ({ tools: !!mine });

  window.claude = {
    async use(name) {
      if (name === "sample") return sample;
      if (name === "user") return { id: async () => "me" };
      if (name === "db") return opened.then(() => db, () => null);
      return null;
    },
    why: {
      bad_key: "Anthropic didn't accept your API key. Check it under “Claude key” at the top.",
      bad_model: "Your API key can't use that model. Pick another one under “Claude key” at the top.",
      no_credit: "Your Anthropic account has no credit left. Add some, or remove the key to use your own Claude chat instead.",
      rate_limited: "Your API key has reached its limit for now. Wait a minute, then try again.",
      overloaded: "Claude is busy right now. Try again in a minute.",
      failed: "Claude couldn't answer that. Try again.",
    },
  };

  /* ---- offline, and files shared from the phone's share menu ---- */
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  if (new URLSearchParams(location.search).has("shared")) addEventListener("load", async () => {
    history.replaceState(null, "", location.pathname);
    const box = await caches.open("group-bridge-shared"), hit = await box.match("file");
    if (!hit) return;
    await box.delete("file");
    const file = new File([await hit.blob()], decodeURIComponent(hit.headers.get("x-name") || "chat.txt"), { type: hit.headers.get("content-type") || "" });
    await list("data/users/me").catch(() => {});
    setTimeout(() => { const d = new DataTransfer(); d.items.add(file); $("file").files = d.files; $("file").dispatchEvent(new Event("change")); }, 300);
  });
})();
