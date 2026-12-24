type Api = {
  get: (
    path: string,
    options: object,
  ) => Promise<{ data: { order: { items: { id: string; quantity: number }[] } } }>;
  post: (path: string, body: object, options: object) => Promise<{ status: number }>;
};

/** An open order edit with one real action, which nothing may end by itself (issue 2087). */
export async function openEdit(api: Api, headers: object, orderId: string) {
  await api.post("/admin/order-edits", { order_id: orderId }, { headers });
  const { order } = (
    await api.get(`/admin/orders/${orderId}?fields=items.id,items.quantity`, { headers })
  ).data;
  const [item] = order.items;
  await api.post(
    `/admin/order-edits/${orderId}/items/item/${item!.id}`,
    { quantity: item!.quantity + 1 },
    { headers },
  );
}
