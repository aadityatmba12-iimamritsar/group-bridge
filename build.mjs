// Turns the claude.ai page in src/ into an ordinary website in dist/. Needs only Node.
import { readFileSync as read, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const SITE = JSON.parse(read("site.json", "utf8")).url.replace(/\/?$/, "/");
const TITLE = "Group bridge", ABOUT = "Turn one WhatsApp group chat into decisions, to-dos and open questions, each with the message it came from. Chats stay in your browser.";
let html = read("src/index.html", "utf8");

// Every change to the page is listed here. The build stops if the page no longer has the text.
const swap = (from, to) => {
  const n = html.split(from).length - 1;
  if (n !== 1) throw new Error(`Expected this once in src/index.html, found it ${n} times:\n${from}`);
  html = html.replace(from, () => to);
};
const between = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error("Missing: " + a); return html.slice(i, j + b.length); };

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.anthropic.com; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'";
swap('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">\n<meta name="referrer" content="no-referrer">`);
swap("<title>WhatsApp group bridge</title>", `<title>${TITLE}</title>`);
swap(between('<meta name="claude:search"', '">'), [
  `<meta name="description" content="${ABOUT}">`, `<link rel="canonical" href="${SITE}">`,
  `<meta property="og:title" content="${TITLE}">`, `<meta property="og:description" content="${ABOUT}">`, `<meta property="og:url" content="${SITE}">`, `<meta property="og:image" content="${SITE}share.png">`, '<meta property="og:type" content="website">', '<meta name="twitter:card" content="summary_large_image">',
  '<meta name="theme-color" content="#ff4f14">', '<link rel="icon" href="icon.svg" type="image/svg+xml">', '<link rel="apple-touch-icon" href="icon-192.png">', '<link rel="manifest" href="manifest.webmanifest">',
].join("\n"));
swap(between('<link rel="stylesheet" href="https://fonts.googleapis.com', '">'), "");
swap("</style>\n</head>", '</style>\n<link rel="stylesheet" href="platform.css">\n</head>');
swap('<button id="add" type="button" hidden>Add chat</button>', '<button id="claude" type="button">Claude key</button>\n  <button id="add" type="button" hidden>Add chat</button>');

swap("<li>Open the group in WhatsApp Web</li><li>Click the Group bridge extension</li><li>Pick how far back to read</li><li>Save the file and drop it on this page</li>",
  "<li>Export the chat on your phone first</li><li>Send the file to yourself by email or Drive</li><li>Download it on the laptop</li><li>Drop it anywhere on this page</li>");
swap("Takes the .zip or .txt that WhatsApp exports, or the .json from the Chrome extension.", "Takes the .zip or .txt that WhatsApp exports.");
swap("Paste the exported text, or the text the extension copied", "Paste the exported text");
swap("Choose the .zip or .txt from WhatsApp, or the .json from the extension.", "Choose the .zip or .txt from WhatsApp.");
swap("Only you see the chats you add, even if you share this page. Claude reads the messages when you ask it something. Phone numbers are hidden unless you turn that off. Tell the group before you add its chat.",
  "Chats you save stay in this browser. This site has no server and no account, so nobody here can see them. Messages leave only when you ask Claude something. Phone numbers are hidden unless you turn that off. Tell the group before you add its chat.");
swap("which stops anyone in it from exporting.</p>", "which stops anyone in it from exporting. Group bridge is not connected with WhatsApp or Meta.</p>");
swap('"You can also ask in your Claude chat, for example: “What\'s new in " + open.name + " on my group bridge?”"', '"This chat is saved in this browser only. Clearing your browsing data deletes it."');
swap("const WHY = { ", "const WHY = { ...");
swap("...rate_limited: \"Claude is busy, or you have reached your usage limit. Try again later.\",", "...window.claude?.why,");

const code = between('<script src="wa.js"></script>\n<script>\n', "</script>\n</body>");
const app = code.slice(code.indexOf("<script>\n") + 9, -"</script>\n</body>".length);
swap(code, read("web/dialogs.html", "utf8") + ["wa", "platform", "app"].map(n => `<script src="${n}.js"></script>`).join("\n") + "\n</body>");

rmSync("dist", { recursive: true, force: true }); mkdirSync("dist");
cpSync("web", "dist", { recursive: true, filter: f => !/dialogs\.html$/.test(f) });
cpSync("src/wa.js", "dist/wa.js");
writeFileSync("dist/app.js", app); writeFileSync("dist/index.html", html); writeFileSync("dist/.nojekyll", "");
writeFileSync("dist/404.html", `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found</title><style>body{font:18px/1.5 system-ui;margin:15vh auto;max-width:30em;padding:0 20px}</style><h1>Page not found</h1><p><a href="${SITE}">Open Group bridge</a></p></html>\n`);

// The offline copy gets a new name whenever any file changes, so visitors never keep an old one.
const files = ["./", "wa.js", "platform.js", "app.js", "platform.css", "manifest.webmanifest", "icon.svg", "icon-192.png", ...readdirSync("dist/fonts").filter(f => /latin-wght/.test(f)).map(f => "fonts/" + f)];
const hash = createHash("sha256"); for (const f of files) hash.update(read("dist/" + (f === "./" ? "index.html" : f))); hash.update(read("web/sw.js"));
writeFileSync("dist/sw.js", read("web/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(files)));
console.log("Built dist/ for " + SITE);
