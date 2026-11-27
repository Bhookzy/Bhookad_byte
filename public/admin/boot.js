'use strict';
(async () => {
  try { const r = await A.api('/auth/me'); A.start(r.user); }
  catch (e) { if (!e.silent) { /* not signed in */ } A.onSignedOut(); $('#loginError').classList.add('hidden'); }
})();
