/* Exact-path focus lists and revision-pinned review tours. No executable input. */
globalThis.GuanacoFocus = (() => {
  const LIMITS = Object.freeze({
    input: 65536,
    files: 100,
    steps: 10,
    path: 4096,
    title: 120,
    note: 2000,
    line: 10000000,
  });
  const repoPattern = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  function object(value) {
    return (
      !!value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null)
    );
  }
  function fields(value, allowed) {
    return (
      object(value) && Object.keys(value).every((key) => allowed.includes(key))
    );
  }
  function path(value) {
    if (
      typeof value !== "string" ||
      !value ||
      value.length > LIMITS.path ||
      value.startsWith("/") ||
      /[\u0000-\u001f\u007f]/.test(value) ||
      value.split("/").some((part) => !part || part === "." || part === "..")
    ) {
      throw new Error(
        "Use exact repository-relative file paths without empty, . or .. segments.",
      );
    }
    return value;
  }
  function title(value) {
    if (value === undefined) return "";
    if (
      typeof value !== "string" ||
      value.length > LIMITS.title ||
      /[\u0000-\u001f\u007f]/.test(value)
    ) {
      throw new Error("Keep titles on one line and at most 120 characters.");
    }
    return value;
  }
  function note(value) {
    if (value === undefined) return "";
    if (
      typeof value !== "string" ||
      value.length > LIMITS.note ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    ) {
      throw new Error("Keep each note under 2,001 characters of plain text.");
    }
    return value.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  }
  function binding(repo, pr, ctx) {
    if (
      typeof repo !== "string" ||
      !repoPattern.test(repo) ||
      [".", ".."].includes(repo.split("/")[1]) ||
      !Number.isSafeInteger(pr) ||
      pr < 1 ||
      pr > 9999999999
    )
      throw new Error(
        "Provide a repository as owner/name and a positive PR number.",
      );
    repo = repo.toLowerCase();
    if (ctx && (repo !== ctx.repo || pr !== Number(ctx.number)))
      throw new Error(
        "This guide belongs to a different repository or pull request.",
      );
    return { repo, pr };
  }
  function validate(payload, ctx = null) {
    if (
      !fields(payload, [
        "version",
        "repo",
        "pr",
        "headSha",
        "title",
        "files",
        "steps",
      ]) ||
      payload.version !== 1
    ) {
      throw new Error("Use a version 1 guide with only the documented fields.");
    }
    const target = binding(payload.repo, payload.pr, ctx);
    const hasFiles = own(payload, "files"),
      hasSteps = own(payload, "steps");
    if (hasFiles === hasSteps)
      throw new Error("Provide either files or steps, not both.");
    let headSha = payload.headSha ?? null;
    if (
      headSha !== null &&
      (typeof headSha !== "string" || !/^[a-f0-9]{40}$/i.test(headSha))
    )
      throw new Error("Use a full 40-character commit SHA.");
    if (headSha) headSha = headSha.toLowerCase();
    let steps;
    if (hasFiles) {
      if (
        !Array.isArray(payload.files) ||
        !payload.files.length ||
        payload.files.length > LIMITS.files
      )
        throw new Error("Choose between 1 and 100 files.");
      steps = [...new Set(payload.files.map(path))].map((value) => ({
        path: value,
        line: null,
        side: null,
        note: "",
        title: "",
      }));
    } else {
      if (
        !Array.isArray(payload.steps) ||
        !payload.steps.length ||
        payload.steps.length > LIMITS.files
      )
        throw new Error("A guide needs at least one step.");
      // The canonical files-mode representation must round-trip through the
      // popup, content script, and worker without turning into a line tour.
      const filesMode = payload.steps.every(
        (step) =>
          fields(step, ["path", "line", "side", "note", "title"]) &&
          own(step, "line") &&
          step.line === null &&
          own(step, "side") &&
          step.side === null &&
          step.note === "" &&
          step.title === "",
      );
      if (filesMode) {
        steps = [...new Set(payload.steps.map((step) => path(step.path)))].map(
          (value) => ({
            path: value,
            line: null,
            side: null,
            note: "",
            title: "",
          }),
        );
      } else {
        if (payload.steps.length > LIMITS.steps)
          throw new Error("Keep a review tour to at most 10 steps.");
        if (!headSha)
          throw new Error(
            "Line-specific review tours require headSha so the guide stays tied to its commit.",
          );
        steps = payload.steps.map((step) => {
          if (
            !fields(step, ["path", "line", "side", "note", "title"]) ||
            !Number.isSafeInteger(step.line) ||
            step.line < 1 ||
            step.line > LIMITS.line ||
            !["left", "right"].includes(step.side)
          )
            throw new Error(
              "Each tour step needs an exact path, a positive line number, and side left or right.",
            );
          return {
            path: path(step.path),
            line: step.line,
            side: step.side,
            note: note(step.note),
            title: title(step.title),
          };
        });
      }
    }
    const result = {
      version: 1,
      ...target,
      headSha,
      title: title(payload.title),
      steps,
    };
    if (
      JSON.stringify(payload).length > LIMITS.input ||
      JSON.stringify(result).length > LIMITS.input
    ) {
      throw new Error(
        "This guide is too large. Use fewer files or shorter notes.",
      );
    }
    return result;
  }
  function parseInput(text, ctx) {
    if (typeof text !== "string" || !text.trim())
      throw new Error("Paste file paths or a version 1 JSON guide.");
    if (text.length > LIMITS.input)
      throw new Error("Keep the guide under 65,537 characters.");
    if (/^[\s\uFEFF]*\{/.test(text)) {
      let payload;
      try {
        payload = JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        throw new Error("The JSON guide is not valid JSON.");
      }
      return validate(payload, ctx);
    }
    if (!ctx)
      throw new Error(
        "Open the target pull request before pasting file paths.",
      );
    const files = text.split(/\r?\n/).filter((value) => value.length > 0);
    return validate(
      { version: 1, repo: ctx.repo, pr: Number(ctx.number), files },
      ctx,
    );
  }
  return { LIMITS, validate, parseInput };
})();
