/* ==========================================================================
   VAFM — Hit de l'année (hit.js)
   --------------------------------------------------------------------------
   - 12 titres avec leur jaquette, 1 vote par compte VAFM (définitif),
     clôture le 31/12/2026 à 23h59.
   - Sélection → carte qui se retourne en 3D + barre de confirmation.
   - Confirmation → animation plein écran (jaquette en 3D, anneaux, confettis).
   - Après le vote : classement + pourcentages en direct sur chaque titre.

   Jaquettes : récupérées automatiquement via l'API de recherche iTunes
   (gratuite, sans clé) puis gardées en cache dans le navigateur.
   Pour imposer une image, renseigne le champ `cover` du titre ci-dessous
   (ex. cover: '/img/hits/pile.jpg').

   Backend PocketBase (tout se configure dans le dashboard) :
     GET  /api/collections/hits_stats/records  → totaux par titre (collection "View")
     GET  /api/collections/hits_votes/records  → mon vote (règle : user = moi)
     POST /api/collections/hits_votes/records  → { user, track }
   Si la collection n'existe pas encore, le sondage tourne en "mode aperçu"
   (rien n'est envoyé au serveur, un badge l'indique).
   ========================================================================== */
(function () {
    'use strict';

    var TRACKS = [
        { id: 1,  title: 'Réanymé',            artist: 'Tayc & Anyme',         cover: '' },
        { id: 2,  title: 'Melodrama',          artist: 'Disiz & Théodora',     cover: '' },
        { id: 3,  title: 'Pilé',               artist: 'Mauvais Djo',          cover: '' },
        { id: 4,  title: 'Été avec toi',       artist: 'Adèle Castillon',      cover: '' },
        { id: 5,  title: 'Sur la piste',       artist: 'Eva',                  cover: '' },
        { id: 6,  title: 'Tant pis pour elle', artist: 'Charlotte Cardin',     cover: '' },
        { id: 7,  title: 'Dai dai',            artist: 'Shakira & Burna Boy',  cover: '' },
        { id: 8,  title: 'Dracula',            artist: 'Tame Impala & Jennie', cover: '' },
        { id: 9,  title: 'What You Want',      artist: 'Angele & Justice',     cover: '' },
        { id: 10, title: 'Fever Dream',        artist: 'Alex Warren',          cover: '' },
        { id: 11, title: 'I Just Might',       artist: 'Bruno Mars',           cover: '' },
        { id: 12, title: 'End of Beginning',   artist: 'Djo',                  cover: '' }
    ];

    var END = new Date('2026-12-31T23:59:59+01:00').getTime();
    var API = (typeof POCKETBASE_URL !== 'undefined') ? POCKETBASE_URL : 'https://api.vafmlaradio.fr';
    var DEMO_KEY = 'vafm_hit_demo';
    var COVER_KEY = 'vafm_hit_covers_v1';
    var CROWN = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.5 8l4.6 4L12 4l4.9 8 4.6-4-1.8 10H4.3z"/><rect x="4.3" y="19.6" width="15.4" height="1.8" rx=".6"/></svg>';
    var CONFETTI = ['#E61E2A', '#121212', '#ff8a00', '#ff5a64', '#ffc83d', '#E61E2A'];

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var fine = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    var S = { counts: {}, myVote: null, demo: false, picked: null, userId: null, busy: false, lastOrder: '' };
    var N = {};
    var cardNodes = {}, rowNodes = {}, coverImgs = {};

    /* ------------------------------ Utilitaires ------------------------------ */
    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function crown(cls) { var s = el('span', cls); s.innerHTML = CROWN; return s; }
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function ended() { return Date.now() >= END; }
    function trackById(id) { for (var i = 0; i < TRACKS.length; i++) if (TRACKS[i].id === id) return TRACKS[i]; return null; }

    function getUser() {
        try {
            if (typeof appState !== 'undefined' && appState && appState.currentUser) {
                var u = appState.currentUser;
                return u.record || u;
            }
        } catch (e) { /* non bloquant */ }
        try {
            var raw = localStorage.getItem('pocketbase_auth');
            if (raw) { var p = JSON.parse(raw); return p.record || p.model || null; }
        } catch (e2) { /* non bloquant */ }
        return null;
    }
    function headers(json) {
        if (typeof getAuthHeaders === 'function') return getAuthHeaders(json);
        var h = {};
        try {
            var t = JSON.parse(localStorage.getItem('pocketbase_auth') || '{}').token;
            if (t) h.Authorization = 'Bearer ' + t;
        } catch (e) { /* non bloquant */ }
        if (json) h['Content-Type'] = 'application/json';
        return h;
    }
    function total() { var t = 0; for (var k in S.counts) t += S.counts[k] || 0; return t; }
    function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f'); }
    function pct(id) { var t = total(); return t ? (S.counts[id] || 0) * 100 / t : 0; }
    function fmtPct(p) { return (Math.round(p * 10) / 10).toString().replace('.', ',') + ' %'; }
    function leaderId() {
        var best = null, max = 0;
        TRACKS.forEach(function (t) { var c = S.counts[t.id] || 0; if (c > max) { max = c; best = t.id; } });
        return best;
    }
    function canSeeStats() { return ended() || S.myVote != null; }

    function toast(msg) {
        if (!N.toast) { N.toast = el('div', 'hit-toast'); document.body.appendChild(N.toast); }
        N.toast.textContent = msg;
        N.toast.classList.add('is-open');
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { N.toast.classList.remove('is-open'); }, 3600);
    }

    function countUp(node, to, dur, fmtFn) {
        var from = Number(node.__v || 0);
        node.__v = to;
        if (reduce || from === to) { node.textContent = fmtFn(to); return; }
        var t0 = performance.now();
        (function step(now) {
            var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
            node.textContent = fmtFn(from + (to - from) * e);
            if (k < 1) requestAnimationFrame(step);
        })(t0);
    }

    /* ------------------------------ Jaquettes ------------------------------ */
    function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''); }

    function jsonp(url) {
        return new Promise(function (resolve, reject) {
            var cb = '__hitcb' + Math.random().toString(36).slice(2), s = document.createElement('script');
            var timer = setTimeout(function () { cleanup(); reject(new Error('timeout')); }, 8000);
            function cleanup() { clearTimeout(timer); delete window[cb]; if (s.parentNode) s.parentNode.removeChild(s); }
            window[cb] = function (d) { cleanup(); resolve(d); };
            s.onerror = function () { cleanup(); reject(new Error('jsonp')); };
            s.src = url + '&callback=' + cb;
            document.head.appendChild(s);
        });
    }
    function getJson(url) {
        return fetch(url).then(function (r) { if (!r.ok) throw new Error('http'); return r.json(); }).catch(function () { return jsonp(url); });
    }

    function lookupCover(t) {
        var term = t.artist.replace(/&/g, ' ') + ' ' + t.title;
        var url = 'https://itunes.apple.com/search?media=music&entity=song&limit=10&country=fr&term=' + encodeURIComponent(term);
        return getJson(url).then(function (j) {
            var res = (j && j.results) || [], nt = norm(t.title), na = norm(t.artist.split(/&|,| feat/i)[0]);
            var best = null, i, r;
            for (i = 0; i < res.length && !best; i++) { r = res[i]; if (norm(r.trackName) === nt && norm(r.artistName).indexOf(na) !== -1) best = r; }
            for (i = 0; i < res.length && !best; i++) { r = res[i]; if (norm(r.trackName).indexOf(nt) !== -1 && norm(r.artistName).indexOf(na) !== -1) best = r; }
            for (i = 0; i < res.length && !best; i++) { r = res[i]; if (norm(r.trackName).indexOf(nt) !== -1) best = r; }
            return best && best.artworkUrl100 ? best.artworkUrl100.replace(/\/\d+x\d+(bb)?\./, '/640x640bb.') : null;
        });
    }

    function coverEl(t) {
        var c = el('span', 'hit-cover');
        c.appendChild(el('span', 'hit-cover-ph', pad(t.id)));
        var img = document.createElement('img');
        img.alt = ''; img.decoding = 'async'; img.draggable = false;
        img.addEventListener('load', function () { img.classList.add('is-loaded'); c.classList.add('is-ready'); });
        img.addEventListener('error', function () { img.removeAttribute('src'); });
        c.appendChild(img);
        if (t.cover) img.src = t.cover;
        (coverImgs[t.id] = coverImgs[t.id] || []).push(img);
        c.__img = img;
        return c;
    }
    function setCover(t, url) {
        t.cover = url;
        (coverImgs[t.id] || []).forEach(function (img) { if (img.getAttribute('src') !== url) img.src = url; });
    }

    function loadCovers() {
        var cache = {};
        try { cache = JSON.parse(localStorage.getItem(COVER_KEY) || '{}'); } catch (e) { cache = {}; }
        var todo = [];
        TRACKS.forEach(function (t) {
            if (t.cover) return;
            if (cache[t.id]) setCover(t, cache[t.id]); else todo.push(t);
        });
        todo.forEach(function (t, i) {
            setTimeout(function () {
                lookupCover(t).then(function (url) {
                    if (!url) return;
                    setCover(t, url);
                    cache[t.id] = url;
                    try { localStorage.setItem(COVER_KEY, JSON.stringify(cache)); } catch (e) { /* non bloquant */ }
                }).catch(function () { /* placeholder conservé */ });
            }, i * 220);
        });
    }

    /* ------------------------------ Données ------------------------------ */
    function demoLoad() { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || '{}'); } catch (e) { return {}; } }
    function demoSave(v) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(v)); } catch (e) { /* non bloquant */ } }

    function fetchStats() {
        if (S.demo) {
            var d = demoLoad(); S.counts = {};
            if (d.vote) S.counts[d.vote] = 1;
            return Promise.resolve();
        }
        return fetch(API + '/api/collections/hits_stats/records?perPage=50', { cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) { S.statsMissing = r.status; try { console.warn('[hit] hits_stats HTTP ' + r.status + ' sur ' + r.url); } catch (e) { /* non bloquant */ } return null; }
                S.statsMissing = false;
                return r.json();
            })
            .then(function (j) {
                if (j && j.items) {
                    S.counts = {};
                    j.items.forEach(function (it) { S.counts[Number(it.track)] = Number(it.total) || 0; });
                }
            })
            .catch(function () { /* on garde les derniers chiffres connus */ });
    }

    function probe() {
        return fetch(API + '/api/collections/hits_votes/records?perPage=1', { headers: headers(false), cache: 'no-store' })
            .then(function (r) { if (r.status === 404) S.demo = true; })
            .catch(function () { /* réseau : on ne bascule pas en aperçu */ });
    }

    function fetchMyVote() {
        var u = getUser();
        S.userId = u ? u.id : null;
        if (!u) { S.myVote = null; return Promise.resolve(); }
        if (S.demo) { S.myVote = demoLoad().vote || null; return Promise.resolve(); }
        var f = encodeURIComponent('user="' + u.id + '"');
        return fetch(API + '/api/collections/hits_votes/records?perPage=1&filter=' + f, { headers: headers(false), cache: 'no-store' })
            .then(function (r) {
                if (r.status === 404) { S.demo = true; S.myVote = demoLoad().vote || null; return null; }
                if (!r.ok) return null;
                return r.json();
            })
            .then(function (j) { if (j && j.items) S.myVote = j.items.length ? Number(j.items[0].track) : null; })
            .catch(function () { /* non bloquant */ });
    }

    // Le site garde la session en localStorage sans la vérifier : si le jeton a expiré,
    // l'interface se croit connectée mais PocketBase traite la requête comme anonyme
    // et refuse la création du vote (HTTP 400 « Failed to create record »).
    // On renouvelle donc le jeton juste avant de voter. Ne rejette jamais.
    function refreshSession() {
        S.sessionBad = false;
        var raw = null;
        try { raw = JSON.parse(localStorage.getItem('pocketbase_auth') || 'null'); } catch (e) { raw = null; }
        if (!raw || !raw.token) return Promise.resolve();
        return fetch(API + '/api/collections/users/auth-refresh', { method: 'POST', headers: headers(true), body: '{}' })
            .then(function (r) {
                if (!r.ok) { S.sessionBad = true; return null; }
                return r.json();
            })
            .then(function (data) {
                if (!data || !data.token) return;
                try { localStorage.setItem('pocketbase_auth', JSON.stringify(data)); } catch (e) { /* non bloquant */ }
                var rec = data.record || data.model;
                if (rec && typeof appState !== 'undefined' && appState) appState.currentUser = rec;
                if (rec) S.userId = rec.id;
            })
            .catch(function () { /* réseau : on laisse le vote tenter sa chance */ });
    }

    function sendVote(trackId) {
        var u = getUser();
        if (!u) return Promise.reject(new Error('login'));
        if (S.demo) return new Promise(function (res) { setTimeout(function () { demoSave({ vote: trackId }); res(); }, 350); });
        return fetch(API + '/api/collections/hits_votes/records', {
            method: 'POST', headers: headers(true), body: JSON.stringify({ user: u.id, track: trackId })
        }).then(function (r) {
            if (r.ok) return;
            if (r.status === 404) throw new Error('missing');
            if (r.status === 401 || r.status === 403) throw new Error('auth');
            return r.json().catch(function () { return {}; }).then(function (j) {
                try { console.error('[hit] vote refusé', r.status, j); } catch (e) { /* non bloquant */ }
                try { console.warn('[hit] envoyé : { user: ' + u.id + ', track: ' + trackId + ' } — si data est vide, la « Create rule » de hits_votes a refusé la requête (session expirée, vote déjà enregistré ou règle trop stricte).'); } catch (e) { /* non bloquant */ }
                var e = new Error('refused');
                e.dup = !!(j && j.data && j.data.user && j.data.user.code === 'validation_not_unique');
                e.detail = (j && j.message ? j.message : '') + (j && j.data ? ' ' + JSON.stringify(j.data) : '');
                throw e;
            });
        });
    }

    /* ------------------------------ Construction ------------------------------ */
    function build() {
        var root = document.getElementById('hit-root');
        if (!root || root.__hit) return;
        root.__hit = true;
        root.classList.add('hit-stage');

        var hero = el('div', 'hit-hero');
        // formes de fête flottantes
        var shapes = [['c', 12, 8, 14], ['t', 6, 70, 0], ['r', 20, 14, 8], ['c', 8, 88, 22], ['t', 24, 92, 0], ['r', 16, 4, 66], ['c', 10, 94, 70], ['t', 8, 10, 86], ['r', 18, 90, 88], ['c', 7, 50, 3]];
        shapes.forEach(function (s, i) {
            var d = el('i', 'hit-deco ' + (s[0] === 'r' ? '' : s[0]));
            var col = CONFETTI[i % CONFETTI.length];
            d.style.left = s[2] + '%'; d.style.top = s[3] + '%';
            d.style.width = s[1] + 'px'; d.style.height = (s[0] === 'r' ? s[1] * 0.45 : s[1]) + 'px';
            d.style.background = col; d.style.setProperty('--dc', col);
            d.style.setProperty('--r0', (i * 37 % 90) + 'deg');
            d.style.animationDelay = (-i * 0.8) + 's'; d.style.animationDuration = (6 + (i % 4)) + 's';
            if (s[0] === 'r') d.style.borderRadius = '3px';
            hero.appendChild(d);
        });

        var kick = el('span', 'hit-kicker'); kick.appendChild(el('i')); kick.appendChild(document.createTextNode('Événement VAFM · 2026'));
        hero.appendChild(kick);
        var h = el('h3', 'hit-title'); h.appendChild(document.createTextNode('Quel sera le ')); h.appendChild(el('span', '', 'hit de l\u2019année')); h.appendChild(document.createTextNode(' ?'));
        hero.appendChild(h);
        hero.appendChild(el('p', 'hit-sub', '12 titres en compétition. Vote pour ton préféré : le 31 décembre, le morceau qui a le plus de votes devient le hit de l\u2019année VAFM.'));

        N.cd = el('div', 'hit-countdown');
        [['j', 'jours'], ['h', 'heures'], ['min', 'min'], ['s', 'sec']].forEach(function (u) {
            var b = el('div', 'hit-cd-box'), v = el('b', '', '--');
            b.appendChild(v); b.appendChild(el('small', '', u[1]));
            N['cd_' + u[0]] = v; N.cd.appendChild(b);
        });
        hero.appendChild(N.cd);
        N.cdLabel = el('p', 'hit-cd-label', 'avant la clôture des votes · 31 décembre à minuit');
        hero.appendChild(N.cdLabel);
        N.status = el('div', 'hit-status'); hero.appendChild(N.status);
        root.appendChild(hero);

        N.winner = el('div', 'hit-winner'); N.winner.hidden = true; root.appendChild(N.winner);
        var demoWrap = el('div'); demoWrap.style.textAlign = 'center';
        N.demo = el('div', 'hit-demo-badge', 'MODE APERÇU · les votes ne sont pas enregistrés'); N.demo.hidden = true;
        demoWrap.appendChild(N.demo); root.appendChild(demoWrap);

        N.grid = el('div', 'hit-grid'); root.appendChild(N.grid);
        TRACKS.forEach(function (t) { N.grid.appendChild(buildCard(t)); });

        N.results = el('div', 'hit-results'); N.results.hidden = true;
        var rh = el('div', 'hit-results-head');
        var rt = el('h3'); rt.appendChild(el('span', 'hit-live')); rt.appendChild(document.createTextNode('Classement en direct'));
        N.total = el('span', 'hit-total', ''); rh.appendChild(rt); rh.appendChild(N.total);
        N.results.appendChild(rh);
        N.rows = el('div', 'hit-rows'); N.results.appendChild(N.rows);
        TRACKS.forEach(function (t) { N.rows.appendChild(buildRow(t)); });
        root.appendChild(N.results);

        N.confirm = el('div', 'hit-confirm'); N.confirm.setAttribute('role', 'dialog');
        var ctext = el('div'); N.confirmName = el('b'); ctext.appendChild(N.confirmName); ctext.appendChild(el('small', '', 'Un seul vote par compte, définitif.'));
        var cact = el('div', 'hit-confirm-actions');
        var cancel = el('button', 'hit-btn ghost', 'Annuler'); cancel.type = 'button'; cancel.addEventListener('click', unpick);
        N.confirmBtn = el('button', 'hit-btn', 'Je vote !'); N.confirmBtn.type = 'button'; N.confirmBtn.addEventListener('click', confirmVote);
        cact.appendChild(cancel); cact.appendChild(N.confirmBtn);
        N.confirm.appendChild(ctext); N.confirm.appendChild(cact);
        document.body.appendChild(N.confirm);

        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') unpick(); });
    }

    function buildCard(t) {
        var b = el('button', 'hit-card'); b.type = 'button';
        b.setAttribute('aria-label', 'Voter pour ' + t.title + ' de ' + t.artist);
        var f = el('span', 'hit-card-face');
        var cv = coverEl(t);
        cv.appendChild(el('span', 'hit-card-num', 'N°' + pad(t.id)));
        cv.appendChild(el('span', 'hit-card-badge', 'Ton vote'));
        cv.appendChild(crown('hit-card-crown'));
        cv.appendChild(el('span', 'hit-sheen'));
        f.appendChild(cv);
        var tx = el('span', 'hit-card-text'); tx.appendChild(el('span', 'hit-card-name', t.title)); tx.appendChild(el('span', 'hit-card-artist', t.artist));
        f.appendChild(tx);
        var st = el('span', 'hit-card-stat'), bar = el('span', 'hit-card-bar'), fill = el('i'), pc = el('span', 'hit-card-pct', '0 %');
        bar.appendChild(fill); st.appendChild(bar); st.appendChild(pc); f.appendChild(st);
        b.appendChild(f);
        b.__pct = pc; b.__fill = fill;

        b.addEventListener('click', function () { onCard(t, b); });
        if (fine) {
            b.addEventListener('pointermove', function (e) {
                if (S.picked != null) return;
                var r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
                b.style.setProperty('--ry', ((x - .5) * 20) + 'deg');
                b.style.setProperty('--rx', ((.5 - y) * 20) + 'deg');
                b.style.setProperty('--mx', (x * 100) + '%'); b.style.setProperty('--my', (y * 100) + '%');
                b.style.setProperty('--tz', '22px');
            });
            b.addEventListener('pointerleave', function () {
                b.style.removeProperty('--rx'); b.style.removeProperty('--ry'); b.style.removeProperty('--tz');
            });
        }
        cardNodes[t.id] = b;
        return b;
    }

    function buildRow(t) {
        var r = el('div', 'hit-row');
        r.appendChild(el('span', 'hit-row-rank', '–'));
        r.appendChild(coverEl(t));
        var m = el('div', 'hit-row-main');
        var nm = el('span', 'hit-row-name', t.title + ' '); nm.appendChild(el('em', '', '· ' + t.artist));
        var bar = el('div', 'hit-row-bar'), fill = el('i'); bar.appendChild(fill);
        m.appendChild(nm); m.appendChild(bar); r.appendChild(m);
        var v = el('div', 'hit-row-val'), vb = el('b', '', '0'), vs = el('small', '', '0 %'); v.appendChild(vb); v.appendChild(vs); r.appendChild(v);
        r.__rank = r.children[0]; r.__fill = fill; r.__votes = vb; r.__pct = vs;
        rowNodes[t.id] = r;
        return r;
    }

    /* ------------------------------ Affichage ------------------------------ */
    function openLogin() {
        if (typeof openAuthModal === 'function') openAuthModal();
        else if (typeof toggleAuthModal === 'function') toggleAuthModal();
    }

    function renderStatus() {
        var u = getUser();
        N.status.textContent = '';
        N.grid.classList.toggle('is-locked', ended() || S.myVote != null);
        if (ended()) {
            N.status.appendChild(el('span', 'hit-muted', 'Les votes sont clos. Merci à tous les auditeurs !'));
        } else if (S.myVote != null) {
            var t = trackById(S.myVote);
            var s = el('span'); s.appendChild(document.createTextNode('Merci ! Tu as voté pour ')); s.appendChild(el('strong', '', t ? t.title + ' — ' + t.artist : 'ton titre'));
            N.status.appendChild(s);
        } else if (!u) {
            N.status.appendChild(el('span', 'hit-muted', 'Connecte-toi gratuitement pour voter (1 vote par compte).'));
            var lb = el('button', 'hit-btn', 'Se connecter'); lb.type = 'button'; lb.addEventListener('click', openLogin);
            N.status.appendChild(lb);
        } else {
            N.status.appendChild(el('span', 'hit-muted', 'Touche une jaquette pour la sélectionner, puis confirme ton vote.'));
        }
        N.demo.hidden = !(S.demo || S.statsMissing);
        N.demo.textContent = S.demo ? 'MODE APERÇU · les votes ne sont pas enregistrés' : 'Stats indisponibles · hits_stats a répondu HTTP ' + S.statsMissing + (S.statsMissing === 403 ? ' (règle List verrouillée)' : S.statsMissing === 404 ? ' (collection introuvable)' : '');
    }

    function renderCountdown() {
        var left = END - Date.now();
        if (left <= 0) { N.cd.style.display = 'none'; N.cdLabel.style.display = 'none'; return; }
        var s = Math.floor(left / 1000);
        N.cd_j.textContent = pad(Math.floor(s / 86400));
        N.cd_h.textContent = pad(Math.floor(s % 86400 / 3600));
        N.cd_min.textContent = pad(Math.floor(s % 3600 / 60));
        N.cd_s.textContent = pad(s % 60);
    }

    function renderStats(animate) {
        var show = canSeeStats();
        N.grid.classList.toggle('show-stats', show);
        N.results.hidden = !show;
        var lead = leaderId();

        TRACKS.forEach(function (t) {
            var c = cardNodes[t.id];
            c.classList.toggle('is-mine', S.myVote === t.id);
            c.classList.toggle('is-leader', show && lead === t.id && (S.counts[t.id] || 0) > 0);
        });
        if (!show) return;

        var tot = total();
        N.total.textContent = fmt(tot) + ' vote' + (tot > 1 ? 's' : '') + ' au total';

        var order = TRACKS.slice().sort(function (a, b) { return (S.counts[b.id] || 0) - (S.counts[a.id] || 0) || a.id - b.id; });
        var key = order.map(function (t) { return t.id; }).join(',');

        var before = {};
        if (S.lastOrder && S.lastOrder !== key && !reduce) order.forEach(function (t) { before[t.id] = rowNodes[t.id].getBoundingClientRect().top; });

        order.forEach(function (t, i) {
            var r = rowNodes[t.id], c = S.counts[t.id] || 0, p = pct(t.id);
            N.rows.appendChild(r);
            r.classList.toggle('is-leader', lead === t.id && c > 0);
            r.classList.toggle('is-mine', S.myVote === t.id);
            r.__rank.textContent = i + 1;
            r.__fill.style.width = p + '%';
            countUp(r.__votes, c, animate ? 1300 : 600, function (v) { return fmt(Math.round(v)); });
            countUp(r.__pct, p, animate ? 1300 : 600, fmtPct);

            var card = cardNodes[t.id];
            card.__fill.style.width = p + '%';
            countUp(card.__pct, p, animate ? 1300 : 600, fmtPct);
        });

        if (S.lastOrder && S.lastOrder !== key && !reduce) {
            order.forEach(function (t) {
                var r = rowNodes[t.id], d = before[t.id] - r.getBoundingClientRect().top;
                if (!d) return;
                r.style.transition = 'none'; r.style.transform = 'translateY(' + d + 'px)';
                void r.offsetHeight;
                r.style.transition = ''; r.style.transform = '';
            });
        }
        S.lastOrder = key;

        if (ended()) {
            var w = trackById(lead);
            if (w) {
                N.winner.hidden = false; N.winner.textContent = '';
                N.winner.appendChild(crown('crown'));
                N.winner.appendChild(el('h3', '', w.title + ' — ' + w.artist));
                N.winner.appendChild(el('p', '', 'Hit de l\u2019année VAFM 2026 · ' + fmt(S.counts[w.id] || 0) + ' votes'));
            }
        }
    }

    function refresh(animate) { renderStatus(); renderStats(!!animate); }

    /* ------------------------------ Interaction ------------------------------ */
    function onCard(t, node) {
        if (S.busy) return;
        if (ended()) { toast('Les votes sont clos.'); return; }
        if (S.myVote != null) {
            toast('Tu as déjà voté, merci !');
            if (N.results && !N.results.hidden) N.results.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
            return;
        }
        if (!getUser()) { toast('Connecte-toi pour voter.'); openLogin(); return; }
        if (S.picked === t.id) { unpick(); return; }
        pick(t);
    }

    function pick(t) {
        resetConfirmBtn();
        S.picked = t.id;
        N.grid.classList.add('has-pick');
        TRACKS.forEach(function (x) {
            var c = cardNodes[x.id], on = x.id === t.id;
            c.classList.remove('is-picked'); void c.offsetWidth;
            c.classList.toggle('is-picked', on);
            c.style.removeProperty('--rx'); c.style.removeProperty('--ry');
        });
        N.confirmName.textContent = t.title + ' — ' + t.artist;
        N.confirm.classList.add('is-open');
        if (navigator.vibrate) try { navigator.vibrate(18); } catch (e) { /* non bloquant */ }
    }

    function unpick() {
        if (S.busy) return;
        S.picked = null;
        N.grid.classList.remove('has-pick');
        TRACKS.forEach(function (x) { cardNodes[x.id].classList.remove('is-picked'); });
        N.confirm.classList.remove('is-open');
    }

    function resetConfirmBtn() {
        if (!N.confirmBtn) return;
        N.confirmBtn.disabled = false;
        N.confirmBtn.textContent = 'Je vote !';
    }

    function confirmVote() {
        if (S.picked == null || S.busy) return;
        var t = trackById(S.picked), node = cardNodes[t.id];
        var ctl = null;
        S.busy = true;
        N.confirmBtn.disabled = true;
        N.confirmBtn.textContent = 'Envoi…';

        // 1) session renouvelée  2) vote déjà enregistré ?  3) envoi  4) animation plein écran
        var chain = S.demo ? Promise.resolve() : refreshSession().then(function () { return fetchMyVote(); });

        chain.then(function () {
            if (S.myVote != null) throw new Error('already');
            return sendVote(t.id);
        }).then(function () {
            S.myVote = t.id;
            S.counts[t.id] = (S.counts[t.id] || 0) + 1;
            N.confirm.classList.remove('is-open');
            var started = Date.now();
            ctl = celebrate(t, node);

            ctl.onClose = function () {
                S.busy = false;
                S.picked = null;
                resetConfirmBtn();
                N.grid.classList.remove('has-pick');
                TRACKS.forEach(function (x) { cardNodes[x.id].classList.remove('is-picked'); });
                N.results.classList.remove('reveal'); void N.results.offsetWidth;
                refresh(true);
                N.results.classList.add('reveal');
                setTimeout(function () { N.results.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); }, 120);
            };

            return fetchStats().then(function () {
                if (S.demo) { S.counts = {}; S.counts[t.id] = 1; }
                setTimeout(function () { ctl.arm(); }, Math.max(0, 3600 - (Date.now() - started)));
            });
        }).catch(function (err) {
            if (ctl) ctl.now();
            S.busy = false;
            resetConfirmBtn();
            var msg = 'Impossible d\u2019enregistrer ton vote, réessaie.';
            var after = Promise.resolve();
            var m = err && err.message;

            if (m === 'already') msg = 'Tu as déjà voté, merci !';
            else if (m === 'auth') msg = 'Ta session a expiré, déconnecte-toi puis reconnecte-toi.';
            else if (m === 'missing') msg = 'Collection « hits_votes » introuvable sur le serveur PocketBase.';
            else if (m === 'refused') {
                // le serveur a refusé : vote déjà présent ? session morte ? sinon règle de la collection
                after = fetchMyVote().then(function () {
                    if (S.myVote != null || err.dup) msg = 'Tu as déjà voté, merci !';
                    else if (S.sessionBad) msg = 'Ta session a expiré, déconnecte-toi puis reconnecte-toi.';
                    else msg = 'Le serveur a refusé ton vote. Réessaie dans un instant ; si ça continue, préviens l\u2019équipe VAFM.';
                });
            }

            after.then(function () {
                toast(msg);
                unpick();
                if (S.myVote != null) refresh(true);
            });
        });
    }

    /* ------------------------------ Animation de vote ------------------------------ */
    function celebrate(t, node) {
        var ov = el('div', 'hit-celebrate'); ov.setAttribute('role', 'status');
        var scene = el('div', 'hit-scene'); ov.appendChild(scene);
        for (var i = 0; i < 3; i++) scene.appendChild(el('div', 'hit-ring'));

        var big = el('div', 'hit-big');
        var face = el('div', 'hit-big-face');
        var cv = coverEl({ id: t.id, cover: t.cover });
        face.appendChild(cv);
        var tx = el('span', 'hit-card-text'); tx.appendChild(el('span', 'hit-card-name', t.title)); tx.appendChild(el('span', 'hit-card-artist', t.artist));
        face.appendChild(tx); big.appendChild(face);
        scene.appendChild(big);
        // la jaquette peut arriver après coup : on suit les mises à jour
        coverImgs[t.id].push(cv.__img);

        var r = node.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
        var bigW = Math.min(290, vw * 0.64);
        big.style.setProperty('--fx', (r.left + r.width / 2 - vw / 2) + 'px');
        big.style.setProperty('--fy', (r.top + r.height / 2 - vh / 2) + 'px');
        big.style.setProperty('--fs', (r.width / bigW).toFixed(3));

        var txt = el('div', 'hit-celebrate-text');
        txt.appendChild(el('h3', '', 'Vote enregistré !'));
        txt.appendChild(el('p', '', t.title + ' — ' + t.artist + ' compte un vote de plus.'));
        var go = el('button', 'hit-btn', 'Voir le classement'); go.type = 'button'; go.disabled = true; txt.appendChild(go);
        ov.appendChild(txt);
        document.body.appendChild(ov);

        node.style.visibility = 'hidden';
        var ctl = { onClose: null, closed: false, armed: false };

        function dispose() {
            var arr = coverImgs[t.id], k = arr.indexOf(cv.__img);
            if (k > -1) arr.splice(k, 1);
        }
        function close() {
            if (ctl.closed) return; ctl.closed = true;
            node.style.visibility = '';
            ov.classList.add('is-leaving');
            setTimeout(function () { if (ov.parentNode) ov.parentNode.removeChild(ov); dispose(); if (ctl.onClose) ctl.onClose(); }, 480);
        }
        ctl.now = function () { ctl.closed = true; node.style.visibility = ''; if (ov.parentNode) ov.parentNode.removeChild(ov); dispose(); };
        ctl.arm = function () { ctl.armed = true; go.disabled = false; clearTimeout(ctl.auto); ctl.auto = setTimeout(close, 3500); };
        go.addEventListener('click', function () { if (ctl.armed) close(); });

        if (!reduce) {
            setTimeout(function () { big.classList.add('idle'); }, 1500);
            setTimeout(function () { confetti(scene); }, 700);
            setTimeout(function () { confetti(scene, true); }, 1500);
        }
        if (navigator.vibrate) try { navigator.vibrate([30, 40, 60]); } catch (e) { /* non bloquant */ }
        return ctl;
    }

    function confetti(scene, small) {
        var n = small ? 34 : 74, vw = window.innerWidth, vh = window.innerHeight;
        for (var i = 0; i < n; i++) {
            (function () {
                var p = el('i', 'hit-confetti');
                var ang = Math.random() * Math.PI * 2, dist = (0.25 + Math.random() * 0.55) * Math.min(vw, 900);
                var tx = Math.cos(ang) * dist, ty = Math.sin(ang) * dist * 0.7 - vh * 0.12, tz = (Math.random() - .3) * 600;
                var ribbon = Math.random() < .3;
                p.style.setProperty('--cw', ribbon ? '4px' : (7 + Math.random() * 8) + 'px');
                p.style.setProperty('--ch', ribbon ? (26 + Math.random() * 28) + 'px' : (10 + Math.random() * 12) + 'px');
                p.style.setProperty('--cc', CONFETTI[(Math.random() * CONFETTI.length) | 0]);
                scene.appendChild(p);
                var rx = Math.random() * 1080, ry = Math.random() * 1080, rz = Math.random() * 720, dur = 1900 + Math.random() * 1300;
                var a = p.animate([
                    { transform: 'translate3d(-50%,-50%,0) rotateX(0) rotateY(0) rotateZ(0) scale(.4)', opacity: 0 },
                    { transform: 'translate3d(calc(-50% + ' + tx * .65 + 'px),calc(-50% + ' + ty * .65 + 'px),' + tz * .65 + 'px) rotateX(' + rx * .6 + 'deg) rotateY(' + ry * .6 + 'deg) rotateZ(' + rz * .6 + 'deg) scale(1)', opacity: 1, offset: .45 },
                    { transform: 'translate3d(calc(-50% + ' + tx + 'px),calc(-50% + ' + (ty + vh * .45) + 'px),' + tz + 'px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg) rotateZ(' + rz + 'deg) scale(.9)', opacity: 0 }
                ], { duration: dur, easing: 'cubic-bezier(.15,.7,.35,1)', fill: 'forwards' });
                a.onfinish = function () { if (p.parentNode) p.parentNode.removeChild(p); };
            })();
        }
    }

    /* ------------------------------ Démarrage ------------------------------ */
    function init() {
        build();
        if (!N.grid) return;
        renderCountdown();
        setInterval(renderCountdown, 1000);
        loadCovers();

        refresh(false);
        probe().then(function () { return Promise.all([fetchStats(), fetchMyVote()]); })
            .then(function () { refresh(false); });

        setInterval(function () {
            var u = getUser(), id = u ? u.id : null;
            if (id !== S.userId) {
                S.userId = id;
                if (!id) { S.myVote = null; unpick(); refresh(false); }
                else fetchMyVote().then(function () { refresh(false); });
            }
        }, 1500);

        var visible = false;
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (en) { visible = en[0].isIntersecting; }, { threshold: 0.05 }).observe(N.grid);
        } else visible = true;
        setInterval(function () {
            if (!visible || document.hidden || S.busy || !canSeeStats() || S.demo) return;
            fetchStats().then(function () { renderStats(false); });
        }, 20000);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();