import type { StockInfo, StockPricePoint } from '../src/lib/types.ts';
import { roundCurrency } from '../src/lib/tradingMath.ts';

interface SeedStockDef {
  symbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE';
  sector: string;
  basePrice: number;
  dailyDriftPct: number;
  marketCapCr: number;
  peRatio: number;
  dividendYield: number;
  volume: number;
  headquarters: string;
  foundedYear: number;
  description: string;
}

const SEED_STOCK_DEFS: SeedStockDef[] = [
  {
    symbol: 'TCS',
    companyName: 'Tata Consultancy Services Ltd',
    exchange: 'NSE',
    sector: 'Information Technology',
    basePrice: 3942.5,
    dailyDriftPct: 1.48,
    marketCapCr: 1425800,
    peRatio: 29.4,
    dividendYield: 1.42,
    volume: 2480310,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1968,
    description:
      'Global IT services, consulting, and enterprise software solutions provider serving banking, retail, healthcare, and telecom clients across more than 50 countries.',
  },
  {
    symbol: 'RELIANCE',
    companyName: 'Reliance Industries Ltd',
    exchange: 'NSE',
    sector: 'Energy & Conglomerate',
    basePrice: 1284.75,
    dailyDriftPct: 0.92,
    marketCapCr: 1738400,
    peRatio: 25.1,
    dividendYield: 0.39,
    volume: 8941200,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1973,
    description:
      'Diversified Indian conglomerate with core businesses in hydrocarbon refining, petrochemicals, digital telecom services, renewable energy, and organized retail.',
  },
  {
    symbol: 'INFY',
    companyName: 'Infosys Ltd',
    exchange: 'NSE',
    sector: 'Information Technology',
    basePrice: 1864.2,
    dailyDriftPct: -0.64,
    marketCapCr: 774200,
    peRatio: 27.8,
    dividendYield: 2.15,
    volume: 5120400,
    headquarters: 'Bengaluru, Karnataka',
    foundedYear: 1981,
    description:
      'Next-generation digital services and consulting enterprise specializing in cloud modernization, data engineering, and core banking platforms.',
  },
  {
    symbol: 'HDFCBANK',
    companyName: 'HDFC Bank Ltd',
    exchange: 'NSE',
    sector: 'Banking & Finance',
    basePrice: 1742.6,
    dailyDriftPct: 1.15,
    marketCapCr: 1324500,
    peRatio: 19.6,
    dividendYield: 1.12,
    volume: 11250800,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1994,
    description:
      'India’s largest private-sector bank offering retail banking, wholesale lending, digital payments, treasury operations, and wealth management.',
  },
  {
    symbol: 'ICICIBANK',
    companyName: 'ICICI Bank Ltd',
    exchange: 'NSE',
    sector: 'Banking & Finance',
    basePrice: 1296.4,
    dailyDriftPct: 0.78,
    marketCapCr: 912400,
    peRatio: 20.2,
    dividendYield: 0.77,
    volume: 9430200,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1994,
    description:
      'Leading private-sector financial institution delivering corporate credit, consumer banking, insurance, asset management, and digital banking platforms.',
  },
  {
    symbol: 'SBIN',
    companyName: 'State Bank of India',
    exchange: 'NSE',
    sector: 'Banking & Finance',
    basePrice: 842.3,
    dailyDriftPct: -0.42,
    marketCapCr: 751600,
    peRatio: 10.9,
    dividendYield: 1.63,
    volume: 13410500,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1955,
    description:
      'Largest public-sector bank in India with an extensive domestic and international branch network serving retail, agricultural, SME, and corporate customers.',
  },
  {
    symbol: 'ITC',
    companyName: 'ITC Ltd',
    exchange: 'NSE',
    sector: 'Consumer Goods',
    basePrice: 468.9,
    dailyDriftPct: 0.56,
    marketCapCr: 586200,
    peRatio: 28.4,
    dividendYield: 2.94,
    volume: 10845000,
    headquarters: 'Kolkata, West Bengal',
    foundedYear: 1910,
    description:
      'Diversified FMCG and consumer enterprise operating across packaged foods, personal care, agri-business, paperboards, and specialty packaging.',
  },
  {
    symbol: 'LT',
    companyName: 'Larsen & Toubro Ltd',
    exchange: 'NSE',
    sector: 'Infrastructure',
    basePrice: 3618.4,
    dailyDriftPct: 2.12,
    marketCapCr: 497400,
    peRatio: 36.2,
    dividendYield: 0.77,
    volume: 1842300,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1938,
    description:
      'Multinational engineering, procurement, construction, and heavy manufacturing leader executing critical transit, power, defense, and urban infrastructure projects.',
  },
  {
    symbol: 'BHARTIARTL',
    companyName: 'Bharti Airtel Ltd',
    exchange: 'NSE',
    sector: 'Telecom',
    basePrice: 1624.8,
    dailyDriftPct: 1.84,
    marketCapCr: 924300,
    peRatio: 52.8,
    dividendYield: 0.49,
    volume: 4290600,
    headquarters: 'New Delhi, Delhi',
    foundedYear: 1995,
    description:
      'Major telecommunications provider offering 5G wireless connectivity, fiber broadband, enterprise cloud networking, and digital payments across Asia and Africa.',
  },
  {
    symbol: 'TATAMOTORS',
    companyName: 'Tata Motors Ltd',
    exchange: 'NSE',
    sector: 'Automotive',
    basePrice: 794.55,
    dailyDriftPct: -1.35,
    marketCapCr: 292400,
    peRatio: 9.8,
    dividendYield: 0.75,
    volume: 12180400,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1945,
    description:
      'Leading global automaker manufacturing passenger cars, electric vehicles, commercial trucks, buses, and luxury SUVs under Jaguar Land Rover.',
  },
  {
    symbol: 'MARUTI',
    companyName: 'Maruti Suzuki India Ltd',
    exchange: 'NSE',
    sector: 'Automotive',
    basePrice: 11842.0,
    dailyDriftPct: 0.34,
    marketCapCr: 372300,
    peRatio: 25.9,
    dividendYield: 1.05,
    volume: 412800,
    headquarters: 'New Delhi, Delhi',
    foundedYear: 1981,
    description:
      'India’s largest passenger vehicle manufacturer producing compact hatchbacks, sedans, hybrid SUVs, and commercial vans for domestic and export markets.',
  },
  {
    symbol: 'WIPRO',
    companyName: 'Wipro Ltd',
    exchange: 'NSE',
    sector: 'Information Technology',
    basePrice: 298.4,
    dailyDriftPct: -0.92,
    marketCapCr: 312400,
    peRatio: 24.3,
    dividendYield: 0.34,
    volume: 7850200,
    headquarters: 'Bengaluru, Karnataka',
    foundedYear: 1945,
    description:
      'Global technology services and consulting company providing cloud infrastructure, cybersecurity, engineering services, and enterprise digital transformation.',
  },
  {
    symbol: 'SUNPHARMA',
    companyName: 'Sun Pharmaceutical Industries',
    exchange: 'NSE',
    sector: 'Pharmaceuticals',
    basePrice: 1812.6,
    dailyDriftPct: 1.24,
    marketCapCr: 434900,
    peRatio: 39.6,
    dividendYield: 0.74,
    volume: 1930400,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1983,
    description:
      'Largest specialty pharmaceutical enterprise in India developing formulations and active ingredients for cardiology, neurology, dermatology, and oncology.',
  },
  {
    symbol: 'ASIANPAINT',
    companyName: 'Asian Paints Ltd',
    exchange: 'NSE',
    sector: 'Consumer Goods',
    basePrice: 2416.8,
    dailyDriftPct: -1.18,
    marketCapCr: 231800,
    peRatio: 48.2,
    dividendYield: 1.38,
    volume: 1520600,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1942,
    description:
      'Market-leading decorative and industrial coatings company with strong distribution across home decor, waterproofing, adhesives, and interior solutions.',
  },
  {
    symbol: 'AXISBANK',
    companyName: 'Axis Bank Ltd',
    exchange: 'NSE',
    sector: 'Banking & Finance',
    basePrice: 1148.25,
    dailyDriftPct: 0.65,
    marketCapCr: 355100,
    peRatio: 13.7,
    dividendYield: 0.09,
    volume: 6780100,
    headquarters: 'Mumbai, Maharashtra',
    foundedYear: 1993,
    description:
      'Major private-sector commercial bank delivering retail lending, credit cards, digital payments, treasury services, and corporate banking across India.',
  },
];

function deterministicRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashSymbol(symbol: string): number {
  let h = 17;
  for (let i = 0; i < symbol.length; i += 1) {
    h = (h * 31 + symbol.charCodeAt(i)) % 1000000;
  }
  return h;
}

export function buildSeedStocks(): StockInfo[] {
  const now = new Date();
  return SEED_STOCK_DEFS.map((def) => {
    const rng = deterministicRand(hashSymbol(def.symbol) + 2026);
    const days = 180;
    const history: StockPricePoint[] = [];

    // Walk backward or forward to end near def.basePrice
    const rawPrices: number[] = [100];
    for (let i = 1; i < days; i += 1) {
      const shock = (rng() - 0.485) * 0.032;
      const next = Math.max(50, rawPrices[i - 1] * (1 + shock));
      rawPrices.push(next);
    }

    const scale = def.basePrice / rawPrices[rawPrices.length - 1];
    let week52High = -Infinity;
    let week52Low = Infinity;

    for (let i = 0; i < days; i += 1) {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - (days - 1 - i));
      const price = roundCurrency(rawPrices[i] * scale);
      if (price > week52High) week52High = price;
      if (price < week52Low) week52Low = price;
      const volumeFactor = 0.65 + rng() * 0.8;
      history.push({
        date: d.toISOString().slice(0, 10),
        price,
        volume: Math.round(def.volume * volumeFactor),
      });
    }

    const currentPrice = roundCurrency(def.basePrice);
    const previousClose = roundCurrency(currentPrice / (1 + def.dailyDriftPct / 100));
    const openPrice = roundCurrency(previousClose + (currentPrice - previousClose) * 0.35);
    const spread = Math.abs(currentPrice - previousClose) + currentPrice * 0.008;
    const dayHigh = roundCurrency(Math.max(currentPrice, previousClose) + spread * 0.45);
    const dayLow = roundCurrency(Math.max(1, Math.min(currentPrice, previousClose) - spread * 0.45));

    // Ensure final history point matches currentPrice and penultimate reflects previousClose
    history[history.length - 1].price = currentPrice;
    if (history.length >= 2) {
      history[history.length - 2].price = previousClose;
    }

    return {
      symbol: def.symbol,
      companyName: def.companyName,
      exchange: def.exchange,
      sector: def.sector,
      currentPrice,
      previousClose,
      openPrice,
      dayHigh,
      dayLow,
      week52High: roundCurrency(Math.max(week52High, dayHigh) * 1.06),
      week52Low: roundCurrency(Math.min(week52Low, dayLow) * 0.91),
      marketCapCr: def.marketCapCr,
      peRatio: def.peRatio,
      dividendYield: def.dividendYield,
      volume: def.volume,
      description: def.description,
      headquarters: def.headquarters,
      foundedYear: def.foundedYear,
      history,
      updatedAt: now.toISOString(),
    };
  });
}
