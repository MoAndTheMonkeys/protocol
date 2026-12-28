(function () {
  var named = document.currentScript && document.currentScript.dataset.preload;
  var preload = named ? JSON.parse(named) : {};
  var load = function (files) {
    (files || []).forEach(function (href) {
      var link = document.createElement("link");
      link.rel = "modulepreload";
      link.href = href;
      document.head.appendChild(link);
    });
  };
  var english;
  try {
    english = localStorage.getItem("protocol:lang") === "en";
  } catch {
    english = false;
  }
  load(preload[english ? "en" : "ar"]);
  var path = location.pathname;
  if (path.indexOf("/a/") === 0) return;
  var dark;
  try {
    dark = localStorage.getItem("protocol:theme") === "dark";
  } catch {
    dark = false;
  }
  if (dark) document.documentElement.dataset.theme = "dark";
  if (!window.fetch || !window.Map) return;
  var early = (window.__protocolEarly = window.__protocolEarly || new Map());
  var read = function (url) {
    if (early.has(url)) return;
    var started = fetch(url, { credentials: "same-origin", priority: "high" });
    started.catch(function () {});
    early.set(url, started);
  };
  read("/api/me");
  if (/^\/(invite\/|console(\/|$)|two-factor\/?$|reset-password\/?$)/.test(path)) return;
  var noted;
  try {
    noted = localStorage.getItem("protocol:early");
  } catch {
    noted = null;
  }
  var opened = /^\/e\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  var id = opened && decodeURIComponent(opened[1]);
  var list = id && !opened[2];
  var event = noted === "dashboard" || (!noted && list);
  read("/api/events");
  if (noted === "dashboard" && path === "/") read("/api/overview");
  if (id && event) read("/api/events/" + id);
  if (list && event) {
    read("/api/events/" + id + "/guests");
    load(preload.list);
  }
})();
