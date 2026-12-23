import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import {
  holdingToItem,
  resolveDynamoConfig,
  stockToItem,
  ticketToItem,
  txToItem,
  userToItem,
  walletToItem,
  type DynamoDocClientLike,
  type DynamoTableNames,
} from '../server/dynamoStore.ts';
import {
  buildDynamoTableDefinitions,
  getPrimaryKeyAttribute,
} from '../server/dynamoTables.ts';
import type { StockerDatabase } from '../server/repository.ts';

dotenv.config();

export interface PlannedPut {
  table: string;
  keyDescription: string;
  conditionExpression: string;
  item: Record<string, unknown>;
}

export interface MigrationPlan {
  region: string;
  tablePrefix: string;
  tables: DynamoTableNames;
  counts: {
    users: number;
    emailIndex: number;
    wallets: number;
    stocks: number;
    holdings: number;
    transactions: number;
    idempotency: number;
    watchlists: number;
    tickets: number;
    sessionsIncluded: number;
    sessionsSkippedExpired: number;
    sessionsSkippedByFlag: number;
    config: number;
  };
  sourceCountByTable: Record<string, number>;
  puts: PlannedPut[];
}

export interface TableMigrationStats {
  table: string;
  planned: number;
  written: number;
  skippedExisting: number;
  failed: number;
  unprocessed: number;
}

export interface MigrationFailureDetail {
  table: string;
  keyDescription: string;
  errorName: string;
  message: string;
}

export type VerificationStatus = 'match' | 'destination-ahead' | 'mismatch' | 'skipped' | 'error';

export interface TableVerificationResult {
  table: string;
  sourceCount: number;
  destinationCount: number | null;
  status: VerificationStatus;
  error?: string;
}

export interface MigrationVerificationSummary {
  passed: boolean;
  tables: TableVerificationResult[];
}

export interface BuildMigrationPlanOptions {
  region?: string;
  tablePrefix?: string;
  includeSessions?: boolean;
  nowMs?: number;
}

function isConditionalCheckFailed(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'ConditionalCheckFailedException'
  );
}

function getErrorSummary(err: unknown): { errorName: string; message: string } {
  if (err instanceof Error) {
    return {
      errorName: err.name || 'Error',
      message: err.message,
    };
  }
  return {
    errorName: 'UnknownError',
    message: String(err),
  };
}

export function buildMigrationPlan(
  db: StockerDatabase,
  options: BuildMigrationPlanOptions = {}
): MigrationPlan {
  const { region, tablePrefix, tables } = resolveDynamoConfig({
    ...process.env,
    ...(options.region ? { AWS_REGION: options.region } : {}),
    ...(options.tablePrefix ? { DYNAMODB_TABLE_PREFIX: options.tablePrefix } : {}),
  });

  // Build insert-only condition expressions directly from canonical table definitions
  // so repeated migrations can never silently overwrite existing production records.
  const tableDefs = buildDynamoTableDefinitions(tablePrefix);
  const conditionByTable = new Map<string, string>();
  const sourceCountByTable: Record<string, number> = {};
  for (const def of tableDefs) {
    const pkAttr = getPrimaryKeyAttribute(def);
    conditionByTable.set(def.TableName, `attribute_not_exists(${pkAttr})`);
    sourceCountByTable[def.TableName] = 0;
  }

  const pushPut = (table: string, keyDescription: string, item: Record<string, unknown>): void => {
    const conditionExpression = conditionByTable.get(table);
    if (!conditionExpression) {
      throw new Error(`No canonical table definition found for '${table}'.`);
    }
    puts.push({ table, keyDescription, conditionExpression, item });
    sourceCountByTable[table] = (sourceCountByTable[table] ?? 0) + 1;
  };

  const nowMs = options.nowMs ?? Date.now();
  const includeSessions = options.includeSessions ?? false;
  const puts: PlannedPut[] = [];

  const users = Object.values(db.users ?? {});
  for (const user of users) {
    pushPut(tables.users, `user_id=${user.id}`, userToItem(user));
  }

  const emailEntries = Object.entries(db.emailIndex ?? {});
  for (const [email, userId] of emailEntries) {
    const normalizedEmail = email.trim().toLowerCase();
    const createdAt = db.users?.[userId]?.createdAt ?? new Date(nowMs).toISOString();
    pushPut(tables.emailIndex, `email=${normalizedEmail}`, {
      email: normalizedEmail,
      user_id: userId,
      created_at: createdAt,
    });
  }

  const wallets = Object.values(db.wallets ?? {});
  for (const wallet of wallets) {
    pushPut(tables.wallets, `user_id=${wallet.userId}`, walletToItem(wallet));
  }

  const stocks = Object.values(db.stocks ?? {});
  for (const stock of stocks) {
    pushPut(tables.stocks, `symbol=${stock.symbol}`, stockToItem(stock));
  }

  const holdings = Object.values(db.holdings ?? {}).filter((h) => h.quantity > 0);
  for (const holding of holdings) {
    pushPut(
      tables.holdings,
      `user_id=${holding.userId},symbol=${holding.symbol}`,
      holdingToItem(holding)
    );
  }

  const transactions = Array.isArray(db.transactions) ? db.transactions : [];
  const txById = new Map(transactions.map((t) => [t.id, t]));
  for (const tx of transactions) {
    pushPut(tables.transactions, `user_id=${tx.userId},tx_id=${tx.id}`, txToItem(tx));
  }

  const idempotencyEntries = Object.entries(db.idempotencyKeys ?? {});
  const ttlEpoch = Math.floor(nowMs / 1000) + 60 * 60 * 24 * 30;
  let idempotencyCount = 0;
  for (const [compositeKey, txId] of idempotencyEntries) {
    const sep = compositeKey.indexOf('#');
    if (sep <= 0) continue;
    const userId = compositeKey.slice(0, sep);
    const idempotencyKey = compositeKey.slice(sep + 1);
    const tx = txById.get(txId);
    pushPut(tables.idempotency, `user_id=${userId},idempotency_key=${idempotencyKey}`, {
      user_id: userId,
      idempotency_key: idempotencyKey,
      tx_id: txId,
      ...(tx ? { created_at_tx_id: `${tx.createdAt}#${tx.id}` } : {}),
      expires_at_epoch: ttlEpoch,
    });
    idempotencyCount += 1;
  }

  const watchlists = Object.values(db.watchlists ?? {});
  for (const watch of watchlists) {
    pushPut(tables.watchlists, `user_id=${watch.userId},symbol=${watch.symbol}`, {
      user_id: watch.userId,
      symbol: watch.symbol,
      added_at: watch.addedAt,
    });
  }

  const tickets = Array.isArray(db.tickets) ? db.tickets : [];
  for (const ticket of tickets) {
    pushPut(tables.tickets, `ticket_id=${ticket.id}`, ticketToItem(ticket));
  }

  const sessions = Object.values(db.sessions ?? {});
  let sessionsIncluded = 0;
  let sessionsSkippedExpired = 0;
  let sessionsSkippedByFlag = 0;
  for (const session of sessions) {
    if (!includeSessions) {
      sessionsSkippedByFlag += 1;
      continue;
    }
    const expiresMs = new Date(session.expiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      sessionsSkippedExpired += 1;
      continue;
    }
    pushPut(tables.sessions, `token_hash=${session.tokenHash.slice(0, 8)}...`, {
      token_hash: session.tokenHash,
      user_id: session.userId,
      created_at: session.createdAt,
      expires_at: session.expiresAt,
      expires_at_epoch: Math.floor(expiresMs / 1000),
    });
    sessionsIncluded += 1;
  }

  let configCount = 0;
  if (db.marketMeta) {
    pushPut(tables.config, 'config_key=market_meta', {
      config_key: 'market_meta',
      volatility_level: db.marketMeta.volatilityLevel,
      simulation_tick_count: db.marketMeta.simulationTickCount,
      last_refreshed_at: db.marketMeta.lastRefreshedAt,
    });
    configCount += 1;
  }

  pushPut(tables.config, 'config_key=admin_state', {
    config_key: 'admin_state',
    admin_claimed: Boolean(db.adminClaimed),
    updated_at: new Date(nowMs).toISOString(),
  });
  configCount += 1;

  return {
    region,
    tablePrefix,
    tables,
    counts: {
      users: users.length,
      emailIndex: emailEntries.length,
      wallets: wallets.length,
      stocks: stocks.length,
      holdings: holdings.length,
      transactions: transactions.length,
      idempotency: idempotencyCount,
      watchlists: watchlists.length,
      tickets: tickets.length,
      sessionsIncluded,
      sessionsSkippedExpired,
      sessionsSkippedByFlag,
      config: configCount,
    },
    sourceCountByTable,
    puts,
  };
}

async function countTableItems(
  client: DynamoDocClientLike,
  tableName: string
): Promise<number> {
  let total = 0;
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await client.send(
      new ScanCommand({
        TableName: tableName,
        Select: 'COUNT',
        ConsistentRead: true,
        ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
      })
    );
    if (typeof res.Count === 'number') {
      total += res.Count;
    } else if (Array.isArray(res.Items)) {
      total += res.Items.length;
    }
    lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);
  return total;
}

export async function verifyMigrationCounts(
  plan: MigrationPlan,
  client: DynamoDocClientLike,
  includeSessions: boolean
): Promise<MigrationVerificationSummary> {
  const results: TableVerificationResult[] = [];
  let passed = true;

  for (const [table, sourceCount] of Object.entries(plan.sourceCountByTable)) {
    if (table === plan.tables.sessions && !includeSessions && sourceCount === 0) {
      results.push({
        table,
        sourceCount,
        destinationCount: null,
        status: 'skipped',
      });
      continue;
    }

    try {
      const destinationCount = await countTableItems(client, table);
      let status: VerificationStatus;
      if (destinationCount === sourceCount) {
        status = 'match';
      } else if (destinationCount > sourceCount) {
        status = 'destination-ahead';
      } else {
        status = 'mismatch';
        passed = false;
      }
      results.push({ table, sourceCount, destinationCount, status });
    } catch (err) {
      const summary = getErrorSummary(err);
      passed = false;
      results.push({
        table,
        sourceCount,
        destinationCount: null,
        status: 'error',
        error: `${summary.errorName}: ${summary.message}`,
      });
    }
  }

  return { passed, tables: results };
}

export interface RunMigrationOptions extends BuildMigrationPlanOptions {
  sourcePath?: string;
  apply?: boolean;
  verifyOnly?: boolean;
  maxFailures?: number;
  client?: DynamoDocClientLike;
}

export interface MigrationResult {
  mode: 'dry-run' | 'apply' | 'verify-only';
  sourcePath: string;
  region: string;
  tablePrefix: string;
  counts: MigrationPlan['counts'];
  totalItemsPlanned: number;
  itemsWritten: number;
  itemsSkippedExisting: number;
  itemsFailed: number;
  itemsUnprocessed: number;
  partialFailure: boolean;
  abortedEarly: boolean;
  perTable: TableMigrationStats[];
  failures: MigrationFailureDetail[];
  verification: MigrationVerificationSummary | null;
}

export function loadJsonDatabaseReadOnly(sourcePath: string): StockerDatabase {
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Source JSON file not found: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  return JSON.parse(raw) as StockerDatabase;
}

function createDynamoClient(region: string): DynamoDocClientLike {
  return DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  }) as unknown as DynamoDocClientLike;
}

export async function runMigration(options: RunMigrationOptions = {}): Promise<MigrationResult> {
  const sourcePath = path.resolve(
    options.sourcePath ?? path.join(process.cwd(), 'data', 'stocker-db.json')
  );
  const verifyOnly = options.verifyOnly === true;
  const apply = !verifyOnly && options.apply === true;
  const includeSessions = options.includeSessions ?? false;
  const maxFailures =
    typeof options.maxFailures === 'number' && options.maxFailures > 0
      ? Math.floor(options.maxFailures)
      : 25;

  const db = loadJsonDatabaseReadOnly(sourcePath);
  const plan = buildMigrationPlan(db, options);

  const statsMap = new Map<string, TableMigrationStats>();
  for (const [table, planned] of Object.entries(plan.sourceCountByTable)) {
    statsMap.set(table, {
      table,
      planned,
      written: 0,
      skippedExisting: 0,
      failed: 0,
      unprocessed: planned,
    });
  }

  if (!apply && !verifyOnly) {
    return {
      mode: 'dry-run',
      sourcePath,
      region: plan.region,
      tablePrefix: plan.tablePrefix,
      counts: plan.counts,
      totalItemsPlanned: plan.puts.length,
      itemsWritten: 0,
      itemsSkippedExisting: 0,
      itemsFailed: 0,
      itemsUnprocessed: plan.puts.length,
      partialFailure: false,
      abortedEarly: false,
      perTable: Array.from(statsMap.values()),
      failures: [],
      verification: null,
    };
  }

  const client = options.client ?? createDynamoClient(plan.region);

  if (verifyOnly) {
    const verification = await verifyMigrationCounts(plan, client, includeSessions);
    return {
      mode: 'verify-only',
      sourcePath,
      region: plan.region,
      tablePrefix: plan.tablePrefix,
      counts: plan.counts,
      totalItemsPlanned: plan.puts.length,
      itemsWritten: 0,
      itemsSkippedExisting: 0,
      itemsFailed: 0,
      itemsUnprocessed: 0,
      partialFailure: false,
      abortedEarly: false,
      perTable: Array.from(statsMap.values()).map((s) => ({ ...s, unprocessed: 0 })),
      failures: [],
      verification,
    };
  }

  let itemsWritten = 0;
  let itemsSkippedExisting = 0;
  let itemsFailed = 0;
  let abortedEarly = false;
  const failures: MigrationFailureDetail[] = [];

  for (let i = 0; i < plan.puts.length; i += 1) {
    const put = plan.puts[i];
    const tableStats = statsMap.get(put.table)!;

    try {
      await client.send(
        new PutCommand({
          TableName: put.table,
          Item: put.item,
          ConditionExpression: put.conditionExpression,
        })
      );
      itemsWritten += 1;
      tableStats.written += 1;
      tableStats.unprocessed -= 1;
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        // Record already exists in DynamoDB: preserve existing production data.
        itemsSkippedExisting += 1;
        tableStats.skippedExisting += 1;
        tableStats.unprocessed -= 1;
      } else {
        const summary = getErrorSummary(err);
        itemsFailed += 1;
        tableStats.failed += 1;
        tableStats.unprocessed -= 1;
        failures.push({
          table: put.table,
          keyDescription: put.keyDescription,
          errorName: summary.errorName,
          message: summary.message,
        });
        if (itemsFailed >= maxFailures && i + 1 < plan.puts.length) {
          abortedEarly = true;
          break;
        }
      }
    }
  }

  const itemsUnprocessed = plan.puts.length - (itemsWritten + itemsSkippedExisting + itemsFailed);
  const partialFailure =
    itemsFailed > 0 && (itemsWritten > 0 || itemsSkippedExisting > 0 || itemsUnprocessed > 0);

  const verification = await verifyMigrationCounts(plan, client, includeSessions);

  return {
    mode: 'apply',
    sourcePath,
    region: plan.region,
    tablePrefix: plan.tablePrefix,
    counts: plan.counts,
    totalItemsPlanned: plan.puts.length,
    itemsWritten,
    itemsSkippedExisting,
    itemsFailed,
    itemsUnprocessed,
    partialFailure,
    abortedEarly,
    perTable: Array.from(statsMap.values()),
    failures,
    verification,
  };
}

function parseCliArgs(argv: string[]): RunMigrationOptions {
  let apply = false;
  let verifyOnly = false;
  let includeSessions = false;
  let sourcePath: string | undefined;
  let region: string | undefined;
  let tablePrefix: string | undefined;
  let maxFailures: number | undefined;

  for (const arg of argv) {
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--verify-only') {
      verifyOnly = true;
    } else if (arg === '--include-sessions') {
      includeSessions = true;
    } else if (arg.startsWith('--source=')) {
      sourcePath = arg.slice('--source='.length).trim();
    } else if (arg.startsWith('--region=')) {
      region = arg.slice('--region='.length).trim();
    } else if (arg.startsWith('--prefix=')) {
      tablePrefix = arg.slice('--prefix='.length).trim();
    } else if (arg.startsWith('--max-failures=')) {
      const parsed = Number(arg.slice('--max-failures='.length).trim());
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --max-failures value: ${arg}`);
      }
      maxFailures = parsed;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { apply, verifyOnly, includeSessions, sourcePath, region, tablePrefix, maxFailures };
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = await runMigration(opts);

  console.log(`STOCKER JSON -> DynamoDB migration (${result.mode})`);
  console.log(`Region: ${result.region} | Table prefix: ${result.tablePrefix}`);
  console.log(`Source file (read-only, untouched): ${result.sourcePath}`);
  console.log('Planned record counts:', JSON.stringify(result.counts, null, 2));
  console.log(`Total items planned: ${result.totalItemsPlanned}`);

  if (result.mode === 'dry-run') {
    console.log('Overwrite protection: all planned writes use attribute_not_exists(<pk>).');
    console.log('Dry run complete. No AWS connection was opened and no data was written.');
    console.log('Re-run with --apply only after provisioning all 11 DynamoDB tables and configuring server-side AWS credentials.');
    return;
  }

  if (result.mode === 'apply') {
    console.log(
      `Execution summary: written=${result.itemsWritten}, skippedExisting=${result.itemsSkippedExisting}, failed=${result.itemsFailed}, unprocessed=${result.itemsUnprocessed}`
    );
    console.log('Per-table summary:');
    for (const s of result.perTable) {
      console.log(
        `  - ${s.table}: planned=${s.planned}, written=${s.written}, skippedExisting=${s.skippedExisting}, failed=${s.failed}, unprocessed=${s.unprocessed}`
      );
    }
  }

  if (result.failures.length > 0) {
    console.error(
      result.abortedEarly
        ? `Migration stopped early after reaching failure limit (${result.failures.length} failures):`
        : `Migration completed with ${result.failures.length} failure(s):`
    );
    for (const f of result.failures) {
      console.error(`  - [${f.table}] ${f.keyDescription} -> ${f.errorName}: ${f.message}`);
    }
    console.error(
      'Recovery guidance: original JSON file was not modified. Fix the reported issue and re-run with --apply; existing DynamoDB records are protected by attribute_not_exists(...) and will be safely skipped.'
    );
  }

  if (result.verification) {
    console.log(
      `Post-migration count verification: ${result.verification.passed ? 'PASSED' : 'FAILED'}`
    );
    for (const v of result.verification.tables) {
      const destLabel = v.destinationCount === null ? 'N/A' : String(v.destinationCount);
      const errSuffix = v.error ? ` (${v.error})` : '';
      console.log(
        `  - ${v.table}: source=${v.sourceCount}, destination=${destLabel}, status=${v.status}${errSuffix}`
      );
    }
  }

  if (result.itemsFailed > 0 || (result.verification && !result.verification.passed)) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('Migration script failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
