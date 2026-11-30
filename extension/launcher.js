// Only a launcher lives in the page. Rules and typed patterns live in the
// extension-origin popup, inaccessible to GitHub page scripts and listeners.
globalThis.GuanacoLauncher = class {
  constructor(open) {
    this.host = document.createElement("div");
    this.host.id = "github-guanaco";
    const root = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      ':host{all:initial}:host([hidden]){display:none!important}button{position:fixed;right:20px;bottom:20px;z-index:2147483646;display:flex;align-items:center;gap:7px;min-height:32px;padding:5px 12px;font:500 12px/20px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bgColor-muted,#f6f8fa);color:var(--fgColor-default,#1f2328);border:1px solid var(--borderColor-default,#d1d9e0);border-radius:6px;box-shadow:0 1px 3px #1f23281f;cursor:pointer}button:hover{background:var(--control-bgColor-hover,#eff2f5)}button:focus-visible{outline:2px solid var(--focus-outlineColor,#0969da);outline-offset:2px}';
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.textContent = "✓ Guanaco";
    this.button.setAttribute("aria-label", "Open Guanaco rules");
    this.button.onclick = (event) => {
      if (event.isTrusted) void open();
    };
    root.append(style, this.button);
    document.documentElement.append(this.host);
  }
  render(ctx, paused, changed, loading, loadPaused) {
    this.host.hidden = !ctx;
    this.button.textContent = paused
      ? "Ⅱ Guanaco · paused"
      : loading
        ? "↻ Guanaco · processing files"
        : loadPaused
          ? "Ⅱ Guanaco · continue in popup"
          : `✓ Guanaco${changed ? ` · ${changed}` : ""}`;
  }
  error(message) {
    this.button.title = message;
  }
};
