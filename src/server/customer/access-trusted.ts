/** Server-only provenance. Never accept this marker from request JSON or headers. */
export const customerAccessWriteToken: unique symbol = Symbol("customer-access-write");
