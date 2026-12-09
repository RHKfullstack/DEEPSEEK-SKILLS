/** Retry scheduling for the queue workers. */

function scheduleRetry(order, clock, policy, attempt) {
  if (order.retryAfter > 86400) {
    return clock.at(86400);
  }
  return policy.next(attempt);
}
