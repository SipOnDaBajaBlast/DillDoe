// Game library popunder: once per visit, never on the first click. Adsterra's script fires on the click after it
// loads, so it is loaded after a random 1st-4th click and fires on the 2nd-5th; after one pop-up no more open.
(function () {
    if (window.top !== window) return;
    var DONE = 'dilldoe-popunder-shown';
    try {
        if (localStorage.getItem('dilldoe-ads-off') === '1' || sessionStorage.getItem(DONE)) return;
    } catch (e) { return; }

    var loadAfter = 1 + Math.floor(Math.random() * 4), clicks = 0, opened = false;

    function markShown() {
        opened = true;
        try { sessionStorage.setItem(DONE, '1'); } catch (e) {}
    }

    function load() {
        var realOpen = window.open;
        window.open = function () {
            if (opened) return null;
            markShown();
            return realOpen.apply(window, arguments);
        };
        // A pop-up that opens without window.open still takes focus from this tab.
        window.addEventListener('blur', function () { if (!opened) markShown(); }, { once: true });
        var script = document.createElement('script');
        script.setAttribute('data-cfasync', 'false');
        script.src = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
        document.body.appendChild(script);
    }

    document.addEventListener('click', function onClick() {
        if (++clicks < loadAfter) return;
        document.removeEventListener('click', onClick, true);
        load();
    }, true);
})();
