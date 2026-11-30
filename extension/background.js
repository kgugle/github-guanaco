importScripts("core.js", "focus-core.js", "security.js");
const Core = globalThis.GuanacoCore;
const Security = globalThis.GuanacoSecurity;
let queue = Promise.resolve();
let pending = 0;
const subscribers = new Set();
const subscriptionsKey = "guanacoSubscriptions";

// Content scripts get only the current PR's projected state through messages.
// They cannot read other repositories' settings or bypass write validation.
const initialized = (async () => {
  await chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  await chrome.storage.session.setAccessLevel?.({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  const stored = await chrome.storage.session.get(subscriptionsKey);
  for (const id of (Array.isArray(stored[subscriptionsKey])
    ? stored[subscriptionsKey]
    : []
  ).slice(0, Security.limits.subscribers)) {
    if (Number.isInteger(id) && id >= 0) subscribers.add(id);
  }
})();

async function subscribe(tabId) {
  subscribers.delete(tabId);
  subscribers.add(tabId);
  while (subscribers.size > Security.limits.subscribers)
    subscribers.delete(subscribers.values().next().value);
  await chrome.storage.session.set({ [subscriptionsKey]: [...subscribers] });
}

function snapshot(data, ctx, focus) {
  const settings = Security.normalizeSettings(data.settings);
  return {
    ok: true,
    ctx,
    focus,
    settings: Security.projectSettings(settings, ctx.repo),
    exceptions: Security.normalizePaths(data[`exceptions:${ctx.pr}`]),
    revision:
      Number.isSafeInteger(data.revision) && data.revision >= 0
        ? data.revision
        : 0,
  };
}

const focusKey = (tabId) => `guanacoFocus:${tabId}`;

async function getFocus(tabId, ctx) {
  const key = focusKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key];
  if (stored === undefined) return null;
  if (!Security.record(stored) || typeof stored.pr !== "string") {
    throw new Error(
      "The focus session could not be restored. Start a new guide.",
    );
  }
  if (stored?.pr !== ctx.pr) {
    const current = Security.parseContext((await chrome.tabs.get(tabId)).url);
    if (current?.pr !== ctx.pr)
      throw new Error("The pull request changed. Try again.");
    await chrome.storage.session.remove(key);
    return null;
  }
  if (
    !Security.record(stored) ||
    typeof stored.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(stored.id) ||
    typeof stored.active !== "boolean" ||
    stored.hold !== true ||
    !Number.isInteger(stored.index) ||
    stored.index < 0
  ) {
    throw new Error(
      "The focus session could not be restored. Start a new guide.",
    );
  }
  const validated = Security.validateFocusCommand(
    {
      type: "start",
      payload: stored.payload,
      returnUrl: stored.returnUrl,
      scrollY: stored.scrollY,
    },
    ctx,
  );
  if (stored.index >= validated.payload.steps.length)
    throw new Error("The focus session has an invalid step.");
  return {
    id: stored.id,
    pr: ctx.pr,
    active: stored.active,
    hold: true,
    payload: validated.payload,
    index: stored.index,
    returnUrl: validated.returnUrl,
    scrollY: validated.scrollY,
  };
}

async function readSnapshot(message, sender, request) {
  const { ctx, tabId } = request;
  const [data, focus] = await Promise.all([
    chrome.storage.local.get(["settings", "revision", `exceptions:${ctx.pr}`]),
    getFocus(tabId, ctx),
  ]);
  const fresh = await Security.requestContext(message, sender);
  if (fresh.ctx.pr !== ctx.pr)
    throw new Error("The pull request changed. Try again.");
  return snapshot(data, ctx, focus);
}

async function changeFocus(message, sender, request) {
  const { ctx, tabId, principal } = request;
  // The content controller must acquire its synchronous no-write barrier before
  // starting or ending a session. The popup cannot bypass that handshake.
  if (principal !== "content")
    throw new Error("Use the pull request focus controller.");
  const command = Security.validateFocusCommand(message.command, ctx);
  const key = focusKey(tabId);
  let next;
  if (command.type === "start") {
    if (!ctx.filesView)
      throw new Error("Open Files changed before starting a guide.");
    next = {
      id: crypto.randomUUID(),
      pr: ctx.pr,
      active: true,
      hold: true,
      payload: command.payload,
      index: 0,
      returnUrl: command.returnUrl,
      scrollY: command.scrollY,
    };
    const sessions = await chrome.storage.session.get(null);
    const others = Object.keys(sessions).filter(
      (value) => value.startsWith("guanacoFocus:") && value !== key,
    );
    if (
      others.length >= Security.limits.subscribers ||
      new TextEncoder().encode(JSON.stringify({ ...sessions, [key]: next }))
        .byteLength > Security.limits.storage
    ) {
      throw new Error(
        "Too many focus sessions. Close an old focus tab or resume automation there first.",
      );
    }
  } else if (command.type === "resume") {
    const stored = (await chrome.storage.session.get(key))[key];
    if (stored?.pr === ctx.pr && stored.active === true)
      throw new Error("Return to normal before resuming automatic viewing.");
    next = null;
  } else {
    next = await getFocus(tabId, ctx);
    if (!next || next.id !== command.id)
      throw new Error("The focus session changed. Try again.");
    if (command.type === "index") {
      if (!next.active || command.index >= next.payload.steps.length)
        throw new Error("This focus step is not available.");
      next = { ...next, index: command.index };
    } else next = { ...next, active: false, hold: true };
  }
  const fresh = await Security.requestContext(message, sender);
  if (fresh.ctx.pr !== ctx.pr)
    throw new Error("The pull request changed. Try again.");
  if (next) await chrome.storage.session.set({ [key]: next });
  else await chrome.storage.session.remove(key);
  void chrome.tabs
    .sendMessage(tabId, { channel: "guanaco:refresh" }, { frameId: 0 })
    .catch(() => {});
  return { ok: true, focus: next };
}

async function handle(message, sender) {
  await initialized;
  const request = await Security.requestContext(message, sender);
  const { ctx, tabId, principal, tab } = request;
  await subscribe(tabId);
  if (message.channel === "guanaco:focus")
    return changeFocus(message, sender, request);
  if (message.channel === "guanaco:open") {
    if (principal !== "content" || !tab.active)
      throw new Error("Open the extension from the active PR tab.");
    await chrome.action.openPopup({ windowId: tab.windowId });
    return { ok: true };
  }
  if (message.channel === "guanaco:read") {
    if (message.command !== undefined) throw new Error("Invalid read request.");
    return readSnapshot(message, sender, request);
  }
  const command = Security.validateCommand(
    message.command,
    ctx.repo,
    principal,
  );
  const stored = await chrome.storage.local.get(null);
  const updates = {};
  if (command.type === "exceptions") {
    const key = `exceptions:${ctx.pr}`;
    const current = Security.normalizePaths(stored[key]);
    const next = command.reset
      ? []
      : [...new Set([...current, ...command.paths])];
    if (next.length > Security.limits.paths)
      throw new Error("Too many PR exceptions.");
    updates[key] = next;
  } else {
    const settings = Security.normalizeSettings(stored.settings);
    if (
      command.type === "save" &&
      command.id &&
      !settings.rules.some((rule) => rule.id === command.id)
    )
      throw new Error("Rule no longer exists.");
    updates.settings = Core.update(settings, command, ctx.repo);
    Security.validateSettingsSize(updates.settings);
  }
  updates.revision =
    (Number.isSafeInteger(stored.revision) &&
    stored.revision >= 0 &&
    stored.revision < Number.MAX_SAFE_INTEGER
      ? stored.revision
      : 0) + 1;
  const next = { ...stored, ...updates };
  Security.validateStorageSize(next);
  // Re-check after awaited I/O, immediately before a mutation is dispatched.
  const fresh = await Security.requestContext(message, sender);
  if (fresh.ctx.pr !== ctx.pr)
    throw new Error("The pull request changed. Try again.");
  await chrome.storage.local.set(updates);
  return readSnapshot(message, sender, request);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    ![
      "guanaco:read",
      "guanaco:write",
      "guanaco:open",
      "guanaco:focus",
    ].includes(message?.channel)
  )
    return;
  try {
    Security.preflightMessage(message);
  } catch (error) {
    reply({ error: error.message });
    return;
  }
  if (pending >= Security.limits.pending) {
    reply({ error: "Too many pending requests. Try again." });
    return;
  }
  pending++;
  // Every read/write goes through one queue: a second tab cannot overwrite a
  // newer change with the snapshot it loaded earlier.
  queue = queue
    .catch(() => {})
    .then(() => handle(message, sender))
    .then(reply, (error) =>
      reply({ error: error.message || "Request failed." }),
    )
    .finally(() => {
      pending--;
    });
  return true;
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area !== "local") return;
  void initialized
    .then(async () => {
      await Promise.all(
        [...subscribers].map(async (tabId) => {
          try {
            await chrome.tabs.sendMessage(
              tabId,
              { channel: "guanaco:refresh" },
              { frameId: 0 },
            );
          } catch {
            subscribers.delete(tabId);
          }
        }),
      );
      await chrome.storage.session.set({
        [subscriptionsKey]: [...subscribers],
      });
    })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  // Run after queued operations, so an in-flight start cannot recreate state
  // after the close event already deleted it.
  queue = queue
    .then(async () => {
      await initialized;
      subscribers.delete(tabId);
      await chrome.storage.session.set({
        [subscriptionsKey]: [...subscribers],
      });
      await chrome.storage.session.remove(focusKey(tabId));
    })
    .catch(() => {});
});
