// Local guide UI. Native GitHub owns every diff and every review control.
globalThis.GuanacoFocusView = class {
  constructor(action) {
    this.host = document.createElement("div");
    this.host.id = "github-guanaco-focus";
    this.host.hidden = true;
    const root = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host{all:initial}:host([hidden]){display:none!important}
      aside{box-sizing:border-box;position:fixed;right:16px;top:88px;bottom:64px;width:clamp(350px,27vw,440px);z-index:2147483645;overflow:hidden;display:flex;flex-direction:column;background:var(--bgColor-default,#fff);color:var(--fgColor-default,#1f2328);border:1px solid var(--borderColor-default,#d1d9e0);border-radius:12px;box-shadow:0 8px 24px #1f232824;font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      header,.body,footer{padding:16px 20px;display:flex;flex-direction:column;gap:12px}header{flex:none;border-bottom:1px solid var(--borderColor-muted,#d8dee4)}.body{min-height:0;overflow:auto;overscroll-behavior:contain;flex:1}footer{flex:none;border-top:1px solid var(--borderColor-muted,#d8dee4);gap:10px}
      h2,h3,p{margin:0}h2{font-size:16px;line-height:1.45}h3{font-size:15px;line-height:1.5}.muted{color:var(--fgColor-muted,#59636e);font-size:12px;line-height:1.5}.path{overflow-wrap:anywhere;font:11px/1.6 ui-monospace,SFMono-Regular,monospace}.note{white-space:pre-wrap;overflow-wrap:anywhere}.status{padding:10px;border-radius:6px;background:var(--bgColor-muted,#f6f8fa);font-size:12px;line-height:1.5}nav{display:flex;gap:8px;flex-wrap:wrap}button,select{box-sizing:border-box;min-height:32px;border:1px solid var(--borderColor-default,#d1d9e0);border-radius:6px;background:var(--bgColor-muted,#f6f8fa);color:inherit;padding:5px 10px;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}button:hover{background:var(--control-bgColor-hover,#eff2f5)}button:disabled{opacity:.45;cursor:default}button:focus-visible,select:focus-visible{outline:2px solid var(--focus-outlineColor,#0969da);outline-offset:2px}select{width:100%;font-size:12px}.exit{width:100%;font-weight:600}.badge{font-size:11px;color:var(--fgColor-accent,#0969da);font-weight:600;letter-spacing:.03em}.jump{margin-left:auto}.note[hidden],h3[hidden]{display:none}
      @media(max-width:1000px){aside{left:12px;right:12px;top:auto;bottom:12px;width:auto;height:42vh;max-height:440px}header{padding:10px 14px;gap:5px}header .badge{display:none}h2{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}header select{display:none}.body{padding:12px 14px}footer{padding:10px 14px;display:grid;grid-template-columns:1fr auto;align-items:center}footer .muted{display:none}.exit{width:auto}.jump{margin-left:0}}
      @media(max-width:550px){footer{grid-template-columns:1fr}.exit{width:100%}}
    `;
    this.panel = document.createElement("aside");
    this.panel.setAttribute("aria-label", "Guanaco review guide");
    const make = (tag, cls, parent = this.body) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      parent.append(el);
      return el;
    };
    this.header = make("header", null, this.panel);
    this.body = make("div", "body", this.panel);
    this.footer = make("footer", null, this.panel);
    make("div", "badge", this.header).textContent = "LOCAL REVIEW GUIDE";
    this.title = make("h2", null, this.header);
    this.progress = make("p", "muted", this.header);
    this.select = make("select", null, this.header);
    this.select.setAttribute("aria-label", "Review step");
    this.select.onchange = (e) => {
      if (e.isTrusted) void action("index", Number(this.select.value));
    };
    this.path = make("p", "path");
    this.anchor = make("p", "muted");
    this.status = make("p", "status");
    this.heading = make("h3");
    this.note = make("p", "note");
    const button = (label, kind, parent = this.panel) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = (e) => {
        if (e.isTrusted) void action(kind);
      };
      parent.append(b);
      return b;
    };
    const nav = make("nav", null, this.footer);
    nav.setAttribute("aria-label", "Guide navigation");
    this.previous = button("Previous", "previous", nav);
    this.next = button("Next", "next", nav);
    this.jump = button("Jump to code", "jump", nav);
    this.jump.className = "jump";
    make("p", "muted", this.footer).textContent =
      "Local notes only. Automatic viewing is paused; native Viewed controls remain your choice.";
    this.exit = button("Return to normal view", "exit", this.footer);
    this.exit.className = "exit";
    root.append(style, this.panel);
    document.documentElement.append(this.host);
    this.layout = document.createElement("style");
    this.layout.textContent =
      "@media(min-width:1001px){body{margin-right:calc(clamp(350px,27vw,440px) + 32px)!important}} @media(max-width:1000px){body{padding-bottom:calc(42vh + 28px)!important}#github-guanaco{display:none!important}} [data-guanaco-anchor]{outline:2px solid var(--borderColor-accent-emphasis,#0969da)!important;outline-offset:-2px;background:var(--bgColor-accent-muted,#ddf4ff)!important}";
  }
  codeViewportBottom() {
    return innerWidth <= 1000 && !this.host.hidden
      ? this.panel.getBoundingClientRect().top
      : innerHeight;
  }
  render(state, info) {
    this.host.hidden = !state?.active;
    if (!state?.active) {
      this.layout.remove();
      return;
    }
    if (!this.layout.isConnected) document.documentElement.append(this.layout);
    const p = state.payload,
      step = p.steps[state.index];
    this.title.textContent = p.title || "Focused review";
    this.progress.textContent = `${step.line ? "Step" : "File"} ${state.index + 1} of ${p.steps.length}`;
    const signature = JSON.stringify(
      p.steps.map((s) => [s.path, s.title, s.line]),
    );
    if (signature !== this.signature) {
      this.signature = signature;
      this.select.replaceChildren(
        ...p.steps.map((s, i) => {
          const o = document.createElement("option");
          o.value = String(i);
          o.textContent = `${i + 1}. ${s.title || s.path.split("/").pop()}${s.line ? ` · ${s.side === "left" ? "L" : "R"}${s.line}` : ""}`;
          return o;
        }),
      );
    }
    this.select.value = String(state.index);
    this.path.textContent = step.path;
    this.anchor.textContent = step.line
      ? `${step.side === "right" ? "New" : "Old"} file · line ${step.line} · ${p.headSha.slice(0, 8)}`
      : p.headSha
        ? `Revision ${p.headSha.slice(0, 8)}`
        : "Exact-path review";
    this.status.textContent = info.message || "Loading native diff…";
    this.heading.textContent = step.title;
    this.note.textContent = step.note;
    this.heading.hidden = (!info.verified && !info.retained) || !step.title;
    this.note.hidden = (!info.verified && !info.retained) || !step.note;
    this.jump.disabled = false;
    this.previous.disabled = state.index === 0;
    this.next.disabled = state.index === p.steps.length - 1;
  }
};
