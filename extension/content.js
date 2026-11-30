(() => {
  if (globalThis.__guanacoStarted) return;
  globalThis.__guanacoStarted = true;
  const Core = GuanacoCore;
  const GitHub = GuanacoGitHub;
  let settings = Core.emptySettings();
  let ctx = null,
    route = null,
    generation = 0,
    ready = false;
  let pendingExceptions = new Set();
  let known = new Map(),
    exceptions = new Set(),
    changed = new Set(),
    failed = new Set(),
    attempted = new Set();
  let current = { entries: new Map(), total: null };
  let revision = -1,
    matcherSignature = null,
    matchEpoch = 0,
    evaluating = false,
    matchResults = new Map(),
    matchError = null;
  let loading = false,
    loadPaused = false,
    loadEpoch = 0,
    visited = new Set();
  let regexes = [],
    running = false,
    undoing = false,
    scanTimer;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ui = new GuanacoLauncher(async () => {
    try {
      await chrome.runtime.sendMessage({
        channel: "guanaco:open",
        repo: ctx.repo,
        pr: ctx.pr,
      });
    } catch {
      ui.error("Open Guanaco from the browser extensions menu.");
    }
  });
  ui.host.hidden = true;

  // A synchronous latch protects the final native click while focus is being
  // persisted or a previous automatic operation finishes its acknowledgement.
  let focusState = null,
    focusLatch = false,
    focusEpoch = 0,
    focusInfo = { message: "", verified: false, visible: false };
  let focusAnchor = null,
    focusRegion = null,
    focusFingerprint = null,
    focusHeader = null,
    focusRevisionButton = null,
    focusRevisionLabel = null,
    focusRecoveryTimer = null,
    focusRecoveryDeadline = 0,
    focusRecoveryOffscreen = false,
    focusBusy = false,
    focusKey = null,
    focusActionBusy = false;
  const focusUI = new GuanacoFocusView((action, index) => {
    const token = generation;
    focusAction(action, index).catch((error) => {
      if (stillHere(token)) focusError(error.message);
    });
  });
  function writeBlocked() {
    return focusLatch || !!focusState?.hold;
  }
  function focusError(message) {
    focusInfo = { message, verified: false, visible: false };
    clearFocusAnchor();
    renderFocus();
  }
  function clearFocusAnchor() {
    clearTimeout(focusRecoveryTimer);
    focusRecoveryTimer = null;
    focusRecoveryDeadline = 0;
    focusRecoveryOffscreen = false;
    focusHeader = null;
    focusRevisionButton = null;
    focusRevisionLabel = null;
    removeFocusHighlights();
    focusAnchor = null;
    focusRegion = null;
    focusFingerprint = null;
  }
  function removeFocusHighlights() {
    document
      .querySelectorAll("[data-guanaco-anchor]")
      .forEach((el) => el.removeAttribute("data-guanaco-anchor"));
  }
  function renderFocus() {
    const current =
      ctx?.pr === focusState?.pr &&
      route === location.pathname + location.search;
    focusUI.render(current ? focusState : null, current ? focusInfo : {});
  }
  function focusAlive(epoch) {
    return (
      epoch === focusEpoch &&
      focusState?.active &&
      ctx?.filesView &&
      Core.context(location.href)?.pr === focusState.pr &&
      route === location.pathname + location.search
    );
  }
  async function focusCommand(command) {
    const token = generation,
      target = ctx;
    const response = await chrome.runtime.sendMessage({
      channel: "guanaco:focus",
      repo: ctx.repo,
      pr: ctx.pr,
      command,
    });
    if (!stillHere(token) || ctx?.pr !== target.pr)
      throw new Error("The pull request changed. Try again.");
    if (!response?.ok)
      throw new Error(
        response?.error || "Refresh the page to reconnect the guide.",
      );
    return response.focus;
  }
  function adoptFocus(state) {
    if (JSON.stringify(state) === JSON.stringify(focusState)) return;
    focusState = state || null;
    focusLatch = !!state?.hold;
    ++focusEpoch;
    focusKey = null;
    clearFocusAnchor();
    focusInfo = {
      message: "Loading native diff…",
      verified: false,
      visible: false,
    };
    renderFocus();
  }
  async function focusAction(action, index, payload) {
    if (focusActionBusy)
      throw new Error("A review action is still finishing. Try again.");
    focusActionBusy = true;
    try {
      return await performFocusAction(action, index, payload);
    } finally {
      focusActionBusy = false;
    }
  }
  async function performFocusAction(action, index, payload) {
    if (!ctx?.filesView || !ready)
      throw new Error("Open Files changed before starting a review.");
    const token = generation;
    if (action === "start") {
      const validated = GuanacoFocus.validate(payload, ctx);
      // Set before awaiting: neither settings refresh nor an old apply loop
      // may issue another Viewed mutation while entering the guide.
      focusLatch = true;
      ++loadEpoch;
      ++focusEpoch;
      loadPaused = true;
      const started = Date.now();
      while ((running || undoing) && Date.now() - started < 6000)
        await sleep(50);
      if (!stillHere(token))
        throw new Error("The pull request changed. Try again.");
      if (running || undoing)
        throw new Error(
          "Waiting for a pending Viewed action. Try Start review again.",
        );
      const state = await focusCommand({
        type: "start",
        payload: validated,
        returnUrl: focusState?.active ? focusState.returnUrl : location.href,
        scrollY: focusState?.active ? focusState.scrollY : scrollY,
      });
      adoptFocus(state);
      schedule();
      void runFocus();
      return;
    }
    if (action === "resume") {
      if (focusState?.active)
        throw new Error(
          "Return to normal view before resuming automatic viewing.",
        );
      adoptFocus(await focusCommand({ type: "resume" }));
      focusLatch = false;
      schedule();
      return;
    }
    if (!focusState?.active) throw new Error("Start a review first.");
    if (action === "exit") {
      const saved = focusState;
      ++focusEpoch;
      clearFocusAnchor();
      adoptFocus(await focusCommand({ type: "exit", id: saved.id }));
      const url = new URL(saved.returnUrl);
      if (Core.context(url.href)?.pr === ctx.pr) {
        if (url.pathname + url.search !== location.pathname + location.search)
          location.assign(url.href);
        else {
          // A hash replacement alone does not remount GitHub's original file
          // when review began in single-file mode. Reload the native view and
          // restore its saved scroll after the held session is read again.
          history.replaceState(history.state, "", url.href);
          location.reload();
        }
      }
      render();
      return;
    }
    if (action === "jump") {
      if (focusInfo.verified && focusAnchor?.isConnected) {
        focusAnchor.scrollIntoView({ block: "center" });
        updateFocusVisibility();
      } else {
        focusKey = null;
        void runFocus();
      }
      return;
    }
    if (action === "next") index = focusState.index + 1;
    else if (action === "previous") index = focusState.index - 1;
    else if (action !== "index") throw new Error("Unknown review action.");
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= focusState.payload.steps.length
    )
      throw new Error("Invalid review step.");
    ++focusEpoch;
    clearFocusAnchor();
    focusInfo = {
      message: "Loading native diff…",
      verified: false,
      visible: false,
    };
    renderFocus();
    adoptFocus(await focusCommand({ type: "index", id: focusState.id, index }));
    void runFocus();
  }
  function updateFocusVisibility() {
    if (!focusState?.active || !focusAnchor?.isConnected || !focusInfo.verified)
      return;
    const rect = focusAnchor.getBoundingClientRect(),
      visible =
        rect.bottom > 85 && rect.top < focusUI.codeViewportBottom() - 25;
    if (visible !== focusInfo.visible) {
      focusInfo.visible = visible;
      focusInfo.message = visible
        ? focusState.payload.steps[focusState.index].line
          ? "Verified native diff anchor."
          : "Selected native diff is open."
        : "Scroll to the selected code or choose Jump to code.";
      renderFocus();
    }
  }
  function nativeHeaderButton(button, region) {
    const header = button?.closest('[data-diff-header-wrapper="true"]');
    return (
      button instanceof HTMLButtonElement &&
      button.type === "button" &&
      button.isConnected &&
      !GitHub.busy(button) &&
      !button.hasAttribute("form") &&
      !button.hasAttribute("aria-pressed") &&
      !button.matches(
        `${GitHub.controlSelector},[data-telemetry-action="pull_requests.diff.toggle_viewed"],[role="checkbox"],[aria-checked]`,
      ) &&
      !button.closest("a,form,.markdown-body,.comment-body,pre,code") &&
      header?.parentElement === region
    );
  }
  function currentFocusRegion(path, region) {
    const target = GitHub.targets().get(path),
      entry = GitHub.scan().entries.get(path);
    return (
      !!region?.isConnected &&
      region.id === target?.hash.slice(1) &&
      entry?.control.closest('[role="region"][id^="diff-"]') === region
    );
  }
  function expandNativeFile(region) {
    const buttons = [
      ...region.querySelectorAll('[data-diff-header-wrapper="true"] button'),
    ].filter(
      (button) =>
        nativeHeaderButton(button, region) &&
        /^(expand|show) (file|diff)$/i.test(
          button.getAttribute("aria-label") || "",
        ),
    );
    if (buttons.length === 1) buttons[0].click();
  }
  function nativeRevisions(label, path) {
    const menus = [...document.querySelectorAll('[role="menu"]')].filter(
      (m) =>
        m.getAttribute("aria-labelledby") === label &&
        !m.closest(".markdown-body,.comment-body,pre,code"),
    );
    if (menus.length > 1)
      throw new Error(
        "GitHub exposed ambiguous file options. Close the menus and retry.",
      );
    const links = menus.flatMap((m) => [
        ...m.querySelectorAll('a[role="menuitem"][href]'),
      ]),
      revisions = new Set();
    for (const link of links) {
      let url;
      try {
        url = new URL(link.href, location.href);
      } catch {
        continue;
      }
      const prefix = `/${ctx.repo}/blob/`;
      if (
        url.origin !== location.origin ||
        url.username ||
        url.password ||
        !url.pathname.toLowerCase().startsWith(prefix.toLowerCase())
      )
        continue;
      const rest = url.pathname.slice(prefix.length),
        slash = rest.indexOf("/"),
        sha = rest.slice(0, slash);
      try {
        if (
          /^[a-f0-9]{40}$/i.test(sha) &&
          decodeURIComponent(rest.slice(slash + 1)) === path
        )
          revisions.add(sha.toLowerCase());
      } catch {}
    }
    return revisions;
  }
  function revisionButton(region) {
    const header = region.querySelector('[data-diff-header-wrapper="true"]');
    const buttons = [
      ...(header?.querySelectorAll('button[aria-haspopup="true"]') || []),
    ].filter((b) => nativeHeaderButton(b, region));
    return buttons.length === 1 ? buttons[0] : null;
  }
  function remountedError() {
    const error = new Error(
      "GitHub is replacing the rendered file. Waiting for its revision evidence…",
    );
    error.remounted = true;
    return error;
  }
  async function renderedRevision(region, path, epoch) {
    const button = revisionButton(region);
    if (!button)
      throw new Error(
        "Cannot verify this file’s revision in GitHub. Return to normal view or refresh.",
      );
    const label = button.getAttribute("aria-labelledby");
    if (!label)
      throw new Error("GitHub did not expose this file’s revision control.");
    const openedByUs = button.getAttribute("aria-expanded") !== "true";
    const previousFocus = document.activeElement;
    if (openedByUs) button.click();
    try {
      for (let i = 0; i < 20; i++) {
        await sleep(80);
        if (!focusAlive(epoch)) return null;
        if (
          !region.isConnected ||
          revisionButton(region) !== button ||
          button.getAttribute("aria-labelledby") !== label
        )
          throw remountedError();
        const revisions = nativeRevisions(label, path);
        if (revisions.size > 1)
          throw new Error(
            "GitHub exposed more than one file revision. Refresh and regenerate the guide.",
          );
        if (revisions.size === 1)
          return { sha: [...revisions][0], button, label };
      }
      throw new Error(
        "GitHub did not expose a revision for this file. The anchor is unavailable.",
      );
    } finally {
      if (
        openedByUs &&
        focusAlive(epoch) &&
        nativeHeaderButton(button, region) &&
        button.getAttribute("aria-expanded") === "true"
      )
        button.click();
      if (
        openedByUs &&
        document.activeElement === button &&
        previousFocus?.isConnected
      )
        previousFocus.focus({ preventScroll: true });
    }
  }
  async function runFocus({ passive = false } = {}) {
    if (
      !ready ||
      !focusState?.active ||
      !ctx?.filesView ||
      focusBusy ||
      !focusAlive(focusEpoch)
    )
      return;
    const key = `${focusState.id}:${focusState.index}:${route}`;
    if (focusKey === key) return;
    focusKey = key;
    focusBusy = true;
    const epoch = focusEpoch;
    const expectedSource = passive ? focusFingerprint : null;
    try {
      if (new URL(location.href).searchParams.get("mode") !== "single") {
        if (passive) return;
        const url = new URL(location.href);
        url.searchParams.set("mode", "single");
        url.hash = "";
        // This is a native GitHub mode, not a copy or a reparenting of React DOM.
        location.assign(url.href);
        return;
      }
      const step = focusState.payload.steps[focusState.index];
      let target;
      for (let i = 0; i < 50; i++) {
        if (!focusAlive(epoch)) return;
        target = GitHub.targets().get(step.path);
        if (target) break;
        await sleep(100);
      }
      if (!target)
        throw new Error(
          "File unavailable: it may be missing, renamed, filtered out, or not loaded by GitHub. This step has not been skipped.",
        );
      if (!target.link.isConnected) return;
      if (!passive) target.link.click();
      let region,
        entry,
        expanded = false;
      for (let i = 0; i < 80; i++) {
        await sleep(100);
        if (!focusAlive(epoch)) return;
        entry = GitHub.scan().entries.get(step.path);
        region = entry?.control.closest('[role="region"][id^="diff-"]');
        if (
          !passive &&
          !expanded &&
          region?.id === target.hash.slice(1) &&
          !region.querySelector('[data-diff-cell="text"]')
        ) {
          expanded = true;
          expandNativeFile(region);
        }
        if (
          region?.id === target.hash.slice(1) &&
          region.querySelector('[data-diff-cell="text"]')
        )
          break;
      }
      if (!currentFocusRegion(step.path, region))
        throw new Error(
          "GitHub has not loaded this exact file. Choose Jump to code to retry.",
        );
      if (!focusAlive(epoch)) return;
      const revisionHeader = region.querySelector(
        '[data-diff-header-wrapper="true"]',
      );
      let revisionProof = null;
      if (focusState.payload.headSha) {
        revisionProof = await renderedRevision(region, step.path, epoch);
        if (!focusAlive(epoch)) return;
        if (revisionProof?.sha !== focusState.payload.headSha)
          throw new Error(
            "Head changed or this diff uses another revision. Refresh the PR and regenerate the guide; no note is attached.",
          );
      }
      let anchor = region,
        expandedLines = false;
      if (step.line) {
        const find = () =>
          [
            ...region.querySelectorAll(
              '[data-diff-cell="line-number"][data-line-number][data-diff-side]',
            ),
          ].filter(
            (el) =>
              el.getAttribute("data-diff-side") === step.side &&
              el.getAttribute("data-line-number") === String(step.line),
          );
        let cells = find();
        if (!cells.length) {
          const expand = region.querySelector(
            '[data-diff-header-wrapper="true"] button[data-telemetry-action="shared.diff.toggle_expanded_lines"]',
          );
          if (
            !passive &&
            nativeHeaderButton(expand, region) &&
            /expand/i.test(
              expand.getAttribute("aria-label") || expand.textContent || "",
            )
          ) {
            expandedLines = true;
            expand.click();
            for (let i = 0; i < 30; i++) {
              await sleep(100);
              if (!focusAlive(epoch)) return;
              cells = find();
              if (cells.length) break;
            }
          }
        }
        if (cells.length !== 1)
          throw new Error(
            `Line ${step.line} (${step.side}) is unavailable in the rendered diff. No nearby line was substituted.`,
          );
        anchor = cells[0];
      } else if (
        !region.querySelector('[data-diff-cell="text"],.blob-code,table')
      )
        throw new Error(
          "The file header loaded, but GitHub has not exposed its diff. Expand it using GitHub, then choose Jump to code.",
        );
      if (expandedLines && focusState.payload.headSha) {
        revisionProof = await renderedRevision(region, step.path, epoch);
        if (!focusAlive(epoch)) return;
        if (revisionProof?.sha !== focusState.payload.headSha)
          throw new Error(
            "Head changed while GitHub expanded the diff. Refresh the PR and regenerate the guide; no note is attached.",
          );
      }
      if (!focusAlive(epoch)) return;
      if (
        (revisionProof &&
          (revisionButton(region) !== revisionProof.button ||
            revisionProof.button.getAttribute("aria-labelledby") !==
              revisionProof.label)) ||
        region.querySelector('[data-diff-header-wrapper="true"]') !==
          revisionHeader ||
        !currentFocusRegion(step.path, region) ||
        !anchor.isConnected ||
        !region.contains(anchor)
      )
        throw remountedError();
      const source = step.line ? anchorSource(anchor, step.side) : null;
      if (
        step.line &&
        (source === null ||
          (expectedSource !== null && source !== expectedSource))
      )
        throw new Error(
          "The selected source line changed. Refresh the PR and regenerate the guide; no note is attached.",
        );
      clearFocusAnchor();
      focusAnchor = anchor;
      focusRegion = region;
      focusFingerprint = source;
      focusHeader = region.querySelector('[data-diff-header-wrapper="true"]');
      focusRevisionButton = revisionProof?.button || null;
      focusRevisionLabel = revisionProof?.label || null;
      anchor.setAttribute("data-guanaco-anchor", "");
      if (!passive)
        anchor.scrollIntoView({ block: step.line ? "center" : "start" });
      focusInfo = {
        message: step.line
          ? "Verified native diff anchor."
          : "Selected native diff is open.",
        verified: true,
        visible: true,
      };
      renderFocus();
      updateFocusVisibility();
    } catch (error) {
      if (focusAlive(epoch)) {
        if (error.remounted && passive) {
          // Keep the old source proof for a subsequent exact rebind. A lost DOM
          // node is not evidence of a different SHA, and never triggers navigation.
          waitForFocusAnchor(true);
        } else focusError(error.message);
      }
    } finally {
      focusBusy = false;
      if (epoch !== focusEpoch) {
        focusKey = null;
        void runFocus();
      }
    }
  }
  // Only source text on the selected side is evidence. Hover buttons, comment
  // controls, syntax spans and the other side of a split diff are not source.
  function anchorSource(anchor, side) {
    const row = anchor.closest('tr,[role="row"]');
    if (!row) return null;
    const cells = [...row.querySelectorAll('[data-diff-cell="text"]')].filter(
      (cell) =>
        !cell.hasAttribute("data-diff-side") ||
        cell.getAttribute("data-diff-side") === side,
    );
    if (cells.length !== 1) return null;
    const copy = cells[0].cloneNode(true);
    copy
      .querySelectorAll(
        'button,[role="button"],svg,.comment-body,.markdown-body,[role="menu"],[role="tooltip"]',
      )
      .forEach((el) => el.remove());
    return copy.textContent;
  }
  function selectedAnchor(region, step) {
    if (!step.line) return region;
    const cells = [
      ...region.querySelectorAll('[data-diff-cell="line-number"]'),
    ].filter(
      (el) =>
        el.getAttribute("data-line-number") === String(step.line) &&
        el.getAttribute("data-diff-side") === step.side,
    );
    return cells.length === 1 ? cells[0] : null;
  }
  function waitForFocusAnchor(virtualized = false) {
    removeFocusHighlights();
    if (!focusRecoveryDeadline) {
      focusRecoveryDeadline = Date.now() + 2000;
      focusRecoveryOffscreen = virtualized && !focusInfo.visible;
    }
    if (Date.now() >= focusRecoveryDeadline) {
      focusAnchor?.removeAttribute("data-guanaco-anchor");
      focusInfo = {
        message:
          "The selected file or line is unavailable in the rendered diff. No nearby line was substituted.",
        verified: false,
        visible: false,
        retained: focusRecoveryOffscreen && focusHeader?.isConnected,
      };
      if (focusInfo.retained)
        focusInfo.message =
          "The selected line is outside GitHub’s rendered diff. Its review context remains here; the anchor will reconnect when the line returns.";
      renderFocus();
      return;
    }
    // Virtualized rows may disappear briefly. Keep the context, but explicitly
    // withdraw the anchor proof until the exact source is present again.
    focusAnchor?.removeAttribute("data-guanaco-anchor");
    focusInfo = {
      message: "Waiting for GitHub to render the selected line…",
      verified: false,
      visible: false,
      retained: true,
    };
    renderFocus();
    if (!focusRecoveryTimer)
      focusRecoveryTimer = setTimeout(() => {
        focusRecoveryTimer = null;
        checkFocus();
      }, 120);
  }
  function exposedRevisionChanged(region, path) {
    const header = region.querySelector('[data-diff-header-wrapper="true"]');
    const buttons = [
      ...(header?.querySelectorAll('button[aria-haspopup="true"]') || []),
    ].filter((b) => nativeHeaderButton(b, region));
    return buttons.some((button) => {
      const label = button.getAttribute("aria-labelledby");
      if (!label) return false;
      const revisions = nativeRevisions(label, path);
      return [...revisions].some((sha) => sha !== focusState.payload.headSha);
    });
  }
  function checkFocus() {
    if (!focusState?.active || focusBusy || !focusAlive(focusEpoch)) return;
    if (focusHeader) {
      const step = focusState.payload.steps[focusState.index];
      const entry = GitHub.scan().entries.get(step.path);
      const region = entry?.control.closest('[role="region"][id^="diff-"]');
      if (!currentFocusRegion(step.path, region)) {
        waitForFocusAnchor();
        return;
      }
      try {
        if (
          focusState.payload.headSha &&
          exposedRevisionChanged(region, step.path)
        ) {
          focusError(
            "Head changed or this diff uses another revision. Refresh the PR and regenerate the guide; no note is attached.",
          );
          return;
        }
      } catch (error) {
        focusError(error.message);
        return;
      }
      const anchor = selectedAnchor(region, step);
      if (!anchor) {
        waitForFocusAnchor(true);
        return;
      }
      if (step.line && anchorSource(anchor, step.side) !== focusFingerprint) {
        focusError(
          "The selected source line changed. Refresh the PR and regenerate the guide; no note is attached.",
        );
        return;
      }
      if (
        region !== focusRegion ||
        region.querySelector('[data-diff-header-wrapper="true"]') !==
          focusHeader ||
        (focusState.payload.headSha &&
          (revisionButton(region) !== focusRevisionButton ||
            focusRevisionButton?.getAttribute("aria-labelledby") !==
              focusRevisionLabel))
      ) {
        removeFocusHighlights();
        // Portaled menus can outlive the control that opened them. Never use
        // pre-remount portal contents as proof for a replacement control, and
        // never dismiss a menu the reviewer is using. Its removal retriggers us.
        if (document.querySelector('[role="menu"]')) {
          focusInfo = {
            message:
              "Waiting for the open menu to close before verifying the remounted file…",
            verified: false,
            visible: false,
            retained: true,
          };
          renderFocus();
          return;
        }
        // A remounted file needs new revision evidence. This bounded recovery
        // never clicks the file tree, expands lines or scrolls the page.
        focusKey = null;
        focusInfo = {
          message: "Verifying the remounted file revision…",
          verified: false,
          visible: false,
        };
        renderFocus();
        void runFocus({ passive: true });
        return;
      }
      clearTimeout(focusRecoveryTimer);
      focusRecoveryTimer = null;
      focusRecoveryDeadline = 0;
      if (anchor !== focusAnchor || !focusInfo.verified) {
        focusAnchor?.removeAttribute("data-guanaco-anchor");
        focusAnchor = anchor;
        anchor.setAttribute("data-guanaco-anchor", "");
        focusInfo = {
          message: step.line
            ? "Verified native diff anchor."
            : "Selected native diff is open.",
          verified: true,
          visible: true,
        };
        renderFocus();
      }
    }
    updateFocusVisibility();
    void runFocus();
  }
  document.addEventListener("scroll", updateFocusVisibility, {
    capture: true,
    passive: true,
  });

  function stillHere(token) {
    return (
      token === generation && route === location.pathname + location.search
    );
  }

  async function command(action) {
    const target = ctx;
    const token = generation;
    if (!target) throw new Error("Open a GitHub pull request first.");
    const response = await chrome.runtime.sendMessage({
      channel: "guanaco:write",
      repo: target.repo,
      pr: target.pr,
      command: action,
    });
    if (response?.error) throw new Error(response.error);
    if (!response?.ok)
      throw new Error("Reload the page to reconnect the extension.");
    if (stillHere(token)) {
      for (const path of action.type === "exceptions" ? action.paths : [])
        pendingExceptions.delete(path);
      accept(response);
    }
  }

  function matches(path) {
    return matchResults.get(path) === true;
  }
  function configureMatchers() {
    const signature = JSON.stringify([ctx?.repo, settings]);
    if (signature === matcherSignature) return;
    matcherSignature = signature;
    ++matchEpoch;
    ++loadEpoch;
    visited.clear();
    loadPaused = false;
    matchResults = new Map();
    matchError = null;
    regexes = ctx ? Core.patterns(settings, ctx.repo) : [];
  }
  async function evaluateMatches() {
    if (evaluating || !ctx?.filesView || matchError) return;
    evaluating = true;
    const token = generation,
      epoch = matchEpoch;
    let started = performance.now();
    try {
      for (const path of known.keys()) {
        if (matchResults.has(path)) continue;
        let found = false;
        for (const matcher of regexes) {
          if (!stillHere(token) || epoch !== matchEpoch) return;
          if (matcher.test(path)) {
            found = true;
            break;
          }
          if (performance.now() - started > 8) {
            await sleep(0);
            started = performance.now();
          }
        }
        if (!stillHere(token) || epoch !== matchEpoch) return;
        matchResults.set(path, found);
        if (performance.now() - started > 8) {
          render();
          void apply();
          await sleep(0);
          started = performance.now();
        }
      }
    } catch (error) {
      if (stillHere(token) && epoch === matchEpoch) {
        matchError = error.message;
        regexes = [];
        matchResults.clear();
        ui.error(error.message);
      }
    } finally {
      evaluating = false;
      if (stillHere(token) && epoch === matchEpoch) {
        render();
        void apply();
      } else schedule();
    }
  }

  function status() {
    const paths = [...known.keys()].sort();
    const matching = paths.filter(matches);
    return {
      paths,
      total: current.total,
      matches: matching.length,
      viewed: matching.filter((path) => known.get(path) === true).length,
      waiting: matching.filter(
        (path) =>
          !current.entries.has(path) &&
          known.get(path) !== true &&
          !exceptions.has(path),
      ).length,
      focus: focusState
        ? { ...focusState, ...focusInfo }
        : focusLatch
          ? {
              active: false,
              hold: true,
              message:
                "Automatic viewing is held. Start a guide or explicitly resume.",
            }
          : null,
      loading,
      loadPaused,
      failed: failed.size,
      changed: changed.size,
      exceptions: exceptions.size,
      evaluating: known.size - matchResults.size,
      matchError,
      theme:
        document.documentElement.getAttribute("data-color-mode") === "dark" ||
        (document.documentElement.getAttribute("data-color-mode") === "auto" &&
          matchMedia("(prefers-color-scheme:dark)").matches)
          ? "dark"
          : "light",
    };
  }
  function render() {
    ui.render(
      ctx,
      writeBlocked() || (ctx && settings.pausedRepos.includes(ctx.repo)),
      changed.size,
      loading,
      loadPaused,
    );
  }
  function accept(data) {
    if (data.revision < revision) return;
    adoptFocus(data.focus);
    revision = data.revision;
    settings = data.settings || Core.emptySettings();
    const next = new Set([...(data.exceptions || []), ...pendingExceptions]);
    for (const path of exceptions) if (!next.has(path)) attempted.delete(path);
    exceptions = next;
    configureMatchers();
    render();
    schedule();
  }
  async function refresh() {
    const token = generation;
    const data = await chrome.runtime.sendMessage({
      channel: "guanaco:read",
      repo: ctx.repo,
      pr: ctx.pr,
    });
    if (!stillHere(token)) return;
    if (!data?.ok)
      throw new Error(data?.error || "Refresh the page to reconnect.");
    accept(data);
  }

  async function navigate() {
    route = location.pathname + location.search;
    const token = ++generation;
    ++focusEpoch;
    focusKey = null;
    clearFocusAnchor();
    focusUI.render(null, {});
    ready = false;
    ++loadEpoch;
    loading = false;
    loadPaused = false;
    visited = new Set();
    revision = -1;
    matcherSignature = null;
    ++matchEpoch;
    matchResults = new Map();
    matchError = null;
    ctx = Core.context(location.href);
    known = new Map();
    pendingExceptions = new Set();
    exceptions = new Set();
    changed = new Set();
    failed = new Set();
    attempted = new Set();
    current = { entries: new Map(), total: null };
    configureMatchers();
    render();
    if (!ctx) return;
    try {
      await refresh();
      if (!stillHere(token)) return;
      ready = true;
      if (focusState?.active && !ctx.filesView) {
        adoptFocus(await focusCommand({ type: "exit", id: focusState.id }));
      }
      schedule();
      void runFocus();
      if (
        focusState?.hold &&
        !focusState.active &&
        location.href === focusState.returnUrl
      ) {
        const savedY = focusState.scrollY;
        setTimeout(() => {
          if (stillHere(token) && !focusState?.active)
            window.scrollTo(0, savedY);
        }, 300);
      }
    } catch {
      if (stillHere(token))
        ui.error("Reload the page to reconnect the extension.");
    }
  }

  function scan() {
    if (route !== location.pathname + location.search) {
      void navigate();
      return;
    }
    if (!ready || !ctx?.filesView) return;
    const nav = document.getElementById("prs-files-anchor-tab");
    if (nav?.href && Core.context(nav.href)?.pr !== ctx.pr) return;
    current = GitHub.scan();
    for (const path of current.paths)
      if (!known.has(path) && known.size < 3000) known.set(path, null);
    for (const [path, entry] of current.entries) {
      if (!known.has(path) && known.size >= 3000) continue;
      known.set(path, entry.viewed);
      // A later rollback must not be silently counted as success or retried forever.
      if (
        changed.has(path) &&
        !entry.viewed &&
        !exceptions.has(path) &&
        !undoing
      ) {
        changed.delete(path);
        failed.add(path);
      }
    }
    render();
    checkFocus();
    void evaluateMatches();
    void apply();
  }

  function schedule() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 180);
  }

  function ownsPage(token) {
    const nav = document.getElementById("prs-files-anchor-tab");
    return (
      stillHere(token) && (!nav?.href || Core.context(nav.href)?.pr === ctx?.pr)
    );
  }

  async function setViewed(path, desired, token) {
    const entry = GitHub.scan().entries.get(path);
    if (!entry || GitHub.busy(entry.control) || !entry.control.isConnected)
      return false;
    if (entry.viewed === desired) return true;
    if (!ownsPage(token) || writeBlocked()) return false;
    entry.control.click();
    // Native controls may be replaced after GitHub's request completes.
    // React is optimistic, so require the state to remain stable before reporting it.
    let stableSince = null;
    for (let i = 0; i < 30; i++) {
      await sleep(150);
      if (!stillHere(token)) return false;
      const latest = GitHub.scan().entries.get(path);
      if (latest && latest.viewed === desired && !GitHub.busy(latest.control)) {
        stableSince ??= Date.now();
        if (Date.now() - stableSince >= 600) return true;
      } else stableSince = null;
    }
    return false;
  }

  function stopLoading() {
    ++loadEpoch;
    loadPaused = true;
    render();
  }
  function traversalAlive(token, epoch, patterns) {
    return (
      !writeBlocked() &&
      ownsPage(token) &&
      epoch === loadEpoch &&
      patterns === matchEpoch
    );
  }
  async function materialize(path, token, epoch, patterns) {
    if (!traversalAlive(token, epoch, patterns)) return null;
    let entry = GitHub.scan().entries.get(path);
    if (entry) return entry;
    const target = GitHub.targets().get(path);
    if (!target?.link.isConnected) return null;
    // This invokes GitHub's own file-tree navigation. A forged target can
    // never authorize a write: the exact path is checked again after mounting.
    target.link.click();
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      if (!traversalAlive(token, epoch, patterns)) return null;
      entry = GitHub.scan().entries.get(path);
      if (entry && !GitHub.busy(entry.control)) return entry;
    }
    return null;
  }
  async function restorePosition(saved, token, epoch, patterns) {
    if (!saved || !traversalAlive(token, epoch, patterns)) return;
    if (saved.anchor) {
      const target = GitHub.targets().get(saved.anchor);
      if (target?.link.isConnected) target.link.click();
      for (let i = 0; i < 20; i++) {
        if (!traversalAlive(token, epoch, patterns)) return;
        if (GitHub.scan().entries.has(saved.anchor)) break;
        await sleep(100);
      }
    }
    await sleep(100);
    if (!traversalAlive(token, epoch, patterns)) return;
    // Replace only the current hash. Never move backward through user history.
    history.replaceState(saved.state, "", saved.url);
    for (const { element, top, left } of saved.scrolls)
      if (element.isConnected) element.scrollTo(left, top);
    window.scrollTo(saved.x, saved.y);
  }

  async function apply() {
    if (
      writeBlocked() ||
      running ||
      undoing ||
      !ready ||
      !ctx?.filesView ||
      !regexes.length
    )
      return;
    running = true;
    const token = generation,
      epoch = loadEpoch,
      patterns = matchEpoch,
      started = Date.now();
    let saved = null,
      visits = 0,
      didWork = false;
    try {
      while (
        !writeBlocked() &&
        ownsPage(token) &&
        !undoing &&
        patterns === matchEpoch
      ) {
        const mounted = GitHub.scan().entries;
        let candidate = [...mounted.values()].find(
          (entry) =>
            !entry.viewed &&
            !GitHub.busy(entry.control) &&
            matches(entry.path) &&
            !exceptions.has(entry.path) &&
            !attempted.has(entry.path),
        );
        if (!candidate) {
          if (loadPaused || !traversalAlive(token, epoch, patterns)) break;
          const path = [...GitHub.targets().keys()].find(
            (path) =>
              !mounted.has(path) &&
              matches(path) &&
              known.get(path) !== true &&
              !exceptions.has(path) &&
              !attempted.has(path) &&
              !visited.has(path),
          );
          if (!path) break;
          // A runaway or very large PR needs explicit continuation after a
          // bounded pass. Failed mount attempts are not automatically repeated.
          if (visits >= 100 || Date.now() - started > 90000) {
            loadPaused = true;
            break;
          }
          saved ??= GitHub.position();
          loading = true;
          render();
          visited.add(path);
          visits++;
          candidate = await materialize(path, token, epoch, patterns);
          if (!traversalAlive(token, epoch, patterns)) {
            visited.delete(path);
            break;
          }
          if (!candidate) {
            failed.add(path);
            continue;
          }
          known.set(path, candidate.viewed);
          if (candidate.viewed) continue;
        }
        if (saved && !traversalAlive(token, epoch, patterns)) break;
        const path = candidate.path;
        didWork = true;
        // Rule edits and manual exceptions may arrive while a file loads.
        if (!matches(path) || exceptions.has(path)) continue;
        attempted.add(path);
        const success = await setViewed(path, true, token);
        if (!stillHere(token)) break;
        if (success && !exceptions.has(path)) {
          changed.add(path);
          failed.delete(path);
        } else if (!exceptions.has(path)) failed.add(path);
        scan();
        await sleep(150);
      }
    } catch (error) {
      ui.error(error.message);
    } finally {
      await restorePosition(saved, token, epoch, patterns);
      loading = false;
      running = false;
      render();
      if (didWork || visits || !stillHere(token) || patterns !== matchEpoch)
        schedule();
    }
  }

  async function undo() {
    if (writeBlocked() || !changed.size || undoing) return;
    undoing = true;
    const token = generation;
    ++loadEpoch;
    loadPaused = false;
    let saved = null,
      epoch,
      patterns;
    const started = Date.now();
    let visits = 0;
    try {
      while (running && stillHere(token)) await sleep(50);
      if (!stillHere(token) || writeBlocked()) return;
      const paths = [...changed];
      paths.forEach((path) => {
        exceptions.add(path);
        pendingExceptions.add(path);
      });
      await command({ type: "exceptions", paths });
      epoch = loadEpoch;
      patterns = matchEpoch;
      for (const path of paths) {
        if (visits >= 100 || Date.now() - started > 90000) {
          loadPaused = true;
          break;
        }
        visits++;
        if (!traversalAlive(token, epoch, patterns)) break;
        if (!GitHub.scan().entries.has(path)) {
          saved ??= GitHub.position();
          loading = true;
          render();
          await materialize(path, token, epoch, patterns);
        }
        if (!traversalAlive(token, epoch, patterns)) break;
        if (await setViewed(path, false, token)) {
          changed.delete(path);
          failed.delete(path);
        } else failed.add(path);
      }
    } finally {
      await restorePosition(saved, token, epoch, patterns);
      loading = false;
      undoing = false;
      render();
      schedule();
    }
  }

  // Never wrestle with a reviewer. These indicate human intent; scroll events
  // alone do not, since GitHub generates them during file navigation too.
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    document.addEventListener(
      type,
      (event) => {
        if (event.isTrusted && loading) stopLoading();
      },
      { capture: true, passive: true },
    );
  }

  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || !ready || !ctx?.filesView) return;
      const control = event.target.closest?.(GitHub.controlSelector);
      if (!control) return;
      const path = GitHub.pathFor(control);
      // Native checkbox checked state is toggled before click dispatch; a button's
      // aria-pressed state changes in GitHub's later handler.
      const unmarking = control.matches("input")
        ? !control.checked
        : GitHub.viewed(control);
      if (path && unmarking) {
        exceptions.add(path);
        pendingExceptions.add(path);
        attempted.add(path);
        changed.delete(path);
        failed.delete(path);
        void command({ type: "exceptions", paths: [path] }).catch((error) =>
          ui.error(error.message),
        );
      }
      schedule();
    },
    true,
  );

  function ownPopup(sender) {
    if (sender.id !== chrome.runtime.id) return false;
    try {
      const url = new URL(sender.url),
        expected = new URL(chrome.runtime.getURL("popup.html"));
      return (
        url.protocol === expected.protocol &&
        url.host === expected.host &&
        url.pathname === "/popup.html" &&
        (sender.frameId === undefined || sender.frameId === 0)
      );
    } catch {
      return false;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.channel === "guanaco:refresh") {
      if (ctx) void refresh().catch((e) => ui.error(e.message));
      reply({ ok: true });
      return;
    }
    if (
      !ownPopup(sender) ||
      message.pr !== ctx?.pr ||
      !ready ||
      !stillHere(generation)
    )
      return;
    if (message.channel === "guanaco:status") {
      reply({ ok: true, state: status() });
      return;
    }
    if (message.channel === "guanaco:focus-action") {
      focusAction(message.action, message.index, message.payload)
        .then(() => reply({ ok: true }))
        .catch((e) => reply({ error: e.message }));
      return true;
    }
    if (message.channel === "guanaco:action") {
      if (writeBlocked()) {
        reply({ error: "Automatic viewing is paused for focused review." });
        return;
      }
      const task =
        message.action === "undo"
          ? undo()
          : message.action === "stop"
            ? Promise.resolve().then(stopLoading)
            : message.action === "continue"
              ? Promise.resolve().then(() => {
                  loadPaused = false;
                  schedule();
                })
              : message.action === "retry"
                ? Promise.resolve().then(() => {
                    failed.clear();
                    attempted.clear();
                    visited.clear();
                    loadPaused = false;
                    schedule();
                  })
                : Promise.reject(new Error("Unknown action."));
      task
        .then(() => reply({ ok: true }))
        .catch((e) => reply({ error: e.message }));
      return true;
    }
  });
  new MutationObserver(() => {
    // Check exact anchor semantics, not arbitrary descendants such as GitHub's
    // hover tools or our own highlight. Rebinding identical rows is read-only.
    checkFocus();
    schedule();
  }).observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "aria-pressed",
      "checked",
      "disabled",
      "data-loading",
      "data-color-mode",
      "data-line-number",
      "data-diff-side",
      "data-file-path",
      "aria-labelledby",
      "href",
      "id",
    ],
  });
  // GitHub navigates without reloading. Polling the URL also handles pushState
  // navigation that does not produce a convenient DOM event.
  setInterval(() => {
    if (route !== location.pathname + location.search) void navigate();
  }, 700);
  void navigate();
})();
