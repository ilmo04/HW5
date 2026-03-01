import { useRef } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { toPng } from 'html-to-image';
import Modal from './Modal';
import './ToolCards.css';

function ChartCardInner({ metric, data, pointCount, dateRange }) {
  const chartRef = useRef(null);
  const points = (data || []).map((d) => ({
    ...d,
    dateLabel: d.date ? new Date(d.date).toLocaleDateString(undefined, { month: 'short', year: '2-digit', day: 'numeric' }) : '',
  }));

  const handleDownload = () => {
    if (!chartRef.current) return;
    toPng(chartRef.current, { cacheBust: true }).then((dataUrl) => {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${metric}-vs-time.png`;
      a.click();
    });
  };

  return (
    <div ref={chartRef} className="chart-card-inner" style={{ padding: '1rem', background: 'rgba(0,0,0,0.2)', borderRadius: 12 }}>
      <p className="tool-card-title">{metric} over time</p>
      <p className="tool-card-summary">
        {pointCount ?? points.length} points
        {dateRange?.length === 2 && ` · ${new Date(dateRange[0]).toLocaleDateString()} – ${new Date(dateRange[1]).toLocaleDateString()}`}
      </p>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={points} margin={{ top: 8, right: 16, left: 0, bottom: 36 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
          <XAxis
            dataKey="dateLabel"
            tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
            axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
            label={{ value: 'Release Date', position: 'insideBottom', offset: -8, fill: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: 500 }}
          />
          <YAxis
            tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={50}
          />
          <Tooltip
            contentStyle={{
              background: 'rgba(15,15,35,0.95)',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 8,
              color: '#e2e8f0',
            }}
            formatter={(val) => [Number(val).toLocaleString(), metric]}
            labelFormatter={(label) => label}
          />
          <Line type="monotone" dataKey={metric} stroke="#818cf8" strokeWidth={2} dot={{ fill: '#6366f1' }} />
        </LineChart>
      </ResponsiveContainer>
      <div className="tool-card-actions">
        <button type="button" className="tool-card-btn" onClick={handleDownload}>
          Download PNG
        </button>
      </div>
    </div>
  );
}

export default function ChartCard({ metric, data, pointCount, dateRange, onEnlarge }) {
  const handleEnlarge = () => {
    if (onEnlarge) {
      onEnlarge({
        type: 'chart',
        content: (
          <div className="chart-modal-body">
            <ChartCardInner metric={metric} data={data} pointCount={pointCount} dateRange={dateRange} />
          </div>
        ),
      });
    }
  };

  return (
    <div className="tool-card glass-card chart-card">
      <ChartCardInner
        metric={metric}
        data={data}
        pointCount={pointCount}
        dateRange={dateRange}
      />
      <button type="button" className="tool-card-btn chart-expand-btn" onClick={handleEnlarge} style={{ marginTop: '0.5rem' }} title="Expand (full screen)">
        <span className="chart-expand-icon" aria-hidden>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
          </svg>
        </span>
        <span>Expand</span>
      </button>
    </div>
  );
}

export function ChartCardModalContent({ metric, data, pointCount, dateRange }) {
  return (
    <ChartCardInner metric={metric} data={data} pointCount={pointCount} dateRange={dateRange} />
  );
}
