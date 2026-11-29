export interface FollowupQueue {
  items: {
    kind: "client" | "inquiry";
    id: number;
    reference: string;
    pendingCount: number;
    effectiveAssigneeID: number | null;
  }[];
  total: number;
  page: number;
  limit: number;
  asOf: string;
}
