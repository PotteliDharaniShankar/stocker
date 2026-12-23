import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type {
  AdminOverview,
  FeedbackTicket,
  HoldingRecord,
  MarketMeta,
  StockInfo,
  TransactionRecord,
  UserProfile,
  UserRole,
  WalletRecord,
  WatchlistItem,
} from '../src/lib/types.ts';
import {
  INITIAL_VIRTUAL_BALANCE,
  calculateRealizedPnL,
  calculateWeightedAverageCost,
  roundCurrency,
  validateBuyOrder,
  validateDepositAmount,
  validateSellOrder,
  validateWithdrawAmount,
} from '../src/lib/tradingMath.ts';
import {
  HttpError,
  IDEMPOTENCY_TTL_SECONDS,
  SESSION_TTL_MS,
  SESSION_TTL_SECONDS,
  createInitialMarketMeta,
  enrichPortfolio,
  filterStocks,
  filterTransactions,
  getAdminPasscode,
  getProviderMeta,
  hashPassword,
  hashToken,
  safeEqualSecret,
  toPublicUser,
  verifyPassword,
  type AuthResult,
  type PortfolioResult,
  type StockerRepository,
  type StoredUser,
  type TradeResult,
} from './repository.ts';

export interface DynamoTableNames {
  users: string;
  emailIndex: string;
  wallets: string;
  stocks: string;
  holdings: string;
  transactions: string;
  watchlists: string;
  sessions: string;
  idempotency: string;
  tickets: string;
  config: string;
}

export function resolveDynamoConfig(env: NodeJS.ProcessEnv = process.env): {
  region: string;
  tablePrefix: string;
  tables: DynamoTableNames;
} {
  const region = (env.AWS_REGION ?? '').trim() || 'ap-south-1';
  const tablePrefix = (env.DYNAMODB_TABLE_PREFIX ?? '').trim() || 'stocker_';
  return {
    region,
    tablePrefix,
    tables: {
      users: `${tablePrefix}users`,
      emailIndex: `${tablePrefix}email_index`,
      wallets: `${tablePrefix}wallets`,
      stocks: `${tablePrefix}stocks`,
      holdings: `${tablePrefix}holdings`,
      transactions: `${tablePrefix}transactions`,
      watchlists: `${tablePrefix}watchlists`,
      sessions: `${tablePrefix}sessions`,
      idempotency: `${tablePrefix}idempotency`,
      tickets: `${tablePrefix}tickets`,
      config: `${tablePrefix}config`,
    },
  };
}

export interface DynamoDocClientLike {
  send(command: unknown): Promise<Record<string, unknown>>;
}

export interface DynamoStoreOptions {
  client?: DynamoDocClientLike;
  region?: string;
  tablePrefix?: string;
}

const CONFIG_KEY_MARKET_META = 'market_meta';
const CONFIG_KEY_ADMIN_STATE = 'admin_state';

function txSortKey(createdAt: string, txId: string): string {
  return `${createdAt}#${txId}`;
}

function isTransactionCanceled(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'TransactionCanceledException'
  );
}

function isConditionalCheckFailed(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'ConditionalCheckFailedException'
  );
}

function getCancellationReasons(err: unknown): Array<{ Code?: string; Message?: string }> {
  if (!err || typeof err !== 'object' || !('CancellationReasons' in err)) return [];
  const raw = (err as { CancellationReasons?: unknown }).CancellationReasons;
  return Array.isArray(raw) ? (raw as Array<{ Code?: string; Message?: string }>) : [];
}

function userFromItem(item: Record<string, unknown>): StoredUser {
  return {
    id: String(item.user_id),
    email: String(item.email),
    fullName: String(item.full_name),
    role: item.role === 'ADMIN' ? 'ADMIN' : 'USER',
    riskProfile:
      item.risk_profile === 'Conservative' || item.risk_profile === 'Growth'
        ? item.risk_profile
        : 'Balanced',
    emailAlerts: Boolean(item.email_alerts ?? true),
    priceAlerts: Boolean(item.price_alerts ?? true),
    createdAt: String(item.created_at),
    passwordHash: String(item.password_hash),
    passwordSalt: String(item.password_salt),
  };
}

function userToItem(u: StoredUser): Record<string, unknown> {
  return {
    user_id: u.id,
    email: u.email,
    full_name: u.fullName,
    role: u.role,
    risk_profile: u.riskProfile,
    email_alerts: u.emailAlerts,
    price_alerts: u.priceAlerts,
    created_at: u.createdAt,
    password_hash: u.passwordHash,
    password_salt: u.passwordSalt,
  };
}

function walletFromItem(item: Record<string, unknown>): WalletRecord {
  return {
    userId: String(item.user_id),
    balance: Number(item.balance ?? 0),
    initialBalance: Number(item.initial_balance ?? INITIAL_VIRTUAL_BALANCE),
    realizedPnL: Number(item.realized_pnl ?? 0),
    updatedAt: String(item.updated_at),
  };
}

function walletToItem(w: WalletRecord): Record<string, unknown> {
  return {
    user_id: w.userId,
    balance: w.balance,
    initial_balance: w.initialBalance,
    realized_pnl: w.realizedPnL,
    updated_at: w.updatedAt,
  };
}

function holdingFromItem(item: Record<string, unknown>): HoldingRecord {
  return {
    userId: String(item.user_id),
    symbol: String(item.symbol),
    quantity: Number(item.quantity ?? 0),
    averageBuyPrice: Number(item.average_buy_price ?? 0),
    totalInvested: Number(item.total_invested ?? 0),
    updatedAt: String(item.updated_at),
  };
}

function holdingToItem(h: HoldingRecord): Record<string, unknown> {
  return {
    user_id: h.userId,
    symbol: h.symbol,
    quantity: h.quantity,
    average_buy_price: h.averageBuyPrice,
    total_invested: h.totalInvested,
    updated_at: h.updatedAt,
  };
}

function txFromItem(item: Record<string, unknown>): TransactionRecord {
  const type = String(item.type);
  const validType: TransactionRecord['type'] =
    type === 'BUY' ||
    type === 'SELL' ||
    type === 'DEPOSIT' ||
    type === 'WITHDRAW' ||
    type === 'RESET'
      ? type
      : 'BUY';
  return {
    id: String(item.tx_id),
    userId: String(item.user_id),
    idempotencyKey: String(item.idempotency_key ?? ''),
    type: validType,
    symbol: String(item.symbol),
    companyName: String(item.company_name ?? item.symbol),
    quantity: Number(item.quantity ?? 0),
    price: Number(item.price ?? 0),
    totalAmount: Number(item.total_amount ?? 0),
    realizedPnL: item.realized_pnl === null || item.realized_pnl === undefined
      ? null
      : Number(item.realized_pnl),
    balanceAfter: Number(item.balance_after ?? 0),
    createdAt: String(item.created_at),
  };
}

function txToItem(tx: TransactionRecord): Record<string, unknown> {
  return {
    user_id: tx.userId,
    created_at_tx_id: txSortKey(tx.createdAt, tx.id),
    tx_id: tx.id,
    idempotency_key: tx.idempotencyKey,
    type: tx.type,
    symbol: tx.symbol,
    company_name: tx.companyName,
    quantity: tx.quantity,
    price: tx.price,
    total_amount: tx.totalAmount,
    realized_pnl: tx.realizedPnL,
    balance_after: tx.balanceAfter,
    created_at: tx.createdAt,
  };
}

function watchlistFromItem(item: Record<string, unknown>): WatchlistItem {
  return {
    userId: String(item.user_id),
    symbol: String(item.symbol),
    addedAt: String(item.added_at),
  };
}

function ticketFromItem(item: Record<string, unknown>): FeedbackTicket {
  const category = String(item.category);
  const validCategory: FeedbackTicket['category'] =
    category === 'Bug Report' ||
    category === 'Feature Request' ||
    category === 'Academic Inquiry'
      ? category
      : 'Support';
  const status = String(item.status);
  const validStatus: FeedbackTicket['status'] =
    status === 'In Review' || status === 'Resolved' ? status : 'Open';
  return {
    id: String(item.ticket_id),
    userId: item.user_id ? String(item.user_id) : null,
    name: String(item.name),
    email: String(item.email),
    subject: String(item.subject),
    category: validCategory,
    message: String(item.message),
    status: validStatus,
    createdAt: String(item.created_at),
  };
}

function ticketToItem(t: FeedbackTicket): Record<string, unknown> {
  return {
    ticket_id: t.id,
    user_id: t.userId,
    name: t.name,
    email: t.email,
    subject: t.subject,
    category: t.category,
    message: t.message,
    status: t.status,
    created_at: t.createdAt,
  };
}

function stockFromItem(item: Record<string, unknown>): StockInfo {
  const historyRaw = Array.isArray(item.history) ? item.history : [];
  return {
    symbol: String(item.symbol),
    companyName: String(item.company_name ?? item.symbol),
    exchange: item.exchange === 'BSE' ? 'BSE' : 'NSE',
    sector: String(item.sector ?? 'Equities'),
    currentPrice: Number(item.current_price ?? 0),
    previousClose: Number(item.previous_close ?? 0),
    openPrice: Number(item.open_price ?? 0),
    dayHigh: Number(item.day_high ?? 0),
    dayLow: Number(item.day_low ?? 0),
    week52High: Number(item.week_52_high ?? 0),
    week52Low: Number(item.week_52_low ?? 0),
    marketCapCr: Number(item.market_cap_cr ?? 0),
    peRatio: Number(item.pe_ratio ?? 0),
    dividendYield: Number(item.dividend_yield ?? 0),
    volume: Number(item.volume ?? 0),
    description: String(item.description ?? ''),
    headquarters: String(item.headquarters ?? ''),
    foundedYear: Number(item.founded_year ?? 0),
    history: historyRaw.map((p) => {
      const pt = p as Record<string, unknown>;
      return {
        date: String(pt.date),
        price: Number(pt.price),
        volume: Number(pt.volume),
      };
    }),
    updatedAt: String(item.updated_at ?? new Date().toISOString()),
  };
}

export function stockToItem(s: StockInfo): Record<string, unknown> {
  return {
    symbol: s.symbol,
    company_name: s.companyName,
    exchange: s.exchange,
    sector: s.sector,
    current_price: s.currentPrice,
    previous_close: s.previousClose,
    open_price: s.openPrice,
    day_high: s.dayHigh,
    day_low: s.dayLow,
    week_52_high: s.week52High,
    week_52_low: s.week52Low,
    market_cap_cr: s.marketCapCr,
    pe_ratio: s.peRatio,
    dividend_yield: s.dividendYield,
    volume: s.volume,
    description: s.description,
    headquarters: s.headquarters,
    founded_year: s.foundedYear,
    history: s.history,
    updated_at: s.updatedAt,
  };
}

export { userToItem, walletToItem, holdingToItem, txToItem, ticketToItem };

export class DynamoStockerStore implements StockerRepository {
  readonly backendName = 'dynamodb' as const;
  readonly region: string;
  readonly tables: DynamoTableNames;
  private readonly client: DynamoDocClientLike;

  constructor(options: DynamoStoreOptions = {}) {
    const resolved = resolveDynamoConfig({
      ...process.env,
      ...(options.region ? { AWS_REGION: options.region } : {}),
      ...(options.tablePrefix ? { DYNAMODB_TABLE_PREFIX: options.tablePrefix } : {}),
    });
    this.region = resolved.region;
    this.tables = resolved.tables;

    if (options.client) {
      this.client = options.client;
    } else {
      // Server-side only: relies on AWS default credential provider chain
      // (IAM role on EC2 / Elastic Beanstalk, workload identity, or server env vars).
      // Never reads or exposes VITE_* credentials.
      const baseClient = new DynamoDBClient({ region: this.region });
      this.client = DynamoDBDocumentClient.from(baseClient, {
        marshallOptions: { removeUndefinedValues: true },
      }) as unknown as DynamoDocClientLike;
    }
  }

  private async scanAll(
    tableName: string,
    filterExpression?: string,
    expressionAttributeNames?: Record<string, string>,
    expressionAttributeValues?: Record<string, unknown>
  ): Promise<Array<Record<string, unknown>>> {
    const items: Array<Record<string, unknown>> = [];
    let lastKey: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new ScanCommand({
          TableName: tableName,
          ...(filterExpression ? { FilterExpression: filterExpression } : {}),
          ...(expressionAttributeNames ? { ExpressionAttributeNames: expressionAttributeNames } : {}),
          ...(expressionAttributeValues ? { ExpressionAttributeValues: expressionAttributeValues } : {}),
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
        })
      );
      if (Array.isArray(res.Items)) {
        for (const item of res.Items) {
          items.push(item as Record<string, unknown>);
        }
      }
      lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (lastKey);
    return items;
  }

  private async queryAll(params: ConstructorParameters<typeof QueryCommand>[0]): Promise<Array<Record<string, unknown>>> {
    const items: Array<Record<string, unknown>> = [];
    let lastKey: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          ...params,
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
        })
      );
      if (Array.isArray(res.Items)) {
        for (const item of res.Items) {
          items.push(item as Record<string, unknown>);
        }
      }
      lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (lastKey);
    return items;
  }

  private async getUserById(userId: string): Promise<StoredUser | null> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.users,
        Key: { user_id: userId },
      })
    );
    return res.Item ? userFromItem(res.Item as Record<string, unknown>) : null;
  }

  private async getUserIdByEmail(normalizedEmail: string): Promise<string | null> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.emailIndex,
        Key: { email: normalizedEmail },
      })
    );
    if (!res.Item) return null;
    const item = res.Item as Record<string, unknown>;
    return item.user_id ? String(item.user_id) : null;
  }

  private async getWalletByUserId(userId: string): Promise<WalletRecord | null> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.wallets,
        Key: { user_id: userId },
      })
    );
    return res.Item ? walletFromItem(res.Item as Record<string, unknown>) : null;
  }

  private async getStockItem(symbol: string): Promise<StockInfo | null> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.stocks,
        Key: { symbol },
      })
    );
    return res.Item ? stockFromItem(res.Item as Record<string, unknown>) : null;
  }

  private async getHoldingItem(userId: string, symbol: string): Promise<HoldingRecord | null> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.holdings,
        Key: { user_id: userId, symbol },
      })
    );
    return res.Item ? holdingFromItem(res.Item as Record<string, unknown>) : null;
  }

  private async getMarketMeta(): Promise<MarketMeta> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.config,
        Key: { config_key: CONFIG_KEY_MARKET_META },
      })
    );
    const providerMeta = getProviderMeta();
    if (!res.Item) {
      return createInitialMarketMeta();
    }
    const item = res.Item as Record<string, unknown>;
    return {
      ...providerMeta,
      lastRefreshedAt: String(item.last_refreshed_at ?? new Date().toISOString()),
      simulationTickCount: Number(item.simulation_tick_count ?? 0),
      volatilityLevel:
        item.volatility_level === 'Low' || item.volatility_level === 'High'
          ? item.volatility_level
          : 'Normal',
    };
  }

  private async getAdminState(): Promise<{ adminClaimed: boolean }> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.config,
        Key: { config_key: CONFIG_KEY_ADMIN_STATE },
      })
    );
    if (!res.Item) return { adminClaimed: false };
    return { adminClaimed: Boolean((res.Item as Record<string, unknown>).admin_claimed) };
  }

  private async findDuplicateTransaction(
    userId: string,
    idempotencyKey: string
  ): Promise<TradeResult | null> {
    const idemRes = await this.client.send(
      new GetCommand({
        TableName: this.tables.idempotency,
        Key: { user_id: userId, idempotency_key: idempotencyKey },
      })
    );
    if (!idemRes.Item) return null;
    const idem = idemRes.Item as Record<string, unknown>;
    const sortKey = idem.created_at_tx_id ? String(idem.created_at_tx_id) : null;
    const txId = idem.tx_id ? String(idem.tx_id) : null;

    let tx: TransactionRecord | null = null;
    if (sortKey) {
      const txRes = await this.client.send(
        new GetCommand({
          TableName: this.tables.transactions,
          Key: { user_id: userId, created_at_tx_id: sortKey },
        })
      );
      if (txRes.Item) {
        tx = txFromItem(txRes.Item as Record<string, unknown>);
      }
    }
    if (!tx && txId) {
      const all = await this.queryAll({
        TableName: this.tables.transactions,
        KeyConditionExpression: 'user_id = :uid',
        ExpressionAttributeValues: { ':uid': userId },
      });
      const match = all.find((item) => String(item.tx_id) === txId);
      if (match) tx = txFromItem(match);
    }
    if (!tx) return null;

    const wallet = await this.getWalletByUserId(userId);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');
    return { transaction: tx, wallet, duplicate: true };
  }

  private async issueSession(userId: string): Promise<string> {
    const nowMs = Date.now();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAtMs = nowMs + SESSION_TTL_MS;

    await this.client.send(
      new PutCommand({
        TableName: this.tables.sessions,
        Item: {
          token_hash: tokenHash,
          user_id: userId,
          created_at: new Date(nowMs).toISOString(),
          expires_at: new Date(expiresAtMs).toISOString(),
          expires_at_epoch: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
        },
      })
    );
    return rawToken;
  }

  async checkHealth(): Promise<{ ok: boolean }> {
    await this.client.send(
      new GetCommand({
        TableName: this.tables.config,
        Key: { config_key: CONFIG_KEY_MARKET_META },
        ProjectionExpression: 'config_key',
      })
    );
    return { ok: true };
  }

  async hasAnyAdmin(): Promise<boolean> {
    if (getAdminPasscode().length > 0) return true;
    const state = await this.getAdminState();
    if (state.adminClaimed) return true;
    const admins = await this.scanAll(
      this.tables.users,
      '#r = :adminRole',
      { '#r': 'role' },
      { ':adminRole': 'ADMIN' }
    );
    return admins.length > 0;
  }

  async isAdminSetupAvailable(): Promise<boolean> {
    if (getAdminPasscode().length > 0) return false;
    const admins = await this.scanAll(
      this.tables.users,
      '#r = :adminRole',
      { '#r': 'role' },
      { ':adminRole': 'ADMIN' }
    );
    return admins.length === 0;
  }

  async getUserByToken(rawToken: string | null | undefined): Promise<UserProfile | null> {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const sessionRes = await this.client.send(
      new GetCommand({
        TableName: this.tables.sessions,
        Key: { token_hash: tokenHash },
      })
    );
    if (!sessionRes.Item) return null;
    const session = sessionRes.Item as Record<string, unknown>;
    const expiresAt = String(session.expires_at ?? '');
    if (!expiresAt || new Date(expiresAt).getTime() <= Date.now()) {
      await this.client.send(
        new DeleteCommand({
          TableName: this.tables.sessions,
          Key: { token_hash: tokenHash },
        })
      );
      return null;
    }
    const user = await this.getUserById(String(session.user_id));
    return user ? toPublicUser(user) : null;
  }

  async logout(rawToken: string | null | undefined): Promise<void> {
    if (!rawToken) return;
    await this.client.send(
      new DeleteCommand({
        TableName: this.tables.sessions,
        Key: { token_hash: hashToken(rawToken) },
      })
    );
  }

  async registerUser(params: {
    fullName: string;
    email: string;
    password: string;
    role?: UserRole;
  }): Promise<AuthResult> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const id = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(params.password);
    const role: UserRole = params.role ?? 'USER';

    const storedUser: StoredUser = {
      id,
      email: normalizedEmail,
      fullName: params.fullName.trim(),
      role,
      riskProfile: 'Balanced',
      emailAlerts: true,
      priceAlerts: true,
      createdAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };

    const wallet: WalletRecord = {
      userId: id,
      balance: INITIAL_VIRTUAL_BALANCE,
      initialBalance: INITIAL_VIRTUAL_BALANCE,
      realizedPnL: 0,
      updatedAt: now,
    };

    const transactItems: Array<Record<string, unknown>> = [
      {
        Put: {
          TableName: this.tables.emailIndex,
          Item: { email: normalizedEmail, user_id: id, created_at: now },
          ConditionExpression: 'attribute_not_exists(email)',
        },
      },
      {
        Put: {
          TableName: this.tables.users,
          Item: userToItem(storedUser),
          ConditionExpression: 'attribute_not_exists(user_id)',
        },
      },
      {
        Put: {
          TableName: this.tables.wallets,
          Item: walletToItem(wallet),
          ConditionExpression: 'attribute_not_exists(user_id)',
        },
      },
    ];

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: transactItems as ConstructorParameters<
            typeof TransactWriteCommand
          >[0]['TransactItems'],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const reasons = getCancellationReasons(err);
        if (reasons[0]?.Code === 'ConditionalCheckFailed') {
          throw new HttpError(409, 'An account with this email already exists.');
        }
        throw new HttpError(409, 'Could not complete registration. Please retry.');
      }
      throw err;
    }

    // Seed default watchlist items best-effort for stocks present in the table
    for (const sym of ['TCS', 'RELIANCE', 'HDFCBANK']) {
      const stock = await this.getStockItem(sym);
      if (stock) {
        await this.client.send(
          new PutCommand({
            TableName: this.tables.watchlists,
            Item: { user_id: id, symbol: sym, added_at: now },
          })
        );
      }
    }

    const token = await this.issueSession(id);
    return { user: toPublicUser(storedUser), wallet, token };
  }

  async claimFirstAdmin(params: {
    fullName: string;
    email: string;
    password: string;
  }): Promise<AuthResult> {
    if (!(await this.isAdminSetupAvailable())) {
      throw new HttpError(
        403,
        'Admin setup is already locked. Please sign in with your administrator credentials.'
      );
    }

    const normalizedEmail = params.email.trim().toLowerCase();
    const existingId = await this.getUserIdByEmail(normalizedEmail);
    const now = new Date().toISOString();

    if (existingId) {
      const existingUser = await this.getUserById(existingId);
      if (!existingUser) {
        throw new HttpError(404, 'Existing account record not found.');
      }
      if (!verifyPassword(params.password, existingUser.passwordHash, existingUser.passwordSalt)) {
        throw new HttpError(
          401,
          'An account with this email exists, but the password did not match.'
        );
      }

      try {
        await this.client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: this.tables.config,
                  Item: {
                    config_key: CONFIG_KEY_ADMIN_STATE,
                    admin_claimed: true,
                    claimed_by: existingId,
                    updated_at: now,
                  },
                  ConditionExpression:
                    'attribute_not_exists(config_key) OR admin_claimed = :falseVal',
                  ExpressionAttributeValues: { ':falseVal': false },
                },
              },
              {
                Update: {
                  TableName: this.tables.users,
                  Key: { user_id: existingId },
                  UpdateExpression: 'SET #r = :adminRole',
                  ExpressionAttributeNames: { '#r': 'role' },
                  ExpressionAttributeValues: { ':adminRole': 'ADMIN' },
                },
              },
            ],
          })
        );
      } catch (err) {
        if (isTransactionCanceled(err)) {
          throw new HttpError(
            403,
            'Admin setup is already locked. Please sign in with your administrator credentials.'
          );
        }
        throw err;
      }

      const wallet = await this.getWalletByUserId(existingId);
      if (!wallet) throw new HttpError(404, 'Wallet not found.');
      const token = await this.issueSession(existingId);
      return {
        user: toPublicUser({ ...existingUser, role: 'ADMIN' }),
        wallet,
        token,
      };
    }

    const id = `ADM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const { hash, salt } = hashPassword(params.password);
    const storedUser: StoredUser = {
      id,
      email: normalizedEmail,
      fullName: params.fullName.trim(),
      role: 'ADMIN',
      riskProfile: 'Balanced',
      emailAlerts: true,
      priceAlerts: true,
      createdAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };
    const wallet: WalletRecord = {
      userId: id,
      balance: INITIAL_VIRTUAL_BALANCE,
      initialBalance: INITIAL_VIRTUAL_BALANCE,
      realizedPnL: 0,
      updatedAt: now,
    };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tables.config,
                Item: {
                  config_key: CONFIG_KEY_ADMIN_STATE,
                  admin_claimed: true,
                  claimed_by: id,
                  updated_at: now,
                },
                ConditionExpression:
                  'attribute_not_exists(config_key) OR admin_claimed = :falseVal',
                ExpressionAttributeValues: { ':falseVal': false },
              },
            },
            {
              Put: {
                TableName: this.tables.emailIndex,
                Item: { email: normalizedEmail, user_id: id, created_at: now },
                ConditionExpression: 'attribute_not_exists(email)',
              },
            },
            {
              Put: {
                TableName: this.tables.users,
                Item: userToItem(storedUser),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
            {
              Put: {
                TableName: this.tables.wallets,
                Item: walletToItem(wallet),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const reasons = getCancellationReasons(err);
        if (reasons[0]?.Code === 'ConditionalCheckFailed') {
          throw new HttpError(
            403,
            'Admin setup is already locked. Please sign in with your administrator credentials.'
          );
        }
        throw new HttpError(409, 'An account with this email already exists.');
      }
      throw err;
    }

    const token = await this.issueSession(id);
    return { user: toPublicUser(storedUser), wallet, token };
  }

  async loginUser(params: { email: string; password: string }): Promise<AuthResult> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const envAdminPasscode = getAdminPasscode();

    const userId = await this.getUserIdByEmail(normalizedEmail);
    if (!userId) {
      if (envAdminPasscode && normalizedEmail === 'admin@stocker.edu') {
        if (safeEqualSecret(params.password, envAdminPasscode)) {
          const id = `ADM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const now = new Date().toISOString();
          const { hash, salt } = hashPassword(params.password);
          const storedUser: StoredUser = {
            id,
            email: normalizedEmail,
            fullName: 'STOCKER Administrator',
            role: 'ADMIN',
            riskProfile: 'Balanced',
            emailAlerts: true,
            priceAlerts: true,
            createdAt: now,
            passwordHash: hash,
            passwordSalt: salt,
          };
          const wallet: WalletRecord = {
            userId: id,
            balance: INITIAL_VIRTUAL_BALANCE,
            initialBalance: INITIAL_VIRTUAL_BALANCE,
            realizedPnL: 0,
            updatedAt: now,
          };

          try {
            await this.client.send(
              new TransactWriteCommand({
                TransactItems: [
                  {
                    Put: {
                      TableName: this.tables.emailIndex,
                      Item: { email: normalizedEmail, user_id: id, created_at: now },
                      ConditionExpression: 'attribute_not_exists(email)',
                    },
                  },
                  {
                    Put: {
                      TableName: this.tables.users,
                      Item: userToItem(storedUser),
                      ConditionExpression: 'attribute_not_exists(user_id)',
                    },
                  },
                  {
                    Put: {
                      TableName: this.tables.wallets,
                      Item: walletToItem(wallet),
                      ConditionExpression: 'attribute_not_exists(user_id)',
                    },
                  },
                ],
              })
            );
            const token = await this.issueSession(id);
            return { user: toPublicUser(storedUser), wallet, token };
          } catch (err) {
            if (isTransactionCanceled(err)) {
              // Concurrent bootstrap created admin@stocker.edu; retry normal login path
              return this.loginUser(params);
            }
            throw err;
          }
        }
      }
      throw new HttpError(401, 'Invalid email or password.');
    }

    const stored = await this.getUserById(userId);
    if (!stored) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    let matched = verifyPassword(params.password, stored.passwordHash, stored.passwordSalt);
    if (!matched && stored.role === 'ADMIN' && envAdminPasscode) {
      matched = safeEqualSecret(params.password, envAdminPasscode);
    }
    if (!matched) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    const wallet = await this.getWalletByUserId(userId);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const token = await this.issueSession(userId);
    return { user: toPublicUser(stored), wallet, token };
  }

  async getStocks(
    query?: string,
    sector?: string
  ): Promise<{ stocks: StockInfo[]; meta: MarketMeta }> {
    const [items, meta] = await Promise.all([
      this.scanAll(this.tables.stocks),
      this.getMarketMeta(),
    ]);
    const stocks = filterStocks(items.map(stockFromItem), query, sector);
    return { stocks, meta };
  }

  async getStockBySymbol(symbol: string): Promise<StockInfo> {
    const stock = await this.getStockItem(symbol.trim().toUpperCase());
    if (!stock) {
      throw new HttpError(404, `Stock symbol '${symbol}' not found.`);
    }
    return stock;
  }

  async getSectors(): Promise<string[]> {
    const items = await this.scanAll(this.tables.stocks);
    const set = new Set<string>();
    for (const item of items) {
      if (item.sector) set.add(String(item.sector));
    }
    return ['All', ...Array.from(set).sort()];
  }

  async getPortfolio(userId: string): Promise<PortfolioResult> {
    const [wallet, holdingItems, stockItems] = await Promise.all([
      this.getWalletByUserId(userId),
      this.queryAll({
        TableName: this.tables.holdings,
        KeyConditionExpression: 'user_id = :uid',
        ExpressionAttributeValues: { ':uid': userId },
      }),
      this.scanAll(this.tables.stocks),
    ]);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');
    const stockMap: Record<string, StockInfo> = {};
    for (const item of stockItems) {
      const stock = stockFromItem(item);
      stockMap[stock.symbol] = stock;
    }
    return enrichPortfolio(wallet, holdingItems.map(holdingFromItem), stockMap);
  }

  async executeBuy(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<TradeResult> {
    const duplicate = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
    if (duplicate) return duplicate;

    const symbol = params.symbol.trim().toUpperCase();
    const [stock, wallet, existingHolding] = await Promise.all([
      this.getStockItem(symbol),
      this.getWalletByUserId(params.userId),
      this.getHoldingItem(params.userId, symbol),
    ]);
    if (!stock) throw new HttpError(404, `Stock '${symbol}' does not exist.`);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const validation = validateBuyOrder(wallet.balance, stock.currentPrice, params.quantity);
    if (!validation.valid) {
      throw new HttpError(400, validation.error ?? 'Invalid buy order.');
    }

    const now = new Date().toISOString();
    const expectedBalance = wallet.balance;
    const newBalance = roundCurrency(wallet.balance - validation.totalAmount);
    const updatedWallet: WalletRecord = { ...wallet, balance: newBalance, updatedAt: now };

    const tx: TransactionRecord = {
      id: `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      type: 'BUY',
      symbol,
      companyName: stock.companyName,
      quantity: params.quantity,
      price: stock.currentPrice,
      totalAmount: validation.totalAmount,
      realizedPnL: null,
      balanceAfter: newBalance,
      createdAt: now,
    };

    const holdingOp = existingHolding
      ? (() => {
          const newQty = existingHolding.quantity + params.quantity;
          const newAvg = calculateWeightedAverageCost(
            existingHolding.quantity,
            existingHolding.averageBuyPrice,
            params.quantity,
            stock.currentPrice
          );
          const totalInvested = roundCurrency(newQty * newAvg);
          return {
            Update: {
              TableName: this.tables.holdings,
              Key: { user_id: params.userId, symbol },
              UpdateExpression:
                'SET quantity = :newQty, average_buy_price = :newAvg, total_invested = :invested, updated_at = :now',
              ConditionExpression: 'quantity = :expectedQty',
              ExpressionAttributeValues: {
                ':newQty': newQty,
                ':newAvg': newAvg,
                ':invested': totalInvested,
                ':now': now,
                ':expectedQty': existingHolding.quantity,
              },
            },
          };
        })()
      : {
          Put: {
            TableName: this.tables.holdings,
            Item: holdingToItem({
              userId: params.userId,
              symbol,
              quantity: params.quantity,
              averageBuyPrice: stock.currentPrice,
              totalInvested: validation.totalAmount,
              updatedAt: now,
            }),
            ConditionExpression: 'attribute_not_exists(user_id)',
          },
        };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tables.wallets,
                Key: { user_id: params.userId },
                UpdateExpression: 'SET balance = :newBal, updated_at = :now',
                ConditionExpression: 'balance = :expectedBal',
                ExpressionAttributeValues: {
                  ':newBal': newBalance,
                  ':now': now,
                  ':expectedBal': expectedBalance,
                },
              },
            },
            holdingOp,
            {
              Put: {
                TableName: this.tables.transactions,
                Item: txToItem(tx),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
            {
              Put: {
                TableName: this.tables.idempotency,
                Item: {
                  user_id: params.userId,
                  idempotency_key: params.idempotencyKey,
                  tx_id: tx.id,
                  created_at_tx_id: txSortKey(tx.createdAt, tx.id),
                  expires_at_epoch: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS,
                },
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const retryDup = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
        if (retryDup) return retryDup;
        throw new HttpError(409, 'Order conflicted with another wallet update. Please retry.');
      }
      throw err;
    }

    return { transaction: tx, wallet: updatedWallet };
  }

  async executeSell(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<TradeResult> {
    const duplicate = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
    if (duplicate) return duplicate;

    const symbol = params.symbol.trim().toUpperCase();
    const [stock, wallet, existingHolding] = await Promise.all([
      this.getStockItem(symbol),
      this.getWalletByUserId(params.userId),
      this.getHoldingItem(params.userId, symbol),
    ]);
    if (!stock) throw new HttpError(404, `Stock '${symbol}' does not exist.`);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const ownedQty = existingHolding?.quantity ?? 0;
    const validation = validateSellOrder(ownedQty, stock.currentPrice, params.quantity);
    if (!validation.valid || !existingHolding) {
      throw new HttpError(400, validation.error ?? 'Invalid sell order.');
    }

    const now = new Date().toISOString();
    const realized = calculateRealizedPnL(
      existingHolding.averageBuyPrice,
      stock.currentPrice,
      params.quantity
    );
    const expectedBalance = wallet.balance;
    const newBalance = roundCurrency(wallet.balance + validation.totalAmount);
    const newRealized = roundCurrency(wallet.realizedPnL + realized);
    const updatedWallet: WalletRecord = {
      ...wallet,
      balance: newBalance,
      realizedPnL: newRealized,
      updatedAt: now,
    };

    const remainingQty = existingHolding.quantity - params.quantity;
    const holdingOp =
      remainingQty <= 0
        ? {
            Delete: {
              TableName: this.tables.holdings,
              Key: { user_id: params.userId, symbol },
              ConditionExpression: 'quantity = :expectedQty',
              ExpressionAttributeValues: { ':expectedQty': existingHolding.quantity },
            },
          }
        : {
            Update: {
              TableName: this.tables.holdings,
              Key: { user_id: params.userId, symbol },
              UpdateExpression:
                'SET quantity = :remQty, total_invested = :invested, updated_at = :now',
              ConditionExpression: 'quantity = :expectedQty',
              ExpressionAttributeValues: {
                ':remQty': remainingQty,
                ':invested': roundCurrency(remainingQty * existingHolding.averageBuyPrice),
                ':now': now,
                ':expectedQty': existingHolding.quantity,
              },
            },
          };

    const tx: TransactionRecord = {
      id: `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      type: 'SELL',
      symbol,
      companyName: stock.companyName,
      quantity: params.quantity,
      price: stock.currentPrice,
      totalAmount: validation.totalAmount,
      realizedPnL: realized,
      balanceAfter: newBalance,
      createdAt: now,
    };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tables.wallets,
                Key: { user_id: params.userId },
                UpdateExpression:
                  'SET balance = :newBal, realized_pnl = :newRealized, updated_at = :now',
                ConditionExpression: 'balance = :expectedBal',
                ExpressionAttributeValues: {
                  ':newBal': newBalance,
                  ':newRealized': newRealized,
                  ':now': now,
                  ':expectedBal': expectedBalance,
                },
              },
            },
            holdingOp,
            {
              Put: {
                TableName: this.tables.transactions,
                Item: txToItem(tx),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
            {
              Put: {
                TableName: this.tables.idempotency,
                Item: {
                  user_id: params.userId,
                  idempotency_key: params.idempotencyKey,
                  tx_id: tx.id,
                  created_at_tx_id: txSortKey(tx.createdAt, tx.id),
                  expires_at_epoch: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS,
                },
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const retryDup = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
        if (retryDup) return retryDup;
        throw new HttpError(409, 'Order conflicted with another wallet update. Please retry.');
      }
      throw err;
    }

    return { transaction: tx, wallet: updatedWallet };
  }

  async executeDeposit(params: {
    userId: string;
    amount: number;
    note?: string;
    idempotencyKey: string;
  }): Promise<TradeResult> {
    const duplicate = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
    if (duplicate) return duplicate;

    const wallet = await this.getWalletByUserId(params.userId);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const validation = validateDepositAmount(params.amount);
    if (!validation.valid) {
      throw new HttpError(400, validation.error ?? 'Invalid deposit amount.');
    }

    const now = new Date().toISOString();
    const expectedBalance = wallet.balance;
    const newBalance = roundCurrency(wallet.balance + validation.totalAmount);
    const newInitial = roundCurrency(wallet.initialBalance + validation.totalAmount);
    const updatedWallet: WalletRecord = {
      ...wallet,
      balance: newBalance,
      initialBalance: newInitial,
      updatedAt: now,
    };

    const label = params.note?.trim() || 'Virtual Funds Deposit';
    const tx: TransactionRecord = {
      id: `DEP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      type: 'DEPOSIT',
      symbol: 'WALLET',
      companyName: label.slice(0, 80),
      quantity: 1,
      price: validation.totalAmount,
      totalAmount: validation.totalAmount,
      realizedPnL: null,
      balanceAfter: newBalance,
      createdAt: now,
    };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tables.wallets,
                Key: { user_id: params.userId },
                UpdateExpression:
                  'SET balance = :newBal, initial_balance = :newInitial, updated_at = :now',
                ConditionExpression: 'balance = :expectedBal',
                ExpressionAttributeValues: {
                  ':newBal': newBalance,
                  ':newInitial': newInitial,
                  ':now': now,
                  ':expectedBal': expectedBalance,
                },
              },
            },
            {
              Put: {
                TableName: this.tables.transactions,
                Item: txToItem(tx),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
            {
              Put: {
                TableName: this.tables.idempotency,
                Item: {
                  user_id: params.userId,
                  idempotency_key: params.idempotencyKey,
                  tx_id: tx.id,
                  created_at_tx_id: txSortKey(tx.createdAt, tx.id),
                  expires_at_epoch: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS,
                },
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const retryDup = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
        if (retryDup) return retryDup;
        throw new HttpError(409, 'Deposit conflicted with another wallet update. Please retry.');
      }
      throw err;
    }

    return { transaction: tx, wallet: updatedWallet };
  }

  async executeWithdraw(params: {
    userId: string;
    amount: number;
    note?: string;
    idempotencyKey: string;
  }): Promise<TradeResult> {
    const duplicate = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
    if (duplicate) return duplicate;

    const wallet = await this.getWalletByUserId(params.userId);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const validation = validateWithdrawAmount(wallet.balance, params.amount);
    if (!validation.valid) {
      throw new HttpError(400, validation.error ?? 'Invalid withdrawal amount.');
    }

    const now = new Date().toISOString();
    const expectedBalance = wallet.balance;
    const newBalance = roundCurrency(wallet.balance - validation.totalAmount);
    const newInitial = roundCurrency(Math.max(0, wallet.initialBalance - validation.totalAmount));
    const updatedWallet: WalletRecord = {
      ...wallet,
      balance: newBalance,
      initialBalance: newInitial,
      updatedAt: now,
    };

    const label = params.note?.trim() || 'Virtual Funds Withdrawal';
    const tx: TransactionRecord = {
      id: `WDR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      type: 'WITHDRAW',
      symbol: 'WALLET',
      companyName: label.slice(0, 80),
      quantity: 1,
      price: validation.totalAmount,
      totalAmount: validation.totalAmount,
      realizedPnL: null,
      balanceAfter: newBalance,
      createdAt: now,
    };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tables.wallets,
                Key: { user_id: params.userId },
                UpdateExpression:
                  'SET balance = :newBal, initial_balance = :newInitial, updated_at = :now',
                ConditionExpression: 'balance = :expectedBal',
                ExpressionAttributeValues: {
                  ':newBal': newBalance,
                  ':newInitial': newInitial,
                  ':now': now,
                  ':expectedBal': expectedBalance,
                },
              },
            },
            {
              Put: {
                TableName: this.tables.transactions,
                Item: txToItem(tx),
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
            {
              Put: {
                TableName: this.tables.idempotency,
                Item: {
                  user_id: params.userId,
                  idempotency_key: params.idempotencyKey,
                  tx_id: tx.id,
                  created_at_tx_id: txSortKey(tx.createdAt, tx.id),
                  expires_at_epoch: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS,
                },
                ConditionExpression: 'attribute_not_exists(user_id)',
              },
            },
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        const retryDup = await this.findDuplicateTransaction(params.userId, params.idempotencyKey);
        if (retryDup) return retryDup;
        throw new HttpError(409, 'Withdrawal conflicted with another wallet update. Please retry.');
      }
      throw err;
    }

    return { transaction: tx, wallet: updatedWallet };
  }

  async getTransactions(
    userId: string,
    type?: string,
    symbol?: string
  ): Promise<TransactionRecord[]> {
    const items = await this.queryAll({
      TableName: this.tables.transactions,
      KeyConditionExpression: 'user_id = :uid',
      ExpressionAttributeValues: { ':uid': userId },
      ScanIndexForward: false,
    });
    return filterTransactions(items.map(txFromItem), type, symbol);
  }

  async getWatchlist(userId: string): Promise<Array<WatchlistItem & { stock: StockInfo }>> {
    const [watchItems, stockItems] = await Promise.all([
      this.queryAll({
        TableName: this.tables.watchlists,
        KeyConditionExpression: 'user_id = :uid',
        ExpressionAttributeValues: { ':uid': userId },
      }),
      this.scanAll(this.tables.stocks),
    ]);
    const stockMap: Record<string, StockInfo> = {};
    for (const s of stockItems) {
      const stock = stockFromItem(s);
      stockMap[stock.symbol] = stock;
    }
    return watchItems
      .map(watchlistFromItem)
      .filter((w) => Boolean(stockMap[w.symbol]))
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      .map((w) => ({ ...w, stock: stockMap[w.symbol] }));
  }

  async addToWatchlist(userId: string, symbol: string): Promise<void> {
    const sym = symbol.trim().toUpperCase();
    const stock = await this.getStockItem(sym);
    if (!stock) throw new HttpError(404, `Stock '${sym}' not found.`);
    await this.client.send(
      new PutCommand({
        TableName: this.tables.watchlists,
        Item: {
          user_id: userId,
          symbol: sym,
          added_at: new Date().toISOString(),
        },
      })
    );
  }

  async removeFromWatchlist(userId: string, symbol: string): Promise<void> {
    await this.client.send(
      new DeleteCommand({
        TableName: this.tables.watchlists,
        Key: {
          user_id: userId,
          symbol: symbol.trim().toUpperCase(),
        },
      })
    );
  }

  async updateProfile(
    userId: string,
    patch: {
      fullName?: string;
      riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
      emailAlerts?: boolean;
      priceAlerts?: boolean;
    }
  ): Promise<UserProfile> {
    const sets: string[] = [];
    const values: Record<string, unknown> = {};
    if (patch.fullName !== undefined) {
      sets.push('full_name = :fullName');
      values[':fullName'] = patch.fullName.trim();
    }
    if (patch.riskProfile !== undefined) {
      sets.push('risk_profile = :riskProfile');
      values[':riskProfile'] = patch.riskProfile;
    }
    if (patch.emailAlerts !== undefined) {
      sets.push('email_alerts = :emailAlerts');
      values[':emailAlerts'] = patch.emailAlerts;
    }
    if (patch.priceAlerts !== undefined) {
      sets.push('price_alerts = :priceAlerts');
      values[':priceAlerts'] = patch.priceAlerts;
    }

    if (sets.length === 0) {
      const existing = await this.getUserById(userId);
      if (!existing) throw new HttpError(404, 'User not found.');
      return toPublicUser(existing);
    }

    try {
      const res = await this.client.send(
        new UpdateCommand({
          TableName: this.tables.users,
          Key: { user_id: userId },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: 'attribute_exists(user_id)',
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        })
      );
      if (!res.Attributes) throw new HttpError(404, 'User not found.');
      return toPublicUser(userFromItem(res.Attributes as Record<string, unknown>));
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(404, 'User not found.');
      }
      throw err;
    }
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    const user = await this.getUserById(userId);
    if (!user) throw new HttpError(404, 'User not found.');
    if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
      throw new HttpError(400, 'Current password is incorrect.');
    }
    const { hash, salt } = hashPassword(newPassword);
    await this.client.send(
      new UpdateCommand({
        TableName: this.tables.users,
        Key: { user_id: userId },
        UpdateExpression: 'SET password_hash = :hash, password_salt = :salt',
        ConditionExpression: 'attribute_exists(user_id)',
        ExpressionAttributeValues: {
          ':hash': hash,
          ':salt': salt,
        },
      })
    );
  }

  async resetWallet(userId: string): Promise<WalletRecord> {
    const wallet = await this.getWalletByUserId(userId);
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const holdings = await this.queryAll({
      TableName: this.tables.holdings,
      KeyConditionExpression: 'user_id = :uid',
      ExpressionAttributeValues: { ':uid': userId },
    });

    const now = new Date().toISOString();
    const updatedWallet: WalletRecord = {
      userId,
      balance: INITIAL_VIRTUAL_BALANCE,
      initialBalance: INITIAL_VIRTUAL_BALANCE,
      realizedPnL: 0,
      updatedAt: now,
    };
    const tx: TransactionRecord = {
      id: `RST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId,
      idempotencyKey: `reset-${Date.now()}`,
      type: 'RESET',
      symbol: 'WALLET',
      companyName: 'Virtual Account Reset',
      quantity: 1,
      price: INITIAL_VIRTUAL_BALANCE,
      totalAmount: INITIAL_VIRTUAL_BALANCE,
      realizedPnL: 0,
      balanceAfter: INITIAL_VIRTUAL_BALANCE,
      createdAt: now,
    };

    const inlineDeletes = holdings.slice(0, 95).map((h) => ({
      Delete: {
        TableName: this.tables.holdings,
        Key: { user_id: userId, symbol: String(h.symbol) },
      },
    }));

    await this.client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.tables.wallets,
              Item: walletToItem(updatedWallet),
            },
          },
          {
            Put: {
              TableName: this.tables.transactions,
              Item: txToItem(tx),
            },
          },
          ...inlineDeletes,
        ],
      })
    );

    // Delete any overflow holdings if a user held more than 95 symbols
    for (const h of holdings.slice(95)) {
      await this.client.send(
        new DeleteCommand({
          TableName: this.tables.holdings,
          Key: { user_id: userId, symbol: String(h.symbol) },
        })
      );
    }

    return updatedWallet;
  }

  async submitFeedback(params: {
    userId: string | null;
    name: string;
    email: string;
    subject: string;
    category: FeedbackTicket['category'];
    message: string;
  }): Promise<FeedbackTicket> {
    const ticket: FeedbackTicket = {
      id: `TKT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      userId: params.userId,
      name: params.name.trim(),
      email: params.email.trim().toLowerCase(),
      subject: params.subject.trim(),
      category: params.category,
      message: params.message.trim(),
      status: 'Open',
      createdAt: new Date().toISOString(),
    };
    await this.client.send(
      new PutCommand({
        TableName: this.tables.tickets,
        Item: ticketToItem(ticket),
      })
    );
    return ticket;
  }

  async getUserTickets(userId: string): Promise<FeedbackTicket[]> {
    const items = await this.scanAll(
      this.tables.tickets,
      'user_id = :uid',
      undefined,
      { ':uid': userId }
    );
    return items
      .map(ticketFromItem)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async advanceSimulationTick(volatility?: 'Low' | 'Normal' | 'High'): Promise<{
    stocks: StockInfo[];
    meta: MarketMeta;
  }> {
    const [stockItems, currentMeta] = await Promise.all([
      this.scanAll(this.tables.stocks),
      this.getMarketMeta(),
    ]);
    const level = volatility ?? currentMeta.volatilityLevel;
    const amplitude = level === 'Low' ? 0.008 : level === 'High' ? 0.032 : 0.017;
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    const updatedStocks: StockInfo[] = [];
    for (const item of stockItems) {
      const stock = stockFromItem(item);
      const deltaRatio = (Math.random() - 0.48) * 2 * amplitude;
      const nextPrice = roundCurrency(Math.max(10, stock.currentPrice * (1 + deltaRatio)));
      stock.currentPrice = nextPrice;
      stock.dayHigh = roundCurrency(Math.max(stock.dayHigh, nextPrice));
      stock.dayLow = roundCurrency(Math.min(stock.dayLow, nextPrice));
      stock.volume = Math.round(stock.volume * (0.98 + Math.random() * 0.06));
      stock.updatedAt = now.toISOString();

      const lastPoint = stock.history[stock.history.length - 1];
      if (lastPoint && lastPoint.date === todayStr) {
        lastPoint.price = nextPrice;
        lastPoint.volume = stock.volume;
      } else {
        stock.history.push({ date: todayStr, price: nextPrice, volume: stock.volume });
      }
      updatedStocks.push(stock);

      await this.client.send(
        new PutCommand({
          TableName: this.tables.stocks,
          Item: stockToItem(stock),
        })
      );
    }

    const updatedMeta: MarketMeta = {
      ...currentMeta,
      volatilityLevel: level,
      simulationTickCount: currentMeta.simulationTickCount + 1,
      lastRefreshedAt: now.toISOString(),
    };
    await this.client.send(
      new PutCommand({
        TableName: this.tables.config,
        Item: {
          config_key: CONFIG_KEY_MARKET_META,
          volatility_level: updatedMeta.volatilityLevel,
          simulation_tick_count: updatedMeta.simulationTickCount,
          last_refreshed_at: updatedMeta.lastRefreshedAt,
        },
      })
    );

    return { stocks: updatedStocks, meta: updatedMeta };
  }

  async setStockPrice(symbol: string, newPrice: number): Promise<StockInfo> {
    const sym = symbol.trim().toUpperCase();
    const stock = await this.getStockItem(sym);
    if (!stock) throw new HttpError(404, `Stock '${sym}' not found.`);

    const clean = roundCurrency(newPrice);
    const now = new Date();
    stock.currentPrice = clean;
    stock.dayHigh = roundCurrency(Math.max(stock.dayHigh, clean));
    stock.dayLow = roundCurrency(Math.min(stock.dayLow, clean));
    stock.week52High = roundCurrency(Math.max(stock.week52High, clean));
    stock.week52Low = roundCurrency(Math.min(stock.week52Low, clean));
    stock.updatedAt = now.toISOString();
    if (stock.history.length > 0) {
      stock.history[stock.history.length - 1].price = clean;
    }

    const meta = await this.getMarketMeta();
    await this.client.send(
      new PutCommand({
        TableName: this.tables.stocks,
        Item: stockToItem(stock),
      })
    );
    await this.client.send(
      new PutCommand({
        TableName: this.tables.config,
        Item: {
          config_key: CONFIG_KEY_MARKET_META,
          volatility_level: meta.volatilityLevel,
          simulation_tick_count: meta.simulationTickCount,
          last_refreshed_at: now.toISOString(),
        },
      })
    );
    return stock;
  }

  async updateTicketStatus(
    ticketId: string,
    status: FeedbackTicket['status']
  ): Promise<FeedbackTicket> {
    try {
      const res = await this.client.send(
        new UpdateCommand({
          TableName: this.tables.tickets,
          Key: { ticket_id: ticketId },
          UpdateExpression: 'SET #s = :status',
          ConditionExpression: 'attribute_exists(ticket_id)',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':status': status },
          ReturnValues: 'ALL_NEW',
        })
      );
      if (!res.Attributes) throw new HttpError(404, 'Ticket not found.');
      return ticketFromItem(res.Attributes as Record<string, unknown>);
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(404, 'Ticket not found.');
      }
      throw err;
    }
  }

  async getAdminOverview(): Promise<AdminOverview> {
    const [userItems, walletItems, holdingItems, txItems, ticketItems, stockItems, marketMeta] =
      await Promise.all([
        this.scanAll(this.tables.users),
        this.scanAll(this.tables.wallets),
        this.scanAll(this.tables.holdings),
        this.scanAll(this.tables.transactions),
        this.scanAll(this.tables.tickets),
        this.scanAll(this.tables.stocks),
        this.getMarketMeta(),
      ]);

    const users = userItems.map(userFromItem);
    const userEmailMap = new Map<string, string>();
    for (const u of users) {
      userEmailMap.set(u.id, u.email);
    }

    const walletMap = new Map<string, WalletRecord>();
    for (const w of walletItems) {
      const wallet = walletFromItem(w);
      walletMap.set(wallet.userId, wallet);
    }

    const holdingsCountByUser = new Map<string, number>();
    for (const h of holdingItems) {
      const holding = holdingFromItem(h);
      if (holding.quantity > 0) {
        holdingsCountByUser.set(
          holding.userId,
          (holdingsCountByUser.get(holding.userId) ?? 0) + 1
        );
      }
    }

    const transactions = txItems
      .map(txFromItem)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const ordersCountByUser = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.type === 'BUY' || tx.type === 'SELL') {
        ordersCountByUser.set(tx.userId, (ordersCountByUser.get(tx.userId) ?? 0) + 1);
      }
    }

    const usersList = users
      .map((u) => {
        const wallet = walletMap.get(u.id);
        return {
          id: u.id,
          email: u.email,
          fullName: u.fullName,
          role: u.role,
          balance: wallet?.balance ?? 0,
          realizedPnL: wallet?.realizedPnL ?? 0,
          holdingsCount: holdingsCountByUser.get(u.id) ?? 0,
          ordersCount: ordersCountByUser.get(u.id) ?? 0,
          createdAt: u.createdAt,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const tradeTxs = transactions.filter((t) => t.type === 'BUY' || t.type === 'SELL');
    const totalTradeVolume = roundCurrency(
      tradeTxs.reduce((acc, t) => acc + t.totalAmount, 0)
    );
    const tickets = ticketItems
      .map(ticketFromItem)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const openTickets = tickets.filter((t) => t.status !== 'Resolved').length;

    return {
      totalUsers: usersList.length,
      totalOrders: tradeTxs.length,
      totalTradeVolume,
      openTickets,
      totalStocks: stockItems.length,
      marketMeta,
      users: usersList,
      tickets,
      recentTransactions: transactions.slice(0, 25).map((t) => ({
        ...t,
        userEmail: userEmailMap.get(t.userId) ?? 'unknown',
      })),
    };
  }
}
