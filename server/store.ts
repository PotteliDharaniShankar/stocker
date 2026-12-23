import dotenv from 'dotenv';
import { DynamoStockerStore } from './dynamoStore.ts';
import { JsonStockerStore } from './jsonStore.ts';
import {
  HttpError,
  hashPassword,
  verifyPassword,
  type AuthResult,
  type PortfolioResult,
  type StockerRepository,
  type TradeResult,
} from './repository.ts';

dotenv.config();

export type DataBackend = 'json' | 'dynamodb';

export function resolveDataBackend(env: NodeJS.ProcessEnv = process.env): DataBackend {
  const raw = (env.DATA_BACKEND ?? '').trim().toLowerCase();
  if (!raw || raw === 'json') return 'json';
  if (raw === 'dynamodb') return 'dynamodb';
  throw new Error(
    `Unsupported DATA_BACKEND value '${raw}'. Expected 'json' or 'dynamodb'.`
  );
}

export function createStockerStore(env: NodeJS.ProcessEnv = process.env): StockerRepository {
  const backend = resolveDataBackend(env);
  if (backend === 'dynamodb') {
    return new DynamoStockerStore({
      region: (env.AWS_REGION ?? '').trim() || 'ap-south-1',
      tablePrefix: (env.DYNAMODB_TABLE_PREFIX ?? '').trim() || 'stocker_',
    });
  }
  return new JsonStockerStore();
}

export { HttpError, hashPassword, verifyPassword };
export type { AuthResult, PortfolioResult, StockerRepository, TradeResult };

export const store: StockerRepository = createStockerStore();
