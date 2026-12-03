export function expressionFor(execution) {
  const status = execution?.status || '';
  if (status === 'Provider unavailable' || status === 'Review needed') return 'puzzled';
  if (status === 'Awaiting confirmation') return 'attentive';
  if (status === 'Replanning') return 'rethinking';
  if (['Awaiting your answer', 'Resolving destination'].includes(status)) return 'curious';
  if (status === 'Awaiting page access' || status === 'Tab actions required') return 'access';
  if (['Verifying text change', 'Verifying selection'].includes(status)) return 'inspecting';
  if (['Opening tab', 'Switching tab', 'Loading destination page'].includes(status)) return 'navigating';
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
