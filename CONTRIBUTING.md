# Development

The extension is plain JavaScript with no runtime packages or build step. Use Node.js 22 or later.

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
```

Tests load the actual unpacked extension in isolated Chromium profiles against invented PR fixtures. They cover matching, message validation, storage scoping, navigation races, native diff loading, guide anchors, and separation of focus from Viewed changes. Live browser checks are separate and must not alter unrelated review progress.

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

## Documentation images

Run `npm run screenshots` after installing the test browser. It captures the packaged popup and guide against a local, fictional PR fixture. All web requests are intercepted or blocked; source cells contain placeholder bars. The images in `docs/images/` are illustrations, not live PR captures. Keep that label when publishing them.

## Changes and reporting

Open a pull request with the behavior changed and relevant test results. Security changes should include an adversarial regression test. Do not add runtime dependencies, remote assets, or broader permissions without explaining why they are necessary. Report vulnerabilities privately through [GitHub security advisories](https://github.com/kgugle/github-guanaco/security/advisories/new), not public issues. See [SUPPORT.md](SUPPORT.md) for ordinary bug reports.
