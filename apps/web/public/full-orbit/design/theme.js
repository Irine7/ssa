(() => {
  const root = document.documentElement;
  function apply(theme) {
    root.dataset.theme = theme === "light" ? "light" : "dark";
    const button = document.querySelector("#theme");
    if (button) button.textContent = theme === "light" ? "Dark" : "Light";
  }
  if (window.parent !== window && document.referrer && new URL(document.referrer).origin === location.origin) {
    const host = window.parent.document.documentElement;
    root.classList.add("embedded");
    const sync = () => apply(host.dataset.theme);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(host, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("pagehide", () => observer.disconnect());
    return;
  }
  try { apply(localStorage.getItem("ssa-theme")); } catch { apply("dark"); }
  window.addEventListener("storage", event => { if (event.key === "ssa-theme") apply(event.newValue); });
  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
    document.querySelector("#theme")?.addEventListener("click", () => {
      apply(root.dataset.theme === "light" ? "dark" : "light");
      try { localStorage.setItem("ssa-theme", root.dataset.theme); } catch { /* Local tab only. */ }
    });
  });
})();
