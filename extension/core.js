/* Shared by the content script, service worker, and tests. */
globalThis.GuanacoCore = (() => {
  const emptySettings = () => ({ rules: [], pausedRepos: [] });

  const LIMITS = Object.freeze({
    pattern: 256,
    alternatives: 16,
    expanded: 1024,
    path: 4096,
    cache: 3000,
    work: 250000,
  });

  function context(url) {
    if (typeof url !== "string" || url.length > 8192) return null;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (
      parsed.origin !== "https://github.com" ||
      parsed.username ||
      parsed.password
    )
      return null;
    const match = parsed.pathname.match(
      /^\/([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))\/([a-zA-Z0-9_.-]{1,100})\/pull\/([1-9]\d{0,9})(?:\/(files|changes)(?:\/[a-fA-F0-9]{7,40})?)?\/?$/,
    );
    if (!match || match[2] === "." || match[2] === "..") return null;
    const repo = `${match[1]}/${match[2]}`.toLowerCase();
    return {
      repo,
      pr: `${repo}#${match[3]}`,
      number: match[3],
      filesView: !!match[4],
    };
  }

  // Glob syntax is parsed directly. No pattern is ever executed as a RegExp.
  // Brace expansion is deliberately shallow and bounded before matching starts.
  function expand(pattern) {
    let variants = [""];
    for (let i = 0; i < pattern.length; i++) {
      const char = pattern[i];
      if (char === "[") {
        let end = i + 1;
        if (pattern[end] === "!") end++;
        if (pattern[end] === "]") end++;
        while (end < pattern.length && pattern[end] !== "]") end++;
        if (end === pattern.length)
          throw new Error("Close the character group with ].");
        const group = pattern.slice(i, end + 1);
        variants = variants.map((value) => value + group);
        i = end;
      } else if (char === "{") {
        const end = pattern.indexOf("}", i + 1);
        if (end === -1) throw new Error("Close the alternatives with }.");
        const group = pattern.slice(i + 1, end);
        if (group.includes("{") || group.includes("["))
          throw new Error(
            "Keep alternatives simple; nested groups are not supported.",
          );
        const alternatives = group.split(",");
        if (alternatives.length < 2 || alternatives.some((value) => !value))
          throw new Error("Use alternatives like {py,js}.");
        if (variants.length * alternatives.length > LIMITS.alternatives)
          throw new Error("Use at most 16 alternatives in one pattern.");
        variants = variants.flatMap((prefix) =>
          alternatives.map((value) => prefix + value),
        );
        i = end;
      } else if (char === "}" || char === "]") {
        throw new Error(
          "Use balanced groups, or [}] / []] for a literal bracket.",
        );
      } else variants = variants.map((value) => value + char);
      if (
        variants.reduce((sum, value) => sum + value.length, 0) > LIMITS.expanded
      )
        throw new Error(
          "This pattern has too many alternatives. Split it into separate rules.",
        );
    }
    return variants;
  }

  function segmentTokens(segment) {
    const chars = Array.from(segment);
    const tokens = [];
    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      if (char === "*") {
        if (tokens.at(-1)?.type !== "star") tokens.push({ type: "star" });
      } else if (char === "?") tokens.push({ type: "any" });
      else if (char === "[") {
        let end = i + 1;
        const negate = chars[end] === "!";
        if (negate) end++;
        const start = end;
        if (chars[end] === "]") end++;
        while (end < chars.length && chars[end] !== "]") end++;
        if (end === chars.length || end === start)
          throw new Error("Use a character group like [abc] or [0-9].");
        const members = chars.slice(start, end);
        const ranges = [];
        for (let j = 0; j < members.length; j++) {
          const low = members[j].codePointAt(0);
          if (j + 2 < members.length && members[j + 1] === "-") {
            const high = members[j + 2].codePointAt(0);
            if (low > high)
              throw new Error("Character ranges must be ordered, like [a-z].");
            ranges.push([low, high]);
            j += 2;
          } else ranges.push([low, low]);
        }
        tokens.push({ type: "class", negate, ranges });
        i = end;
      } else tokens.push({ type: "literal", char });
    }
    return tokens;
  }

  function spend(work, amount) {
    work.remaining -= amount;
    if (work.remaining < 0)
      throw new Error(
        "This pattern takes too much work on a file path. Simplify the pattern.",
      );
  }

  function segmentMatches(tokens, text, work) {
    const chars = Array.from(text);
    let previous = new Uint8Array(chars.length + 1);
    previous[0] = 1;
    for (const token of tokens) {
      spend(work, chars.length + 1);
      const next = new Uint8Array(chars.length + 1);
      if (token.type === "star") {
        next[0] = previous[0];
        for (let j = 1; j <= chars.length; j++)
          next[j] = previous[j] || next[j - 1];
      } else {
        for (let j = 1; j <= chars.length; j++) {
          if (!previous[j - 1]) continue;
          const char = chars[j - 1];
          if (
            token.type === "any" ||
            (token.type === "literal" && token.char === char)
          )
            next[j] = 1;
          else if (token.type === "class") {
            spend(work, token.ranges.length);
            const code = char.codePointAt(0);
            const found = token.ranges.some(
              ([low, high]) => code >= low && code <= high,
            );
            next[j] = found !== token.negate ? 1 : 0;
          }
        }
      }
      previous = next;
    }
    return previous[chars.length] === 1;
  }

  function pathMatches(segments, parts, work) {
    let previous = new Uint8Array(parts.length + 1);
    previous[0] = 1;
    for (const segment of segments) {
      spend(work, parts.length + 1);
      const next = new Uint8Array(parts.length + 1);
      if (segment === "**") {
        next[0] = previous[0];
        for (let j = 1; j <= parts.length; j++)
          next[j] = previous[j] || next[j - 1];
      } else {
        for (let j = 1; j <= parts.length; j++) {
          if (previous[j - 1])
            next[j] = segmentMatches(segment, parts[j - 1], work) ? 1 : 0;
        }
      }
      previous = next;
    }
    return previous[parts.length] === 1;
  }

  function compile(pattern) {
    if (typeof pattern !== "string" || !pattern.trim())
      throw new Error("Enter a file pattern to see matches.");
    if (pattern.length > LIMITS.pattern)
      throw new Error("Keep the pattern under 257 characters.");
    if (/[\u0000-\u001f\u007f]/.test(pattern))
      throw new Error("Use a single-line file pattern.");
    if (pattern.includes("\\"))
      throw new Error("Use / for folders. For example, tests/*.py.");
    const variants = expand(pattern).map((value) => {
      const anchored = value.includes("/");
      if (value.startsWith("/")) value = value.slice(1);
      if (value.endsWith("/")) value += "**";
      const parts = value.split("/");
      if (parts.some((part) => !part || part === "." || part === ".."))
        throw new Error(
          "Use a repository-relative path without . or .. segments.",
        );
      return {
        anchored,
        segments: parts.map((part) =>
          part === "**" ? "**" : segmentTokens(part),
        ),
      };
    });
    // Small per-pattern cache keeps repeat DOM scans cheap without retaining an
    // unbounded list of private file paths. Dynamic programming avoids backtracking.
    const cache = new Map();
    return Object.freeze({
      test(path) {
        if (typeof path !== "string" || !path || path.length > LIMITS.path)
          return false;
        if (cache.has(path)) return cache.get(path);
        const parts = path.split("/");
        if (parts.some((part) => !part || part === "." || part === ".."))
          return false;
        const work = { remaining: LIMITS.work };
        const matched = variants.some(({ anchored, segments }) =>
          pathMatches(segments, anchored ? parts : [parts.at(-1)], work),
        );
        if (cache.size >= LIMITS.cache) cache.delete(cache.keys().next().value);
        cache.set(path, matched);
        return matched;
      },
    });
  }

  function relevant(settings, repo) {
    return settings.rules.filter(
      (rule) => rule.scope === "*" || rule.scope === repo,
    );
  }

  function enabled(rule, repo) {
    return rule.kind === "glob" && !(rule.disabledRepos || []).includes(repo);
  }

  function patterns(settings, repo) {
    if (settings.pausedRepos.includes(repo)) return [];
    return relevant(settings, repo)
      .filter((rule) => enabled(rule, repo))
      .flatMap((rule) => {
        try {
          return [compile(rule.pattern)];
        } catch {
          return [];
        }
      });
  }

  function update(settings, command, repo) {
    const next = structuredClone(settings);
    if (command.type === "save") {
      compile(command.pattern);
      const existing = next.rules.find((rule) => rule.id === command.id);
      if (existing && existing.scope !== "*" && existing.scope !== repo)
        throw new Error("Rule belongs to another repository.");
      const rule = {
        id: existing?.id || crypto.randomUUID(),
        pattern: command.pattern,
        kind: "glob",
        scope: command.scope === "*" ? "*" : repo,
        disabledRepos: (existing?.disabledRepos || []).filter(
          (value) => value !== repo,
        ),
      };
      if (existing) next.rules[next.rules.indexOf(existing)] = rule;
      else next.rules.push(rule);
    } else if (command.type === "toggle" || command.type === "delete") {
      const rule = relevant(next, repo).find((rule) => rule.id === command.id);
      if (!rule) throw new Error("Rule no longer exists.");
      if (command.type === "delete")
        next.rules = next.rules.filter((item) => item.id !== rule.id);
      else
        rule.disabledRepos = command.enabled
          ? rule.disabledRepos.filter((value) => value !== repo)
          : [...new Set([...rule.disabledRepos, repo])];
    } else if (command.type === "pause") {
      next.pausedRepos = command.paused
        ? [...new Set([...next.pausedRepos, repo])]
        : next.pausedRepos.filter((value) => value !== repo);
    } else throw new Error("Unknown settings action.");
    return next;
  }

  return {
    LIMITS,
    emptySettings,
    context,
    compile,
    relevant,
    enabled,
    patterns,
    update,
  };
})();
