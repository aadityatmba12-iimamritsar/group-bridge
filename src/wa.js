/* Reads one WhatsApp group chat into a plain list of messages.
   Takes: the .txt or .zip that WhatsApp's own Export chat makes (iPhone or Android),
   or the .json that the Group Bridge extension saves.
   A message is {t: "2026-12-23T01:41", s: sender, x: text, k: kind, q?: {s, x}, e?: 1}.
   Kinds: text, media, image, video, audio, sticker, gif, document, contact, location, poll, call, deleted, system. */
(function (root) {
  "use strict";

  const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
  const DATE = "(\\d{1,4})[./-](\\d{1,2})[./-](\\d{1,4})";
  const TIME = "(\\d{1,2})[:.](\\d{2})(?:[:.]\\d{2})?(?: ?([AaPp])\\.? ?[Mm]\\.?)?";
  const IPHONE = new RegExp("^\\[" + DATE + ",? " + TIME + "\\] ?(.*)$");
  const ANDROID = new RegExp("^" + DATE + ",? " + TIME + " - (.*)$");
  const NOTICE = /end-to-end encrypted|created (this )?group|created group|added you|\badded\b.+|\bremoved\b.+|\bleft$|joined using|joined from|was added|changed (the|this|their|to)|security code|pinned a message|now an admin|no longer an admin|turned (on|off)|disappearing messages|advanced chat privacy|missed (voice|video|group)|started a (call|voice|video)|reset this group|requested to join/i;

  const pad = n => String(n).padStart(2, "0");
  const clean = s => s.replace(MARKS, "").replace(/[\u00a0\u202f]/g, " ");

  function kindOf(x) {
    const s = x.trim();
    if (/^(this message was deleted|you deleted this message|this message was deleted by admin.*)\.?$/i.test(s)) return "deleted";
    if (/^(image|photo) omitted$/i.test(s) || /<attached: .*(PHOTO|\.jpe?g|\.png|\.heic|\.webp)/i.test(s) && !/STICKER/i.test(s)) return "image";
    if (/^video( note)? omitted$/i.test(s) || /<attached: .*(VIDEO|\.mp4|\.mov)/i.test(s)) return "video";
    if (/^(audio|voice message) omitted$/i.test(s) || /<attached: .*(AUDIO|\.opus|\.m4a)/i.test(s)) return "audio";
    if (/^sticker omitted$/i.test(s) || /<attached: .*STICKER/i.test(s)) return "sticker";
    if (/^GIF omitted$/i.test(s) || /<attached: .*GIF/i.test(s)) return "gif";
    if (/document omitted$/i.test(s) || /^<attached: /i.test(s)) return "document";
    if (/^contact card omitted$/i.test(s) || /\.vcf \(file attached\)$/i.test(s)) return "contact";
    const file = /^(\S.*\.(\w{2,5})) \(file attached\)/i.exec(s);
    if (file) {
      const e = file[2].toLowerCase();
      if (/^(jpe?g|png|heic)$/.test(e)) return "image";
      if (/^(mp4|mov|3gp)$/.test(e)) return "video";
      if (/^(opus|m4a|mp3|aac|ogg)$/.test(e)) return "audio";
      if (e === "webp") return "sticker";
      return "document";
    }
    if (/^<[^<>]{3,60}>$/.test(s)) return "media";
    if (/^(live )?location: https?:/i.test(s) || /^location shared/i.test(s)) return "location";
    if (/^POLL:/i.test(s)) return "poll";
    if (/^missed (voice|video) call|^(voice|video) call[,.]/i.test(s)) return "call";
    return "text";
  }

  /* What is left of an attachment's text: its caption, or the file's name. */
  function caption(x, k) {
    if (/^(text|system|poll|location|call)$/.test(k)) return x;
    if (k === "deleted") return "";
    const named = k === "document" || k === "contact" ? "$1" : "";
    return x.replace(/<attached: (?:\d+-)?([^>]*)>/i, named).replace(/^(\S.*?) \(file attached\)/i, named)
      .replace(/^(image|photo|video note|video|audio|voice message|sticker|gif|contact card) omitted$/i, "")
      .replace(/ ?document omitted$/i, "").replace(/^<[^<>]{3,60}>$/, "").trim();
  }

  /* Day-first or month-first: any number over 12 settles it; if none does, take the
     order in which time runs forwards; if that ties too, day first, as in India. */
  function dayOrder(heads) {
    let d = 0, m = 0;
    for (const h of heads) { if (h.a > 31) return "ymd"; if (h.a > 12) d++; else if (h.b > 12) m++; }
    if (d || m) return d >= m ? "dmy" : "mdy";
    const back = o => { let n = 0, was = ""; for (const h of heads) { const t = stamp(h, o); if (t < was) n++; was = t; } return n; };
    return back("mdy") < back("dmy") ? "mdy" : "dmy";
  }

  function stamp(h, order) {
    let y = h.c, mo = h.b, d = h.a;
    if (order === "mdy") { mo = h.a; d = h.b; }
    if (order === "ymd") { y = h.a; mo = h.b; d = h.c; }
    if (y < 100) y += 2000;
    let hr = h.h % 24;
    if (h.p) hr = (h.h % 12) + (h.p === "p" ? 12 : 0);
    return y + "-" + pad(mo) + "-" + pad(d) + "T" + pad(hr) + ":" + pad(h.m);
  }

  function parseText(raw) {
    const heads = [];
    for (const line of String(raw).split(/\r?\n/)) {
      const flat = line.replace(/[\u00a0\u202f]/g, " ").replace(/^[\u200e\u200f\u202a-\u202e\ufeff]+/, "");
      const hit = IPHONE.exec(flat) || ANDROID.exec(flat);
      if (hit) heads.push({ a: +hit[1], b: +hit[2], c: +hit[3], h: +hit[4], m: +hit[5], p: (hit[6] || "").toLowerCase(), rest: hit[7], more: [] });
      else if (heads.length) heads[heads.length - 1].more.push(line);
    }
    if (!heads.length) return { group: "", messages: [] };
    const order = dayOrder(heads);
    let group = "";
    const messages = heads.map(h => {
      const body = [h.rest].concat(h.more).join("\n");
      const cut = /^([^\n]{1,80}?): ?([\s\S]*)$/.exec(body);
      const named = cut && !NOTICE.test(clean(cut[1]));
      let s = named ? clean(cut[1]).trim().replace(/^~ ?/, "") : "";
      const marked = named && /^\u200e/.test(cut[2]);
      let x = clean(named ? cut[2] : body).trim();
      let k = named ? kindOf(x) : "system";
      if (marked && k === "text" && NOTICE.test(x)) { k = "system"; s = ""; }
      const made = /created (?:this )?group [“"”']([^“"”']+)[“"”']/i.exec(x);
      if (made && k === "system") group = made[1];
      const msg = { t: stamp(h, order), s, x, k };
      if (/\s*<this message was edited>$/i.test(x)) { msg.x = x.replace(/\s*<this message was edited>$/i, ""); msg.e = 1; }
      msg.x = caption(msg.x, k);
      return msg;
    });
    return { group, messages };
  }

  function parseJson(raw) {
    const d = JSON.parse(raw);
    if (!d || d.schema !== "group-bridge/1" || !Array.isArray(d.messages)) throw new Error("not-bridge");
    const messages = d.messages.filter(m => m && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(m.t)).map(m => {
      const o = { t: String(m.t).slice(0, 16), s: String(m.s || ""), x: String(m.x || ""), k: String(m.k || "text") };
      if (m.q && m.q.x) o.q = { s: String(m.q.s || ""), x: String(m.q.x).slice(0, 300) };
      return o;
    });
    return { group: String(d.group || ""), messages };
  }

  function parse(raw) {
    const s = String(raw).replace(/^\ufeff/, "");
    if (/^\s*\{/.test(s)) { try { return parseJson(s); } catch (e) { if (e.message !== "not-bridge" && !/JSON/.test(e.name + e.message)) throw e; } }
    return parseText(s);
  }

  /* WhatsApp Web writes "[1:41 am, 23/12/2026] Name: " on each message. */
  const WEB = new RegExp("^\\[" + TIME + ", ?" + DATE + "\\] ?([\\s\\S]*?):? ?$");
  function readWeb(list) {
    const heads = list.map(raw => {
      const h = WEB.exec(clean(String(raw || "")).trim() + " ");
      return h && { h: +h[1], m: +h[2], p: (h[3] || "").toLowerCase(), a: +h[4], b: +h[5], c: +h[6], s: h[7].trim().replace(/^~ ?/, "") };
    });
    const order = dayOrder(heads.filter(Boolean));
    return heads.map(h => h && { t: stamp(h, order), s: h.s });
  }

  const nameFrom = f => {
    const m = /WhatsApp Chat (?:with|-) (.+?)(?: ?\(\d+\))?\.(?:zip|txt)$/i.exec(f || "");
    return m ? m[1].trim() : "";
  };

  /* Opens only the chat text inside a .zip, so photos and videos are never read. */
  async function unzipChat(blob) {
    const tail = new DataView(await blob.slice(Math.max(0, blob.size - 65557)).arrayBuffer());
    let at = tail.byteLength - 22;
    while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
    if (at < 0) throw new Error("bad-zip");
    const size = tail.getUint32(at + 12, true), start = tail.getUint32(at + 16, true);
    const dir = new DataView(await blob.slice(start, start + size).arrayBuffer());
    let best = null;
    for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) {
      const n = dir.getUint16(p + 28, true), e = dir.getUint16(p + 30, true), c = dir.getUint16(p + 32, true);
      const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, n));
      if (/\.txt$/i.test(name) && !/__MACOSX/.test(name) && (!best || /(^|\/)_chat\.txt$|WhatsApp Chat/i.test(name)))
        best = { name, how: dir.getUint16(p + 10, true), packed: dir.getUint32(p + 20, true), off: dir.getUint32(p + 42, true) };
      p += 46 + n + e + c;
    }
    if (!best) throw new Error("no-chat");
    const h = new DataView(await blob.slice(best.off, best.off + 30).arrayBuffer());
    const from = best.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const data = blob.slice(from, from + best.packed);
    const text = best.how === 0 ? await data.text() : await new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    return { name: best.name, text };
  }

  async function readFile(file) {
    const zip = /\.zip$/i.test(file.name) || /zip/.test(file.type || "");
    const got = zip ? await unzipChat(file) : { name: file.name, text: await file.text() };
    const r = parse(got.text);
    r.group = nameFrom(file.name) || nameFrom(got.name) || r.group;
    return r;
  }

  /* Phone, card, Aadhaar and account numbers keep only their last three digits. */
  const hide = s => s
    .replace(/\+\d{1,3}[ -]?(?:\(?\d{2,5}\)?[ -]?){1,3}\d{2,5}\b/g, n => n.replace(/\D/g, "").length >= 9 ? "number ending " + n.replace(/\D/g, "").slice(-3) : n)
    .replace(/\b0?[6-9]\d{4}[ -]?\d{5}\b/g, n => "number ending " + n.slice(-3))
    .replace(/\b(?:\d{4}[ -]){2,4}\d{1,4}\b|\b\d{12,19}\b/g, n => "number ending " + n.replace(/\D/g, "").slice(-3));
  const mask = list => list.map(m => {
    const o = Object.assign({}, m, { s: hide(m.s), x: hide(m.x) });
    if (m.q) o.q = { s: hide(m.q.s), x: hide(m.q.x) };
    return o;
  });

  /* Adds what is new. A message counts as the same when its minute and its words match,
     ignoring bold marks and spaces, because the phone export and WhatsApp Web write names
     and formatting differently. Copies are counted, so two people saying "ok" both stay. */
  const same = m => m.t.slice(0, 16) + "\u0001" + (m.k === "text" ? hide(m.x).replace(/[*_~`\s\ufe0f\u200d]/g, "").slice(0, 160) : m.k === "system" ? "system" : "media");
  function merge(old, add) {
    const have = new Map(), seen = new Map();
    for (const m of old) have.set(same(m), (have.get(same(m)) || 0) + 1);
    const fresh = add.filter(m => { const k = same(m), n = (seen.get(k) || 0) + 1; seen.set(k, n); return n > (have.get(k) || 0); });
    const all = old.concat(fresh).map((m, i) => [m, i]);
    all.sort((a, b) => a[0].t < b[0].t ? -1 : a[0].t > b[0].t ? 1 : a[1] - b[1]);
    return { messages: all.map(p => p[0]), added: fresh.length };
  }

  root.WA = { parse, readFile, readWeb, mask, hide, merge, nameFrom, unzipChat };
  if (typeof module !== "undefined" && module.exports) module.exports = root.WA;
})(typeof self !== "undefined" ? self : globalThis);
