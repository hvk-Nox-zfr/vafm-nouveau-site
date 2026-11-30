/* ==========================================================================
   VAFM — Mode Présentation (presentation.js)
   Vue du SPA qui regroupe toute la partie « 3D / intro » du site :
   - l'intro animée (vafm-intro.css / vafm-intro.js) ;
   - l'animation 3D au scroll (scroll3d.css / scroll3d.js).
   Rien de tout ça n'est chargé sur l'accueil normal : les fichiers ne sont
   téléchargés qu'au premier clic sur « Présentation ». Pas de rechargement
   de page, donc le lecteur radio continue de jouer.
   Retour du navigateur, Échap ou « Quitter » ramènent à l'accueil classique
   (l'intro et la 3D sont alors retirées de la page).
   ========================================================================== */
(function () {
    'use strict';

    var KEY = 'vafmPresentation';
    var active = false;
    var assets = null;
    var pill = null;

    function loadCss(href) {
        return new Promise(function (resolve) {
            var l = document.createElement('link');
            l.rel = 'stylesheet';
            l.href = href;
            l.onload = l.onerror = resolve;
            document.head.appendChild(l);
        });
    }

    function loadJs(src) {
        return new Promise(function (resolve) {
            var s = document.createElement('script');
            s.src = src;
            s.onload = s.onerror = resolve;
            document.head.appendChild(s);
        });
    }

    function loadAssets() {
        if (!assets) {
            assets = Promise.all([
                loadCss('/vafm-intro.css?v=1'),
                loadCss('/scroll3d.css?v=1'),
                loadJs('/vafm-intro.js?v=2'),
                loadJs('/scroll3d.js?v=2')
            ]);
        }
        return assets;
    }

    function showPill() {
        if (pill) return;
        pill = document.createElement('button');
        pill.type = 'button';
        pill.id = 'presentation-exit';
        pill.textContent = '✕ Quitter la présentation';
        pill.addEventListener('click', function () { closePresentation(); });
        document.body.appendChild(pill);
    }

    function hidePill() {
        if (pill && pill.parentNode) pill.parentNode.removeChild(pill);
        pill = null;
    }

    function isVisible(id) {
        var el = document.getElementById(id);
        return !!el && el.style.display !== 'none' && el.offsetParent !== null;
    }

    function stopAll() {
        if (window.VAFM_SCROLL3D) window.VAFM_SCROLL3D.stop();
        if (window.VAFM_INTRO_CTRL) window.VAFM_INTRO_CTRL.stop();
    }

    function enter() {
        if (active) return;
        active = true;

        if (typeof closeNavDrawer === 'function') closeNavDrawer();

        // Si on est sur la page Actus / Animateurs / un article, on revient d'abord à l'accueil
        if ((isVisible('news-page-spa') || isVisible('team-page-spa') || isVisible('article-modal')) &&
            typeof goHome === 'function') {
            try { goHome(); } catch (e) { /* non bloquant */ }
        }

        try { history.pushState((function () { var o = {}; o[KEY] = true; return o; })(), ''); } catch (e) { /* non bloquant */ }
        document.documentElement.classList.add('presentation-mode');
        window.scrollTo(0, 0);
        showPill();

        loadAssets().then(function () {
            if (!active) return;
            // L'intro d'abord (elle s'insère tout en haut de la page), puis la 3D des sections
            if (window.VAFM_INTRO_CTRL) window.VAFM_INTRO_CTRL.start();
            window.scrollTo(0, 0);
            setTimeout(function () {
                if (active && window.VAFM_SCROLL3D) window.VAFM_SCROLL3D.start();
            }, 60);
        });
    }

    function leave(fromPopState) {
        if (!active) return;
        active = false;
        stopAll();
        document.documentElement.classList.remove('presentation-mode');
        hidePill();
        window.scrollTo(0, 0);
        if (!fromPopState && history.state && history.state[KEY]) history.back();
    }

    window.openPresentation = enter;
    window.closePresentation = function () { leave(false); };

    window.addEventListener('popstate', function (e) {
        if (active && !(e.state && e.state[KEY])) leave(true);
    });
    document.addEventListener('keydown', function (e) {
        if (active && e.key === 'Escape') leave(false);
    });
})();