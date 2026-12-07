// Site-wide theme: the library page saves the choice in localStorage, and this
// file runs synchronously in <head> so every page paints with it already set.
(function () {
    var THEMES = ['frutiger', 'pink', 'ps2', 'dark', 'flesh', 'hub', 'weezer', 'modern', 'cardboard'];
    var THEME_KEY = 'dilldoe-theme';
    // A game opened inside its play page keeps its own look; the theme belongs to the page around it.
    if (window.top !== window && /[?&]embed=1\b/.test(location.search)) return;

    function apply(theme) {
        if (THEMES.indexOf(theme) === -1) return;
        document.documentElement.setAttribute('data-theme', theme);
    }

    try {
        apply(localStorage.getItem(THEME_KEY));
    } catch (error) {
        // Storage may be blocked; the Frutiger Aero default still works.
    }

    // Keep open tabs in step when the theme is changed on the library page.
    window.addEventListener('storage', function (event) {
        if (event.key === THEME_KEY) apply(event.newValue);
    });
})();
