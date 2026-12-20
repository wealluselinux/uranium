(function () {
  const THEME_KEY = "uranium_theme";
  const SEED_KEY = "uranium_seed";

  function getPreferredTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function getPreferredSeed() {
    return localStorage.getItem(SEED_KEY) || "sage";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      const icon = btn.querySelector(".material-symbols-rounded");
      if (icon) {
        icon.textContent = theme === "dark" ? "light_mode" : "dark_mode";
      }
      btn.setAttribute(
        "aria-label",
        theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
      );
    });
  }

  function applySeed(seed) {
    document.documentElement.setAttribute("data-seed", seed);
    localStorage.setItem(SEED_KEY, seed);

    document.querySelectorAll("[data-seed-btn]").forEach((btn) => {
      const isMatch = btn.getAttribute("data-seed-btn") === seed;
      btn.setAttribute("aria-pressed", String(isMatch));
    });
  }

  // Apply immediately to prevent flash
  applyTheme(getPreferredTheme());
  applySeed(getPreferredSeed());

  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(getPreferredTheme());
    applySeed(getPreferredSeed());

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const current = document.documentElement.getAttribute("data-theme");
        applyTheme(current === "dark" ? "light" : "dark");
      });
    });

    document.querySelectorAll("[data-seed-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const seed = btn.getAttribute("data-seed-btn");
        if (seed) applySeed(seed);
      });
    });
  });
})();
