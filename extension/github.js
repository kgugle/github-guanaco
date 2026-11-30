globalThis.GuanacoGitHub = (() => {
  const controlSelector = [
    'button[data-telemetry-action="pull_requests.diff.toggle_viewed"][aria-pressed]',
    'input.js-reviewed-checkbox[type="checkbox"]',
    'input.js-file-viewed-checkbox[type="checkbox"]',
  ].join(",");
  const untrusted =
    ".markdown-body,.comment-body,.js-comment-body,.blob-code,pre,code";
  function validPath(path) {
    return (
      typeof path === "string" &&
      path.length > 0 &&
      path.length <= 4096 &&
      !path.startsWith("/") &&
      !/[\u0000-\u001f\u007f]/.test(path) &&
      path.split("/").every((part) => part && part !== "." && part !== "..")
    );
  }
  function pathFor(control) {
    if (!(control instanceof HTMLElement) || control.closest(untrusted))
      return null;
    if (control instanceof HTMLInputElement) {
      if (control.type !== "checkbox") return null;
      const file = control.closest(
        '.js-file[data-tagsearch-path][id^="diff-"]',
      );
      const header = control.closest(".file-header[data-path]");
      if (!file || !header || header.closest(".js-file") !== file) return null;
      const path = file.getAttribute("data-tagsearch-path");
      if (header.getAttribute("data-path") !== path) return null;
      const form = control.closest("form");
      if (form) {
        let action;
        try {
          action = new URL(form.action, location.href);
        } catch {
          return null;
        }
        const ctx = GuanacoCore.context(location.href);
        if (
          action.origin !== location.origin ||
          !ctx ||
          !action.pathname
            .toLowerCase()
            .startsWith(`/${ctx.repo}/pull/${ctx.number}/`)
        )
          return null;
      }
      return validPath(path) ? path : null;
    }
    if (
      !(control instanceof HTMLButtonElement) ||
      control.type !== "button" ||
      control.hasAttribute("form") ||
      control.closest("a,form")
    )
      return null;
    if (!["true", "false"].includes(control.getAttribute("aria-pressed")))
      return null;
    const region = control.closest('[role="region"][id^="diff-"]');
    const header = control.closest('[data-diff-header-wrapper="true"]');
    if (
      !region ||
      !header ||
      header.parentElement !== region ||
      !region.closest("#diff-comparison-viewer-container")
    )
      return null;
    const heading = document.getElementById(
      region.getAttribute("aria-labelledby"),
    );
    if (!heading || !header.contains(heading)) return null;
    const label = heading
      .querySelector("code")
      ?.textContent.replace(/^\u200e|\u200e$/g, "");
    const path =
      header
        .querySelector(
          '[data-telemetry-action="shared.diff.toggle_expanded_lines"][data-file-path]',
        )
        ?.getAttribute("data-file-path") || label;
    if (label && label !== path) return null;
    return validPath(path) ? path : null;
  }
  function viewed(control) {
    return control instanceof HTMLInputElement
      ? control.checked
      : control.getAttribute("aria-pressed") === "true";
  }
  function busy(control) {
    return (
      control.disabled ||
      control.getAttribute("aria-disabled") === "true" ||
      control.getAttribute("data-loading") === "true"
    );
  }
  // The file tree remains mounted when GitHub virtualizes diff panels. Only
  // native, unambiguous same-document anchors may materialize another file.
  function targets() {
    const result = new Map(),
      paths = new Map(),
      hashes = new Map(),
      candidates = [];
    const viewers = document.querySelectorAll(
      "#diff-comparison-viewer-container",
    );
    const trees = document.querySelectorAll("#pr-file-tree");
    if (
      viewers.length !== 1 ||
      trees.length !== 1 ||
      !viewers[0].contains(trees[0]) ||
      trees[0].closest(untrusted)
    )
      return result;
    const leaves = trees[0].querySelectorAll(
      '[role="treeitem"][id]:not([aria-expanded])',
    );
    // Do not accept a partial inventory that could hide a duplicate mapping
    // beyond the scan limit. Large or unexpected trees stay manual.
    if (leaves.length > 3000) return result;
    for (const leaf of leaves) {
      const path = leaf.id;
      if (!validPath(path) || leaf.closest(untrusted)) continue;
      paths.set(path, (paths.get(path) || 0) + 1);
      const links = [...leaf.querySelectorAll("a")].filter(
        (link) => link.closest('[role="treeitem"]') === leaf,
      );
      if (links.length !== 1) continue;
      const link = links[0],
        raw = link.getAttribute("href");
      if (!/^#diff-[a-f0-9]{64}$/.test(raw || "")) continue;
      hashes.set(raw, (hashes.get(raw) || 0) + 1);
      if (
        link.hasAttribute("download") ||
        link.hasAttribute("ping") ||
        (link.hasAttribute("target") &&
          link.getAttribute("target") !== "_self") ||
        link.closest("form") ||
        link.closest(untrusted)
      )
        continue;
      let url;
      try {
        url = new URL(link.href);
      } catch {
        continue;
      }
      if (
        url.origin !== location.origin ||
        url.username ||
        url.password ||
        url.pathname !== location.pathname ||
        url.search !== location.search
      )
        continue;
      candidates.push({ path, link, hash: raw });
    }
    // Count all occurrences before accepting anything. A rejected duplicate
    // path must not leave its second hash available for a different alias.
    for (const candidate of candidates)
      if (paths.get(candidate.path) === 1 && hashes.get(candidate.hash) === 1)
        result.set(candidate.path, candidate);
    return result;
  }
  function position() {
    const available = targets();
    const selected = [...available.values()].find(
      (target) =>
        target.link
          .closest('[role="treeitem"]')
          ?.getAttribute("aria-selected") === "true",
    );
    const visible = [...scan().entries.values()]
      .map((entry) => ({
        path: entry.path,
        region: entry.control.closest('[role="region"][id^="diff-"]'),
      }))
      .find(({ region }) => {
        if (!region) return false;
        const rect = region.getBoundingClientRect();
        return rect.top < innerHeight && rect.bottom > 100;
      });
    // Selection can move on right-click without changing the reader's position.
    const anchor =
      available.get(visible?.path)?.path ||
      [...available.values()].find((target) => target.hash === location.hash)
        ?.path ||
      selected?.path;
    const scrolls = [];
    for (
      let element = visible?.region.parentElement;
      element;
      element = element.parentElement
    ) {
      if (
        element.scrollHeight > element.clientHeight &&
        /auto|scroll/.test(getComputedStyle(element).overflowY)
      )
        scrolls.push({
          element,
          top: element.scrollTop,
          left: element.scrollLeft,
        });
    }
    return {
      anchor,
      url: location.href,
      state: structuredClone(history.state),
      x: scrollX,
      y: scrollY,
      scrolls,
    };
  }
  function scan() {
    const entries = new Map(),
      ambiguous = new Set();
    for (const control of Array.from(
      document.querySelectorAll(controlSelector),
    ).slice(0, 6000)) {
      const path = pathFor(control);
      if (!path) continue;
      if (entries.has(path)) {
        entries.delete(path);
        ambiguous.add(path);
      } else if (!ambiguous.has(path) && entries.size < 3000)
        entries.set(path, { path, control, viewed: viewed(control) });
    }
    const paths = new Set(entries.keys());
    for (const leaf of Array.from(
      document.querySelectorAll(
        '#pr-file-tree [role="treeitem"][id]:not([aria-expanded])',
      ),
    ).slice(0, 3000)) {
      if (
        validPath(leaf.id) &&
        !leaf.closest(untrusted) &&
        leaf.querySelector('a[href^="#diff-"]') &&
        paths.size < 3000
      )
        paths.add(leaf.id);
    }
    for (const file of Array.from(
      document.querySelectorAll('.js-file[data-tagsearch-path][id^="diff-"]'),
    ).slice(0, 3000)) {
      const path = file.getAttribute("data-tagsearch-path");
      if (validPath(path) && !file.closest(untrusted) && paths.size < 3000)
        paths.add(path);
    }
    let total = null;
    for (const element of document.querySelectorAll(".sr-only,progress-bar")) {
      if (element.closest(untrusted)) continue;
      const match = element.textContent
        .trim()
        .match(/^\d+\s+of\s+([\d,]+)\s+files viewed$/i);
      if (match) total = Number(match[1].replaceAll(",", ""));
    }
    return { entries, paths, total };
  }
  return { controlSelector, pathFor, viewed, busy, scan, targets, position };
})();
