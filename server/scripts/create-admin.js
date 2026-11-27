'use strict';
// Creates the first owner account (or an extra owner). Run:  npm run create-admin
// The password is typed at a hidden prompt — it is never passed on the command line or stored in shell history.
const readline = require('readline');
const db = require('../db');
const { migrate } = require('./migrate');
const { createAdmin } = require('../lib/admins');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else if (/[\r\n]/.test(s)) rl.output.write('\n'); };
    }
    rl.question(question, (a) => { rl.close(); resolve(a); });
  });
}

(async () => {
  try {
    await migrate({ quiet: true });
    const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
    const email = args.email || await ask('Owner e-mail: ');
    const name = args.name || (await ask('Full name [Owner]: ')) || 'Owner';
    // Non-interactive use (CI / PaaS shell): pass the password through the ADMIN_PASSWORD env var, not as an argument.
    const password = process.env.ADMIN_PASSWORD || await ask('Password (min 10 chars, letters + a number): ', { hidden: true });
    if (!process.env.ADMIN_PASSWORD) {
      const again = await ask('Repeat password: ', { hidden: true });
      if (again !== password) throw new Error('Passwords did not match.');
    }
    await createAdmin({ email, password, name, role: 'owner' });
    console.log(`\nOwner account created for ${email}. Sign in at /admin`);
  } catch (e) {
    console.error(`\nCould not create the account: ${e.message}`);
    process.exitCode = 1;
  } finally { await db.close(); }
})();
