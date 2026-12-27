'use strict';
(async () => {
  try {
    const r = await A.api('/auth/session');
    if (r && r.authenticated && r.user) {
      A.start(r.user);
      return;
    }
    A.onSignedOut('', r && r.needs_setup ? 'setup' : 'login');
    $('#loginError').classList.add('hidden');
  } catch (e) {
    A.onSignedOut('', 'login');
    $('#loginError').classList.add('hidden');
  }
})();
