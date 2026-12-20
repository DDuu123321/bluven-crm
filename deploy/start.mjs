// Starts the whole application in one container: database migrations first, then the web server
// and the background worker side by side. This is what the default image runs, for platforms
// that run one container per service with one disk attached (Railway and similar). The Docker
// Compose setup does not use it: there the web server and the worker are separate containers.
//
// The container may start as root, because a freshly attached disk usually belongs to root. The
// disk is handed to the unprivileged "node" user here and everything else runs as that user.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_USER = { uid: 1000, gid: 1000 };
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const unprivileged = isRoot ? NODE_USER : {};
const env = { ...process.env, HOME: isRoot ? '/home/node' : process.env.HOME, HOSTNAME: '0.0.0.0', NODE_ENV: 'production' };
const log = (text) => console.log(`[start] ${text}`);

function fail(text) {
  console.error(`[start] ${text}`);
  process.exit(1);
}

for (const name of ['DATABASE_URL', 'APP_URL']) {
  if (!process.env[name]) fail(`${name} is not set. See docs/deployment-guide.md for the variables this application needs.`);
}

/**
 * An absolute http or https address with nothing after the server's name and port, as APP_URL
 * has to be: no path, no ?, no #, no user name.
 */
function isWebAddress(value) {
  if (!/^https?:\/\/[^\s/\\?#@]+\/*$/.test(value)) return false;
  try {
    return new URL(value).hostname !== '';
  } catch {
    return false;
  }
}

// APP_URL goes into every link the CRM sends and into the address Zoho sends people back to, and
// whether it starts with https:// decides whether the sign-in cookie is kept to HTTPS. The links
// put their own path after it, so anything after the address, such as /login copied from the
// browser, breaks them all; so does a missing scheme. Either way nothing starts. The value is not
// repeated: it may be something pasted by mistake.
if (!isWebAddress(process.env.APP_URL.trim())) {
  fail('APP_URL has to be the full address of the CRM and nothing after it, starting with https:// or http://: for example https://crm.bluven.com.au, not https://crm.bluven.com.au/login. Correct it and deploy again.');
}

// Two optional settings where a slip would not show at start. With a time zone this server does
// not know everything comes up, and then each page that shows a date fails. An upload limit that
// is not a number is replaced by the default of 500 MB without a word. Left empty, both keep
// their defaults.
const timeZone = process.env.APP_TIMEZONE?.trim();
if (timeZone) {
  // An offset such as +10:00 is known here too, but the pages take it as ten hours east of
  // Greenwich and the database, which puts the reports into days and weeks, as ten hours west.
  // Only the name of a place means the same to both.
  if (/^[+-]/.test(timeZone)) {
    fail('APP_TIMEZONE has to be the name of a place, such as Australia/Sydney or Australia/Brisbane, not an offset such as +10:00. Correct it and deploy again.');
  }
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone });
  } catch {
    fail('APP_TIMEZONE is not a time zone this server knows. Use a name such as Australia/Sydney, or remove the variable to get that one. Correct it and deploy again.');
  }
}
const uploadLimit = process.env.MAX_UPLOAD_MB?.trim();
if (uploadLimit && !(Number.isFinite(Number(uploadLimit)) && Number(uploadLimit) > 0)) {
  fail('MAX_UPLOAD_MB has to be a number of megabytes and nothing else, for example 200. Correct it and deploy again.');
}

// 1. The folder for uploaded files exists and can be written by the application.
const storage = process.env.STORAGE_DIR || '/data/storage';
try {
  mkdirSync(storage, { recursive: true });
  if (isRoot && statSync(storage).uid !== NODE_USER.uid) {
    log(`handing ${storage} to the application user`);
    const done = spawnSync('chown', ['-R', `${NODE_USER.uid}:${NODE_USER.gid}`, storage], { stdio: 'inherit' });
    if (done.status !== 0) fail(`could not change the owner of ${storage}`);
  }
  // An upload is written to this folder first and moved to its place when it is complete. A
  // container stopped in the middle of one leaves the part it had, and nothing else removes it.
  // No upload can be under way now: the web server has not been started.
  const unfinished = path.join(storage, '.tmp');
  const left = existsSync(unfinished) ? readdirSync(unfinished).length : 0;
  if (left > 0) log(`removing ${left} unfinished upload${left === 1 ? '' : 's'} left in ${unfinished}`);
  rmSync(unfinished, { recursive: true, force: true });
} catch (e) {
  fail(`the storage folder ${storage} cannot be prepared: ${e instanceof Error ? e.message : e}`);
}

// 2. Wait until the database takes connections. On a platform's private network the database's
//    name may not resolve yet in the first moments of a container, and the migrations would fail
//    at once and have the container restarted for nothing. Past the limit the migrations are
//    tried anyway, so their own message says what is wrong.
function databaseAddress() {
  try {
    const url = new URL(process.env.DATABASE_URL);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    return host ? { host, port: Number(url.port) || 5432 } : null;
  } catch {
    return null;
  }
}

function takesConnections({ host, port }) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(3000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

const database = databaseAddress();
if (database) {
  // Asked to stop while waiting: nothing has been started yet, so leave at once.
  const leave = () => process.exit(0);
  process.once('SIGTERM', leave);
  process.once('SIGINT', leave);
  const giveUpAt = Date.now() + 60_000;
  let announced = false;
  while (!(await takesConnections(database))) {
    if (Date.now() >= giveUpAt) {
      log(`the database at ${database.host}:${database.port} does not answer; trying the migrations anyway`);
      break;
    }
    if (!announced) log(`waiting for the database at ${database.host}:${database.port}`);
    announced = true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  process.off('SIGTERM', leave);
  process.off('SIGINT', leave);
}

// 3. Bring the database up to date and make sure the reference data and first administrator exist.
//    Both steps do nothing when there is nothing to do, so they run on every start.
function step(label, cwd, command, args) {
  log(label);
  const done = spawnSync(command, args, { cwd: path.join(repo, cwd), env, stdio: 'inherit', ...unprivileged });
  if (done.status !== 0) fail(`"${label}" failed. The application was not started.`);
}
step('database migrations', 'packages/db', 'node_modules/.bin/prisma', ['migrate', 'deploy']);
step('reference data', 'packages/core', 'node', ['--import', 'tsx', 'src/seed.ts']);

// 4. Web server and worker. If either stops, stop the other and exit, so the platform restarts the container.
const children = new Map();
let stopping = false;

function start(name, cwd, args) {
  const child = spawn('node', args, { cwd: path.join(repo, cwd), env, stdio: 'inherit', ...unprivileged });
  children.set(name, child);
  child.on('exit', (code, signal) => {
    children.delete(name);
    if (!stopping) {
      console.error(`[start] ${name} stopped unexpectedly (${signal ?? `exit code ${code}`}); shutting down so the container is restarted`);
      shutdown(code === 0 ? 1 : (code ?? 1));
    } else if (children.size === 0) {
      process.exit(exitCode);
    }
  });
  return child;
}

let exitCode = 0;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const child of children.values()) child.kill('SIGTERM');
  if (children.size === 0) process.exit(code);
  // Do not hang for ever on a child that ignores the signal.
  setTimeout(() => process.exit(code), 25_000).unref();
}
process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

start('web', 'apps/web/.next/standalone/apps/web', ['server.js']);
start('worker', 'apps/worker', ['--import', 'tsx', 'src/index.ts']);
log(`web server on port ${process.env.PORT || 3000}, worker running; files in ${storage}`);
