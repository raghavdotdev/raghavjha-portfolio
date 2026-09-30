#!/usr/bin/env node
'use strict';

/**
 * Makes one VAULT_USERS entry.
 *
 *   node scripts/vault-user.js raghav
 *
 * Prints "name:salt:hash". Join two of them with a comma and paste the result
 * into the VAULT_USERS environment variable in Vercel. The password itself is
 * never stored anywhere: scrypt is deliberately slow and memory-hard, so a
 * leaked hash is expensive to attack offline.
 */

const crypto = require('crypto');
const readline = require('readline');

const name = (process.argv[2] || '').trim().toLowerCase();
if (!/^[a-z0-9_-]{2,32}$/.test(name)) {
  console.error('Usage: node scripts/vault-user.js <name>   (letters, digits, - and _)');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
process.stdout.write('Password (typing is hidden): ');
rl.input.on('data', () => { readline.moveCursor(process.stdout, -100, 0); process.stdout.write('Password (typing is hidden): '); });

rl.question('', (password) => {
  rl.close();
  console.log();
  if (String(password).length < 12) {
    console.error('\nUse at least 12 characters. This is the only thing standing in front of the bucket.');
    process.exit(1);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  console.log(`\n${name}:${salt}:${hash}\n`);
  console.log('Add it to VAULT_USERS in Vercel. Two users look like:');
  console.log('  raghav:<salt>:<hash>,colleague:<salt>:<hash>\n');
});
