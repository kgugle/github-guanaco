# Development

The extension is plain JavaScript with no runtime packages or build step. Use Node.js 22 or later.

```sh
npm ci
npx playwright install chromium
npm test
```

Tests load the actual unpacked extension in isolated Chromium profiles against invented PR fixtures. They cover matching, message validation, storage scoping, navigation races, native diff loading, guide anchors, and separation of focus from Viewed changes. Live Brave checks are separate and must not alter unrelated review progress.

Runtime files are in `extension/`:

- `core.js` parses bounded wildcard rules.
- `github.js` identifies native file-tree targets and Viewed controls.
- `focus-core.js` validates exact-path lists and revision-pinned guide specs.
- `content.js` coordinates automatic viewing, Undo, and the guide lifecycle.
- `focus.js` displays local notes and guide navigation.
- `popup.*` holds the isolated rule and guide editor.
- `background.js` and `security.js` validate messages and own storage.
- `launcher.js` opens the popup from GitHub.

Use generic paths, repository names, and source in tests and documentation. Keep real private review guides outside the checkout. The mascot is an editable SVG in `assets/guanaco.svg`; the extension uses PNG sizes rendered from that source with `npm run icons`.
