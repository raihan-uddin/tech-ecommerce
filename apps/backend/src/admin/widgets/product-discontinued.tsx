import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Label, Switch, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Help } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * "Discontinued by the maker" on the product page (#314). A flag, not a status
 * (`metadata.manufacturer_discontinued`, lead decision 3 Dec): the product stays on sale while
 * there is stock; the website shows a note and hides "Notify me" once it has sold out. Saved
 * through the core product route (`catalogue.edit`), which audits it and refreshes the website.
 */
const ProductDiscontinuedWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (on: boolean) =>
      apiPost(`/admin/products/${product.id}`, { metadata: { manufacturer_discontinued: on } }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="flex items-center justify-between gap-x-4 px-6 py-4">
      <div>
        <Label htmlFor="manufacturer_discontinued">
          {t({ en: "Discontinued by the maker", bn: "নির্মাতা এই মডেলের উৎপাদন বন্ধ করেছে" })}
        </Label>
        <Help
          en="Stays on sale while you have stock. The website says it is a discontinued model, and “Notify me” is hidden once it sells out."
          bn="স্টক থাকা পর্যন্ত বিক্রি চলবে। ওয়েবসাইটে লেখা থাকবে মডেলটির উৎপাদন বন্ধ, আর স্টক শেষ হলে “স্টকে এলে জানান” দেখাবে না।"
        />
      </div>
      <Switch
        id="manufacturer_discontinued"
        checked={product.metadata?.manufacturer_discontinued === true}
        disabled={!can("catalogue.edit") || save.isPending}
        onCheckedChange={(on) => save.mutate(on)}
      />
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.after" });

export default ProductDiscontinuedWidget;
