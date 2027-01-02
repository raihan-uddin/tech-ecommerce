import { CATEGORIES } from "../../lib/messages.ts";

const T = CATEGORIES.address;

/** What a new address means, said before it is saved: the redirects are the API's own (#852). */
export function AddressChange({ from, to, below }: { from: string; to: string; below: number }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-surface-page p-4 text-body text-fg-primary">
      <p className="font-semibold">{T.title}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-fg-secondary">{T.from}</dt>
        <dd className="break-all">{from}</dd>
        <dt className="text-fg-secondary">{T.to}</dt>
        <dd className="font-semibold break-all">{to}</dd>
      </dl>
      <p>{T.redirect}</p>
      <p>
        {below ? `${T.below(below)} ` : ""}
        {T.filterPages}
      </p>
    </div>
  );
}
