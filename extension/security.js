/* Validation at the service-worker boundary. Nothing here trusts page data. */
globalThis.GuanacoSecurity = (() => {
  const limits = Object.freeze({
    pattern: 256,
    rules: 200,
    repos: 200,
    paths: 3000,
    path: 4096,
    storage: 5 * 1024 * 1024,
    message: 512 * 1024,
    pending: 32,
    subscribers: 128,
  });
  const idPattern = /^[A-Za-z0-9_-]{1,80}$/;
  const repoPattern = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/;

  function record(value) {
    return (
      !!value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null)
    );
  }

  function keys(value, allowed) {
    return (
      record(value) && Object.keys(value).every((key) => allowed.includes(key))
    );
  }

  function validRepo(value) {
    return typeof value === "string" && repoPattern.test(value);
  }
  function validPath(value) {
    return (
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= limits.path &&
      !value.startsWith("/") &&
      !/[\u0000-\u001f\u007f]/.test(value) &&
      value
        .split("/")
        .every((segment) => segment && segment !== "." && segment !== "..")
    );
  }

  function validPattern(value) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > limits.pattern
    )
      return false;
    try {
      GuanacoCore.compile(value);
      return true;
    } catch {
      return false;
    }
  }

  function normalizeSettings(value) {
    const result = { rules: [], pausedRepos: [] };
    if (!record(value)) return result;
    const ids = new Set();
    for (const rule of Array.isArray(value.rules)
      ? value.rules.slice(0, limits.rules)
      : []) {
      // Never reinterpret an old regular expression as a new glob pattern.
      if (
        !record(rule) ||
        rule.kind !== "glob" ||
        typeof rule.id !== "string" ||
        !idPattern.test(rule.id) ||
        ids.has(rule.id) ||
        !validPattern(rule.pattern) ||
        (rule.scope !== "*" && !validRepo(rule.scope))
      )
        continue;
      ids.add(rule.id);
      result.rules.push({
        id: rule.id,
        kind: "glob",
        pattern: rule.pattern,
        scope: rule.scope,
        disabledRepos: [
          ...new Set(
            (Array.isArray(rule.disabledRepos) ? rule.disabledRepos : [])
              .slice(0, limits.repos)
              .filter(validRepo),
          ),
        ],
      });
    }
    result.pausedRepos = [
      ...new Set(
        (Array.isArray(value.pausedRepos) ? value.pausedRepos : [])
          .slice(0, limits.repos)
          .filter(validRepo),
      ),
    ];
    return result;
  }

  function normalizePaths(value) {
    return [
      ...new Set(
        (Array.isArray(value) ? value : [])
          .slice(0, limits.paths)
          .filter(validPath),
      ),
    ];
  }

  function projectSettings(settings, repo) {
    return {
      rules: settings.rules
        .filter((rule) => rule.scope === "*" || rule.scope === repo)
        .map((rule) => ({
          ...rule,
          disabledRepos: rule.disabledRepos.includes(repo) ? [repo] : [],
        })),
      pausedRepos: settings.pausedRepos.includes(repo) ? [repo] : [],
    };
  }

  function preflightMessage(message) {
    if (
      !keys(message, ["channel", "tabId", "repo", "pr", "command"]) ||
      (message.tabId !== undefined &&
        (!Number.isInteger(message.tabId) || message.tabId < 0)) ||
      (message.repo !== undefined &&
        (typeof message.repo !== "string" || message.repo.length > 140)) ||
      (message.pr !== undefined &&
        (typeof message.pr !== "string" || message.pr.length > 170))
    )
      throw new Error("Invalid request fields.");
    if (message.command === undefined) return;
    const command = message.command;
    if (message.channel === "guanaco:focus") {
      validateFocusCommand(command, null);
      return;
    }
    if (
      !keys(command, [
        "type",
        "id",
        "pattern",
        "scope",
        "enabled",
        "paused",
        "paths",
        "reset",
      ]) ||
      typeof command.type !== "string" ||
      command.type.length > 16 ||
      (command.id !== undefined &&
        command.id !== null &&
        (typeof command.id !== "string" || command.id.length > 80)) ||
      (command.pattern !== undefined &&
        (typeof command.pattern !== "string" ||
          command.pattern.length > limits.pattern)) ||
      (command.scope !== undefined &&
        (typeof command.scope !== "string" || command.scope.length > 140))
    )
      throw new Error("Invalid command fields.");
    for (const key of ["enabled", "paused", "reset"]) {
      if (command[key] !== undefined && typeof command[key] !== "boolean")
        throw new Error("Invalid command flag.");
    }
    if (command.paths !== undefined) {
      if (!Array.isArray(command.paths) || command.paths.length > limits.paths)
        throw new Error("Too many file exceptions.");
      let size = 0;
      for (const path of command.paths) {
        if (typeof path !== "string" || path.length > limits.path)
          throw new Error("Invalid file exception.");
        size += path.length * 2;
        if (size > limits.message) throw new Error("Request is too large.");
      }
    }
  }

  function validateCommand(command, repo, principal) {
    if (!record(command) || typeof command.type !== "string")
      throw new Error("Invalid command.");
    const allowed = {
      save: ["type", "id", "pattern", "scope"],
      toggle: ["type", "id", "enabled"],
      delete: ["type", "id"],
      pause: ["type", "paused"],
      exceptions: ["type", "paths", "reset"],
    }[command.type];
    if (!Array.isArray(allowed) || !keys(command, allowed))
      throw new Error("Invalid command fields.");
    if (
      principal === "content" &&
      (command.type !== "exceptions" || command.reset !== undefined)
    ) {
      throw new Error("Open the extension popup to change settings.");
    }
    if (command.type === "save") {
      if (
        (command.id !== undefined &&
          command.id !== null &&
          (typeof command.id !== "string" || !idPattern.test(command.id))) ||
        !validPattern(command.pattern) ||
        !["*", "repo", repo].includes(command.scope)
      )
        throw new Error("Invalid pattern or rule scope.");
      return {
        type: "save",
        id: command.id || null,
        pattern: command.pattern,
        scope: command.scope,
      };
    }
    if (command.type === "toggle" || command.type === "delete") {
      if (
        typeof command.id !== "string" ||
        !idPattern.test(command.id) ||
        (command.type === "toggle" && typeof command.enabled !== "boolean")
      ) {
        throw new Error("Invalid rule action.");
      }
      return { ...command };
    }
    if (command.type === "pause") {
      if (typeof command.paused !== "boolean")
        throw new Error("Invalid pause action.");
      return { ...command };
    }
    if (
      !Array.isArray(command.paths) ||
      command.paths.length > limits.paths ||
      !command.paths.every(validPath) ||
      (command.reset !== undefined && typeof command.reset !== "boolean") ||
      (command.reset && command.paths.length)
    ) {
      throw new Error("Invalid file exceptions.");
    }
    return {
      type: "exceptions",
      paths: [...new Set(command.paths)],
      reset: command.reset === true,
    };
  }

  function validateFocusCommand(command, ctx) {
    if (!record(command) || typeof command.type !== "string")
      throw new Error("Invalid focus command.");
    const allowed = {
      start: ["type", "payload", "returnUrl", "scrollY"],
      index: ["type", "id", "index"],
      exit: ["type", "id"],
      resume: ["type"],
    }[command.type];
    if (!Array.isArray(allowed) || !keys(command, allowed))
      throw new Error("Invalid focus command fields.");
    if (command.type === "start") {
      const payload = GuanacoFocus.validate(command.payload, ctx);
      if (
        typeof command.returnUrl !== "string" ||
        command.returnUrl.length > 8192 ||
        typeof command.scrollY !== "number" ||
        !Number.isFinite(command.scrollY) ||
        command.scrollY < 0 ||
        command.scrollY > 100000000
      ) {
        throw new Error("Invalid focus return position.");
      }
      const target = parseContext(command.returnUrl);
      if (
        !target?.filesView ||
        target.repo !== payload.repo ||
        Number(target.number) !== payload.pr ||
        (ctx && target.pr !== ctx.pr)
      ) {
        throw new Error(
          "The return URL must be a file view of this pull request.",
        );
      }
      return {
        type: "start",
        payload,
        returnUrl: new URL(command.returnUrl).href,
        scrollY: command.scrollY,
      };
    }
    if (command.type === "resume") return { type: "resume" };
    if (typeof command.id !== "string" || !idPattern.test(command.id))
      throw new Error("Invalid focus session.");
    if (
      command.type === "index" &&
      (!Number.isInteger(command.index) ||
        command.index < 0 ||
        command.index >= GuanacoFocus.LIMITS.files)
    ) {
      throw new Error("Invalid focus step.");
    }
    return { ...command };
  }

  function validateSettingsSize(settings) {
    if (
      settings.rules.length > limits.rules ||
      settings.pausedRepos.length > limits.repos ||
      settings.rules.some((rule) => rule.disabledRepos.length > limits.repos)
    )
      throw new Error("Too many saved rules or repository overrides.");
  }

  function validateStorageSize(value) {
    if (
      new TextEncoder().encode(JSON.stringify(value)).byteLength >
      limits.storage
    ) {
      throw new Error(
        "Local storage is full. Remove unused rules or clear old PR exceptions.",
      );
    }
  }

  function parseContext(url) {
    try {
      const ctx = GuanacoCore.context(url);
      return ctx && validRepo(ctx.repo) ? ctx : null;
    } catch {
      return null;
    }
  }

  function popupSender(sender) {
    try {
      const url = new URL(sender.url);
      const expected = new URL(chrome.runtime.getURL("popup.html"));
      return (
        url.protocol === expected.protocol &&
        url.host === expected.host &&
        url.pathname === expected.pathname &&
        (sender.frameId === undefined || sender.frameId === 0) &&
        (sender.origin === undefined ||
          sender.origin === `${expected.protocol}//${expected.host}`)
      );
    } catch {
      return false;
    }
  }

  async function requestContext(message, sender) {
    if (
      !record(message) ||
      sender?.id !== chrome.runtime.id ||
      (sender.documentLifecycle && sender.documentLifecycle !== "active")
    )
      throw new Error("Untrusted request.");
    const popup = popupSender(sender);
    if (!keys(message, ["channel", "tabId", "repo", "pr", "command"]))
      throw new Error("Invalid request fields.");
    const tabId = popup ? message.tabId : sender.tab?.id;
    if (!Number.isInteger(tabId) || tabId < 0)
      throw new Error("Open a GitHub pull request first.");
    if (
      !popup &&
      (sender.frameId !== 0 ||
        (sender.origin !== undefined && sender.origin !== "https://github.com"))
    )
      throw new Error("Untrusted frame.");
    if (!popup && message.tabId !== undefined && message.tabId !== tabId)
      throw new Error("Invalid target tab.");
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new Error("The pull request tab is no longer open.");
    }
    const ctx = parseContext(tab.url);
    if (!ctx) throw new Error("Open a GitHub pull request first.");
    if (!popup) {
      // Chrome may retain the original document URL after GitHub's pushState
      // navigation. Its origin authenticates the source; fresh tab metadata and
      // mandatory context claims identify the PR currently being operated on.
      let source;
      try {
        source = new URL(sender.url);
      } catch {
        throw new Error("Untrusted document.");
      }
      if (
        source.origin !== "https://github.com" ||
        source.username ||
        source.password
      )
        throw new Error("Untrusted document.");
      if (message.repo !== ctx.repo || message.pr !== ctx.pr)
        throw new Error("The pull request changed. Try again.");
    }
    if (
      (message.repo !== undefined && message.repo !== ctx.repo) ||
      (message.pr !== undefined && message.pr !== ctx.pr) ||
      (message.channel === "guanaco:write" &&
        (message.repo !== ctx.repo || message.pr !== ctx.pr))
    ) {
      throw new Error("The pull request changed. Try again.");
    }
    return { ctx, tab, tabId, principal: popup ? "popup" : "content" };
  }

  return {
    limits,
    record,
    validRepo,
    validPath,
    validPattern,
    normalizeSettings,
    normalizePaths,
    projectSettings,
    preflightMessage,
    validateCommand,
    validateFocusCommand,
    validateSettingsSize,
    validateStorageSize,
    parseContext,
    popupSender,
    requestContext,
  };
})();
