/* Bhookzy storefront — start-up & auth gate lifecycle. */
'use strict';
BK.enterApp = async function enterApp() {
  $('authBootSplash').classList.add('hidden');
  $('authGate').classList.add('hidden');
  $('appHeader').classList.remove('hidden');
  $('appWorkspace').classList.remove('hidden');
  $('mobileBottomNav').classList.remove('hidden');

  BK.syncOnline();
  BK.syncAdminEntry && BK.syncAdminEntry();
  BK.loadCart();
  BK.applyUserDefaultsToForm();
  BK.fillFormInputs();
  renderAccountLabels();

  try {
    await loadMenu();
  } catch (e) {
    $('websiteMenuGrid').innerHTML = `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-6 text-center space-y-2"><div class="text-2xl">📡</div><h3 class="font-display text-base font-extrabold">We couldn't load the menu</h3><p class="text-xs text-gray-500">${esc(e.message)}</p><button type="button" data-act="retry" class="px-5 py-2 rounded-full bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold">Try again</button></div>`;
    $('restaurantCards').innerHTML = '';
    return;
  }

  await BK.refreshAddresses(true);
  pruneCart();
  saveCart();
  renderAll();
  renderCart();
  renderAccountLabels();
  BK.renderSavedAddressPickers && BK.renderSavedAddressPickers();
  scheduleQuote();

  const slug = new URLSearchParams(location.search).get('r');
  if (slug) { const r = BK.menu.restaurants.find((x) => x.slug === slug); if (r) selectRestaurant(r.id, { scroll: false }); }
  if (!BK.bootDone) {
    BK.bootDone = true;
    setInterval(() => { if (!document.hidden && BK.user) BK.refreshMenu(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && BK.user) BK.refreshMenu(); });
    document.addEventListener('click', (e) => {
      const d = $('locationDropdown');
      if (d && !d.classList.contains('hidden') && !e.target.closest('#locationDropdown, #locationBtn')) {
        d.classList.add('hidden');
        $('locationBtn').setAttribute('aria-expanded', 'false');
      }
    });
  }
};

BK.boot = async function boot() {
  BK.syncOnline();
  try {
    const r = await BK.api('/auth/me');
    BK.user = r.user;
    BK.admin = r.admin || null;
    await BK.enterApp();
  } catch (e) {
    BK.user = null;
    BK.admin = null;
    BK.showAuthGate();
  }
};
BK.boot();
