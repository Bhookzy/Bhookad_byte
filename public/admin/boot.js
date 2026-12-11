'use strict';
(async () => {
  try {
    const r = await A.api('/auth/me');
    A.start(r.user);
  } catch (e) {
    let needsSetup = false;
    try {
      const s = await A.api('/auth/setup-status');
      needsSetup = !!s.needs_setup;
    } catch (_) { /* ignore */ }
    A.onSignedOut('', needsSetup ? 'setup' : 'login');
    $('#loginError').classList.add('hidden');
  }
})();
