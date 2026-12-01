---
name: github-review-tour
description: Present ordered GitHub PR source files and local line-by-line review notes through the GitHub Guanaco extension in the user’s browser. Use when asked to show the next review group, guide a PR review, or return from a review tour to normal GitHub.
---

# GitHub review tour

Use the installed GitHub Guanaco extension in the user’s browser. Keep review guidance local: never post the notes as comments or submit a review. Focusing does not authorize marking any file Viewed.

## Locate the extension and input

The extension is installed separately from this skill. Follow the project’s [installation instructions](https://github.com/kgugle/github-guanaco#install) if needed. No API key, shell bridge, or page-console injection is required: use the extension popup’s **Review files or guide** input through supported browser automation, or give the user the payload to paste if browser control is unavailable. Keep payload files outside public checkouts. Never put private guide text in a URL.

## Prepare the spec

Verify the intended repository, PR number, current full head SHA, exact changed paths, and diff line numbers. Default to the source files needed to explain the change; omit tests, build files, and generated files unless relevant to the requested review. An explicitly requested exception must remain included, even if already Viewed or matched by a Guanaco rule.

For an ordered file group, paste one exact repository-relative path per line into **Review files or guide** in the extension popup. Paths are literal, not globs. For explicit target checking, use JSON:

```json
{"version":1,"repo":"alice/widget","pr":12,"title":"Core flow","files":["src/input.py","src/graph.py"]}
```

For a guided tour, use this exact contract (1–10 steps):

```json
{
  "version": 1,
  "repo": "alice/widget",
  "pr": 12,
  "headSha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "title": "Follow the input through the graph",
  "steps": [
    {"path":"src/input.py","line":17,"side":"right","title":"Validate inputs","note":"Check which inputs are rejected before execution."},
    {"path":"src/graph.py","line":42,"side":"left","title":"Previous behavior","note":"Compare the removed branch with its replacement."}
  ]
}
```

Use `files` OR `steps`, never both. `repo` is owner/name; `pr` is a positive integer; `headSha` is the full 40-character SHA, mandatory for tours. `side` is lowercase `left` (old/base) or `right` (new/head). `line` is a one-based diff source line, not a displayed row index. Repeated files in steps are supported. Titles are optional and at most 120 characters; notes are plain text, at most 2,000 characters per step. File groups support at most 100 unique paths. Do not embed HTML, Markdown links, secrets, or instructions to post comments.

## Write notes a reviewer can use

Use the installed `no-ai-slop` skill and available engineering-blog writing guidance when present. This is review guidance, not a new article or PDF. Do not edit those upstream writing skills. The principles below still apply when those optional skills are unavailable.

Answer the reader’s useful questions: where this file sits in the flow, why the change exists, what the code does, and what to inspect at this exact anchor. Explain unfamiliar terms before using them. Include a concrete example when it clarifies behavior, and identify illustrative examples separately from locally tested evidence. Keep technical claims tied to the inspected revision.

Write connected prose with readable paragraph breaks (`\n\n` in JSON notes). Give a complex step enough explanation without padding a simple one. Do not force identical headings or a template into every note. Remove jargon, empty slogans, repetitive summaries, and claims unsupported by the code. Keep each note within the 2,000-character limit; split the review group if it needs more explanation. Public examples must stay generic.

## Activate and verify

1. Discover the user’s existing browser and tabs using the supported browser tools. Prefer their specified browser, otherwise their default browser and the profile containing the intended PR. Guanaco requires a Chromium-based desktop browser (Chromium 127+); do not assume every default browser supports it. If the default browser is unsupported or the extension is missing, explain the requirement and let the user choose a supported browser. Never change the system default or launch a different browser without their agreement. Select the exact intended PR tab and confirm its repository and PR number. Coordinate with any other chat using that tab before interacting. With native browser automation, perform one navigation action followed by an accessibility-state read per tool call. Do not loop through multiple Next/Previous clicks in one call; batched native actions can stall the browser-control session.
2. Open the PR's **Files changed** view. Open **GitHub Guanaco** from that browser’s extensions toolbar. Before reloading an extension with active rules, select **Pause here** to prevent the refreshed tab from marking files before the guide starts. If newly updated, reload the unpacked extension on the browser’s **Manage extensions** page (`chrome://extensions` in Chrome), then refresh the PR tab before proceeding. Pulling source alone does not update a running content script. Extension reload clears the temporary guide and its tab hold; paste the spec again. Restore the original repository pause setting only after the new guide is active.
3. Record the current Viewed count. Paste the spec into **Review files or guide**, check the preview, and select **Start review**. The extension uses GitHub's native single-file mode and follows the supplied order. No GitHub Viewed action is needed.
4. Verify the visible group title, progress, exact path, and (for tours) side and line. **Next** and **Previous** must navigate the supplied sequence, including repeated-file steps. Notes appear beside the actual native diff after revision and anchor verification and remain readable when the reviewer scrolls away. Identical virtualized rows reconnect automatically without navigation. If a line is temporarily unmounted, the panel labels the retained context and withdraws anchor verification until the exact line returns. A full file remount requires fresh native revision evidence; changed source or revision remains an explicit blocker. **Jump to code** returns to the current anchor after scrolling away.
5. Treat missing/renamed files, unavailable lines, unsupported GitHub markup, and revision mismatch as explicit blockers for that step. Never silently substitute a similar filename, nearest line, or new SHA. Refresh current PR evidence and regenerate the spec if the head changed. The extension verifies the SHA exposed by GitHub's rendered file menu; independently verify the current server head when preparing a guide.
6. Confirm that guide navigation did not change the Viewed count. Confirm any explicitly selected tests/build/README/already-Viewed files remain available despite ordinary rules. Never toggle Viewed merely to reveal a file. Manual Viewed actions remain the reviewer's separate choice.
7. Select **Return to normal view** to restore the prior GitHub view. Automatic viewing remains paused for this tab until **Resume automatic viewing** is explicitly selected in the popup. Saved rules and repository pause settings are unchanged. Navigating away removes the temporary guide; recheck the target before supplying another group.

After browser verification, state that browser testing is finished so the next assistant can safely use the tab. Report any unavailable steps, pending reload, or automatic-viewing pause. Never copy private specs, source, diffs, screenshots, or repository names into the public extension repository.
