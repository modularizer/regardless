/** Scheduling contract; no provider polling runs until a provider is configured. */
export interface CollectionSchedule {
  readonly providerId: string;
  readonly locationKey: string;
  readonly nextCheckAt: string;
  readonly lastIssuedAt: string | null;
}
