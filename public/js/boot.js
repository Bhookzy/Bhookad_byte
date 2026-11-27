/* Bhookzy storefront — start-up. */
'use strict';
BK.boot = async function boot() {
  BK.syncOnline(); BK.loadCart(); BK.fillFormInputs();
  try { await loadMenu(); }
  catch (e) {
    $('websiteMenuGrid').innerHTML = `<div class="bg-white rounded-2xl border border-bhookzy-border shadow-lux-card p-6 text-center space-y-2"><div class="text-2xl">📡</div><h3 class="font-display text-base font-extrabold">We couldn't load the menu</h3><p class="text-xs text-gray-500">${esc(e.message)}</p><button type="button" data-act="retry" class="px-5 py-2 rounded-full bg-gradient-to-r from-bhookzy-orange to-bhookzy-crimson text-white text-xs font-extrabold">Try again</button></div>`;
    $('restaurantCards').innerHTML = '';
    return;
  }
  pruneCart(); saveCart();
  renderAll(); renderCart(); renderAccountLabels(); scheduleQuote();
  const slug = new URLSearchParams(location.search).get('r');
  if (slug) { const r = BK.menu.restaurants.find((x) => x.slug === slug); if (r) selectRestaurant(r.id, { scroll: false }); }
  if (!BK.bootDone) {
    BK.bootDone = true;
    setInterval(() => { if (!document.hidden) BK.refreshMenu(); }, 60000);          // picks up price / stock / offer changes made in the admin panel
    document.addEventListener('visibilitychange', () => { if (!document.hidden) BK.refreshMenu(); });
    document.addEventListener('click', (e) => { const d = $('locationDropdown'); if (!d.classList.contains('hidden') && !e.target.closest('#locationDropdown, #locationBtn')) { d.classList.add('hidden'); $('locationBtn').setAttribute('aria-expanded', 'false'); } });
  }
};
BK.boot();
