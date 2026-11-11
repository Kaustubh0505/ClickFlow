export function expressionFor(execution) {
  const status = execution?.status || '';
  if (execution?.needsReview || /Awaiting|Resolving/.test(status)) return 'waiting';
  if (/Model reports complete|Destination opened/.test(status)) return 'happy';
  if (/Stopped/.test(status) && /user|cancelled/i.test(execution.detail || '')) return 'idle';
  if (/Blocked|Stopped|failed|Reconnecting/i.test(status)) return 'concerned';
  if (/Reading|Capturing|Refreshing DOM|Waiting for page controls/.test(status)) return 'reading';
  if (/Running|Verifying|Opening tab|Switching tab/.test(status)) return 'working';
  if (execution?.running) return 'thinking';
  return 'idle';
}
export function constrain(value, maximum) { return Math.max(-Math.max(0, maximum), Math.min(0, value)); }
