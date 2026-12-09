(function () {
  "use strict";

  var KEY = "whereabouts-agent";
  var EVENTS_NOTE = "Asking where you are works in every MCP agent. Speaking up on its own, like at the parcel shop, works if {name} supports MCP Events, as ChatGPT Dot does.";

  var AGENTS = [
    {
      key: "dot", icon: "openai", menu: "Dot", by: "ChatGPT", events: true,
      name: "your dot", Name: "Your dot", my: "my dot", label: "Your dot", app: "ChatGPT", need: "ChatGPT",
      step: "In ChatGPT, open plugins, tap <strong>+</strong> and choose <strong>Add custom MCP server</strong>. Paste your page's address with <code>/mcp</code> on the end, pick <strong>OAuth</strong>, approve with your passphrase, and turn it on for your dot.",
      link: ["https://chatgpt.com/plugins", "Open ChatGPT plugins"],
      secret: "Paste it into ChatGPT and pick <strong>No authentication</strong>."
    },
    {
      key: "grok", icon: "grok", menu: "Grok Bot", by: "Grok",
      name: "Grok Bot", Name: "Grok Bot", my: "Grok Bot", label: "Grok Bot", app: "Grok Bot", need: "Grok Bot",
      step: "In Grok Bot, open <strong>Settings → Plugins</strong> and add a custom MCP server, or ask Grok Bot in chat to connect it. Use your page's address with <code>/mcp</code> on the end, then approve with OAuth and your passphrase.",
      secret: "Add it in Grok Bot with no sign-in."
    },
    {
      key: "duet", icon: "claude", menu: "Duet", by: "Claude",
      name: "Duet", Name: "Duet", my: "Duet", label: "Duet", app: "Claude", need: "Claude",
      step: "In Claude, open <strong>Settings → Connectors</strong> and add a custom connector. Paste your page's address with <code>/mcp</code> on the end, approve with OAuth and your passphrase, then turn it on for Duet.",
      link: ["https://claude.ai/settings/connectors", "Open Claude connectors"],
      secret: "Add it as a custom connector in Claude with no sign-in."
    },
    {
      key: "muse", icon: "meta", menu: "Muse", by: "Meta",
      name: "Muse", Name: "Muse", my: "Muse", label: "Muse", app: "Muse", need: "Muse",
      step: "Ask Muse in chat to add a custom connector for your page's address with <code>/mcp</code> on the end, then approve with OAuth and your passphrase.",
      secret: "Share it with Muse in chat instead."
    },
    {
      key: "agent", icon: "mcp", menu: "Any AI agent", by: "MCP",
      name: "your AI agent", Name: "Your AI agent", my: "my AI agent", label: "Your agent", app: "your AI agent", need: "an AI agent that supports MCP",
      step: "Add your page's address with <code>/mcp</code> on the end as a remote MCP server (Streamable HTTP), then sign in with OAuth 2.1 and your passphrase.",
      secret: "Use it as the server address with no sign-in."
    }
  ];
  AGENTS.forEach(function (a) {
    a.note = a.events ? "" : EVENTS_NOTE.replace("{name}", a.name);
    a.secret = "Open <em>Alternative: Secret URL</em> on your Whereabouts page and copy that link. " + a.secret;
  });

  var root = document.documentElement;
  var pick = document.querySelector("[data-agent-pick]");
  var pops = all("[data-pop]");
  var current = AGENTS[0];

  function all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function find(key) { return AGENTS.filter(function (a) { return a.key === key; })[0]; }
  function stored() {
    try { return find(localStorage.getItem(KEY)); } catch (e) { return null; }
  }
  function store(a) {
    try { localStorage.setItem(KEY, a.key); } catch (e) {}
  }

  function apply(a) {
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
    pops.forEach(function (el) { words(el, a); });
    document.title = "Whereabouts: let " + a.name + " know where you are";
    if (menu) all(".agent-opt", menu).forEach(function (o) { o.setAttribute("aria-checked", String(o.getAttribute("data-key") === a.key)); });
    document.dispatchEvent(new CustomEvent("agentchange", { detail: a.key }));
  }

  function words(el, a) {
    var list = el.getAttribute("data-pop").replace(/\{(\w+)\}/g, function (m, k) { return a[k]; }).split(" ");
    el.textContent = "";
    list.forEach(function (w, i) {
      if (i) el.appendChild(document.createTextNode(" "));
      var s = document.createElement("span");
      s.className = "w";
      s.style.setProperty("--i", i);
      s.textContent = w;
      el.appendChild(s);
    });
    el.parentElement.style.setProperty("--pop-n", list.length);
    el.classList.add("pop-ready");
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
      o.className = "agent-opt";
      o.tabIndex = -1;
      o.setAttribute("role", "menuitemradio");
      o.setAttribute("data-key", a.key);
      o.innerHTML = '<svg class="opt-ic" aria-hidden="true"><use href="#ai-' + a.icon + '"/></svg><span class="opt-name"></span><span class="opt-by"></span><svg class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
      o.querySelector(".opt-name").textContent = a.menu;
      o.querySelector(".opt-by").textContent = a.by;
      o.addEventListener("click", function () {
        store(a);
        apply(a);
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
    window.addEventListener("resize", function () { if (isOpen()) place(); });
  }

  apply(stored() || current);

  if ("IntersectionObserver" in window) {
    var popper = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("popped");
        } else if (en.boundingClientRect.top > window.innerHeight * 0.85) {
          en.target.classList.remove("popped");
        }
      });
    }, { rootMargin: "-6% 0px -30% 0px", threshold: 0.75 });
    pops.forEach(function (el) { popper.observe(el); });
  } else {
    pops.forEach(function (el) { el.classList.add("popped"); });
  }
})();
