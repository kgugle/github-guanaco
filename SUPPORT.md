# Support

Guanaco is a locally installed extension for github.com in Chromium-based desktop browsers, with Chrome as the installation reference. It requires Chromium 127 or later. The automated suite uses isolated Chromium profiles and fictional PR fixtures; it does not establish compatibility with every browser release or GitHub layout.

## Common problems

| Problem | What to check |
| --- | --- |
| Load unpacked says the manifest is missing | Extract the download first and select its `extension` folder. |
| Developer mode or Load unpacked is unavailable | Your browser may be managed by an organization. Ask its administrator about extension policy; do not bypass it. |
| The popup asks you to open a PR | Select the intended github.com PR tab in the same browser profile, open Files changed, and refresh after installation. Check that site access allows github.com. |
| A source update has no effect | Reload the extension in Manage extensions, then refresh the PR. Pulling Git alone does not replace a running content script. |
| A guide disappeared after an update | Guides are temporary. Paste the saved payload again. Pause the repository before future reloads if automatic viewing must stay off during setup. |
| A guide reports a different revision | Check the current PR head and regenerate the guide against that commit. Do not change only the SHA without checking the files and lines. |
| A file or line is unavailable | Check the exact path, diff side, and line, and remove GitHub file filters. Renamed/deleted files or unsupported markup can prevent verification. Guanaco will not substitute another anchor. |
| Some matching files were not marked Viewed | Check Pause here, guide holds, manual exceptions, and the discovered-file count. Use Continue unloaded files or Retry unconfirmed as appropriate. GitHub may not expose every file. |
| Too many files were marked Viewed | Pause here, then use Undo from this visit. Undo covers changes recorded during the current visit only; GitHub’s native controls remain available. Narrow the rule preview before enabling it again. |

## Report a bug or request a feature

[Open an issue](https://github.com/kgugle/github-guanaco/issues/new/choose) with the extension version, browser version, operating system, steps to reproduce, and expected versus observed behavior. Use a small fictional example. The version appears on the extension’s card in Manage extensions.

Do not attach private repositories, source code, guide payloads, tokens, or browser profile data. If a screenshot is necessary, recreate the issue with invented paths and inspect the entire image before sharing it. There is no need to publish your real PR to report a problem.

For vulnerabilities, use [private vulnerability reporting](https://github.com/kgugle/github-guanaco/security/advisories/new). This is a community-maintained project; response times are not guaranteed.
