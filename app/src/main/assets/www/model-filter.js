// Free / paid filter for model sites, injected by BrowserActivity after each page load:
//   window.__modelFilter("free" | "paid" | "all", "<regex matching links to one model>")
// A result card is the largest ancestor of a model link that links to that one model only. It
// counts as paid when its text shows a price or a paid-only badge. The same logic runs in the
// desktop slicer's Models tab.
window.__modelFilter = function (mode, linkSrc) {
  var S = window.__orcaModelFilter = window.__orcaModelFilter || {};
  S.mode = mode;
  S.re = new RegExp(linkSrc);
  var PAID = /[$\u20ac\u00a3]\s?\d|\d[\d.,]*\s?((USD|EUR|GBP)\b|\u20ac)|(Buy now|Add to cart|Premium|Exclusive|Club only|Members only)|\b(Tribe|Store)\b/i;
  function key(a) { var m = (a.getAttribute('href') || '').match(S.re); return m ? m[0] : null; }
  function card(a, k) {
    var el = a;
    while (el.parentElement && el.parentElement !== document.body) {
      var p = el.parentElement, links = p.querySelectorAll('a[href]'), other = false;
      for (var i = 0; i < links.length; i++) { var k2 = key(links[i]); if (k2 && k2 !== k) { other = true; break; } }
      if (other) break;
      el = p;
    }
    return el;
  }
  S.apply = function () {
    var links = document.querySelectorAll('a[href]'), seen = new Set(), hidden = 0;
    for (var i = 0; i < links.length; i++) {
      var k = key(links[i]);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      var c = card(links[i], k);
      if (c === document.documentElement || c.contains(document.querySelector('main')) ) continue;
      var cls = PAID.test(c.innerText || '') ? 'paid' : 'free';
      var show = S.mode === 'all' || S.mode === cls;
      c.style.display = show ? '' : 'none';
      if (!show) hidden++;
    }
    return hidden;
  };
  if (!S.observer) {
    var t = null;
    S.observer = new MutationObserver(function () { clearTimeout(t); t = setTimeout(S.apply, 300); });
    S.observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  return S.apply();
};
