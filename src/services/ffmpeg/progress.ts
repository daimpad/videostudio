/** Liest aus einer Zeile von `ffmpeg -progress` die bereits verarbeitete Zeit in Sekunden. */
export function parseProgressSeconds(line: string): number | null {
  const match = /^out_time_us=(\d+)$/.exec(line.trim());
  return match ? Number(match[1]) / 1_000_000 : null;
}

export function progressPercent(doneSec: number, totalSec: number): number {
  if (!(totalSec > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((doneSec / totalSec) * 100)));
}
