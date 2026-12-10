(function () {
  "use strict";

  var KEY = "whereabouts-agent";

  var AGENTS = [
    {
      key: "dot", icon: "openai", menu: "Dot", by: "ChatGPT", events: true,
      name: "your Dot", Name: "Your Dot", my: "my Dot", label: "Your Dot", app: "ChatGPT", need: "ChatGPT",
      step: "In a web browser (not the mobile app), open <strong>chatgpt.com/plugins</strong>, click <strong>+</strong> and choose <strong>Add custom MCP server</strong>. Paste your page's address with <code>/mcp</code> on the end, pick <strong>OAuth</strong>, approve with your passphrase, then create and install the plugin — it'll appear in your Dot automatically. Copy the starter prompt from your Whereabouts page into your Dot to turn on proactive nudges.",
      note: "",
      link: ["https://chatgpt.com/plugins", "Open ChatGPT plugins"],
      secret: "Paste it into ChatGPT on the web and pick <strong>No authentication</strong>."
    },
    {
      key: "grok", icon: "grok", menu: "Grok Bot", by: "Grok", events: true,
      name: "Grok Bot", Name: "Grok Bot", my: "Grok Bot", label: "Grok Bot", app: "Grok Bot", need: "Grok Bot",
      step: "Ask Grok Bot in a private chat to add your page's address with <code>/mcp</code> on the end as a custom connector (or add it under <strong>Connect apps → Add a custom connector</strong> on desktop or <strong>grok.com/connectors</strong>). For proactive nudges and place reminders, create a Grok Bot routine with a <strong>Webhook trigger</strong>, save it as Active, and paste its URL and Bearer key under <strong>Push webhook (Grok Bot)</strong> on your Whereabouts page.",
      note: "",
      link: ["https://grok.com/connectors", "Open Grok connectors"],
      secret: "Add it in Grok Bot with no sign-in."
    },
    {
      key: "duet", icon: "claude", menu: "Duet", by: "Claude", disabled: true,
      reason: "Claude Duet doesn't support inbound webhooks or MCP Events yet, so Whereabouts can't wake it up proactively."
    },
    {
      key: "muse", icon: "meta", menu: "Muse", by: "Meta", disabled: true,
      reason: "Meta Muse doesn't support inbound webhooks or MCP Events yet, so Whereabouts can't wake it up proactively."
    },
    {
      key: "agent", icon: "mcp", menu: "Any AI agent", by: "MCP",
      name: "your AI agent", Name: "Your AI agent", my: "my AI agent", label: "Your agent", app: "your AI agent", need: "an AI agent that supports MCP",
      step: "Add your page's address with <code>/mcp</code> on the end as a remote MCP server (Streamable HTTP) in your agent's settings, then sign in with OAuth 2.1 and your passphrase.",
      note: "Asking where you are works in every MCP agent. Speaking up on its own works in ChatGPT Dot (MCP Events) and Grok Bot (Webhook trigger).",
      secret: "Use it as the server address with no sign-in."
    }
  ];
  var ACTIVE_AGENTS = AGENTS.filter(function (a) { return !a.disabled; });
  ACTIVE_AGENTS.forEach(function (a) {
    a.secret = "Open <em>Alternative: Secret URL</em> on your Whereabouts page and copy that link. " + a.secret;
  });

  var root = document.documentElement;
  var pick = document.querySelector("[data-agent-pick]");
  var current = ACTIVE_AGENTS[0];
  var locked = false, hovered = false;
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function find(key) { return ACTIVE_AGENTS.filter(function (a) { return a.key === key; })[0]; }
  function stored() {
    try { return find(localStorage.getItem(KEY)); } catch (e) { return null; }
  }
  function store(a) {
    try { localStorage.setItem(KEY, a.key); } catch (e) {}
  }

  function apply(a, animate) {
    current = a;
    root.setAttribute("data-agent", a.key);
    all("[data-agent-text]").forEach(function (el) { el.textContent = a[el.getAttribute("data-agent-text")]; });
    all("[data-agent-html]").forEach(function (el) {
      var html = a[el.getAttribute("data-agent-html")];
      el.innerHTML = html;
      el.hidden = !html;
    });
    all("[data-agent-link]").forEach(function (el) {
      el.hidden = !a.link;
      if (!a.link) return;
      el.href = a.link[0];
      el.textContent = a.link[1];
    });
    all(".ai use").forEach(function (u) { u.setAttribute("href", "#ai-" + a.icon); });
    document.title = "Whereabouts: add live location to " + a.name;
    if (menu) all(".agent-opt", menu).forEach(function (o) { o.setAttribute("aria-checked", String(o.getAttribute("data-key") === a.key)); });
    if (animate && pick) {
      pick.classList.remove("swap");
      void pick.offsetWidth;
      pick.classList.add("swap");
    }
    document.dispatchEvent(new CustomEvent("agentchange", { detail: a.key }));
  }

  var menu = null, opts = [];
  if (pick) {
    menu = document.createElement("div");
    menu.className = "agent-menu";
    menu.id = "agent-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Choose your AI agent");
    menu.hidden = true;
    var head = document.createElement("p");
    head.className = "agent-menu-h";
    head.setAttribute("aria-hidden", "true");
    head.textContent = "Works with";
    menu.appendChild(head);
    AGENTS.forEach(function (a) {
      var o = document.createElement("button");
      o.type = "button";
      o.className = "agent-opt" + (a.disabled ? " is-disabled" : "");
      o.tabIndex = -1;
      o.setAttribute("role", "menuitemradio");
      o.setAttribute("data-key", a.key);
      if (a.disabled) {
        o.setAttribute("aria-disabled", "true");
        o.setAttribute("aria-checked", "false");
      }
      o.innerHTML = '<svg class="opt-ic" aria-hidden="true"><use href="#ai-' + a.icon + '"/></svg><span class="opt-name"></span><span class="opt-by"></span><svg class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
      o.querySelector(".opt-name").textContent = a.menu;
      o.querySelector(".opt-by").textContent = a.by;
      if (a.disabled && a.reason) {
        var tip = document.createElement("span");
        tip.className = "opt-tip";
        tip.id = "agent-tip-" + a.key;
        tip.setAttribute("role", "tooltip");
        tip.textContent = a.reason;
        o.setAttribute("aria-describedby", tip.id);
        o.appendChild(tip);
      }
      o.addEventListener("click", function (e) {
        if (a.disabled) {
          e.preventDefault();
          all(".agent-opt.tip-open", menu).forEach(function (el) { if (el !== o) el.classList.remove("tip-open"); });
          o.classList.toggle("tip-open");
          return;
        }
        locked = true;
        store(a);
        apply(a, true);
        close(true);
      });
      menu.appendChild(o);
      opts.push(o);
    });
    document.body.appendChild(menu);
    pick.setAttribute("aria-haspopup", "menu");
    pick.setAttribute("aria-controls", menu.id);
    pick.setAttribute("aria-expanded", "false");
  }

  function place() {
    var r = pick.getBoundingClientRect();
    var sx = window.scrollX || window.pageXOffset || 0, sy = window.scrollY || window.pageYOffset || 0;
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    var w = menu.offsetWidth, h = menu.offsetHeight, gap = 10, m = 12;
    var left = Math.min(Math.max(r.left, m), vw - w - m);
    var below = r.bottom + gap + h <= vh - m || r.top - gap - h < m;
    var top = below ? r.bottom + gap : r.top - gap - h;
    menu.classList.toggle("up", !below);
    menu.classList.toggle("tip-above", left + w + 264 > vw - m);
    menu.style.left = Math.round(left + sx) + "px";
    menu.style.top = Math.round(top + sy) + "px";
  }

  function isOpen() { return menu && !menu.hidden; }
  function open(focus) {
    if (isOpen()) return;
    menu.hidden = false;
    pick.setAttribute("aria-expanded", "true");
    place();
    var at = focus === "last" ? opts.length - 1 : focus === "first" ? 0 : opts.indexOf(menu.querySelector('[aria-checked="true"]'));
    opts[Math.max(0, at)].focus();
  }
  function close(refocus) {
    if (!isOpen()) return;
    all(".agent-opt.tip-open", menu).forEach(function (el) { el.classList.remove("tip-open"); });
    menu.hidden = true;
    pick.setAttribute("aria-expanded", "false");
    if (refocus) pick.focus();
  }

  if (pick) {
    pick.addEventListener("click", function () {
      if (isOpen()) close(true);
      else open();
    });
    pick.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        open(e.key === "ArrowUp" ? "last" : "first");
      }
    });
    menu.addEventListener("keydown", function (e) {
      var i = opts.indexOf(document.activeElement), n = opts.length;
      if (e.key === "ArrowDown") opts[(i + 1) % n].focus();
      else if (e.key === "ArrowUp") opts[(i - 1 + n) % n].focus();
      else if (e.key === "Home") opts[0].focus();
      else if (e.key === "End") opts[n - 1].focus();
      else if (e.key === "Escape") close(true);
      else if (e.key === "Tab") { close(false); return; }
      else return;
      e.preventDefault();
    });
    document.addEventListener("pointerdown", function (e) {
      if (isOpen() && !menu.contains(e.target) && !pick.contains(e.target)) close(false);
    });
    pick.addEventListener("pointerenter", function () { hovered = true; });
    pick.addEventListener("pointerleave", function () { hovered = false; });
    window.addEventListener("resize", function () { if (isOpen()) place(); });
  }

  apply(stored() || current);

  if (pick) {
    setInterval(function () {
      if (locked || isOpen() || hovered || document.hidden || reducedMotion.matches) return;
      if (document.activeElement === pick) return;
      if ((window.scrollY || window.pageYOffset || 0) >= Math.min(window.innerHeight * 0.45, 320)) return;
      var i = ACTIVE_AGENTS.indexOf(current);
      apply(ACTIVE_AGENTS[(i + 1) % ACTIVE_AGENTS.length], true);
    }, 2000);
  }
})();
