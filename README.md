# Group bridge

Reads one WhatsApp group chat from its export file. Claude then lists what was decided, who owes what and what is still open, each with the message it came from.

**Open it:** https://aadityatmba12-iimamritsar.github.io/group-bridge/

## Where chats go

- Saved chats stay in the visitor's own browser (IndexedDB). There is no server, account or tracking.
- Messages leave the browser only when the visitor asks Claude something:
  - **Without a key**, the page prepares a request to copy into their own Claude chat, and reads the reply they paste back.
  - **With their own Claude API key**, the page asks Anthropic directly. The key stays in that browser.
- Phone, card and Aadhaar numbers are hidden before a chat is saved, unless the visitor turns that off.

Never commit a chat export or an API key to this repo.

## Change it

Every push to `main` runs the tests, builds the site and puts it live.

```
node --test       # tests for the chat reader
node build.mjs    # makes the site in dist/
```

| Path | What it is |
|---|---|
| `src/index.html`, `src/wa.js` | The page and the chat reader, exactly as on claude.ai |
| `web/platform.js` | Storage and Claude for an ordinary website |
| `web/dialogs.html`, `web/platform.css` | The two extra dialogs and their styles |
| `web/sw.js`, `web/manifest.webmanifest` | Offline use, install, and files shared from a phone |
| `build.mjs` | Joins them, and lists every wording change from the claude.ai page |
| `site.json` | The site's address |

When the claude.ai page changes, copy its two files into `src/` and push. The build stops with a message if a line it needs has changed.

**Moving to your own domain:** set it under Settings > Pages, then put the new address in `site.json`.

Fonts are Inter and Inter Tight, under the SIL Open Font License (`web/fonts/OFL.txt`). Not connected with WhatsApp or Meta.
