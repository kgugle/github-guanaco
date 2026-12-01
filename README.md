<p align="center"><img src="assets/guanaco.svg" width="112" height="112" alt="Guanaco mascot"></p>

# GitHub Guanaco

Review a large pull request in an order that makes sense. Guanaco opens the files you choose, keeps local notes beside the diff, and walks you through the changes one step at a time.

A browser extension for github.com. Install it locally in Chrome or a compatible Chromium-based desktop browser. No account setup, API key, or build step.

[Install](#install) · [Use with an agent](#use-with-an-agent) · [Usage](USAGE.md) · [Security](SECURITY.md) · [Support](SUPPORT.md)

## Follow the change

Start at the input, move through the implementation, then inspect the caller. An agent can prepare that sequence with a short explanation at each line. **Next** and **Previous** move through GitHub’s actual diffs; **Return to normal view** restores your previous view.

Notes stay readable as you scroll. Each line note is tied to an exact file, diff side, line number, and commit. If Guanaco cannot verify the anchor, it tells you why. Notes are local and are never posted as GitHub comments. Opening or navigating a guide does not mark files Viewed.

![Guanaco review guide showing an ordered step, a local explanation, and navigation beside placeholder diff rows.](docs/images/review-guide.png)

*Illustrative demo using the real extension UI. All repository names and paths are fictional; diff rows are placeholders with no source code.*

## Skip routine clicks

Optional file rules mark matching files **Viewed**. Enter a wildcard such as `test_*.py`, check the matching paths, and save it for one repository or all repositories. Saving enables the rule immediately; typing a draft only previews it. There are no default rules.

Guanaco can visit unloaded matches through GitHub’s file tree, report failed loads, and undo files it marked during the current visit. Entering a guide pauses automatic viewing. Files you explicitly select remain available, including tests and already-viewed files.

<img src="docs/images/file-rules.png" width="384" alt="Guanaco rule editor previewing two fictional test filenames before saving a repository-scoped rule.">

*Illustrative demo. These sample rules and files are not installed by default.*

## Install

Use your usual browser if it supports Chromium extensions (Chromium 127 or later). Chrome is supported. Firefox, Safari, mobile browsers, and GitHub Enterprise hostnames are not currently supported.

1. Download this repository using **Code → Download ZIP** and extract it, or clone it:

   ```sh
   git clone https://github.com/kgugle/github-guanaco.git
   ```

2. In Chrome, enter `chrome://extensions` in the address bar. In another supported browser, open **Manage extensions**.
3. Enable **Developer mode**, choose **Load unpacked**, and select the **`extension`** folder inside the checkout, not the repository root.
4. Pin **GitHub Guanaco** from the extensions menu, refresh your GitHub PR tab, and open **Files changed**.
5. Click Guanaco’s toolbar icon. Open **Review guide**, paste one exact file path per line, and choose **Start review**. Or choose **Add file rule** to preview a wildcard.

Keep the extracted or cloned folder in place. This is an unpacked extension; it does not update itself and is not distributed through the Chrome Web Store. These steps follow Chrome’s [unpacked installation workflow](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked).

### Update or remove

For a Git checkout, run `git pull --ff-only` from its folder. For a ZIP install, replace the files in the installed folder with a newly extracted copy. Then click **Reload** on Guanaco’s card in **Manage extensions** and refresh the PR tab.

Before reloading, use **Pause here** if you have active rules and want to prevent Viewed changes during setup. Save your guide payload: reloading clears temporary guides. Paste it again after the refresh, then restore your repository’s pause setting once the guide is active. Returning to normal view keeps automatic viewing on hold until you explicitly resume it.

To uninstall, choose **Remove** on the extension card. Local settings are removed; Viewed changes already saved by GitHub remain.

## Use with an agent

The bundled [review-tour skill](skills/github-review-tour/SKILL.md) teaches an agent to prepare a guide and open it in your existing PR tab. Copy `skills/github-review-tour` into your agent’s skills directory, or ask it to read the file directly. For Codex, the usual location is `~/.codex/skills/github-review-tour/`.

Ask:

> Use the github-review-tour skill to guide me through this PR. Verify the current commit, choose the files that explain the change, and add notes at the lines I should inspect. Use my existing browser tab and preserve Viewed status.

The agent checks the current PR head and writes a small JSON payload with ordered filenames, lines, diff sides, and plain-text notes. It pastes that payload into **Review files or guide**, then verifies the visible step. If browser control is unavailable, you can paste the same payload yourself. The skill includes the complete format, browser selection, reload recovery, and checks for missing or stale anchors. Guanaco does not run an AI model or send code to one; the agent you choose has its own access and data policies.

## Privacy, limits, and help

The extension requests local storage and access to `github.com` only. It has no runtime dependencies, telemetry, remote scripts, or extension-initiated network requests. GitHub sends its normal requests when Viewed controls change. Rules stay in your browser profile; guides are temporary. See [SECURITY.md](SECURITY.md) for the controls, tests, and remaining risks.

Tours support up to 10 line-specific steps; file-only groups support up to 100 paths. GitHub controls which diffs are available. Filtered, missing, or unverified files are reported instead of silently skipped. Guanaco is independent of GitHub and is not affiliated with or endorsed by GitHub.

For troubleshooting and bug reports, see [Support](SUPPORT.md). To contribute or reproduce the demo screenshots, see [Development](CONTRIBUTING.md).

Licensed under [MIT](LICENSE).
