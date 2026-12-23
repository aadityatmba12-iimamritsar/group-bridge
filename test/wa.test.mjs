// The reader is the part that must not lose or misplace a message, so it is tested on both phone formats.
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const box = { TextDecoder, DecompressionStream, Response, console }; box.self = box;
vm.runInNewContext(readFileSync(new URL("../src/wa.js", import.meta.url), "utf8"), box);
const { WA } = box, plain = v => JSON.parse(JSON.stringify(v));

const ANDROID = `21/12/26, 7:02 pm - Riya created group "Tees"
21/12/26, 7:04 pm - Riya: black or white?
two lines
21/12/26, 7:16 pm - Meher: <Media omitted>
22/12/26, 12:05 am - Kabir: call me on +91 98765 43210`;
const IPHONE = `[21/12/26, 7:04:11 PM] Riya: black or white?\n\u200e[21/12/26, 7:16:40 PM] Meher: \u200eimage omitted`;

test("reads an Android export", () => {
  const r = plain(WA.parse(ANDROID));
  assert.equal(r.group, "Tees");
  assert.deepEqual(r.messages.map(m => [m.t, m.s, m.k]), [["2026-12-21T19:02", "", "system"], ["2026-12-21T19:04", "Riya", "text"], ["2026-12-21T19:16", "Meher", "media"], ["2026-12-22T00:05", "Kabir", "text"]]);
  assert.equal(r.messages[1].x, "black or white?\ntwo lines");
});
test("reads an iPhone export", () => assert.deepEqual(plain(WA.parse(IPHONE)).messages.map(m => [m.t, m.s, m.k]), [["2026-12-21T19:04", "Riya", "text"], ["2026-12-21T19:16", "Meher", "image"]]));
test("hides phone numbers", () => assert.equal(WA.mask(WA.parse(ANDROID).messages)[3].x, "call me on number ending 210"));
test("adds only new messages when a chat is added again", () => {
  const all = WA.parse(ANDROID).messages, r = WA.merge(all.slice(0, 2), all);
  assert.equal(r.added, 2); assert.equal(r.messages.length, 4);
});
test("finds the chat inside a zip", async () => {
  const name = Buffer.from("WhatsApp Chat with Tees.txt"), raw = Buffer.from(ANDROID), data = deflateRawSync(raw);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
  const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + data.length, 16);
  const file = new File([local, name, data, dir, name, end], "WhatsApp Chat with Tees.zip", { type: "application/zip" });
  const r = await WA.readFile(file);
  assert.equal(r.group, "Tees"); assert.equal(r.messages.length, 4);
});
