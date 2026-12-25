import { Label, Select } from "@medusajs/ui";
import { useLang } from "../lib/i18n";
import { courierLabel, type Courier } from "../lib/orders";

/** A choice between the couriers that are switched on. */
export function CourierSelect({
  couriers,
  value,
  disabled,
  onChange,
}: {
  couriers: Courier[];
  value: string;
  disabled?: boolean;
  onChange: (code: string) => void;
}) {
  const { t } = useLang();
  const label = t({ en: "Courier", bn: "কুরিয়ার" });
  return (
    <div className="flex flex-col gap-y-1">
      <Label>{label}</Label>
      <Select size="small" value={value} disabled={disabled} onValueChange={onChange}>
        <Select.Trigger aria-label={label}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          {couriers.map((c) => (
            <Select.Item key={c.code} value={c.code}>
              {t(courierLabel(c))}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </div>
  );
}
