/* Bhookzy storefront — instant start-up with parallel data & stale-while-revalidate menu cache. */
'use strict';
BK.boot = async function boot() {
  BK.syncOnline();
  BK.applyWorldTheme && BK.applyWorldTheme();
  BK.loadCart();
  BK.applyUserDefaultsToForm();
  BK.fillFormInputs();
  renderAccountLabels();

  // Paint immediately from cached menu if present (0ms perceived load), then refresh live in parallel.
  const paintedCached = BK.loadCachedMenu && BK.loadCachedMenu();
  if (paintedCached) {
    pruneCart();
    renderAll();
    renderCart();
  }

  const [authRes, menuRes] = await Promise.allSettled([
    BK.api('/auth/me'),
    loadMenu(),
  ]);

  if (authRes.status === 'fulfilled' && authRes.value && authRes.value.user) {
    BK.user = authRes.value.user;
  } else {
    BK.user = null;
  }

  if (menuRes.status === 'rejected' && !paintedCached) {
    $('websiteMenuGrid').innerHTML = `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-6 text-center space-y-2"><div class="text-2xl">📡</div><h3 class="font-display text-base font-extrabold">We couldn't load the menu</h3><p class="text-xs text-gray-500">${esc(menuRes.reason?.message || 'Network error')}</p><button type="button" data-act="retry" class="px-5 py-2 rounded-full bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold">Try again</button></div>`;
    $('restaurantCards').innerHTML = '';
    return;
  }

  if (BK.user) await BK.refreshAddresses(true);
  BK.applyUserDefaultsToForm();
  BK.fillFormInputs();
  pruneCart();
  saveCart();
  renderAll();
  renderCart();
  renderAccountLabels();
  BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
  scheduleQuote();
  if (BK.refreshFlashFeast) setTimeout(() => BK.refreshFlashFeast(false), 900);

  const sp = new URLSearchParams(location.search);
  const slug = sp.get('r');
  const page = sp.get('page');
  if (slug && BK.menu) {
    const r = BK.menu.restaurants.find((x) => x.slug === slug);
    if (r) {
      if (r.food_scope === 'non_veg' && BK.world !== 'nonveg') BK.setFoodWorld('nonveg', { keepRest: true, silent: true });
      else if (r.food_scope === 'veg' && BK.world !== 'veg') BK.setFoodWorld('veg', { keepRest: true, silent: true });
      selectRestaurant(r.id, { scroll: false, pushUrl: false });
    }
  } else if (page && ['explore', 'offers'].includes(page)) {
    BK.navigate(page, { pushUrl: false, scroll: false });
  }
  if (!BK.bootDone) {
    BK.bootDone = true;
    setInterval(() => { if (!document.hidden) { BK.refreshMenu(); BK.refreshFlashFeast && BK.refreshFlashFeast(true); } }, 25000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { BK.refreshMenu(); BK.refreshFlashFeast && BK.refreshFlashFeast(true); } });
    document.addEventListener('click', (e) => {
      const d = $('locationDropdown');
      if (d && !d.classList.contains('hidden') && !e.target.closest('#locationDropdown, #locationBtn')) {
        d.classList.add('hidden');
        $('locationBtn').setAttribute('aria-expanded', 'false');
      }
    });
  }
};
BK.boot();
