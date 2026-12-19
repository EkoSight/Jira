# Vendored: WA-JS

`wa-js.js` is [WA-JS](https://github.com/wppconnect-team/wa-js) by the WPPConnect Team, unchanged.

- Package: `@wppconnect/wa-js` **4.8.6** from npm (`npm pack @wppconnect/wa-js@4.8.6`), file `dist/wppconnect-wa.js`
- sha256: `7083613c1b5da452b13952ab9a3ca2479a737e447f3348d5e801326f890c42db`
- Licence: Apache-2.0, in `LICENSE`. The licences of the code bundled inside it are in `THIRD-PARTY.txt` (the package's `dist/wppconnect-wa.js.LICENSE.txt`).

It is pinned here and never fetched at run time. It runs in WhatsApp Web's own page only when an administrator switched on
"Read all chats" (the background worker registers it then), and TaskFlow uses only its read side, through `../wa-adapter.js`.
`../wa-config.js` runs just before it and switches off its Google Analytics, its device name and its live-location checks.

## Updating it

1. `npm pack @wppconnect/wa-js@<version>` in an empty folder, then `tar xzf wppconnect-wa-js-<version>.tgz`.
2. Copy `package/dist/wppconnect-wa.js` to `wa-js.js`, `package/dist/wppconnect-wa.js.LICENSE.txt` to `THIRD-PARTY.txt`, and `package/LICENSE` to `LICENSE`.
3. Put the new version and `sha256sum wa-js.js` above.
4. Check that every name in the `NEEDS` table at the top of `../wa-adapter.js` still exists in the new build
   (`package/dist/chat/functions/*.d.ts`, `package/dist/contact/functions/*.d.ts`, `package/dist/chat/events/eventTypes.d.ts`),
   check `package/dist/config/Config.d.ts` for new options that phone home, and run the extension's tests.
5. Try it on one company number before handing out the new extension.
