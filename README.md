# Photo Market

Browser-based visual vocabulary matching games using **234 real-world stock photographs** paired directly with spoken audio and phonetic spellings (no foreign script required to start).

## Play Live
- **All Languages Hub:** https://0xroshii.github.io/photo-market/
- **Mandarin Snap (262 photos + dedicated 59-word HSK 1 shift, Pinyin + recorded `zh-CN` voices with slow replay):** https://0xroshii.github.io/photo-market/mandarin/
- **Thai Snap (Romanized Thai + `th-TH` voice):** https://0xroshii.github.io/photo-market/thai/
- **Greek Snap (Romanized Greek + `el-GR` voice):** https://0xroshii.github.io/photo-market/greek/
- **Spanish Snap (Everyday Spanish + `es-MX` voice):** https://0xroshii.github.io/photo-market/spanish/
- **French Snap (Everyday French + `fr-FR` voice):** https://0xroshii.github.io/photo-market/french/
- **Russian Snap (Romanized Russian + `ru-RU` voice):** https://0xroshii.github.io/photo-market/russian/
- **Japanese Snap (Romaji + `ja-JP` voice):** https://0xroshii.github.io/photo-market/japanese/
- **German Snap (Everyday German + `de-DE` voice):** https://0xroshii.github.io/photo-market/german/
- **Arabic Snap (Romanized Arabic + `ar-SA` voice):** https://0xroshii.github.io/photo-market/arabic/
- **Hawaiian Snap (ʻŌlelo Hawaiʻi + pronunciation guide):** https://0xroshii.github.io/photo-market/hawaiian/
- **Vietnamese Snap (Everyday Vietnamese + `vi-VN` voice):** https://0xroshii.github.io/photo-market/vietnamese/
- **Portuguese Snap (Brazilian Portuguese + `pt-BR` voice):** https://0xroshii.github.io/photo-market/portuguese/
- **English Snap (Everyday English + `en-US` voice):** https://0xroshii.github.io/photo-market/english/

## Features
- **234 real photographs** across 10 categories (Animals, Food & Drinks, Transport & Street, People & Family, Places & Nature, Everyday Objects, Clothing & Daily, Technology & AI, Finance & Trading, Romance) — plus **28 additional photos** (262 total across 11 categories, including Actions & Everyday Verbs and a dedicated **59-word HSK 1** shift) in Mandarin Snap.
- **Direct concept wiring:** Match photos directly to spoken words and romanized spellings—English + memory hooks appear only if you miss a card.
- **Native speech audio:** Uses built-in browser `speechSynthesis` (`zh-CN`, `th-TH`, `el-GR`, `es-MX`, `fr-FR`, `ru-RU`, `ja-JP`, `de-DE`, `ar-SA`, `haw`, `vi-VN`, `pt-BR`, `en-US`), with optional native script / pronunciation guide toggle in Settings.
- **Mobile & offline friendly:** Each language file embeds its 234 WebP photos and game logic. Keep the `ui/` folder alongside the language folders for the illustrated interface. A language file copied alone retains the original built-in styles. On iPhone/iPad, open in Safari and tap **Share → Add to Home Screen**.

## Interface
Open `index.html` from an extracted copy or serve the repository as static files. No build step is required. The language grid uses `ui/hub.css`. All thirteen games share `ui/base.css`, `ui/game.css` and `ui/game.js`. The mobile shift picker uses the existing game buttons for its labels, saved scores and selections. Keep the shell list in `sw.js` in sync with new offline assets.

Audio code lives in `scripts/audio.js`. After changing it, run `node scripts/sync-audio.cjs` to refresh the embedded copies. Use `node scripts/sync-audio.cjs --check` to verify them.

## Licenses
- Game code: [MIT License](LICENSE)
- Photography attributions & open licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- Locally hosted typefaces under the SIL Open Font License: [DM Sans](ui/fonts/dm-sans-LICENSE.txt), [Fraunces](ui/fonts/fraunces-LICENSE.txt) and [Noto Sans](ui/fonts/noto-sans-LICENSE.txt)
