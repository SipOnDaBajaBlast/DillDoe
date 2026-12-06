(function () {
    if (window.__dilldoeAdsLoaded) return;
    window.__dilldoeAdsLoaded = true;
    if (/^\/ports\//.test(location.pathname)) return;
    try { if (localStorage.getItem('dilldoe-ads-off') === '1') return; } catch (e) {}
    // Popunder – allow one redirect per visit, then block all further ones
    if (!sessionStorage.getItem('pu_shown')) {
        // Override window.open so the ad script can only open one tab
        var realOpen = window.open;
        var opened = false;
        window.open = function () {
            if (opened) return null;
            opened = true;
            sessionStorage.setItem('pu_shown', '1');
            return realOpen.apply(window, arguments);
        };
        var pu = document.createElement('script');
        pu.setAttribute('data-cfasync', 'false');
        pu.src = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
        document.body.appendChild(pu);
    }
})();
