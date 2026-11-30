(() => {
  const Core = GuanacoCore;
  const $ = (id) => document.getElementById(id);
  let tabId,
    ctx,
    state,
    editing = null,
    previewTimer,
    focusPreviewTimer,
    signature,
    fetching = false;
  let focusNavigationUntil = 0,
    focusWorking = false;
  const transportError = (error) =>
    /receiving end does not exist|message (?:port|channel) closed|before a response was received|frame was removed/i.test(
      error?.message || "",
    );
  function error(message) {
    $("notice").hidden = !message;
    $("notice").textContent = message;
  }
  function trusted(handler) {
    return (event) => {
      if (event.isTrusted)
        void Promise.resolve(handler(event)).catch((e) => error(e.message));
    };
  }
  async function message(channel, extra = {}) {
    const reply = await chrome.runtime.sendMessage({
      channel,
      tabId,
      repo: ctx.repo,
      pr: ctx.pr,
      ...extra,
    });
    if (!reply?.ok)
      throw new Error(reply?.error || "Refresh the pull request to reconnect.");
    return reply;
  }
  async function command(command) {
    await message("guanaco:write", { command });
    await refresh();
  }
  async function action(action) {
    const reply = await chrome.tabs.sendMessage(
      tabId,
      { channel: "guanaco:action", action, pr: ctx.pr },
      { frameId: 0 },
    );
    if (!reply?.ok)
      throw new Error(reply?.error || "Refresh the pull request to reconnect.");
    await refresh();
  }
  async function focusAction(action, extra = {}) {
    if (focusWorking) return;
    focusWorking = true;
    renderFocus();
    const navigating = action === "start" || action === "exit";
    if (navigating) focusNavigationUntil = Date.now() + 10000;
    try {
      try {
        const reply = await chrome.tabs.sendMessage(
          tabId,
          { channel: "guanaco:focus-action", action, pr: ctx.pr, ...extra },
          { frameId: 0 },
        );
        if (!reply?.ok)
          throw new Error(
            reply?.error || "Refresh the pull request to reconnect.",
          );
      } catch (e) {
        if (!navigating || !transportError(e)) throw e;
        // Native single-file mode can reload the sender before it replies.
        // Confirm the persisted transition instead of treating a closed port as failure.
        const saved = await message("guanaco:read");
        const persisted =
          action === "start"
            ? saved.focus?.active &&
              JSON.stringify(saved.focus.payload) ===
                JSON.stringify(extra.payload)
            : saved.focus?.hold && !saved.focus.active;
        if (!persisted) throw e;
        state.focus = {
          ...saved.focus,
          verified: false,
          visible: false,
          message:
            action === "start"
              ? "Opening the selected files…"
              : "Returning to the normal view…",
        };
        render();
        error("");
      }
      await refresh();
    } catch (e) {
      focusNavigationUntil = 0;
      throw e;
    } finally {
      focusWorking = false;
      renderFocus();
      focusPreview();
    }
  }
  function cancel() {
    clearTimeout(previewTimer);
    editing = null;
    $("editor").hidden = true;
    $("add").hidden = false;
    error("");
  }
  function edit(rule) {
    editing = rule?.id || null;
    $("pattern").value = rule?.pattern || "";
    $("scope").value = rule?.scope && rule.scope !== "*" ? "repo" : "*";
    $("editor-title").textContent = rule ? "Edit file pattern" : "File pattern";
    $("editor").hidden = false;
    $("add").hidden = true;
    $("empty").hidden = true;
    preview();
    $("pattern").focus();
  }
  function displayPath(path) {
    return path.replace(
      /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
      (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
    );
  }
  function preview() {
    if ($("editor").hidden || !state) return;
    const box = $("preview");
    box.replaceChildren();
    box.classList.remove("error");
    try {
      const matcher = Core.compile($("pattern").value);
      const paths = state.paths.filter((path) => matcher.test(path));
      const title = document.createElement("strong");
      title.textContent = `${paths.length} matching ${paths.length === 1 ? "file" : "files"}`;
      box.append(title);
      for (const path of paths.slice(0, 2)) {
        const code = document.createElement("code");
        code.textContent = displayPath(path);
        code.title = displayPath(path);
        box.append(code);
      }
      if (paths.length > 2) {
        const more = document.createElement("div");
        more.className = "more";
        more.textContent = `and ${paths.length - 2} more`;
        box.append(more);
      }
      if (!ctx.filesView)
        box.append(
          document.createTextNode("Open Files changed to preview this PR."),
        );
      else if (!paths.length)
        box.append(
          document.createTextNode(
            "No files found so far. The rule will work on future PRs too.",
          ),
        );
      $("save").disabled = false;
    } catch (e) {
      box.textContent = e.message;
      if ($("pattern").value) box.classList.add("error");
      $("save").disabled = true;
    }
  }
  function focusPreview() {
    const box = $("focus-preview");
    box.replaceChildren();
    box.classList.remove("error");
    $("focus-start").disabled = true;
    if (!$("focus-input").value.trim()) {
      box.textContent = "Add files to preview your review.";
      return;
    }
    try {
      const payload = GuanacoFocus.parseInput($("focus-input").value, ctx);
      const title = document.createElement("strong");
      title.textContent = payload.title || "Review selected files";
      box.append(title);
      const files = new Set(payload.steps.map((step) => step.path)).size;
      const count = document.createElement("div");
      count.className = "more";
      count.textContent = `${payload.steps.length} ${payload.steps.length === 1 ? "step" : "steps"} · ${files} ${files === 1 ? "file" : "files"}`;
      box.append(count);
      for (const step of payload.steps.slice(0, 2)) {
        const code = document.createElement("code");
        code.textContent =
          displayPath(step.path) + (step.line ? `:${step.line}` : "");
        box.append(code);
      }
      if (payload.steps.length > 2) {
        const more = document.createElement("div");
        more.className = "more";
        more.textContent = `and ${payload.steps.length - 2} more`;
        box.append(more);
      }
      if (!ctx.filesView)
        box.append(
          document.createTextNode("Open Files changed to start this review."),
        );
      $("focus-start").disabled =
        !ctx.filesView || !!state?.focus?.active || focusWorking;
    } catch (e) {
      box.textContent = e.message;
      box.classList.add("error");
    }
  }
  function renderFocus() {
    const focus = state.focus || {};
    const active = !!focus.active,
      hold = !!focus.hold;
    $("focus-progress").hidden = !active && !hold;
    $("focus-editor").hidden = active;
    $("focus-navigation").hidden = !active;
    $("focus-exit").hidden = !active;
    $("focus-resume").hidden = !hold || active;
    $("focus-jump").hidden = !active;
    if (active || hold) $("review-guide").open = true;
    const steps = focus.payload?.steps || [];
    const index = Number.isInteger(focus.index) ? focus.index : 0;
    const step = steps[index];
    $("focus-title").textContent = active
      ? focus.payload?.title || "Review guide"
      : "Review finished";
    $("focus-count").textContent = active
      ? `${Math.min(index + 1, steps.length)} / ${steps.length}`
      : "On hold";
    $("focus-current").hidden = !active || !step;
    $("focus-current").textContent = step
      ? `${displayPath(step.path)}${step.line ? `:${step.line}` : ""}${step.side ? ` · ${step.side === "left" ? "original" : "updated"}` : ""}`
      : "";
    $("focus-note").hidden = !active || focus.verified !== true || !step?.note;
    $("focus-note").textContent = step?.note || "";
    $("focus-message").textContent =
      focus.message ||
      (active
        ? "Automatic viewing is paused while you review."
        : "Your files are back to normal. Resume automatic viewing when you’re ready.");
    $("focus-message").classList.toggle(
      "error",
      active && focus.verified === false,
    );
    $("focus-previous").disabled = !active || index <= 0 || focusWorking;
    $("focus-next").disabled =
      !active || index >= steps.length - 1 || focusWorking;
    for (const id of ["focus-jump", "focus-exit", "focus-resume"])
      $(id).disabled = focusWorking;
    for (const id of ["undo", "retry", "continue", "reset", "stop"])
      $(id).disabled = hold;
    // Keep the draft intact as PR status polls; only its availability changes.
    if (active) $("focus-start").disabled = true;
  }
  function render() {
    $("main").hidden = false;
    $("footer").hidden = false;
    $("unavailable").hidden = true;
    $("repo").textContent = `${ctx.repo}  /  #${ctx.number}`;
    document.documentElement.dataset.theme =
      state.theme ||
      (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light");
    const paused = state.settings.pausedRepos.includes(ctx.repo);
    const focus = state.focus || {};
    $("mode").textContent = focus.active
      ? "Reviewing"
      : focus.hold
        ? "On hold"
        : paused
          ? "Paused"
          : "Automatic";
    $("pause").textContent = paused ? "Resume here" : "Pause here";
    const rules = Core.relevant(state.settings, ctx.repo);
    $("rule-count").textContent = String(rules.length);
    $("empty").hidden = rules.length > 0 || !$("editor").hidden;
    const next = JSON.stringify(rules);
    if (signature !== next) {
      signature = next;
      $("rules").replaceChildren();
      for (const rule of rules) {
        const row = document.createElement("div");
        row.className = "rule";
        const line = document.createElement("div");
        line.className = "rule-line";
        const label = document.createElement("label");
        label.className = "rule-label";
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = Core.enabled(rule, ctx.repo);
        check.setAttribute(
          "aria-label",
          `Enable ${rule.pattern} in this repository`,
        );
        check.onchange = trusted(() =>
          command({ type: "toggle", id: rule.id, enabled: check.checked }),
        );
        const code = document.createElement("code");
        code.textContent = rule.pattern;
        label.append(check, code);
        const actions = document.createElement("div");
        actions.className = "rule-actions";
        const editButton = document.createElement("button");
        editButton.className = "icon-button";
        editButton.textContent = "✎";
        editButton.title = "Edit rule";
        editButton.setAttribute("aria-label", "Edit rule");
        editButton.onclick = trusted(() => edit(rule));
        const remove = document.createElement("button");
        remove.className = "icon-button";
        remove.textContent = "×";
        remove.title =
          rule.scope === "*" ? "Delete rule everywhere" : "Delete rule";
        remove.setAttribute("aria-label", remove.title);
        remove.onclick = trusted(() =>
          command({ type: "delete", id: rule.id }),
        );
        actions.append(editButton, remove);
        line.append(label, actions);
        const meta = document.createElement("div");
        meta.className = "rule-meta";
        meta.textContent =
          rule.scope === "*"
            ? "All repositories · toggle applies here"
            : "This repository";
        row.append(line, meta);
        $("rules").append(row);
      }
    }
    $("status").textContent = !ctx.filesView
      ? "Open Files changed to run your rules."
      : focus.active
        ? "Review guide active · automatic viewing on hold."
        : focus.hold
          ? "Automatic viewing is on hold."
          : paused
            ? "Paused for this repository."
            : !rules.length
              ? "Ready when you add a rule."
              : `${state.matches} matching · ${state.viewed} viewed${state.failed ? ` · ${state.failed} unconfirmed` : ""}`;
    if (state.matchError) error(state.matchError);
    $("status-dot").style.background = focus.active
      ? "var(--accent)"
      : focus.hold || paused || !rules.length
        ? "var(--muted)"
        : "var(--success)";
    $("coverage").textContent = ctx.filesView
      ? `${state.paths.length}${state.total === null ? "" : ` of ${state.total}`} files found${state.waiting ? ` · ${state.waiting} ${state.loading ? "queued" : state.loadPaused ? "paused" : "waiting to load"}` : ""}`
      : "Rules stay in this browser.";
    $("stop").hidden = !state.loading;
    $("continue").hidden = !state.loadPaused || !state.waiting;
    $("undo").hidden = !state.changed;
    $("undo").textContent = `Undo ${state.changed} from this visit`;
    $("retry").hidden = !state.failed;
    $("reset").hidden = !state.exceptions;
    $("reset").textContent = `Clear ${state.exceptions} exceptions`;
    renderFocus();
  }
  async function refresh() {
    if (fetching || !ctx) return;
    fetching = true;
    try {
      const tab = await chrome.tabs.get(tabId);
      const next = Core.context(tab.url);
      if (!next || next.pr !== ctx.pr) {
        ctx = null;
        $("main").hidden = true;
        $("footer").hidden = true;
        $("unavailable").hidden = false;
        $("repo").textContent = "No pull request selected";
        return;
      }
      ctx = next;
      const [saved, live] = await Promise.all([
        message("guanaco:read"),
        chrome.tabs.sendMessage(
          tabId,
          { channel: "guanaco:status", pr: ctx.pr },
          { frameId: 0 },
        ),
      ]);
      if (!live?.ok) {
        if (focusNavigationUntil > Date.now() && saved.focus?.hold) return;
        throw new Error("Refresh the pull request to connect Guanaco.");
      }
      const oldPaths = JSON.stringify(state?.paths);
      const oldFocus = !!state?.focus?.active;
      state = {
        ...live.state,
        settings: saved.settings,
        exceptions: saved.exceptions.length,
      };
      render();
      if (oldPaths !== JSON.stringify(state.paths)) preview();
      if (oldFocus !== !!state.focus?.active) focusPreview();
      if (
        focusNavigationUntil &&
        tab.status !== "loading" &&
        live.state.focus?.id === saved.focus?.id &&
        !!live.state.focus?.active === !!saved.focus?.active
      ) {
        focusNavigationUntil = 0;
        error("");
      }
    } catch (e) {
      if (!(focusNavigationUntil > Date.now() && transportError(e))) throw e;
    } finally {
      fetching = false;
    }
  }
  $("add").onclick = trusted(() => edit());
  $("cancel").onclick = trusted(() => {
    cancel();
    render();
  });
  $("pattern").oninput = trusted(() => {
    $("save").disabled = true;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(preview, 200);
  });
  $("scope").onchange = trusted(() => {
    $("scope-help").textContent =
      $("scope").value === "*"
        ? "You can turn it off for individual repositories."
        : "Only PRs in this repository will use this rule.";
  });
  const saveRule = async (event) => {
    event.preventDefault();
    if ($("save").disabled) return;
    $("save").disabled = true;
    try {
      await command({
        type: "save",
        id: editing,
        pattern: $("pattern").value,
        scope: $("scope").value,
      });
      cancel();
      render();
    } catch (e) {
      preview();
      throw e;
    }
  };
  // A scripted click/requestSubmit can create a browser-trusted submit event.
  // Authorize the originating pointer/keyboard action instead of form submit.
  $("save").type = "button";
  $("save").onclick = trusted(saveRule);
  $("editor").onsubmit = (event) => event.preventDefault();
  $("editor").onkeydown = trusted((event) => {
    if (
      event.key === "Enter" &&
      !event.isComposing &&
      [$("pattern"), $("scope")].includes(event.target)
    )
      return saveRule(event);
  });
  $("pause").onclick = trusted(() =>
    command({
      type: "pause",
      paused: !state.settings.pausedRepos.includes(ctx.repo),
    }),
  );
  $("stop").onclick = trusted(() => action("stop"));
  $("continue").onclick = trusted(() => action("continue"));
  $("undo").onclick = trusted(() => action("undo"));
  $("retry").onclick = trusted(() => action("retry"));
  $("reset").onclick = trusted(() =>
    command({ type: "exceptions", paths: [], reset: true }),
  );
  $("focus-input").oninput = trusted(() => {
    $("focus-start").disabled = true;
    clearTimeout(focusPreviewTimer);
    focusPreviewTimer = setTimeout(focusPreview, 200);
  });
  $("focus-start").onclick = trusted(async () => {
    if ($("focus-start").disabled) return;
    const payload = GuanacoFocus.parseInput($("focus-input").value, ctx);
    $("focus-start").disabled = true;
    try {
      await focusAction("start", { payload });
      error("");
    } finally {
      focusPreview();
    }
  });
  $("focus-previous").onclick = trusted(() => focusAction("previous"));
  $("focus-next").onclick = trusted(() => focusAction("next"));
  $("focus-jump").onclick = trusted(() => focusAction("jump"));
  $("focus-exit").onclick = trusted(() => focusAction("exit"));
  $("focus-resume").onclick = trusted(() => focusAction("resume"));
  async function start() {
    // A tab parameter is used by isolated browser tests and extension-page previews.
    // The service worker validates the target again before every read or write.
    const explicit = new URL(location.href).searchParams.get("tab");
    const tab = explicit
      ? await chrome.tabs.get(Number(explicit))
      : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    tabId = tab?.id;
    ctx = Core.context(tab?.url);
    if (!ctx) {
      $("repo").textContent = "No pull request selected";
      $("unavailable").hidden = false;
      return;
    }
    await refresh();
    setInterval(() => refresh().catch((e) => error(e.message)), 700);
  }
  start().catch((e) => {
    error(e.message);
    $("unavailable").hidden = false;
  });
})();
