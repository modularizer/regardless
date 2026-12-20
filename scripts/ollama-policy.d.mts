export type OllamaPolicyRoute = "/api/v1/cloud" | "/api/status";
export function readOllamaCloudDisabled(read: (route: OllamaPolicyRoute) => Promise<unknown>): Promise<boolean>;
