<p align="center"><img src="assets/guanaco.svg" width="112" height="112" alt="Guanaco mascot"></p>

# GitHub Guanaco

A little review buddy for large GitHub pull requests. Guanaco brings an ordered set of files into view, puts an agent’s notes beside the code, and lets you work through the changes without losing your place.

**[Agent skill and guide spec →](skills/github-review-tour/SKILL.md)**

## Review a PR in a useful order

A large PR often needs an explanation that follows the code’s flow: start with the input contract, move to the implementation, then inspect the caller. An agent can load the bundled skill, verify the current PR head and line numbers, and write a small JSON guide. Paste it into Guanaco’s popup to open those files in order, with a note beside each selected line.

The guide uses GitHub’s actual diffs. Previous and Next move between steps, the highlighted line shows where to look, and Return to normal view brings back your previous view. Notes stay local; they are never posted as review comments. If a file or line is unavailable, or its rendered revision differs from the guide’s head SHA, Guanaco shows the problem instead of attaching a note somewhere else.

You can also paste a plain list of exact paths for a focused file review. Explicit selections include tests, build files, and already-viewed files when you ask for them. Focusing a file does not mark it Viewed.

For routine files, optional wildcard rules such as `test_*.py` can mark matches Viewed automatically. Rules can apply everywhere or to one repository, with immediate previews and per-repo switches. Guanaco visits unloaded matching files through GitHub’s file tree, reports failed loads, and lets you undo its changes. It ships with no default rules. Automatic viewing pauses during a guided review and stays paused for that tab until you explicitly resume it.

## Install locally

```sh
gh repo clone kgugle/github-guanaco
```

1. In Brave, open `brave://extensions` and enable Developer mode. Chrome also supports unpacked installation.
2. Choose Load unpacked and select the checkout’s `extension` directory.
3. Refresh your GitHub PR tab and open Guanaco from the toolbar.

There is no build step. Keep the checkout in place. To update, run `git pull --ff-only`, reload the extension, and refresh the PR. Pause the repository first if automatic viewing must remain off during setup; extension reload clears temporary guides.

For agents, install the `skills/github-review-tour` folder in your agent’s skills directory, or point the agent directly at its `SKILL.md`. It includes the payload contract, tab selection, revision checks, reload procedure, and verification steps. It works with any repository on github.com.

## Permissions and limits

Guanaco uses local storage and access to github.com. It has no runtime dependencies, analytics, API tokens, remote scripts, or extension-initiated network requests. Input validation, tab/PR binding, bounded work, and checks before native Viewed clicks protect the review workflow. See [SECURITY.md](SECURITY.md) for the threat model and remaining limits.

Guides support up to 10 line-specific steps or 100 exact paths. GitHub controls diff loading and rendering; missing or filtered files remain visible as unavailable steps. Guanaco is an independent extension and is not affiliated with GitHub.

[Full usage guide](USAGE.md) · [Development and tests](CONTRIBUTING.md) · [Agent skill](skills/github-review-tour/SKILL.md)
