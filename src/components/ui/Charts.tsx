import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CurrencyCode } from '../../types/messmate';
import { formatCurrency, formatMeals } from '../../utils/calculations';

interface ChartContainerProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  empty?: boolean;
  emptyLabel?: string;
  children: React.ReactNode;
}

export const ChartCard: React.FC<ChartContainerProps> = ({
  title,
  subtitle,
  rightSlot,
  empty,
  emptyLabel = 'No records yet for this period.',
  children,
}) => (
  <section className="bg-white border border-[#E5E7EB] rounded-xl p-5 flex flex-col">
    <div className="flex items-start justify-between gap-4 mb-4">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-[#1A1F1D] truncate">{title}</h3>
        {subtitle && <p className="text-xs text-[#6B7280] mt-0.5">{subtitle}</p>}
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
    {empty ? (
      <div className="h-52 flex items-center justify-center text-xs text-[#6B7280] bg-[#F7F8FA] rounded-lg border border-dashed border-[#E5E7EB]">
        {emptyLabel}
      </div>
    ) : (
      <div className="w-full h-56">{children}</div>
    )}
  </section>
);

// 1. Monthly Income (Deposits) vs Expense (Market + Shared)
export const MonthlyIncomeVsExpenseChart: React.FC<{
  data: { label: string; deposits: number; expenses: number }[];
  currency: CurrencyCode;
}> = ({ data, currency }) => (
  <ChartCard
    title="Monthly Income vs Expense"
    subtitle="Deposits collected compared with total bazaar & shared expenses"
    empty={data.length === 0}
    rightSlot={
      <div className="flex items-center gap-3 text-xs text-[#4B5563]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#176B50]" />
          Deposits
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#94A3B8]" />
          Expenses
        </span>
      </div>
    }
  >
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
        <Tooltip
          formatter={(value: unknown) => formatCurrency(Number(value) || 0, currency)}
          contentStyle={{
            fontSize: 12,
            borderRadius: 8,
            border: '1px solid #E5E7EB',
            backgroundColor: '#FFFFFF',
          }}
        />
        <Bar dataKey="deposits" name="Deposits" fill="#176B50" radius={[4, 4, 0, 0]} maxBarSize={28} />
        <Bar dataKey="expenses" name="Expenses" fill="#CBD5E1" radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
);

// 2. Monthly Meal Statistics (Daily Meal Trend)
export const MonthlyMealStatsChart: React.FC<{
  data: { date: string; totalMeals: number; guest: number }[];
}> = ({ data }) => {
  const chartData = data.map((d) => ({ ...d, day: d.date.slice(8) }));
  return (
    <ChartCard
      title="Monthly Meal Statistics"
      subtitle="Daily total meals logged across breakfast, lunch, dinner & guests"
      empty={data.length === 0}
      rightSlot={
        data.length > 0 ? (
          <span className="text-xs font-mono tabular-nums text-[#176B50] font-medium">
            Avg {formatMeals(data.reduce((a, b) => a + b.totalMeals, 0) / data.length)}/day
          </span>
        ) : null
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <defs>
            <linearGradient id="mealFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#176B50" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#176B50" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
          <Tooltip
            formatter={(val: unknown) => `${formatMeals(Number(val) || 0)} meals`}
            labelFormatter={(label) => `Day ${label}`}
            contentStyle={{
              fontSize: 12,
              borderRadius: 8,
              border: '1px solid #E5E7EB',
              backgroundColor: '#FFFFFF',
            }}
          />
          <Area
            type="monotone"
            dataKey="totalMeals"
            name="Total Meals"
            stroke="#176B50"
            strokeWidth={2}
            fill="url(#mealFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// 3. Member-wise Expense Distribution
export const MemberExpenseDistributionChart: React.FC<{
  data: { name: string; totalBill: number; mealCost: number; shared: number }[];
  currency: CurrencyCode;
}> = ({ data, currency }) => (
  <ChartCard
    title="Member-wise Expense Distribution"
    subtitle="Meal cost + shared utility & fixed charges per member"
    empty={data.length === 0}
  >
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={data.slice(0, 6).map((d) => ({ ...d, shortName: d.name.split(' ')[0] }))}
        layout="vertical"
        margin={{ top: 4, right: 12, left: 6, bottom: 0 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 10, fill: '#6B7280' }} axisLine={false} tickLine={false} />
        <YAxis
          type="category"
          dataKey="shortName"
          width={64}
          tick={{ fontSize: 11, fill: '#374151' }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          formatter={(value: unknown) => formatCurrency(Number(value) || 0, currency)}
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E5E7EB' }}
        />
        <Bar dataKey="mealCost" name="Meal Cost" stackId="a" fill="#176B50" maxBarSize={18} />
        <Bar dataKey="shared" name="Shared & Fixed" stackId="a" fill="#6EE7B7" radius={[0, 4, 4, 0]} maxBarSize={18} />
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
);

// 4. Monthly Deposit Overview (by Payment Method)
export const MonthlyDepositOverviewChart: React.FC<{
  data: { label: string; amount: number }[];
  currency: CurrencyCode;
}> = ({ data, currency }) => {
  const total = data.reduce((acc, d) => acc + d.amount, 0);
  const colors = ['#176B50', '#10B981', '#059669', '#64748B', '#94A3B8'];

  return (
    <ChartCard
      title="Monthly Deposit Overview"
      subtitle="Deposits breakdown by payment channel"
      empty={total === 0}
      rightSlot={
        <span className="text-xs font-mono tabular-nums text-[#1A1F1D] font-medium">
          {formatCurrency(total, currency)}
        </span>
      }
    >
      <div className="h-full flex flex-col justify-between">
        <div className="h-32">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="amount"
                nameKey="label"
                innerRadius={32}
                outerRadius={52}
                paddingAngle={2}
              >
                {data.map((entry, idx) => (
                  <Cell key={entry.label} fill={colors[idx % colors.length]} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value: unknown) => formatCurrency(Number(value) || 0, currency)}
                contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E5E7EB' }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="divide-y divide-[#F1F5F9]">
          {data.slice(0, 4).map((d, idx) => (
            <div key={d.label} className="py-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-[#374151]">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: colors[idx % colors.length] }}
                />
                {d.label}
              </span>
              <span className="font-mono tabular-nums text-[#1A1F1D]">
                {formatCurrency(d.amount, currency)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </ChartCard>
  );
};

// 5. Daily Market Expense Chart
export const DailyMarketExpenseChart: React.FC<{
  data: { date: string; amount: number }[];
  currency: CurrencyCode;
}> = ({ data, currency }) => {
  const chartData = data.map((d) => ({ ...d, day: d.date.slice(8) }));
  return (
    <ChartCard
      title="Daily Market Expense Chart"
      subtitle="Daily bazaar spend progression across the month"
      empty={data.length === 0}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#6B7280' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 10, fill: '#6B7280' }} axisLine={false} tickLine={false} />
          <Tooltip
            formatter={(value: unknown) => formatCurrency(Number(value) || 0, currency)}
            labelFormatter={(label) => `Day ${label}`}
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E5E7EB' }}
          />
          <Bar dataKey="amount" name="Bazaar Cost" fill="#176B50" radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};
