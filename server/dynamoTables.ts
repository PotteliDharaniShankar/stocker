import { resolveDynamoConfig, type DynamoTableNames } from './dynamoStore.ts';

export interface DynamoKeyElement {
  AttributeName: string;
  KeyType: 'HASH' | 'RANGE';
}

export interface DynamoAttributeDefinition {
  AttributeName: string;
  AttributeType: 'S' | 'N' | 'B';
}

export interface DynamoGsiDefinition {
  IndexName: string;
  KeySchema: DynamoKeyElement[];
  Projection: { ProjectionType: 'ALL' | 'KEYS_ONLY' | 'INCLUDE' };
}

export interface DynamoTtlSpec {
  AttributeName: string;
  Enabled: boolean;
}

export interface DynamoTableDefinition {
  TableKey: keyof DynamoTableNames;
  TableName: string;
  KeySchema: DynamoKeyElement[];
  AttributeDefinitions: DynamoAttributeDefinition[];
  BillingMode: 'PAY_PER_REQUEST';
  GlobalSecondaryIndexes?: DynamoGsiDefinition[];
  TimeToLiveSpecification?: DynamoTtlSpec;
  Purpose: string;
}

export function buildDynamoTableDefinitions(
  tablePrefix: string = (process.env.DYNAMODB_TABLE_PREFIX ?? '').trim() || 'stocker_'
): DynamoTableDefinition[] {
  const { tables } = resolveDynamoConfig({ DYNAMODB_TABLE_PREFIX: tablePrefix });

  return [
    {
      TableKey: 'users',
      TableName: tables.users,
      KeySchema: [{ AttributeName: 'user_id', KeyType: 'HASH' }],
      AttributeDefinitions: [
        { AttributeName: 'user_id', AttributeType: 'S' },
        { AttributeName: 'email', AttributeType: 'S' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'email-index',
          KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' }],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'User accounts, roles, preferences, and scrypt password hashes/salts.',
    },
    {
      TableKey: 'emailIndex',
      TableName: tables.emailIndex,
      KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'email', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Atomic unique-email lock written inside registration and admin-claim transactions.',
    },
    {
      TableKey: 'wallets',
      TableName: tables.wallets,
      KeySchema: [{ AttributeName: 'user_id', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'user_id', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Per-user virtual INR wallet balance, initial baseline, and realized P&L.',
    },
    {
      TableKey: 'stocks',
      TableName: tables.stocks,
      KeySchema: [{ AttributeName: 'symbol', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'symbol', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Stock quotes, company fundamentals, and historical price points.',
    },
    {
      TableKey: 'holdings',
      TableName: tables.holdings,
      KeySchema: [
        { AttributeName: 'user_id', KeyType: 'HASH' },
        { AttributeName: 'symbol', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'user_id', AttributeType: 'S' },
        { AttributeName: 'symbol', AttributeType: 'S' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Current share holdings per user and stock symbol with weighted average cost.',
    },
    {
      TableKey: 'transactions',
      TableName: tables.transactions,
      KeySchema: [
        { AttributeName: 'user_id', KeyType: 'HASH' },
        { AttributeName: 'created_at_tx_id', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'user_id', AttributeType: 'S' },
        { AttributeName: 'created_at_tx_id', AttributeType: 'S' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Immutable ledger for BUY, SELL, DEPOSIT, WITHDRAW, and RESET entries.',
    },
    {
      TableKey: 'watchlists',
      TableName: tables.watchlists,
      KeySchema: [
        { AttributeName: 'user_id', KeyType: 'HASH' },
        { AttributeName: 'symbol', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'user_id', AttributeType: 'S' },
        { AttributeName: 'symbol', AttributeType: 'S' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'User watchlist stock symbols ordered by added_at in application logic.',
    },
    {
      TableKey: 'sessions',
      TableName: tables.sessions,
      KeySchema: [{ AttributeName: 'token_hash', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'token_hash', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: {
        AttributeName: 'expires_at_epoch',
        Enabled: true,
      },
      Purpose: 'Cross-device/cross-instance server-side login sessions (SHA-256 token hashes with TTL).',
    },
    {
      TableKey: 'idempotency',
      TableName: tables.idempotency,
      KeySchema: [
        { AttributeName: 'user_id', KeyType: 'HASH' },
        { AttributeName: 'idempotency_key', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'user_id', AttributeType: 'S' },
        { AttributeName: 'idempotency_key', AttributeType: 'S' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: {
        AttributeName: 'expires_at_epoch',
        Enabled: true,
      },
      Purpose: 'Duplicate-request guards for trades, deposits, and withdrawals (30-day TTL).',
    },
    {
      TableKey: 'tickets',
      TableName: tables.tickets,
      KeySchema: [{ AttributeName: 'ticket_id', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'ticket_id', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Contact Us feedback and support tickets (supports nullable user_id for guests).',
    },
    {
      TableKey: 'config',
      TableName: tables.config,
      KeySchema: [{ AttributeName: 'config_key', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'config_key', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
      Purpose: 'Shared singleton records for market_meta and one-time admin_state lock.',
    },
  ];
}

export function getPrimaryKeyAttribute(tableDef: DynamoTableDefinition): string {
  const hashKey = tableDef.KeySchema.find((k) => k.KeyType === 'HASH');
  if (!hashKey) {
    throw new Error(`Table definition '${tableDef.TableName}' is missing a HASH key.`);
  }
  return hashKey.AttributeName;
}
