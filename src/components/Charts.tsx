import { useEffect, useRef } from 'react';
import Chart from 'chart.js/auto';
import type { EnrichedHolding, StockPricePoint } from '../lib/types';
import { formatINR } from '../lib/tradingMath';

interface StockPriceChartProps {
  points: StockPricePoint[];
  positive: boolean;
  label: string;
}

export function StockPriceChart({ points, positive, label }: StockPriceChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const strokeColor = positive ? '#22C55E' : '#EF4444';
    const gradient = ctx.createLinearGradient(0, 0, 0, 280);
    if (positive) {
      gradient.addColorStop(0, 'rgba(34, 197, 94, 0.28)');
      gradient.addColorStop(1, 'rgba(34, 197, 94, 0.01)');
    } else {
      gradient.addColorStop(0, 'rgba(239, 68, 68, 0.28)');
      gradient.addColorStop(1, 'rgba(239, 68, 68, 0.01)');
    }

    chartRef.current = new Chart(ctx, {
      type: 'line',
      data: {
        labels: points.map((p) => {
          const d = new Date(p.date);
          return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
        }),
        datasets: [
          {
            label,
            data: points.map((p) => p.price),
            borderColor: strokeColor,
            backgroundColor: gradient,
            borderWidth: 2,
            fill: true,
            tension: 0.22,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: strokeColor,
            pointHoverBorderColor: '#0B1325',
            pointHoverBorderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0F1A33',
            titleColor: '#94A3B8',
            bodyColor: '#F8FAFC',
            borderColor: 'rgba(148, 174, 224, 0.22)',
            borderWidth: 1,
            padding: 10,
            displayColors: false,
            callbacks: {
              label(ctx) {
                const value = Number(ctx.parsed.y ?? 0);
                return formatINR(value);
              },
            },
          },
        },
        scales: {
          x: {
            grid: { color: 'rgba(148, 163, 184, 0.06)' },
            ticks: {
              color: '#8EA2C5',
              maxTicksLimit: 8,
              font: { family: 'JetBrains Mono, monospace', size: 11 },
            },
            border: { display: false },
          },
          y: {
            position: 'right',
            grace: '8%',
            grid: { color: 'rgba(148, 163, 184, 0.08)' },
            ticks: {
              color: '#8EA2C5',
              maxTicksLimit: 6,
              font: { family: 'JetBrains Mono, monospace', size: 11 },
              callback(value) {
                return `₹${Number(value).toLocaleString('en-IN')}`;
              },
            },
            border: { display: false },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [points, positive, label]);

  return (
    <div className="relative h-[300px] w-full" data-testid="stock-price-chart">
      <canvas ref={canvasRef} />
    </div>
  );
}

interface AllocationDonutChartProps {
  walletBalance: number;
  holdings: EnrichedHolding[];
}

const SLICE_PALETTE = [
  '#2F7BFF',
  '#38BDF8',
  '#6366F1',
  '#14B8A6',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
  '#22C55E',
];

export function AllocationDonutChart({ walletBalance, holdings }: AllocationDonutChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const labels = [...holdings.map((h) => h.symbol), 'Cash Balance'];
    const data = [...holdings.map((h) => h.currentValue), Math.max(0, walletBalance)];
    const colors = [
      ...holdings.map((_, i) => SLICE_PALETTE[i % SLICE_PALETTE.length]),
      '#334155',
    ];

    chartRef.current = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels,
        datasets: [
          {
            data,
            backgroundColor: colors,
            borderColor: '#0B1325',
            borderWidth: 2,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: '#CBD5E1',
              boxWidth: 10,
              boxHeight: 10,
              padding: 14,
              font: { family: 'DM Sans, sans-serif', size: 12 },
            },
          },
          tooltip: {
            backgroundColor: '#0F1A33',
            titleColor: '#94A3B8',
            bodyColor: '#F8FAFC',
            borderColor: 'rgba(148, 174, 224, 0.22)',
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label(ctx) {
                const value = Number(ctx.parsed ?? 0);
                return ` ${ctx.label}: ${formatINR(value)}`;
              },
            },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [walletBalance, holdings]);

  return (
    <div className="relative h-[260px] w-full" data-testid="allocation-chart">
      <canvas ref={canvasRef} />
    </div>
  );
}

interface HoldingsPnLBarChartProps {
  holdings: EnrichedHolding[];
}

export function HoldingsPnLBarChart({ holdings }: HoldingsPnLBarChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    chartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: holdings.map((h) => h.symbol),
        datasets: [
          {
            label: 'Invested',
            data: holdings.map((h) => h.totalInvested),
            backgroundColor: '#1E3A5F',
            borderRadius: 6,
            maxBarThickness: 52,
            barPercentage: 0.72,
            categoryPercentage: 0.48,
          },
          {
            label: 'Current Value',
            data: holdings.map((h) => h.currentValue),
            backgroundColor: '#2F7BFF',
            borderRadius: 6,
            maxBarThickness: 52,
            barPercentage: 0.72,
            categoryPercentage: 0.48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: {
              color: '#CBD5E1',
              boxWidth: 10,
              font: { family: 'DM Sans, sans-serif', size: 12 },
            },
          },
          tooltip: {
            backgroundColor: '#0F1A33',
            titleColor: '#94A3B8',
            bodyColor: '#F8FAFC',
            borderColor: 'rgba(148, 174, 224, 0.22)',
            borderWidth: 1,
            callbacks: {
              label(ctx) {
                return ` ${ctx.dataset.label}: ${formatINR(Number(ctx.parsed.y ?? 0))}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: '#94A3B8',
              font: { family: 'JetBrains Mono, monospace', size: 11 },
            },
            border: { display: false },
          },
          y: {
            grace: '15%',
            grid: { color: 'rgba(148, 163, 184, 0.08)' },
            ticks: {
              color: '#8EA2C5',
              font: { family: 'JetBrains Mono, monospace', size: 11 },
              callback(value) {
                return `₹${Number(value).toLocaleString('en-IN')}`;
              },
            },
            border: { display: false },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [holdings]);

  return (
    <div className="relative h-[260px] w-full" data-testid="holdings-comparison-chart">
      <canvas ref={canvasRef} />
    </div>
  );
}
