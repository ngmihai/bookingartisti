import { AsyncLocalStorage } from "node:async_hooks";

// Only a dashboard approval creates this context. Nested booking transactions
// enqueue delivery here and release it after the outer transaction commits.
export const approvalDelivery = new AsyncLocalStorage<Set<string>>();
