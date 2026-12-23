import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  DynamoStockerStore,
  resolveDynamoConfig,
  stockToItem,
  type DynamoDocClientLike,
} from './dynamoStore.ts';
import { buildDynamoTableDefinitions, getPrimaryKeyAttribute } from './dynamoTables.ts';
import { JsonStockerStore } from './jsonStore.ts';
import { createInitialDb, HttpError } from './repository.ts';
import { resolveDataBackend } from './store.ts';
import { buildSeedStocks } from './seedStocks.ts';
import { buildMigrationPlan, runMigration } from '../scripts/migrate-json-to-dynamodb.ts';
import { INITIAL_VIRTUAL_BALANCE } from '../src/lib/tradingMath.ts';

interface TableSchema {
  pk: string;
  sk?: string;
}

function makeTableSchemas(prefix: string): Record<string, TableSchema> {
  return {
    [`${prefix}users`]: { pk: 'user_id' },
    [`${prefix}email_index`]: { pk: 'email' },
    [`${prefix}wallets`]: { pk: 'user_id' },
    [`${prefix}stocks`]: { pk: 'symbol' },
    [`${prefix}holdings`]: { pk: 'user_id', sk: 'symbol' },
    [`${prefix}transactions`]: { pk: 'user_id', sk: 'created_at_tx_id' },
    [`${prefix}watchlists`]: { pk: 'user_id', sk: 'symbol' },
    [`${prefix}sessions`]: { pk: 'token_hash' },
    [`${prefix}idempotency`]: { pk: 'user_id', sk: 'idempotency_key' },
    [`${prefix}tickets`]: { pk: 'ticket_id' },
    [`${prefix}config`]: { pk: 'config_key' },
  };
}

function cloneItem<T>(item: T): T {
  return JSON.parse(JSON.stringify(item)) as T;
}

class FakeDynamoError extends Error {
  CancellationReasons?: Array<{ Code: string; Message?: string }>;
  constructor(name: string, message: string, reasons?: Array<{ Code: string; Message?: string }>) {
    super(message);
    this.name = name;
    this.CancellationReasons = reasons;
  }
}

class InMemoryDynamoDocClient implements DynamoDocClientLike {
  readonly tables = new Map<string, Map<string, Record<string, unknown>>>();
  private readonly schemas: Record<string, TableSchema>;

  constructor(prefix = 'stocker_') {
    this.schemas = makeTableSchemas(prefix);
    for (const name of Object.keys(this.schemas)) {
      this.tables.set(name, new Map());
    }
  }

  private getTable(name: string): Map<string, Record<string, unknown>> {
    const tbl = this.tables.get(name);
    if (!tbl) throw new Error(`Unknown fake DynamoDB table: ${name}`);
    return tbl;
  }

  private keyString(tableName: string, obj: Record<string, unknown>): string {
    const schema = this.schemas[tableName];
    if (!schema) throw new Error(`No schema for table ${tableName}`);
    const pkVal = obj[schema.pk];
    if (pkVal === undefined || pkVal === null) {
      throw new Error(`Missing PK ${schema.pk} for ${tableName}`);
    }
    if (schema.sk) {
      const skVal = obj[schema.sk];
      if (skVal === undefined || skVal === null) {
        throw new Error(`Missing SK ${schema.sk} for ${tableName}`);
      }
      return `${String(pkVal)}||${String(skVal)}`;
    }
    return String(pkVal);
  }

  private resolveName(token: string, names?: Record<string, string>): string {
    return names?.[token] ?? token;
  }

  private evalCondition(
    expr: string | undefined,
    existing: Record<string, unknown> | undefined,
    names?: Record<string, string>,
    values?: Record<string, unknown>
  ): boolean {
    if (!expr) return true;
    const trimmed = expr.trim();
    if (trimmed.includes(' OR ')) {
      return trimmed.split(' OR ').some((part) => this.evalCondition(part, existing, names, values));
    }
    if (trimmed.startsWith('attribute_not_exists(') && trimmed.endsWith(')')) {
      const attr = this.resolveName(trimmed.slice('attribute_not_exists('.length, -1).trim(), names);
      return !existing || existing[attr] === undefined;
    }
    if (trimmed.startsWith('attribute_exists(') && trimmed.endsWith(')')) {
      const attr = this.resolveName(trimmed.slice('attribute_exists('.length, -1).trim(), names);
      return Boolean(existing && existing[attr] !== undefined);
    }
    const eqMatch = /^([#\w]+)\s*=\s*(:\w+)$/.exec(trimmed);
    if (eqMatch) {
      const attr = this.resolveName(eqMatch[1], names);
      const expected = values?.[eqMatch[2]];
      return Boolean(existing && existing[attr] === expected);
    }
    throw new Error(`Unsupported fake ConditionExpression: ${trimmed}`);
  }

  private applyUpdate(
    tableName: string,
    key: Record<string, unknown>,
    updateExpr: string,
    names?: Record<string, string>,
    values?: Record<string, unknown>
  ): Record<string, unknown> {
    const tbl = this.getTable(tableName);
    const ks = this.keyString(tableName, key);
    const current = tbl.get(ks);
    const next: Record<string, unknown> = current ? cloneItem(current) : cloneItem(key);

    const setBody = updateExpr.trim().replace(/^SET\s+/i, '');
    for (const assignment of setBody.split(',')) {
      const [lhsRaw, rhsRaw] = assignment.split('=').map((s) => s.trim());
      if (!lhsRaw || !rhsRaw) continue;
      const lhs = this.resolveName(lhsRaw, names);
      next[lhs] = values?.[rhsRaw];
    }
    tbl.set(ks, next);
    return cloneItem(next);
  }

  async send(command: unknown): Promise<Record<string, unknown>> {
    if (command instanceof GetCommand) {
      const { TableName, Key } = command.input;
      const tbl = this.getTable(TableName!);
      const item = tbl.get(this.keyString(TableName!, Key as Record<string, unknown>));
      return { Item: item ? cloneItem(item) : undefined };
    }

    if (command instanceof PutCommand) {
      const { TableName, Item, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } =
        command.input;
      const tbl = this.getTable(TableName!);
      const ks = this.keyString(TableName!, Item as Record<string, unknown>);
      const existing = tbl.get(ks);
      if (!this.evalCondition(ConditionExpression, existing, ExpressionAttributeNames, ExpressionAttributeValues)) {
        throw new FakeDynamoError('ConditionalCheckFailedException', 'Condition failed');
      }
      tbl.set(ks, cloneItem(Item as Record<string, unknown>));
      return {};
    }

    if (command instanceof UpdateCommand) {
      const {
        TableName,
        Key,
        UpdateExpression,
        ConditionExpression,
        ExpressionAttributeNames,
        ExpressionAttributeValues,
        ReturnValues,
      } = command.input;
      const tbl = this.getTable(TableName!);
      const ks = this.keyString(TableName!, Key as Record<string, unknown>);
      const existing = tbl.get(ks);
      if (!this.evalCondition(ConditionExpression, existing, ExpressionAttributeNames, ExpressionAttributeValues)) {
        throw new FakeDynamoError('ConditionalCheckFailedException', 'Condition failed');
      }
      const updated = this.applyUpdate(
        TableName!,
        Key as Record<string, unknown>,
        UpdateExpression!,
        ExpressionAttributeNames,
        ExpressionAttributeValues
      );
      return ReturnValues === 'ALL_NEW' ? { Attributes: updated } : {};
    }

    if (command instanceof DeleteCommand) {
      const { TableName, Key, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } =
        command.input;
      const tbl = this.getTable(TableName!);
      const ks = this.keyString(TableName!, Key as Record<string, unknown>);
      const existing = tbl.get(ks);
      if (!this.evalCondition(ConditionExpression, existing, ExpressionAttributeNames, ExpressionAttributeValues)) {
        throw new FakeDynamoError('ConditionalCheckFailedException', 'Condition failed');
      }
      tbl.delete(ks);
      return {};
    }

    if (command instanceof QueryCommand) {
      const { TableName, KeyConditionExpression, ExpressionAttributeValues, ScanIndexForward } =
        command.input;
      const tbl = this.getTable(TableName!);
      const schema = this.schemas[TableName!];
      const match = /^(\w+)\s*=\s*(:\w+)$/.exec((KeyConditionExpression ?? '').trim());
      const items: Array<Record<string, unknown>> = [];
      if (match) {
        const attr = match[1];
        const expected = ExpressionAttributeValues?.[match[2]];
        for (const item of tbl.values()) {
          if (item[attr] === expected) items.push(cloneItem(item));
        }
      }
      if (schema.sk) {
        items.sort((a, b) => {
          const cmp = String(a[schema.sk!]).localeCompare(String(b[schema.sk!]));
          return ScanIndexForward === false ? -cmp : cmp;
        });
      }
      return { Items: items };
    }

    if (command instanceof ScanCommand) {
      const { TableName, FilterExpression, ExpressionAttributeNames, ExpressionAttributeValues, Select } =
        command.input;
      const tbl = this.getTable(TableName!);
      const items: Array<Record<string, unknown>> = [];
      for (const item of tbl.values()) {
        if (this.evalCondition(FilterExpression, item, ExpressionAttributeNames, ExpressionAttributeValues)) {
          items.push(cloneItem(item));
        }
      }
      if (Select === 'COUNT') {
        return { Count: items.length, ScannedCount: tbl.size };
      }
      return { Items: items, Count: items.length };
    }

    if (command instanceof TransactWriteCommand) {
      const txItems = command.input.TransactItems ?? [];
      const reasons: Array<{ Code: string; Message?: string }> = [];
      let failed = false;

      // Phase 1: check all conditions atomically before mutating
      for (const entry of txItems) {
        if (entry.Put) {
          const tbl = this.getTable(entry.Put.TableName!);
          const ks = this.keyString(entry.Put.TableName!, entry.Put.Item as Record<string, unknown>);
          const ok = this.evalCondition(
            entry.Put.ConditionExpression,
            tbl.get(ks),
            entry.Put.ExpressionAttributeNames,
            entry.Put.ExpressionAttributeValues
          );
          reasons.push({ Code: ok ? 'None' : 'ConditionalCheckFailed' });
          if (!ok) failed = true;
        } else if (entry.Update) {
          const tbl = this.getTable(entry.Update.TableName!);
          const ks = this.keyString(entry.Update.TableName!, entry.Update.Key as Record<string, unknown>);
          const ok = this.evalCondition(
            entry.Update.ConditionExpression,
            tbl.get(ks),
            entry.Update.ExpressionAttributeNames,
            entry.Update.ExpressionAttributeValues
          );
          reasons.push({ Code: ok ? 'None' : 'ConditionalCheckFailed' });
          if (!ok) failed = true;
        } else if (entry.Delete) {
          const tbl = this.getTable(entry.Delete.TableName!);
          const ks = this.keyString(entry.Delete.TableName!, entry.Delete.Key as Record<string, unknown>);
          const ok = this.evalCondition(
            entry.Delete.ConditionExpression,
            tbl.get(ks),
            entry.Delete.ExpressionAttributeNames,
            entry.Delete.ExpressionAttributeValues
          );
          reasons.push({ Code: ok ? 'None' : 'ConditionalCheckFailed' });
          if (!ok) failed = true;
        }
      }

      if (failed) {
        throw new FakeDynamoError('TransactionCanceledException', 'Transaction canceled', reasons);
      }

      // Phase 2: apply all mutations
      for (const entry of txItems) {
        if (entry.Put) {
          const tbl = this.getTable(entry.Put.TableName!);
          const ks = this.keyString(entry.Put.TableName!, entry.Put.Item as Record<string, unknown>);
          tbl.set(ks, cloneItem(entry.Put.Item as Record<string, unknown>));
        } else if (entry.Update) {
          this.applyUpdate(
            entry.Update.TableName!,
            entry.Update.Key as Record<string, unknown>,
            entry.Update.UpdateExpression!,
            entry.Update.ExpressionAttributeNames,
            entry.Update.ExpressionAttributeValues
          );
        } else if (entry.Delete) {
          const tbl = this.getTable(entry.Delete.TableName!);
          const ks = this.keyString(entry.Delete.TableName!, entry.Delete.Key as Record<string, unknown>);
          tbl.delete(ks);
        }
      }
      return {};
    }

    throw new Error(`Unsupported fake DynamoDB command: ${(command as { constructor?: { name?: string } })?.constructor?.name}`);
  }
}

async function createSeededDynamoHarness(prefix = 'stocker_') {
  const client = new InMemoryDynamoDocClient(prefix);
  for (const stock of buildSeedStocks()) {
    await client.send(
      new PutCommand({
        TableName: `${prefix}stocks`,
        Item: stockToItem(stock),
      })
    );
  }
  const storeA = new DynamoStockerStore({ client, region: 'ap-south-1', tablePrefix: prefix });
  const storeB = new DynamoStockerStore({ client, region: 'ap-south-1', tablePrefix: prefix });
  return { client, storeA, storeB };
}

test('resolveDataBackend and resolveDynamoConfig honor defaults and validate input', () => {
  assert.equal(resolveDataBackend({}), 'json');
  assert.equal(resolveDataBackend({ DATA_BACKEND: 'json' }), 'json');
  assert.equal(resolveDataBackend({ DATA_BACKEND: 'dynamodb' }), 'dynamodb');
  assert.equal(resolveDataBackend({ DATA_BACKEND: 'DYNAMODB' }), 'dynamodb');
  assert.throws(() => resolveDataBackend({ DATA_BACKEND: 'sqlite' }), /Unsupported DATA_BACKEND/);

  const cfg = resolveDynamoConfig({});
  assert.equal(cfg.region, 'ap-south-1');
  assert.equal(cfg.tablePrefix, 'stocker_');
  assert.equal(cfg.tables.users, 'stocker_users');
  assert.equal(cfg.tables.emailIndex, 'stocker_email_index');
  assert.equal(cfg.tables.sessions, 'stocker_sessions');
  assert.equal(cfg.tables.idempotency, 'stocker_idempotency');
  assert.equal(cfg.tables.tickets, 'stocker_tickets');
  assert.equal(cfg.tables.config, 'stocker_config');
});

test('DynamoStockerStore supports cross-instance registration, duplicate email rejection, and persistent sessions', async () => {
  const { storeA, storeB } = await createSeededDynamoHarness();

  const reg = await storeA.registerUser({
    fullName: 'Device One User',
    email: 'DeviceOne@Example.com',
    password: 'StrongPassword123',
  });
  assert.equal(reg.user.email, 'deviceone@example.com');
  assert.equal(reg.user.role, 'USER');
  assert.equal(reg.wallet.balance, INITIAL_VIRTUAL_BALANCE);

  // Duplicate email across a different server instance must be rejected atomically with 409
  await assert.rejects(
    () =>
      storeB.registerUser({
        fullName: 'Duplicate Attempt',
        email: 'deviceone@example.com',
        password: 'AnotherPassword123',
      }),
    (err: unknown) => err instanceof HttpError && err.status === 409
  );

  // Session created on instance A is immediately recognized on instance B
  const resolvedUser = await storeB.getUserByToken(reg.token);
  assert.ok(resolvedUser);
  assert.equal(resolvedUser.id, reg.user.id);

  // Default watchlist seeded for new user
  const watchlist = await storeB.getWatchlist(reg.user.id);
  assert.equal(watchlist.length, 3);

  // Wrong password returns 401
  await assert.rejects(
    () => storeB.loginUser({ email: 'deviceone@example.com', password: 'WrongPassword' }),
    (err: unknown) => err instanceof HttpError && err.status === 401
  );

  // Logout on instance B invalidates session on instance A
  await storeB.logout(reg.token);
  assert.equal(await storeA.getUserByToken(reg.token), null);
});

test('DynamoStockerStore admin claim locks atomically and admin overview shows cross-device users', async () => {
  const originalPasscode = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  try {
    const { storeA, storeB } = await createSeededDynamoHarness();

    assert.equal(await storeA.isAdminSetupAvailable(), true);
    const admin = await storeA.claimFirstAdmin({
      fullName: 'Primary Admin',
      email: 'admin@college.edu',
      password: 'AdminPassword123',
    });
    assert.equal(admin.user.role, 'ADMIN');
    assert.equal(await storeB.isAdminSetupAvailable(), false);

    // Second claim attempt from another instance must fail with 403
    await assert.rejects(
      () =>
        storeB.claimFirstAdmin({
          fullName: 'Second Admin',
          email: 'attacker@college.edu',
          password: 'Password1234',
        }),
      (err: unknown) => err instanceof HttpError && err.status === 403
    );

    // User registers on device 2 (instance B)
    const user2 = await storeB.registerUser({
      fullName: 'Remote Student',
      email: 'remote@student.edu',
      password: 'StudentPassword123',
    });

    // Admin on instance A immediately sees both accounts in overview
    const overview = await storeA.getAdminOverview();
    assert.equal(overview.totalUsers, 2);
    assert.ok(overview.users.some((u) => u.id === user2.user.id && u.email === 'remote@student.edu'));
    assert.ok(overview.users.some((u) => u.id === admin.user.id && u.role === 'ADMIN'));
  } finally {
    if (originalPasscode !== undefined) process.env.ADMIN_PASSCODE = originalPasscode;
  }
});

test('DynamoStockerStore handles atomic buy, sell, deposit, withdraw, idempotency, and reset', async () => {
  const { storeA, storeB } = await createSeededDynamoHarness();
  const { user } = await storeA.registerUser({
    fullName: 'Trader Learner',
    email: 'trader@example.com',
    password: 'TraderPassword123',
  });

  // Deposit + idempotent retry on instance B
  const dep1 = await storeA.executeDeposit({
    userId: user.id,
    amount: 25000,
    note: 'Top-up',
    idempotencyKey: 'dep-key-0001',
  });
  assert.equal(dep1.wallet.balance, 125000);
  assert.equal(dep1.wallet.initialBalance, 125000);
  assert.equal(dep1.duplicate, undefined);

  const depDup = await storeB.executeDeposit({
    userId: user.id,
    amount: 25000,
    note: 'Top-up',
    idempotencyKey: 'dep-key-0001',
  });
  assert.equal(depDup.duplicate, true);
  assert.equal(depDup.transaction.id, dep1.transaction.id);
  assert.equal(depDup.wallet.balance, 125000);

  // Withdraw + overdraft rejection
  const wd = await storeA.executeWithdraw({
    userId: user.id,
    amount: 5000,
    idempotencyKey: 'wdr-key-0001',
  });
  assert.equal(wd.wallet.balance, 120000);
  assert.equal(wd.wallet.initialBalance, 120000);

  await assert.rejects(
    () =>
      storeA.executeWithdraw({
        userId: user.id,
        amount: 500000,
        idempotencyKey: 'wdr-over-0001',
      }),
    (err: unknown) => err instanceof HttpError && err.status === 400
  );

  // Buy stock + idempotent retry
  const tcs = await storeA.getStockBySymbol('TCS');
  const buy = await storeA.executeBuy({
    userId: user.id,
    symbol: 'TCS',
    quantity: 5,
    idempotencyKey: 'buy-key-0001',
  });
  assert.equal(buy.transaction.type, 'BUY');
  assert.equal(buy.wallet.balance, Number((120000 - tcs.currentPrice * 5).toFixed(2)));

  const buyDup = await storeB.executeBuy({
    userId: user.id,
    symbol: 'TCS',
    quantity: 5,
    idempotencyKey: 'buy-key-0001',
  });
  assert.equal(buyDup.duplicate, true);
  assert.equal(buyDup.transaction.id, buy.transaction.id);

  // Over-sell rejected
  await assert.rejects(
    () =>
      storeA.executeSell({
        userId: user.id,
        symbol: 'TCS',
        quantity: 20,
        idempotencyKey: 'sell-over-0001',
      }),
    (err: unknown) => err instanceof HttpError && err.status === 400
  );

  // Update stock price and sell all shares to verify realized P&L + holding removal
  await storeA.setStockPrice('TCS', Number((tcs.currentPrice + 100).toFixed(2)));
  const sell = await storeB.executeSell({
    userId: user.id,
    symbol: 'TCS',
    quantity: 5,
    idempotencyKey: 'sell-key-0001',
  });
  assert.equal(sell.transaction.realizedPnL, 500);
  assert.equal(sell.wallet.realizedPnL, 500);

  const portfolioAfterSell = await storeA.getPortfolio(user.id);
  assert.equal(portfolioAfterSell.holdings.length, 0);

  // Buy again then reset wallet
  await storeA.executeBuy({
    userId: user.id,
    symbol: 'INFY',
    quantity: 2,
    idempotencyKey: 'buy-key-0002',
  });
  const resetWallet = await storeB.resetWallet(user.id);
  assert.equal(resetWallet.balance, INITIAL_VIRTUAL_BALANCE);
  assert.equal(resetWallet.realizedPnL, 0);

  const postResetPortfolio = await storeA.getPortfolio(user.id);
  assert.equal(postResetPortfolio.holdings.length, 0);

  const txs = await storeA.getTransactions(user.id);
  assert.ok(txs.some((t) => t.type === 'RESET'));
  assert.ok(txs.some((t) => t.type === 'DEPOSIT'));
  assert.ok(txs.some((t) => t.type === 'WITHDRAW'));
});

test('JsonStockerStore preserves async repository contract against isolated temp file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stocker-json-test-'));
  const dbPath = path.join(tmpDir, 'test-db.json');
  try {
    const jsonStore = new JsonStockerStore(dbPath);
    assert.equal(jsonStore.backendName, 'json');
    const reg = await jsonStore.registerUser({
      fullName: 'Local Test User',
      email: 'local@example.com',
      password: 'LocalPassword123',
    });
    const sessionUser = await jsonStore.getUserByToken(reg.token);
    assert.equal(sessionUser?.email, 'local@example.com');
    const stocks = await jsonStore.getStocks('TCS');
    assert.equal(stocks.stocks.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration script defaults to read-only dry-run and applies cleanly to fake DynamoDB without mutating source JSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stocker-mig-test-'));
  const fixturePath = path.join(tmpDir, 'synthetic-db.json');
  try {
    const db = createInitialDb();
    const now = '2026-12-22T07:00:00.000Z';
    db.users['USR-SYNTH1'] = {
      id: 'USR-SYNTH1',
      email: 'synth@example.com',
      fullName: 'Synthetic Learner',
      role: 'USER',
      riskProfile: 'Balanced',
      emailAlerts: true,
      priceAlerts: true,
      createdAt: now,
      passwordHash: 'deadbeef',
      passwordSalt: 'cafebabe',
    };
    db.emailIndex['synth@example.com'] = 'USR-SYNTH1';
    db.wallets['USR-SYNTH1'] = {
      userId: 'USR-SYNTH1',
      balance: 95000,
      initialBalance: 100000,
      realizedPnL: 250,
      updatedAt: now,
    };
    db.holdings['USR-SYNTH1#TCS'] = {
      userId: 'USR-SYNTH1',
      symbol: 'TCS',
      quantity: 2,
      averageBuyPrice: 2500,
      totalInvested: 5000,
      updatedAt: now,
    };
    db.transactions.push({
      id: 'ORD-SYNTH1',
      userId: 'USR-SYNTH1',
      idempotencyKey: 'idem-synth-1',
      type: 'BUY',
      symbol: 'TCS',
      companyName: 'Tata Consultancy Services',
      quantity: 2,
      price: 2500,
      totalAmount: 5000,
      realizedPnL: null,
      balanceAfter: 95000,
      createdAt: now,
    });
    db.idempotencyKeys['USR-SYNTH1#idem-synth-1'] = 'ORD-SYNTH1';
    db.watchlists['USR-SYNTH1#INFY'] = {
      userId: 'USR-SYNTH1',
      symbol: 'INFY',
      addedAt: now,
    };
    db.sessions['abc123hash'] = {
      tokenHash: 'abc123hash',
      userId: 'USR-SYNTH1',
      createdAt: now,
      expiresAt: '2020-01-01T00:00:00.000Z',
    };

    const originalText = JSON.stringify(db, null, 2);
    fs.writeFileSync(fixturePath, originalText, 'utf8');

    const plan = buildMigrationPlan(db, {
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
      includeSessions: true,
      nowMs: new Date('2026-12-22T08:00:00.000Z').getTime(),
    });
    assert.equal(plan.counts.users, 1);
    assert.equal(plan.counts.emailIndex, 1);
    assert.equal(plan.counts.wallets, 1);
    assert.equal(plan.counts.holdings, 1);
    assert.equal(plan.counts.transactions, 1);
    assert.equal(plan.counts.idempotency, 1);
    assert.equal(plan.counts.watchlists, 1);
    assert.equal(plan.counts.sessionsIncluded, 0);
    assert.equal(plan.counts.sessionsSkippedExpired, 1);

    // Dry-run writes zero items and does not modify source JSON
    const dryResult = await runMigration({
      sourcePath: fixturePath,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    assert.equal(dryResult.mode, 'dry-run');
    assert.equal(dryResult.itemsWritten, 0);
    assert.equal(fs.readFileSync(fixturePath, 'utf8'), originalText);

    // Apply writes to fake client and migrated user appears cleanly in DynamoStockerStore
    const fakeClient = new InMemoryDynamoDocClient('stocker_');
    const applyResult = await runMigration({
      sourcePath: fixturePath,
      apply: true,
      client: fakeClient,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    assert.equal(applyResult.mode, 'apply');
    assert.equal(applyResult.itemsWritten, applyResult.totalItemsPlanned);
    assert.equal(applyResult.itemsSkippedExisting, 0);
    assert.equal(applyResult.itemsFailed, 0);
    assert.equal(applyResult.partialFailure, false);
    assert.equal(applyResult.verification?.passed, true);
    assert.equal(fs.readFileSync(fixturePath, 'utf8'), originalText);

    const migratedStore = new DynamoStockerStore({
      client: fakeClient,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    const overview = await migratedStore.getAdminOverview();
    assert.equal(overview.totalUsers, 1);
    assert.equal(overview.users[0].email, 'synth@example.com');
    assert.equal(overview.users[0].balance, 95000);
    assert.equal(overview.users[0].holdingsCount, 1);

    // Simulate newer production activity AFTER initial migration:
    // deposit ₹10,000 and register a brand-new user directly in DynamoDB.
    await migratedStore.executeDeposit({
      userId: 'USR-SYNTH1',
      amount: 10000,
      idempotencyKey: 'prod-dep-1',
    });
    await migratedStore.registerUser({
      fullName: 'New Prod User',
      email: 'prod-new@example.com',
      password: 'ProdPassword123',
    });

    // Re-running migration must NOT overwrite newer production records
    const repeatResult = await runMigration({
      sourcePath: fixturePath,
      apply: true,
      client: fakeClient,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    assert.equal(repeatResult.itemsWritten, 0);
    assert.equal(repeatResult.itemsSkippedExisting, repeatResult.totalItemsPlanned);
    assert.equal(repeatResult.itemsFailed, 0);
    assert.equal(repeatResult.verification?.passed, true);
    assert.equal(
      repeatResult.verification?.tables.find((t) => t.table === 'stocker_users')?.status,
      'destination-ahead'
    );

    const afterRepeatOverview = await migratedStore.getAdminOverview();
    assert.equal(afterRepeatOverview.totalUsers, 2);
    const synthUserAfter = afterRepeatOverview.users.find((u) => u.id === 'USR-SYNTH1');
    assert.equal(synthUserAfter?.balance, 105000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration reports partial failures clearly without leaking secrets and recovers cleanly on retry', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stocker-mig-fail-'));
  const fixturePath = path.join(tmpDir, 'partial-db.json');
  try {
    const db = createInitialDb();
    const now = '2026-12-22T07:00:00.000Z';
    db.users['USR-P1'] = {
      id: 'USR-P1',
      email: 'partial@example.com',
      fullName: 'Partial User',
      role: 'USER',
      riskProfile: 'Balanced',
      emailAlerts: true,
      priceAlerts: true,
      createdAt: now,
      passwordHash: 'super-secret-hash-should-not-log',
      passwordSalt: 'super-secret-salt-should-not-log',
    };
    db.emailIndex['partial@example.com'] = 'USR-P1';
    db.wallets['USR-P1'] = {
      userId: 'USR-P1',
      balance: 100000,
      initialBalance: 100000,
      realizedPnL: 0,
      updatedAt: now,
    };
    fs.writeFileSync(fixturePath, JSON.stringify(db, null, 2), 'utf8');

    const backingClient = new InMemoryDynamoDocClient('stocker_');
    let failOnce = true;
    const flakyClient: DynamoDocClientLike = {
      async send(command: unknown) {
        if (
          failOnce &&
          command instanceof PutCommand &&
          command.input.TableName === 'stocker_wallets'
        ) {
          failOnce = false;
          const err = new Error('Simulated ProvisionedThroughputExceeded');
          err.name = 'ProvisionedThroughputExceededException';
          throw err;
        }
        return backingClient.send(command);
      },
    };

    const firstAttempt = await runMigration({
      sourcePath: fixturePath,
      apply: true,
      client: flakyClient,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    assert.equal(firstAttempt.partialFailure, true);
    assert.equal(firstAttempt.itemsFailed, 1);
    assert.ok(firstAttempt.itemsWritten > 0);
    assert.equal(firstAttempt.failures[0].table, 'stocker_wallets');
    assert.equal(firstAttempt.failures[0].errorName, 'ProvisionedThroughputExceededException');
    assert.equal(firstAttempt.verification?.passed, false);
    assert.equal(
      firstAttempt.verification?.tables.find((t) => t.table === 'stocker_wallets')?.status,
      'mismatch'
    );
    const serializedFailures = JSON.stringify(firstAttempt.failures);
    assert.ok(!serializedFailures.includes('super-secret-hash-should-not-log'));
    assert.ok(!serializedFailures.includes('super-secret-salt-should-not-log'));

    // Retry with healthy client: skips previously written records and inserts only the missing wallet
    const retryAttempt = await runMigration({
      sourcePath: fixturePath,
      apply: true,
      client: backingClient,
      region: 'ap-south-1',
      tablePrefix: 'stocker_',
    });
    assert.equal(retryAttempt.itemsFailed, 0);
    assert.equal(retryAttempt.partialFailure, false);
    assert.equal(retryAttempt.itemsWritten, 1);
    assert.equal(retryAttempt.itemsSkippedExisting, retryAttempt.totalItemsPlanned - 1);
    assert.equal(retryAttempt.verification?.passed, true);
    assert.equal(
      retryAttempt.verification?.tables.find((t) => t.table === 'stocker_wallets')?.status,
      'match'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DynamoDB table definitions, tables.json, and cloudformation.yaml match resolveDynamoConfig exactly', () => {
  const cfg = resolveDynamoConfig({ AWS_REGION: 'ap-south-1', DYNAMODB_TABLE_PREFIX: 'stocker_' });
  const expectedNames = Object.values(cfg.tables).sort();
  assert.equal(expectedNames.length, 11);

  const codeDefs = buildDynamoTableDefinitions('stocker_');
  assert.equal(codeDefs.length, 11);
  assert.deepEqual(
    codeDefs.map((d) => d.TableName).sort(),
    expectedNames
  );
  for (const def of codeDefs) {
    assert.equal(def.BillingMode, 'PAY_PER_REQUEST');
    assert.ok(getPrimaryKeyAttribute(def).length > 0);
  }

  const tablesJsonPath = path.resolve(process.cwd(), 'infra', 'dynamodb', 'tables.json');
  const tablesJson = JSON.parse(fs.readFileSync(tablesJsonPath, 'utf8')) as {
    region: string;
    tablePrefix: string;
    billingMode: string;
    tables: Array<{
      TableName: string;
      BillingMode: string;
      KeySchema: Array<{ AttributeName: string; KeyType: string }>;
      AttributeDefinitions: Array<{ AttributeName: string; AttributeType: string }>;
      GlobalSecondaryIndexes?: Array<{ IndexName: string }>;
      TimeToLiveSpecification?: { AttributeName: string; Enabled: boolean };
    }>;
  };

  assert.equal(tablesJson.region, 'ap-south-1');
  assert.equal(tablesJson.tablePrefix, 'stocker_');
  assert.equal(tablesJson.billingMode, 'PAY_PER_REQUEST');
  assert.equal(tablesJson.tables.length, 11);
  assert.deepEqual(
    tablesJson.tables.map((t) => t.TableName).sort(),
    expectedNames
  );

  for (const def of codeDefs) {
    const jsonTable = tablesJson.tables.find((t) => t.TableName === def.TableName);
    assert.ok(jsonTable, `Missing ${def.TableName} in infra/dynamodb/tables.json`);
    assert.equal(jsonTable.BillingMode, 'PAY_PER_REQUEST');
    assert.deepEqual(jsonTable.KeySchema, def.KeySchema);
    assert.deepEqual(jsonTable.AttributeDefinitions, def.AttributeDefinitions);
    assert.deepEqual(jsonTable.TimeToLiveSpecification, def.TimeToLiveSpecification);
  }

  // Verify TTL is configured on sessions and idempotency tables specifically
  const ttlTables = tablesJson.tables
    .filter((t) => t.TimeToLiveSpecification?.Enabled)
    .map((t) => `${t.TableName}:${t.TimeToLiveSpecification?.AttributeName}`)
    .sort();
  assert.deepEqual(ttlTables, [
    'stocker_idempotency:expires_at_epoch',
    'stocker_sessions:expires_at_epoch',
  ]);

  // Verify CloudFormation template includes all 11 table suffixes, PAY_PER_REQUEST, TTL, and Retain policy
  const cfPath = path.resolve(process.cwd(), 'infra', 'dynamodb', 'cloudformation.yaml');
  const cfText = fs.readFileSync(cfPath, 'utf8');
  assert.equal((cfText.match(/Type: AWS::DynamoDB::Table/g) ?? []).length, 11);
  assert.equal((cfText.match(/BillingMode: PAY_PER_REQUEST/g) ?? []).length, 11);
  assert.equal((cfText.match(/DeletionPolicy: Retain/g) ?? []).length, 11);
  assert.equal((cfText.match(/AttributeName: expires_at_epoch/g) ?? []).length, 2);
  for (const name of expectedNames) {
    const suffix = name.replace(/^stocker_/, '');
    assert.ok(cfText.includes(`TableName: !Sub '\${TablePrefix}${suffix}'`), `Missing CFN resource for ${name}`);
  }
});

test('checkHealth verifies active repository readiness cleanly', async () => {
  const { storeA } = await createSeededDynamoHarness();
  assert.deepEqual(await storeA.checkHealth(), { ok: true });

  const failingClient: DynamoDocClientLike = {
    async send() {
      throw new Error('DynamoDB unreachable');
    },
  };
  const unhealthyStore = new DynamoStockerStore({
    client: failingClient,
    region: 'ap-south-1',
    tablePrefix: 'stocker_',
  });
  await assert.rejects(() => unhealthyStore.checkHealth(), /DynamoDB unreachable/);
});
