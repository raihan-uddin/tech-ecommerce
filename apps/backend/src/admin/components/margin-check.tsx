import { Container, Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { MarginCheck } from "../../lib/margin-check";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { apiGet, errorText } from "../lib/sdk";
import { PageHeader } from "./notices";
import { ScrollTable } from "./scroll-table";

const UNCHECKED: Record<NonNullable<MarginCheck["unchecked"]>, Pair> = {
  delivery: {
    en: "Not checked: a discount on delivery.",
    bn: "যাচাই করা হয়নি: এটি ডেলিভারি চার্জের ছাড়।",
  },
  buyget: {
    en: "Not checked: Buy X Get Y. Compare the prices yourself before you switch it on.",
    bn: "যাচাই করা হয়নি: এটি Buy X Get Y অফার। চালু করার আগে দামগুলো নিজে মিলিয়ে দেখুন।",
  },
  rule: {
    en: "Not checked: the conditions of this promotion cannot be read. Compare the prices yourself.",
    bn: "যাচাই করা হয়নি: এই প্রমোশনের শর্তগুলো পড়া যায়নি। দামগুলো নিজে মিলিয়ে দেখুন।",
  },
};

/**
 * The "Margin" card (issue 352): the products sold below cost plus the minimum margin, and always
 * how many could not be checked. Only for roles with `cost.view`: the answer gives costs away.
 * `version`: the check runs again when it changes. `children`: what staff can do, shown when a
 * product is below, or the server just refused the list (`refused`): it also checks products that
 * are not published and the prices a sold-out flash deal gets back.
 */
export function MarginCheckCard({
  path,
  version,
  note,
  refused = false,
  children,
}: {
  path: string;
  version: unknown;
  note?: Pair;
  refused?: boolean;
  children?: ReactNode;
}) {
  const { t, lang } = useLang();
  const q = useQuery({
    queryKey: ["margin-check", path, version],
    queryFn: () => apiGet<{ margin_check: MarginCheck }>(path),
  });
  const check = q.data?.margin_check;
  const missing = check?.products_not_checked ?? 0;
  const already = check?.products_already_below ?? 0;

  return (
    <Container className="divide-y p-0" data-testid="margin-check">
      <PageHeader title={{ en: "Margin", bn: "মার্জিন" }} level="h2" langSwitch={false} />
      <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
        {q.isError ? (
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(q.error))}
          </Text>
        ) : !check ? (
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Checking the prices…", bn: "দাম যাচাই হচ্ছে…" })}
          </Text>
        ) : check.unchecked ? (
          <Text size="small">{t(UNCHECKED[check.unchecked])}</Text>
        ) : !check.products_checked && !missing ? (
          <Text size="small" weight="plus">
            {t({
              en: "Nothing was checked: no published product with a price is covered.",
              bn: "কিছুই যাচাই করা হয়নি: প্রকাশিত এবং দাম দেওয়া আছে, এমন কোনো পণ্য এর আওতায় নেই।",
            })}
          </Text>
        ) : (
          <>
            {check.products_below ? (
              <Text size="small" weight="plus" className="text-ui-fg-error">
                {t({
                  en: `Below cost plus your minimum margin: ${check.products_below} of ${check.products_checked} checked products.`,
                  bn: `কেনা দাম ও ন্যূনতম মার্জিনের নিচে: যাচাই করা ${check.products_checked}টি পণ্যের মধ্যে ${check.products_below}টি।`,
                })}
              </Text>
            ) : check.products_checked ? (
              <Text size="small">
                {t(
                  already
                    ? {
                        en: `This promotion takes none of the ${check.products_checked} checked products below cost plus your minimum margin.`,
                        bn: `যাচাই করা ${check.products_checked}টি পণ্যের কোনোটিই এই প্রমোশনের কারণে কেনা দাম ও ন্যূনতম মার্জিনের নিচে নামে না।`,
                      }
                    : {
                        en: `None of the ${check.products_checked} checked products goes below cost plus your minimum margin.`,
                        bn: `যাচাই করা ${check.products_checked}টি পণ্যের কোনোটিই কেনা দাম ও ন্যূনতম মার্জিনের নিচে নামে না।`,
                      },
                )}
              </Text>
            ) : null}
            {already ? (
              <Text size="small" weight="plus">
                {t({
                  en: `Already below without this promotion, and even cheaper with it: ${already}`,
                  bn: `এই প্রমোশন ছাড়াই আগে থেকে নিচে, প্রমোশনে দাম আরও কমে: ${already}টি পণ্য`,
                })}
              </Text>
            ) : null}
            <Text size="small" weight={missing ? "plus" : "regular"}>
              {missing && !check.products_checked
                ? t({
                    en: `Not checked: no cost price for any of the products (${missing}).`,
                    bn: `যাচাই করা হয়নি: ${missing}টি পণ্যের কোনোটিরই কেনা দাম দেওয়া নেই।`,
                  })
                : t({
                    en: `Not checked, no cost price: ${missing}`,
                    bn: `যাচাই করা হয়নি, কেনা দাম নেই: ${missing}টি পণ্যের`,
                  })}
            </Text>
            {note ? (
              <Text size="small" className="text-ui-fg-subtle">
                {t(note)}
              </Text>
            ) : null}
          </>
        )}
      </div>
      {check?.worst.length ? (
        <div lang={lang} className="max-h-96 overflow-y-auto">
          <ScrollTable label={{ en: "Margin", bn: "মার্জিন" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Quantity", bn: "পরিমাণ" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Sold for", bn: "যে দামে বিক্রি হবে" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Lowest price with margin", bn: "মার্জিনসহ সর্বনিম্ন দাম" })}
                </Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {check.worst.map((l, i) => (
                <Table.Row key={i}>
                  <Table.Cell>
                    <Link to={`/products/${l.product_id}`} className="text-ui-fg-interactive">
                      {l.title}
                    </Link>
                  </Table.Cell>
                  <Table.Cell>{l.quantity}</Table.Cell>
                  <Table.Cell>{formatTaka(l.price)}</Table.Cell>
                  <Table.Cell>{formatTaka(l.lowest_price)}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        </div>
      ) : null}
      {check?.worst_cut ? (
        <Text lang={lang} size="small" className="text-ui-fg-subtle px-6 py-4">
          {t({
            en: `Only the first ${check.worst.length} lines are shown. There are more.`,
            bn: `শুধু প্রথম ${check.worst.length}টি লাইন দেখানো হয়েছে, আরও আছে।`,
          })}
        </Text>
      ) : null}
      {check?.products_below || refused ? children : null}
    </Container>
  );
}
