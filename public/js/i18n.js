/* Bhookzy storefront — English / Hindi (हिन्दी) language switcher & dictionary. */
'use strict';
(() => {
  const LANG_KEY = 'bkz_lang_v1';
  const DICT = {
    en: {
      deliver_to: 'Deliver to',
      search_btn: 'Search',
      search_go: 'Go',
      cart: 'Cart',
      sign_in: 'Sign In',
      hero_open: 'OPEN NOW • TAKING ORDERS',
      hero_closed: 'CURRENTLY CLOSED',
      qa_offers: 'Offers & Coupons',
      qa_kitchen: 'Bhookzy Kitchen',
      qa_restaurants: 'Restaurants',
      qa_track: 'Track Order',
      qa_support: 'Support (Help)',
      diet_label: 'Pure-Veg Choice:',
      diet_all: '🌿 All Pure Veg',
      diet_no_og: '🙏 No Onion & Garlic',
      diet_with_og: '🧄 With Onion & Garlic',
      diet_no_og_banner: '🙏 No Onion & Garlic Mode ON — Kitchen note is added automatically for fresh Sattvic prep.',
      diet_with_og_banner: '🧄 Showing signature dishes cooked with Onion & Garlic.',
      chip_bestseller: '🔥 Bestsellers',
      chip_under99: '⚡ Under ₹99',
      chip_halffull: '🍽️ Half / Full',
      chip_offers: '🏷️ Top Offers',
      chip_saved: '❤️ Saved',
      chip_reset: '✕ Reset',
      our_kitchens: 'Explore Restaurants',
      local_food_btn: '🛒 Street Food Store',
      all_dishes_link: 'All dishes ➔',
      best_deals: "Today's Best Deals",
      view_all: 'View All ➔',
      freshly_prepared: 'Freshly Prepared',
      zone_lbl: 'Zone:',
      sort_rec: 'Sort: Recommended',
      sort_asc: 'Price: Low → High',
      sort_desc: 'Price: High → Low',
      sort_disc: 'Max Discount',
      menu_all_title: 'All Pure Veg Delicacies',
      menu_btn: 'MENU',
      open_badge: 'OPEN',
      closed_badge: 'CLOSED',
      view_menu_btn: 'View Menu ➔',
      add_btn: '+ ADD',
      sold_out: 'Sold Out',
      bag_title: 'Your Bhookzy Bag',
      bag_clear: 'Clear',
      bag_empty: 'Your bag is empty',
      bag_browse: 'Browse Menu',
      step_bag: 'Bag',
      step_addr: 'Address',
      step_pay: 'Pay',
      apply_coupon: 'Apply Promo Coupon',
      apply_btn: 'Apply',
      select_addr_btn: 'Select Address ➔',
      proceed_pay_btn: 'Proceed to Pay ➔',
      place_order_btn: '✅ Place Order',
      cod_title: '💵 Cash on Delivery (COD)',
      cod_badge: 'PAY ON ARRIVAL',
      cod_desc: 'Pay cash at doorstep when hot fresh food arrives',
      upi_badge: 'UPI QR • APPS',
      nav_home: 'Home',
      nav_explore: 'Explore',
      nav_restaurants: 'Restaurants',
      nav_offers: 'Offers',
      nav_orders: 'Orders',
      nav_profile: 'Profile',
      nav_account: 'Sign In',
      trust_fast: 'Fast Delivery',
      trust_veg: '100% Pure Veg',
      trust_hyg: 'Hygienic & Safe',
      trust_qual: 'Best Quality',
      trust_rate: '4.8+ Rating',
      how_works: 'How It Works?',
      step_choose: '1. Choose',
      step_order: '2. Order',
      step_prep: '3. Prepare',
      step_deliv: '4. Delivered',
      lang_setting_title: 'Language / भाषा Settings',
      lang_pill: 'हिन्दी',
      lang_pill_mob: 'हिं',
      no_og_tag: '🙏 No Onion/Garlic',
      with_og_tag: '🧄 Onion & Garlic',
      partner_join_title: '🛵 Delivery Partner Program – Join Our Network',
      partner_join_sub: 'Earn 75% of delivery charges · Register & Dashboard',
      partner_join_btn: 'Join →',
      rest_partner_join_title: '🏪 Vendor & Restaurant Partner',
      rest_partner_join_sub: 'Register Restaurants, Stalls & Food Carts',
      rest_partner_join_btn: 'Join →',
      dir_hot_deals: 'Hot Deals',
      dir_saved: 'Saved',
      dir_area: 'Area',
      dir_help: 'Support',
      dir_world_lbl: 'Food World',
      dir_kitchens_lbl: '🍽️ Browse Kitchens & Categories',
      dir_gold_banner: 'Offers & Coupons',
      dir_food_deliv: 'Food delivery',
      dir_prefs: 'Language & Settings',
      dir_join_us: 'Join Us',
      dir_home: 'Home & Kitchens',
      dir_my_profile: 'My Profile',
      dir_your_orders: 'Your orders',
      dir_address_book: 'Address book',
      dir_collections: 'Your collections',
      dir_help_line: 'Online ordering help',
    },
    hi: {
      deliver_to: 'डिलीवरी स्थान',
      search_btn: 'खोजें',
      search_go: 'खोजें',
      cart: 'बैग',
      sign_in: 'लॉगिन',
      hero_open: 'अभी खुला है • ऑर्डर चालू',
      hero_closed: 'अभी बंद है',
      qa_offers: 'ऑफ़र्स और कूपन',
      qa_kitchen: 'भूक्ज़ी किचन',
      qa_restaurants: 'रेस्टोरेंट',
      qa_track: 'ऑर्डर ट्रैक करें',
      qa_support: 'सहायता (हेल्प)',
      diet_label: 'शुद्ध शाकाहारी पसंद:',
      diet_all: '🌿 सभी शुद्ध शाकाहारी',
      diet_no_og: '🙏 बिना लहसुन-प्याज़',
      diet_with_og: '🧄 लहसुन-प्याज़ के साथ',
      diet_no_og_banner: '🙏 बिना लहसुन-प्याज़ मोड चालू — ताज़ा सात्विक तैयारी के लिए किचन नोट अपने आप जुड़ जाएगा।',
      diet_with_og_banner: '🧄 लहसुन और प्याज़ वाले स्वादिष्ट व्यंजन दिखाए जा रहे हैं।',
      chip_bestseller: '🔥 बेस्टसेलर',
      chip_under99: '⚡ ₹99 से कम',
      chip_halffull: '🍽️ हाफ / फुल',
      chip_offers: '🏷️ बेस्ट ऑफ़र',
      chip_saved: '❤️ पसंदीदा',
      chip_reset: '✕ रीसेट',
      our_kitchens: 'हमारे किचन',
      all_dishes_link: 'सभी व्यंजन ➔',
      best_deals: 'आज के बेस्ट डील्स',
      view_all: 'सभी देखें ➔',
      freshly_prepared: 'ताज़ा तैयार',
      zone_lbl: 'एरिया:',
      sort_rec: 'क्रम: पसंदीदा',
      sort_asc: 'दाम: कम → ज़्यादा',
      sort_desc: 'दाम: ज़्यादा → कम',
      sort_disc: 'सबसे ज़्यादा छूट',
      menu_all_title: 'सभी व्यंजन',
      menu_btn: 'मेनू',
      open_badge: 'खुला है',
      closed_badge: 'बंद है',
      view_menu_btn: 'मेनू देखें ➔',
      add_btn: '+ जोड़ें',
      sold_out: 'स्टॉक खत्म',
      bag_title: 'आपका भूक्ज़ी बैग',
      bag_clear: 'खाली करें',
      bag_empty: 'आपका बैग खाली है',
      bag_browse: 'मेनू देखें',
      step_bag: 'बैग',
      step_addr: 'पता',
      step_pay: 'भुगतान',
      apply_coupon: 'कूपन कोड लगाएं',
      apply_btn: 'लागू करें',
      select_addr_btn: 'डिलीवरी पता चुनें ➔',
      proceed_pay_btn: 'पेमेंट पर जाएं ➔',
      place_order_btn: '✅ ऑर्डर कन्फर्म करें',
      cod_title: '💵 कैश ऑन डिलीवरी (COD)',
      cod_badge: 'डिलीवरी पर कैश',
      cod_desc: 'गरमा-गरम खाना मिलने पर कैश दें',
      upi_badge: 'UPI QR • ऐप्स',
      nav_home: 'होम',
      nav_explore: 'एक्सप्लोर',
      nav_restaurants: 'रेस्टोरेंट',
      nav_offers: 'ऑफ़र्स',
      nav_orders: 'ऑर्डर',
      nav_profile: 'प्रोफ़ाइल',
      nav_account: 'लॉगिन',
      local_food_btn: '🛒 स्ट्रीट फूड स्टोर',
      trust_fast: 'तेज़ डिलीवरी',
      trust_veg: '100% शुद्ध शाकाहारी',
      trust_hyg: 'स्वच्छ और सुरक्षित',
      trust_qual: 'सर्वोत्तम स्वाद',
      trust_rate: '4.8+ रेटिंग',
      how_works: 'यह कैसे काम करता है?',
      step_choose: '1. चुनें',
      step_order: '2. ऑर्डर',
      step_prep: '3. तैयारी',
      step_deliv: '4. डिलीवरी',
      lang_setting_title: 'Language / भाषा सेटिंग',
      lang_pill: 'English',
      lang_pill_mob: 'EN',
      no_og_tag: '🙏 बिना लहसुन-प्याज़',
      with_og_tag: '🧄 लहसुन-प्याज़ सहित',
      partner_join_title: '🛵 डिलीवरी पार्टनर प्रोग्राम – हमारे नेटवर्क से जुड़ें',
      partner_join_sub: 'डिलीवरी चार्ज का 75% कमाएँ · रजिस्टर और डैशबोर्ड',
      partner_join_btn: 'जुड़ें →',
      rest_partner_join_title: '🏪 वेंडर और रेस्टोरेंट पार्टनर',
      rest_partner_join_sub: 'रेस्टोरेंट, स्टॉल और फूड कार्ट जोड़ें',
      rest_partner_join_btn: 'जुड़ें →',
      dir_hot_deals: 'हॉट डील्स',
      dir_saved: 'पसंदीदा',
      dir_area: 'एरिया',
      dir_help: 'सहायता',
      dir_world_lbl: 'फूड वर्ल्ड',
      dir_kitchens_lbl: '🍽️ किचन और कैटेगरी देखें',
      dir_gold_banner: 'ऑफ़र्स और कूपन',
      dir_food_deliv: 'फूड डिलीवरी',
      dir_prefs: 'भाषा और सेटिंग्स',
      dir_join_us: 'हमसे जुड़ें (Join Us)',
      dir_home: 'होम और किचन',
      dir_my_profile: 'मेरा प्रोफ़ाइल',
      dir_your_orders: 'आपके ऑर्डर',
      dir_address_book: 'एड्रेस बुक',
      dir_collections: 'सेव्ड कलेक्शन',
      dir_help_line: 'ऑनलाइन ऑर्डर सहायता',
    },
  };

  let cur = BK.store.get(LANG_KEY, 'en');
  if (cur !== 'en' && cur !== 'hi') cur = 'en';
  BK.lang = cur;

  BK.t = (key) => (DICT[BK.lang] && DICT[BK.lang][key]) || DICT.en[key] || key;

  function applyDomI18n() {
    document.documentElement.lang = BK.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = BK.t(k);
    });
    const sortSel = document.getElementById('menuSortSelect');
    if (sortSel) {
      const map = { rec: 'sort_rec', price_asc: 'sort_asc', price_desc: 'sort_desc', discount: 'sort_disc' };
      [...sortSel.options].forEach((o) => { if (map[o.value]) o.textContent = BK.t(map[o.value]); });
    }
    [['en', 'dirLangEn', 'accLangEn'], ['hi', 'dirLangHi', 'accLangHi']].forEach(([l, id1, id2]) => {
      const on = BK.lang === l;
      [id1, id2].forEach((id) => {
        const b = document.getElementById(id);
        if (!b) return;
        b.setAttribute('aria-pressed', String(on));
        b.className = `flex-1 py-1.5 px-3 rounded-lg text-xs font-extrabold border transition-all ${on ? 'bg-bhookzy-charcoal text-amber-300 border-bhookzy-charcoal shadow-2xs' : 'bg-white text-gray-700 border-bhookzy-border hover:border-bhookzy-orange'}`;
      });
    });
    const pill = document.getElementById('langToggleLabel');
    if (pill) pill.textContent = BK.t('lang_pill');
    const pillMob = document.getElementById('langToggleLabelMob');
    if (pillMob) pillMob.textContent = BK.t('lang_pill_mob');
  }
  BK.applyI18n = applyDomI18n;

  BK.setLang = (lang, { quiet = false } = {}) => {
    const next = lang === 'hi' ? 'hi' : 'en';
    BK.lang = next;
    BK.store.set(LANG_KEY, next);
    applyDomI18n();
    if (BK.renderAll) BK.renderAll();
    if (BK.renderCart) BK.renderCart();
    if (BK.renderAccountLabels) BK.renderAccountLabels();
    if (!quiet && window.showToast) {
      showToast(next === 'hi' ? 'भाषा बदलकर हिन्दी कर दी गई है 🌐' : 'Language switched to English 🌐');
    }
  };
  BK.toggleLang = () => BK.setLang(BK.lang === 'hi' ? 'en' : 'hi');

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyDomI18n);
  else applyDomI18n();
})();
