/** Notification delivery remains opt-in and distinguishable from queueing. */
export interface NotificationDelivery {
  send(subscriptionId: string, message: string): Promise<"delivered" | "failed">;
}
