# Security model and hardening

GitHub Guanaco changes the signed-in user's **Viewed** state through GitHub's existing file-review controls. It does not approve reviews, merge pull requests, read browser cookies, or collect access tokens.

This document describes the application's controls and their limits. It is not a certification, penetration-test attestation, or guarantee that the extension or its browser has no vulnerabilities or CVEs.

## Report a vulnerability

Use [GitHub’s private vulnerability reporting](https://github.com/kgugle/github-guanaco/security/advisories/new). Include the affected version, a minimal fictional reproduction, expected behavior, and the observed impact. Do not post vulnerabilities, private code, tokens, or guide payloads in public issues. Fixes target the latest version on `main`; older unpacked installs need a manual update. This is a community-maintained project without a guaranteed response time.

## Trust boundaries

The rule editor runs in the extension's own `chrome-extension://` popup, not in GitHub's page DOM. Page scripts cannot inspect the editor's input, read its rules, dispatch events on its controls, or call its privileged message handlers. There are no web-accessible resources or externally connectable message endpoints. The small on-page launcher contains no rule editor and requires a trusted user click to open the popup.

The popup’s Content Security Policy denies resource loading by default, allows only packaged scripts, stylesheets, and images, and blocks network connections, object embedding, frames, form submission, and base-URL changes. Dynamic filenames, patterns, and error messages are inserted as text rather than interpreted as HTML. No user pattern is passed to `eval`, a function constructor, or the JavaScript regular-expression engine.

The background service worker owns persistent data. It calls `storage.local.setAccessLevel` with `TRUSTED_CONTEXTS`, preventing content scripts from directly reading or modifying saved preferences. Content scripts obtain only the current repository's applicable rules and current PR's exceptions through a validated message API. A shared rule's disabled-repository list is projected to the current repository, so the response does not reveal names of other repositories using that rule.

## Message validation

Every supported message has a bounded schema. The worker validates the extension identity, sender URL and origin, top-level frame, target tab, and current GitHub PR context. Popup identity requires the exact packaged `popup.html` URL path; lookalike origins and filenames do not qualify. Popup settings operations are distinct from content-script operations: content scripts may add current-PR exceptions, but cannot create, change, delete, enable, or disable rules or clear exceptions.

The worker re-reads the target tab before accessing state and again after asynchronous storage reads before returning sensitive state or dispatching a persistent write. Repository and PR claims must match the browser's current tab context. Reads and writes are serialized to prevent stale snapshots from overwriting another tab's changes. Monotonic revision numbers let clients reject older snapshots.

Inputs are checked before they enter the asynchronous work queue. Pending requests, pattern sizes, rule counts, repository overrides, exception counts, path lengths, and storage size are bounded. Unknown command fields, non-boolean flags, malformed IDs, invalid paths, oversized payloads, and foreign-repository rule operations are rejected. Invalid stored data is normalized before use; rules from the earlier raw-regex format are never silently activated as globs.

The background exposes no arbitrary URL fetch, script execution, tab navigation, or generic storage-write operation. It does not accept page `postMessage` requests.

## File matching and review controls

Patterns are parsed as a small glob language. Matching uses bounded dynamic programming, rather than backtracking regular expressions. Brace expansion is limited, input and path lengths are capped, and caches are bounded. This removes the raw-regex denial-of-service path where a crafted filename can cause catastrophic backtracking in a saved expression.

Automatic viewing is limited to recognized file headers and Viewed controls in the current PR. Work is rechecked as GitHub replaces controls or navigates between pull requests. Already-viewed files are skipped; manual unchecks become exceptions. Undo applies only to files recorded as changed by this extension during the current visit, and adds exceptions to keep automatic marking from immediately reversing the user's choice.

GitHub controls may update optimistically. A settled on-page state is useful evidence but is not an independent server receipt. Visible rollbacks are reported, and unsuccessful actions do not retry indefinitely. Files GitHub has not loaded are not silently reported as processed. A bounded traversal can load matching files through native file-tree anchors. Targets must be unique, same-document hexadecimal diff anchors in the viewer's file tree, with no download, ping, or foreign target attributes. Each mounted header must independently resolve to the requested path before a write. Traversal stops on trusted human input, navigation, or rule changes. Restoration is skipped after user takeover; it never navigates browser history backward. Mount waits and per-pass visit/time limits apply to both automatic marking and Undo. Neither traversal nor Undo bypasses GitHub authentication or obtains API credentials.

## Local review guides

Guide input stays in the extension-origin popup. The shared validator accepts only bounded exact paths or a strict versioned JSON schema. There is no URL import, HTML rendering, executable expression, or public page-message entry point. Notes render with `textContent` in a closed shadow root; the page DOM remains an untrusted display surface, not a confidentiality boundary against a compromised browser or page.

A guide is bound to the initiating tab and exact repository/PR. Only that tab’s validated content controller can start, advance, or end its session. The popup cannot bypass the synchronous write barrier by creating a session directly. The worker revalidates current tab context after asynchronous storage reads and before writes. Navigation to a different PR discards the previous session.

Before focus starts, a synchronous latch blocks the final native Viewed click and stops automatic traversal and Undo. Already dispatched GitHub actions are allowed to settle; focus does not try to reverse them. While focused and after exit, automatic writes remain held until explicit resume. Settings refresh cannot clear this hold. Native user-selected Viewed controls remain available and retain manual-uncheck exception behavior.

Guides navigate through GitHub’s native single-file mode and validated exact-path file-tree targets. No native diff node is cloned or reparented. Line notes require a full head SHA, matched against the native file options menu’s same-repository, exact-path View file URL before attaching to an exact-side line-number cell. A missing anchor or unverifiable/mismatched revision displays a failure instead of a substituted line. Verification tracks the exact path, side, line, and source text. Cosmetic controls and syntax highlighting do not invalidate it. Identical virtualized rows reconnect without scrolling; a temporary missing row retains explicitly labeled context, not a verified anchor. A replaced file region or revision control requires fresh menu evidence, and a surviving stale menu cannot verify the replacement. Changed source, revision, or path/line/side mapping withdraws verification. This verifies the rendered revision, not an independent fresh server-head receipt.

Temporary display changes and highlights are removed on exit or navigation. The original view URL is constrained to the same PR. No comments, reviews, merges, or API calls are generated by guide controls. Session storage limits, input limits, trusted controls, and existing host/CSP restrictions still apply. Chrome’s [session-storage lifecycle](https://developer.chrome.com/docs/extensions/reference/api/storage) clears guides and holds on extension reload, update, or browser restart; pause the repository before reloading if automation must remain disabled during setup.

## Data, network access, and permissions

- Runtime permission: `storage`.
- Host access and content scripts: `https://github.com/*` only. The host permission also lets the popup validate the selected tab's URL without requesting access to all browser tabs.
- Persistent local data: file-pattern rules, repository overrides, PR path exceptions, and a revision counter.
- Session-only data: a bounded list of subscribed tab IDs and tab/PR-bound review specs, indices, return positions, and automatic-viewing holds. Session storage is restricted to trusted extension contexts. Reloading the extension or restarting the browser clears it.
- No analytics, telemetry, remote scripts, runtime libraries, API keys, or extension-initiated external requests.

GitHub itself sends the normal requests associated with its Viewed controls. Stored preferences remain in the browser profile, are not synchronized by this extension, and are removed when the extension is uninstalled. Uninstalling does not reverse Viewed changes already saved by GitHub.

The unpacked installation trusts the local checkout. Anyone who can change the installed extension directory or control the browser profile can change the software the browser runs. Keep the browser updated and review updates before reloading an unpacked extension.

## Review evidence

The hardening review reproduced a concrete flaw in the initial in-page editor using an isolated test browser: ordinary page JavaScript could access the open shadow root, fill a pattern, and trigger a save without a user interaction. Moving the editor to the extension-origin popup removes that page-to-editor path. Save actions also require a trusted originating click or key event; a synthetic form submission cannot save a rule. Checking `event.isTrusted` is defense in depth; the extension-origin separation is the primary boundary.

The automated security suite covers sender spoofing, subframes and inactive documents, stale tab contexts, malformed payloads, unknown fields, invalid path values, storage privacy projections, legacy-rule handling, state corruption, write quotas, queue flooding, and navigation during asynchronous storage reads. The popup policy is tested against attempted external image, stylesheet, font, frame, and script loads, inline scripts, and fetches while packaged controls remain usable. Browser integration tests load the actual unpacked extension in isolated profiles with invented PR fixtures; they do not modify real PRs. Live-install and live-PR results should be reported separately from those fixture tests.

On December 1, 2026, `npm audit --json` reported zero known dependency vulnerabilities, including development dependencies. The runtime has no third-party package dependencies. Playwright and its transitive packages are development-only, version-pinned, and integrity-locked in `package-lock.json`. Registry advisory scans cover known published issues in those packages; they do not prove application correctness or rule out unknown browser vulnerabilities.

Dependency updates are proposed through Dependabot; they are not automatically merged. CI installs with lifecycle scripts disabled, runs the test suite, and checks dependency advisories. GitHub secret scanning, push protection, vulnerability alerts, and private vulnerability reporting are enabled for the public repository.

## Residual risks

A malicious or compromised GitHub page already has authority to operate its own review UI. Structural checks reduce accidental or spoofed control selection, but do not turn hostile page DOM into a trusted execution environment. This extension cannot protect against a compromised browser, another malicious privileged extension, local malware, or a malicious replacement of its installed files.

An intentionally broad pattern can mark more files viewed than the user intended. Preview, repository scope, disabling rules, and Undo support correction, but Viewed is a convenience signal rather than proof that a human reviewed a file. File matching remains subject to GitHub's loading, filtering, and markup behavior.

## References

- [Chrome extension security guidance](https://developer.chrome.com/docs/extensions/develop/security-privacy/stay-secure)
- [Content-script isolation](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Extension message passing](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)
- [Storage access levels](https://developer.chrome.com/docs/extensions/reference/api/storage)
