export const formatPercent = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? `${Number(number.toFixed(1))}%` : '—';
};
