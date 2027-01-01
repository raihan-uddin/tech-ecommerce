import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Button, Container, toast } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { PageHeader } from "../components/notices";
import { downloadCsv } from "../lib/download";
import { useLang } from "../lib/i18n";
import { useMarginRefusal } from "../lib/margin-refusal";
import { usePermissions } from "../lib/permissions";
import { apiGet, errorText } from "../lib/sdk";

/**
 * Below the product list: the CSV file for new products, with this shop's currency and sales
 * channel (issue 1994). Medusa's own template on the import page has neither.
 */
const ProductImportTemplateWidget = () => {
  const { t } = useLang();
  // A refused import says why in the drawer on this page (issue 2435).
  useMarginRefusal();
  const { can } = usePermissions();
  const template = useMutation({
    mutationFn: () => apiGet<{ csv: string }>("/admin/products/import-template"),
    onSuccess: ({ csv }) => downloadCsv("new-products.csv", csv),
    onError: (e) => toast.error(t(errorText(e))),
  });
  if (!can("catalogue.edit")) return null;
  return (
    <Container className="p-0">
      <PageHeader
        level="h2"
        title={{ en: "Add products with a CSV file", bn: "CSV ফাইল দিয়ে পণ্য যোগ করা" }}
        help={{
          en: 'For new products only. Copy the value under "Product Sales Channel 1" from the example row into each of your rows. Then delete the example row. Type prices as a number only, such as 4500: no comma and no ৳.',
          bn: 'শুধু নতুন পণ্যের জন্য। উদাহরণের সারি থেকে "Product Sales Channel 1" কলামের লেখাটি আপনার প্রতিটি সারিতে কপি করুন। তারপর উদাহরণের সারিটি মুছে দিন। দাম লিখুন শুধু সংখ্যায়, যেমন 4500: কমা বা ৳ দেবেন না।',
        }}
        actions={
          <Button
            size="small"
            variant="secondary"
            isLoading={template.isPending}
            onClick={() => template.mutate()}
          >
            {t({ en: "Download our template", bn: "আমাদের টেমপ্লেট ডাউনলোড করুন" })}
          </Button>
        }
      />
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.list.after" });

export default ProductImportTemplateWidget;
