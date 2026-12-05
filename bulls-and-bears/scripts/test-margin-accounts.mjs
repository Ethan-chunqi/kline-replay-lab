import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createMarginAccounts} from '../margin-accounts.js';
import {createAccount, open, close} from '../margin-engine.js';

const activeTab = new AsyncLocalStorage();
for (const key of ['localStorage', 'sessionStorage', 'navigator']) {
  Object.defineProperty(globalThis, key, {configurable:true, get:() => activeTab.getStore()[key]});
}

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function browser() {
  const localStorage = memoryStorage();
  const queues = new Map();
  const locks = {request(name, work) {
    const next = (queues.get(name) ?? Promise.resolve()).then(work);
    queues.set(name, next.catch(() => {}));
    return next;
  }};
  async function tab(sessionStorage = memoryStorage()) {
    const context = {localStorage, sessionStorage, navigator:{locks}};
    const store = activeTab.run(context, createMarginAccounts);
    await store.ready;
    return {store, run: fn => activeTab.run(context, () => fn(store)), reload: () => tab(sessionStorage)};
  }
  return {tab, localStorage};
}

const btc = {key:'BTCUSDT/binance-usdm', symbol:'BTCUSDT', side:'long', margin:1000, leverage:2, price:100, time:1000};
const originalKey = 'bb-margin/v1/live';
const account = (tab, id) => tab.store.wallets.get(id).account;
function place(tab, id, changes = {}) {
  return tab.run(store => store.change(id, wallet => {
    assert.equal(open(wallet.account, {...btc, ...changes}).error, null);
    return true;
  }));
}

test('the first visit creates one funded wallet per browser, even when two tabs arrive together', async () => {
  const site = browser(), otherProfile = browser();
  const [first, second, other] = await Promise.all([site.tab(), site.tab(), otherProfile.tab()]);
  const code = first.store.browserCode;
  assert.equal(typeof code, 'string');
  assert.ok(code.trim());
  assert.equal(second.store.browserCode, code);
  assert.equal((await first.reload()).store.browserCode, code);
  assert.ok(other.store.browserCode.trim());
  assert.notEqual(other.store.browserCode, code);
  for (const profile of [site, otherProfile]) {
    assert.deepEqual(JSON.parse(profile.localStorage.getItem(originalKey)).account, createAccount());
  }
  await place(first, '1');
  assert.equal(account(await site.tab(), '1').cash, 8999);
  assert.equal(account(await otherProfile.tab(), '1').cash, 10000);
});

test('preserves the legacy account, and concurrent creations each receive 10,000 USDT', async () => {
  const site = browser();
  const legacy = createAccount();
  const {position} = open(legacy, btc);
  close(legacy, position.id, {key:btc.key, price:104, time:1010});
  open(legacy, {...btc, time:1020});
  site.localStorage.setItem(originalKey, JSON.stringify({account:legacy}));
  const [first, second] = await Promise.all([site.tab(), site.tab()]);
  assert.deepEqual(account(first, '1'), legacy);
  const [alice, bob] = await Promise.all([
    first.run(store => store.create('Alice')),
    second.run(store => store.create('Bob')),
  ]);
  assert.notEqual(alice, bob);
  const observer = await site.tab();
  assert.deepEqual(account(observer, '1'), legacy);
  for (const [id, name] of [[alice, 'Alice'], [bob, 'Bob']]) {
    assert.equal(observer.store.wallets.get(id).name, name);
    assert.equal(account(observer, id).cash, 10000);
    assert.deepEqual(account(observer, id), createAccount());
  }
  assert.equal(observer.store.wallets.size, 3);
});

test('concurrent orders survive on the same and different accounts, and reset affects only its target', async () => {
  const site = browser();
  const [first, second] = await Promise.all([site.tab(), site.tab()]);
  const alt = await first.run(store => store.create('Alt'));
  for (let i = 0; i < site.localStorage.length; i++) {
    second.run(store => store.sync(site.localStorage.key(i)));
  }
  second.run(store => store.select(alt));
  assert.equal((await first.reload()).store.selected, '1');
  assert.equal((await second.reload()).store.selected, alt);

  await Promise.all([
    place(first, '1'),
    place(second, '1', {side:'short'}),
    place(second, alt, {margin:500, side:'short'}),
  ]);
  const observer = await site.tab();
  const shared = account(observer, '1');
  assert.deepEqual(new Set(shared.positions.map(p => p.side)), new Set(['long', 'short']));
  assert.deepEqual(shared.positions.map(p => p.id).sort(), [1, 2]);
  assert.equal(shared.cash, 7998);
  const untouched = structuredClone(account(observer, alt));
  assert.equal(untouched.cash, 9499.5);
  assert.deepEqual(untouched.positions.map(p => p.side), ['short']);

  await first.run(store => store.change('1', wallet => {
    wallet.account = createAccount();
    return true;
  }));
  const reopened = await second.reload();
  assert.equal(reopened.store.selected, alt);
  assert.deepEqual(account(reopened, '1'), createAccount());
  assert.deepEqual(account(reopened, alt), untouched);
});
