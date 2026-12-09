export function renderOrder(order) {
  const title = document.getElementById('order-title');
  title.textContent = `Order ${order.id}`;
}
