import './ToolCards.css';

/** Formata número: separador de milhares a cada 3 dígitos e 2 casas decimais. */
function formatStatNumber(num) {
  if (num == null || typeof num !== 'number') return '—';
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function StatsCard({ field, count, sum, mean, median, std, min, max, missing_count, interpretation, error }) {
  if (error) {
    return (
      <div className="tool-card glass-card stats-card">
        <p className="tool-card-title">{field}</p>
        <p className="stats-error">{error}</p>
        {missing_count != null && <p className="tool-card-summary">Missing: {formatStatNumber(missing_count)}</p>}
      </div>
    );
  }

  const rows = [
    ...(sum != null ? [{ label: 'Total (sum)', value: typeof sum === 'number' ? sum.toLocaleString('pt-BR') : String(sum) }] : []),
    { label: 'Count (n)', value: formatStatNumber(count) },
    { label: 'Mean', value: formatStatNumber(mean) },
    { label: 'Median', value: formatStatNumber(median) },
    { label: 'Std', value: formatStatNumber(std) },
    { label: 'Min', value: formatStatNumber(min) },
    { label: 'Max', value: formatStatNumber(max) },
  ];

  return (
    <div className="tool-card glass-card stats-card">
      <p className="tool-card-title">{field}</p>
      <table className="stats-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td className="stats-label">{r.label}</td>
              <td className="stats-value">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {missing_count != null && missing_count > 0 && (
        <p className="tool-card-summary">Missing: {formatStatNumber(missing_count)}</p>
      )}
      {interpretation && <p className="stats-interpretation">{interpretation}</p>}
    </div>
  );
}
