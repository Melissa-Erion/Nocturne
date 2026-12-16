/* Visit counter for regimenfit.ca (not the app). Cookie-free: no cookies, no third-party scripts, nothing that
   identifies a person. Each page view and each tap on an "open the app" or outside link is saved to
   public.site_events with where the visitor came from (utm_source or the referring site), the page, phone or
   desktop, and a random id that only lasts until the tab is closed (so one visit counts once).
   Automated browsers (tests, most bots) are skipped. Filled in at build time by scripts/build-landing.mjs. */
(function () {
  var U = '{{SB_URL}}', K = '{{SB_KEY}}';
  if (!U || U.indexOf('{{') === 0 || navigator.webdriver) return;
  var ss = { get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} } };
  var sid = ss.get('regimen.visit');
  if (!sid) { sid = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); ss.set('regimen.visit', sid); }
  var q = new URLSearchParams(location.search), ref = null;
  try { ref = document.referrer ? new URL(document.referrer).hostname : null; } catch (e) {}
  if (ref === location.hostname) ref = null;
  // The visit's source is remembered for the rest of the tab, so clicks on later pages still credit it.
  var src = ss.get('regimen.visit.src');
  if (!src) { src = JSON.stringify({ s: q.get('utm_source') || ref, m: q.get('utm_medium'), c: q.get('utm_campaign'), r: ref }); ss.set('regimen.visit.src', src); }
  var o = {}; try { o = JSON.parse(src) || {}; } catch (e) {}
  var member = false;
  try { member = Object.keys(localStorage).some(function (k) { return /^sb-.*-auth-token$/.test(k); }); } catch (e) {}
  var cut = function (v, n) { return v == null ? null : String(v).slice(0, n); };
  var base = {
    path: cut(location.pathname, 200), source: cut(o.s, 100), medium: cut(o.m, 100), campaign: cut(o.c, 100), referrer: cut(o.r, 200),
    device: window.matchMedia && window.matchMedia('(max-width: 700px)').matches ? 'phone' : 'desktop', session: sid, member: member,
  };
  function send(kind, label) {
    var body = { kind: kind, label: cut(label, 100) };
    for (var k in base) body[k] = base[k];
    try {
      fetch(U + '/rest/v1/site_events', {
        method: 'POST', keepalive: true, body: JSON.stringify(body),
        headers: { apikey: K, Authorization: 'Bearer ' + K, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      }).catch(function () {});
    } catch (e) {}
  }
  send('view');
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a) return;
    var h = a.getAttribute('href') || '', label = null;
    if (/^\/app(\/|$)/.test(h)) label = 'app: ' + (a.textContent || '').replace(/\s+/g, ' ').trim();
    else if (/^mailto:/.test(h)) label = 'email';
    else if (/^https?:/.test(h)) { try { var host = new URL(h).hostname; if (host !== location.hostname) label = 'outbound: ' + host; } catch (err) {} }
    if (label) send('click', label);
  }, true);
})();
