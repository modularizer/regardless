/** Canonical forecast record: issue, target and retrieval instants are distinct. */
export interface ForecastSnapshot {
  readonly provider: string;
  readonly locationKey: string;
  readonly issuedAt: string;
  readonly targetAt: string;
  readonly retrievedAt: string;
  readonly metric: string;
  readonly value: number | null;
  readonly unit: string;
  readonly sourceHash: string;
}
export function forecastIdentity(snapshot: ForecastSnapshot): string {
  return [snapshot.provider, snapshot.locationKey, snapshot.issuedAt, snapshot.targetAt, snapshot.metric, snapshot.sourceHash].join("|");
}
