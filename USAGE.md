# GitHub Guanaco

Less clicking when reviewing a pull request. Add a file pattern like `test_*.py`, preview the matching files, and let the extension mark them **Viewed** automatically.

A local extension for Chrome and compatible Chromium-based desktop browsers. No preset rules, runtime dependencies, API tokens, analytics, or build step.

## Install

```sh
git clone https://github.com/kgugle/github-guanaco.git
```

1. Use your preferred supported browser. In Chrome, open `chrome://extensions` and enable **Developer mode**. In another Chromium-based browser, use its **Manage extensions** page.
2. Choose **Load unpacked**, then select the checkout's **`extension`** directory.
3. Refresh any open GitHub tabs.
4. Open a pull request, then click **Guanaco** at the bottom right or use its browser toolbar icon.

The rule editor opens in the browser's extension popup. Its colors and controls follow GitHub's light and dark UI. Requires Chromium 127 or later. Keep the cloned folder in place while installed.

To update, run `git pull --ff-only`, reload the extension on the extensions page, then refresh GitHub.

## Simple file patterns

Use familiar VS Code-style wildcards:

| Pattern | Matches |
| --- | --- |
| `test_*.py` | Python test filenames in any folder |
| `*.md` | Markdown filenames anywhere |
| `tests/**` | All files under the root `tests` folder |
| `**/generated/**` | Any folder named `generated` and its contents |
| `*.{json,yml}` | JSON or YAML filenames anywhere |
| `file?.txt` | A single character in that position |

A pattern without `/` matches filenames at any depth. A pattern containing `/` is relative to the repository root; `**` spans any number of folders, including none. A leading `/` anchors a filename to the root, and a trailing `/` includes the folder's descendants. Matching is case-sensitive on every operating system. Character groups such as `[a-z]` and `[!0-9]` are supported. Use separate rules for separate patterns; brace alternatives may not be nested. This is a small, documented glob implementation, not every feature of VS Code's search engine.

Preview updates 200 ms after typing and shows two matching paths plus a remaining count. **Save rule** enables the saved pattern immediately. Draft edits do not run. Examples are never installed as default rules.

## Repository scope

The popup detects the current PR and shows the rules effective for its repository.

- **All repositories** shares a rule everywhere. Its checkbox turns it on or off only for the current repository.
- **This repository only** keeps a rule local.
- Editing or deleting a shared rule changes it everywhere.
- **Pause here** pauses this repository without erasing review progress.

## Viewed state and undo

Enabled rules act on GitHub's existing Viewed controls in the `/changes` and legacy `/files` views. Already-viewed files are skipped. The extension never approves, comments on, or submits a review.

Manually unmarking a file adds a persistent, path-based exception for that PR. **Clear exceptions** lets enabled rules match it again. **Undo … from this visit** unmarks only files the extension marked during the current visit and adds them as exceptions. Undo history resets on reload/navigation; rules and exceptions persist.

On a fresh visit after new commits, rules apply again to matching files whose Viewed state GitHub has reset, unless those paths are exceptions. An unexpected rollback during a visit is reported as unconfirmed and is not retried in a loop.

## Large PRs

GitHub virtualizes large PRs: file headers outside the visible area may not exist in the page at all. Guanaco reads the file tree, visits matching files in sequence, waits for their native Viewed controls, and returns to your original file and scroll position. You do not need to open every matching file manually. Already-viewed files are left alone; nonmatching files are not visited except to restore your position.

Scrolling, touching, clicking, or typing in the page stops the loading pass and leaves you in control. Use **Continue unloaded files** in the popup to resume, or **Stop loading** to interrupt a pass. Loaded-file rules still apply unless you choose **Pause here**. Undo uses the same file-loading mechanism; interrupted Undo can be resumed by pressing Undo again.

Each pass is limited to 100 visits or 90 seconds, with a four-second wait per unloaded file. Failed loads are reported as unconfirmed and are retried only with **Retry unconfirmed**. Discovery is bounded to 3,000 paths per visit. Hidden or filtered-out file-tree entries cannot be processed until GitHub exposes them. The popup reports discovered files and GitHub's total when available.

Status follows GitHub's settled control state, not an independent server receipt. The adapter may need updates as GitHub's markup changes. Rule matching uses structural attributes; reading the total relies on English progress text.

## Focused review and guided tours

Open **Review guide** in the popup and paste one exact path per line. **Start review** switches to GitHub’s native single-file mode, following your order. **Previous**, **Next**, and the step picker navigate the selected files; **Return to normal view** restores the previous mode. This avoids trying to force every large-PR diff into the DOM at once.

Explicit selections take precedence over all normal rules, including tests, build files, and already-viewed files. Entering, navigating, and leaving a guide never click Viewed. Automatic viewing is held for this tab until you explicitly choose **Resume automatic viewing** after returning to normal. Your saved rules remain unchanged.

For line notes, paste a revision-pinned JSON spec:

```json
{
  "version": 1,
  "repo": "alice/widget",
  "pr": 12,
  "headSha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "title": "Follow the request",
  "steps": [
    {"path":"src/input.py","line":17,"side":"right","title":"Validate inputs","note":"Check which inputs are rejected before execution."},
    {"path":"src/graph.py","line":42,"side":"left","note":"Compare the removed branch with its replacement."}
  ]
}
```

Replace the example SHA with the actual current full commit SHA. Tours support 1–10 steps, exact paths, one-based lines, and lowercase `left`/`right`. Repeated files are allowed. Notes are plain text and local, never GitHub comments. The right-hand guide shows progress and keeps the note readable as you scroll. Identical virtualized rows reconnect automatically; temporary unmounts are labeled until the exact anchor returns. A different source line or revision remains a visible blocker. **Jump to code** returns to the anchor.

For an explicit-target file list, use `{"version":1,"repo":"alice/widget","pr":12,"files":["src/input.py","src/graph.py"]}`. Use `files` or `steps`, not both. File lists support up to 100 unique paths; duplicate paths keep their first position. Titles have a 120-character limit, notes 2,000 characters, and the whole spec 65,536 characters. Whitespace in exact paths is significant.

Unavailable or renamed files, hidden lines, unsupported native markup, and revision mismatches produce a visible warning. They are never replaced by similar paths or nearby lines. Head verification uses GitHub’s rendered **View file** revision, so independently check the current server head when preparing a guide. Deleted files whose menu cannot prove the head revision may be unavailable for anchored tours. GitHub owns expansion, filtering, and diff rendering; the extension does not create its own renderer.

Guide payloads live in trusted extension session storage, scoped to one tab and PR. Reloading/updating the extension or restarting the browser clears the guide and its automatic-viewing hold. Before an update, **Pause here** if you need to avoid automatic Viewed changes during refresh; reload the extension, refresh the PR, paste your guide again, then restore the prior repository pause preference while the guide is active. No new permissions are needed.

The agent workflow and complete contract are in [skills/github-review-tour/SKILL.md](skills/github-review-tour/SKILL.md). Install that directory under your agent’s local skills directory. Public examples are invented; keep private review specs outside this repository.

## Privacy and security

The rule editor is an extension-origin popup, isolated from GitHub page scripts. Only the launcher, local guide display, and file-control automation live in the page. Access is limited to `https://github.com/*`; GitHub Enterprise hostnames and other websites are not supported. The `storage` permission stores settings locally. The GitHub host permission also lets the popup identify its current repository.

No telemetry, remote scripts, network fetches, API tokens, or external message entry points are included. GitHub's own UI sends Viewed changes. Uninstalling removes local settings but does not undo GitHub review progress.

See [SECURITY.md](SECURITY.md) for the threat model, validation boundaries, resource limits, audit evidence, and residual risks. Old raw-regex rules from 0.1 are not executed or silently reinterpreted; recreate them using file patterns.

## Support

See [SUPPORT.md](SUPPORT.md) for troubleshooting and safe bug reports. Use [private vulnerability reporting](https://github.com/kgugle/github-guanaco/security/advisories/new) for security issues.

## Development

Node.js 22 or later:

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
```

The runtime is plain JavaScript. Playwright is development-only. Tests load the actual unpacked extension in isolated headless profiles against invented GitHub fixtures. Unit and adversarial tests exercise the pattern matcher, sender validation, storage scoping, queue limits, malformed payloads, and navigation races.

- `core.js`: bounded wildcard matching and rule settings
- `github.js`: scoped file-header and Viewed-control adapter
- `content.js`: discovery, automatic marking, manual exceptions, undo, and focus lifecycle
- `focus-core.js`, `focus.js`: bounded guide validation and local review panel
- `popup.html`, `popup.css`, `popup.js`: native extension popup
- `launcher.js`: small GitHub-page launcher
- `background.js`, `security.js`: validated messages and local storage

All runtime files live under `extension/`. The browser tests do not modify real PRs; live installation checks are performed separately. Focus verification must not change review state.
