import { Input, Label, Select, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { useLang } from "../lib/i18n";
import { apiGet, errorText } from "../lib/sdk";
import { pick, type AreaStep, type Picked } from "../lib/shipments";

function Step({
  courier,
  step,
  steps,
  picked,
  onPick,
}: {
  courier: string;
  step: AreaStep;
  steps: AreaStep[];
  picked: Picked;
  onPick: (picked: Picked) => void;
}) {
  const { t } = useLang();
  const id = useId();
  const query = step.query(picked);
  const q = useQuery({
    queryKey: ["courier-areas", courier, query],
    queryFn: () =>
      apiGet<{ areas: { id: string; name: string }[] }>(
        `/admin/couriers/${courier}/areas`,
        query ?? {},
      ),
    enabled: !!query,
    // A courier's own list hardly changes, and 50 parcels ask for the same one.
    staleTime: 10 * 60_000,
    retry: false,
  });
  const options = [...new Map((q.data?.areas ?? []).map((a) => [a[step.value], a.name]))];
  const label = t(step.label);
  return (
    <div className="flex min-w-0 flex-col gap-y-1">
      {step.postCode && (
        <>
          <Label htmlFor={id}>
            {label}: {t({ en: "post code", bn: "পোস্ট কোড" })}
          </Label>
          <Input
            id={id}
            size="small"
            inputMode="numeric"
            maxLength={4}
            value={picked[`${step.key}_post`] ?? ""}
            onChange={(e) =>
              onPick({ ...picked, [`${step.key}_post`]: e.target.value.trim(), [step.key]: "" })
            }
          />
        </>
      )}
      <Label>{label}</Label>
      <Select
        size="small"
        value={picked[step.key] ?? ""}
        disabled={!options.length}
        onValueChange={(value) => onPick(pick(steps, picked, step.key, value))}
      >
        <Select.Trigger aria-label={label}>
          <Select.Value
            placeholder={
              q.isFetching
                ? t({ en: "Loading…", bn: "লোড হচ্ছে…" })
                : t({ en: "Choose", bn: "বেছে নিন" })
            }
          />
        </Select.Trigger>
        <Select.Content>
          {options.map(([value, name]) => (
            <Select.Item key={value} value={value}>
              {name}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      {q.isError && (
        <Text size="small" className="text-ui-fg-error">
          {t(errorText(q.error))}
        </Text>
      )}
      {q.isSuccess && !options.length && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "The courier has no area here.",
            bn: "এখানে কুরিয়ারের কোনো এলাকা নেই।",
          })}
        </Text>
      )}
    </div>
  );
}

/** Choices from a courier's own lists of places, one after the other (GET …/couriers/:code/areas). */
export function CourierAreas({
  courier,
  steps,
  picked,
  onPick,
}: {
  courier: string;
  steps: AreaStep[];
  picked: Picked;
  onPick: (picked: Picked) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {steps.map((step) => (
        <Step
          key={step.key}
          courier={courier}
          step={step}
          steps={steps}
          picked={picked}
          onPick={onPick}
        />
      ))}
    </div>
  );
}
