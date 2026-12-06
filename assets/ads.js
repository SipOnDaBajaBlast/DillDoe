(function () {
    if (window.__dilldoeAdsLoaded) return;
    window.__dilldoeAdsLoaded = true;
    // Don't load ads inside port iframes (ports/ pages)
    if (/^\/ports\//.test(location.pathname)) return;
    // Social Bar
    var sb = document.createElement('script');
    sb.setAttribute('data-cfasync', 'false');
    sb.src = 'https://bauval.org/14/80f703045e547af72e0aa31d5b041552';
    document.body.appendChild(sb);
    // Popunder
    var pu = document.createElement('script');
    pu.setAttribute('data-cfasync', 'false');
    pu.src = 'https://abscloud.org/1/8560187bfc45e8e02543e71f9fb28155';
    document.body.appendChild(pu);
})();
