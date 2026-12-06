(function () {
    if (window.__dilldoeAdsLoaded) return;
    window.__dilldoeAdsLoaded = true;
    if (/^\/ports\//.test(location.pathname)) return;
    // Social Bar – show on ~40% of page loads so it isn't always there
    if (Math.random() < 0.4) {
        var sb = document.createElement('script');
        sb.setAttribute('data-cfasync', 'false');
        sb.src = 'https://bauval.org/14/80f703045e547af72e0aa31d5b041552';
        document.body.appendChild(sb);
    }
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
