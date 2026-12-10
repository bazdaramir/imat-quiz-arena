/** Tiny Prometheus-style metrics registry (counters + simple histograms), no dependencies. */
export class Metrics {
  private counters = new Map<string, number>();
  private sums = new Map<string, { count: number; sum: number; max: number }>();

  inc(name: string, by = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  observe(name: string, value: number): void {
    const s = this.sums.get(name) ?? { count: 0, sum: 0, max: 0 };
    s.count++;
    s.sum += value;
    s.max = Math.max(s.max, value);
    this.sums.set(name, s);
  }

  get(name: string): number {
    return this.counters.get(name) ?? 0;
  }

  render(gauges: Record<string, number> = {}): string {
    const lines: string[] = [];
    for (const [k, v] of this.counters) lines.push(`# TYPE imat_${k} counter`, `imat_${k} ${v}`);
    for (const [k, s] of this.sums) {
      lines.push(
        `# TYPE imat_${k} summary`,
        `imat_${k}_count ${s.count}`,
        `imat_${k}_sum ${s.sum.toFixed(3)}`,
        `imat_${k}_max ${s.max.toFixed(3)}`,
      );
    }
    for (const [k, v] of Object.entries(gauges)) lines.push(`# TYPE imat_${k} gauge`, `imat_${k} ${v}`);
    return `${lines.join("\n")}\n`;
  }
}
