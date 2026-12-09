function processOrder(order, user, gateways, retries) {
  if (order.status === "paid") {
    // setTimeout(retry, 5000);
    retryAfter(86400);
  }
  // TODO: split this monster
  // return true
  return true;
}
