// Reviews & Q&A (issue 427) on the fake API: the routes of apps/backend/src/api/admin/{reviews,
// questions,review-blocks} with their rights, their 409 for a changed row, and their lists. Made-up
// people only.

const id = (prefix, n) => `${prefix}_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const PRODUCT = {
  product_id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P",
  product_title: "Dome camera 4MP",
};
const OTHER = { product_id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2Q", product_title: "Bullet camera 5MP" };
const SHOP = { en: "Test Shop", bn: "Test Shop" };

let clock = 0;
/** Later than every stamp before it, as `updated_at` is. */
const stamp = () => new Date(Date.UTC(2027, 0, 1, 6) + ++clock * 1000).toISOString();
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

const review = (n, over) => ({
  id: id("prev", n),
  ...PRODUCT,
  customer: `cus_${n}`,
  rating: 5,
  title: null,
  text: "Clear picture.",
  status: "pending",
  reply: null,
  created_at: ago(n * 5),
  updated_at: stamp(),
  ...over,
});
const question = (n, over) => ({
  id: id("pques", n),
  ...PRODUCT,
  customer: `cus_q${n}`,
  question: "Can it record sound?",
  status: "pending",
  answer: null,
  answered_by: null,
  show_in_faq: false,
  created_at: ago(n * 2),
  updated_at: stamp(),
  ...over,
});

let state;
export function resetReviews() {
  clock = 0;
  state = {
    staffName: "Nadia Karim",
    writes: [],
    reviews: [
      review(1, {
        author_name: "Tanvir A.",
        title: "Sharp at night",
        text: "Clear at night, and easy to set up.\nDelivered next morning.",
      }),
      review(2, { author_name: "Nusrat J.", rating: 4, ...OTHER, text: "Good colours." }),
      review(3, { author_name: null, rating: 1, text: "Fake seller!! visit cheap-phones.example" }),
      review(4, {
        author_name: "Imran H.",
        status: "approved",
        reply: "Thank you, Imran.",
        text: "Works as described.",
      }),
      review(5, { author_name: "Sadia R.", status: "rejected", rating: 2, text: "Not for me." }),
    ],
    questions: [
      question(1, { author_name: "Imran H." }),
      question(2, {
        author_name: "Sadia R.",
        question: "Does it work outdoors?",
        status: "published",
        answer: "Yes, it is rated IP67.",
        answered_by: "Rafi Hasan",
      }),
      question(3, {
        author_name: "Tanvir A.",
        question: "Is the adapter in the box?",
        status: "hidden",
        answer: "Yes, a 12 V adapter.",
      }),
    ],
    blocks: [
      {
        id: id("rblk", 1),
        customer: "cus_x",
        customer_id: "cus_01JG3Z8Q4W5E6R7T8Y9W0V9001",
        customer_name: "Karim Mia",
        created_at: ago(90),
      },
    ],
  };
}
resetReviews();

const rowOf = (rowId) => [...state.reviews, ...state.questions].find((r) => r.id === rowId);

/**
 * `{change: {id, ...fields}}`: someone else changes a row; `{fill}`: so many more pending reviews;
 * `{block}`: someone else blocks the author of this row; `{staffName}`: the signed-in person's public name. Answers the rows and the writes so far.
 */
export function reviewsFake({ change, fill, staffName, block }) {
  if (block) blockAuthor(rowOf(block));
  if (change) Object.assign(rowOf(change.id), change, { updated_at: stamp() });
  for (let n = 0; n < (fill ?? 0); n++) {
    state.reviews.push(review(100 + n, { author_name: `Buyer ${n + 1}` }));
  }
  if (staffName !== undefined) state.staffName = staffName;
  return state;
}

function blockAuthor(row) {
  state.blocks.unshift({
    id: id("rblk", 100 + state.blocks.length),
    customer: row.customer,
    customer_id: id("cus", 9100 + state.blocks.length),
    customer_name: row.author_name,
    created_at: new Date().toISOString(),
  });
}

const refuse = (status, body) => [status, { type: "not_allowed", message: "no", ...body }];
const publicRow = ({ customer, ...row }) => ({
  ...row,
  author_hidden: false,
  author_blocked: state.blocks.some((b) => b.customer === customer),
});

function list(kind, url) {
  const q = (url.searchParams.get("q") ?? "").toLowerCase();
  const statuses = (url.searchParams.get("status") ?? "").split(",").filter(Boolean);
  const limit = Number(url.searchParams.get("limit") ?? 20);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const rows = state[kind]
    .filter((r) => !statuses.length || statuses.includes(r.status))
    .filter(
      (r) =>
        !q || [r.text, r.question, r.answer, r.product_title].join(" ").toLowerCase().includes(q),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return [
    200,
    {
      [kind]: rows.slice(offset, offset + limit).map(publicRow),
      count: rows.length,
      limit,
      offset,
      ...(kind === "questions" ? { answer_names: { shop: SHOP, staff: state.staffName } } : {}),
    },
  ];
}

const isStale = (row, expected) => expected !== undefined && expected !== row.updated_at;

/** [status, body] for a request of this screen, or null for any other. */
export function reviewsRoute(method, url, body, permissions) {
  const path = url.pathname;
  if (!/^\/admin\/(reviews|questions|review-blocks)(\/|$)/.test(path)) return null;
  const can = (right) => permissions.includes(right);
  if (!can("reviews.moderate")) return refuse(403);
  const write = (entry) => state.writes.push(entry);

  if (path.startsWith("/admin/review-blocks")) {
    if (!can("customers.view")) return refuse(403);
    if (method === "GET") {
      const blocks = state.blocks.map((b) => ({ ...b, customer: undefined }));
      return [200, { blocks, count: blocks.length, limit: 20, offset: 0 }];
    }
    if (method === "POST") {
      const row = rowOf(body.review_id ?? body.question_id);
      if (!row) return refuse(404);
      if (state.blocks.some((b) => b.customer === row.customer)) return refuse(400);
      write({ block: body });
      blockAuthor(row);
      return [201, { block: {} }];
    }
    const blockId = path.split("/")[3];
    write({ unblock: blockId });
    state.blocks = state.blocks.filter((b) => b.id !== blockId);
    return [200, { id: blockId, deleted: true }];
  }

  if (path === "/admin/reviews/bulk/approve") {
    write({ bulk: body.ids });
    const results = body.ids.map((rowId) => {
      const row = rowOf(rowId);
      if (!row) return { id: rowId, ok: false, message: "no" };
      if (isStale(row, body.expected_versions?.[rowId])) {
        return { id: rowId, ok: false, message: "changed", code: "review_changed" };
      }
      Object.assign(row, { status: "approved", updated_at: stamp() });
      return { id: rowId, ok: true };
    });
    return [200, { results, approved: results.filter((r) => r.ok).length }];
  }

  const [, , kind, rowId] = path.split("/");
  if (!rowId) return list(kind, url);
  const row = state[kind].find((r) => r.id === rowId);
  if (method === "DELETE") {
    if (!can("content.publish")) return refuse(403);
    if (!row) return refuse(404);
    if (isStale(row, url.searchParams.get("expected_version") ?? undefined)) {
      return refuse(409, { code: "review_changed" });
    }
    write({ delete: rowId });
    state[kind] = state[kind].filter((r) => r !== row);
    return [200, { id: rowId, deleted: true }];
  }
  if (!row) return refuse(404);
  const { expected_version, answer_as, ...change } = body;
  if (isStale(row, expected_version)) return refuse(409, { code: "review_changed" });
  write({ id: rowId, ...change, ...(answer_as ? { answer_as } : {}) });
  if (answer_as) change.answered_by = answer_as === "staff" ? state.staffName : null;
  Object.assign(row, change, { updated_at: stamp() });
  if (row.status !== "published" && row.show_in_faq) row.show_in_faq = false;
  return [200, { [kind.slice(0, -1)]: publicRow(row) }];
}
