import type { Meta, StoryObj } from "@storybook/react-vite";
import { Breadcrumb, Pagination } from "../nav.tsx";
import { Tabs } from "../Tabs.tsx";

const meta: Meta = { title: "Navigation" };
export default meta;
type Story = StoryObj;

export const BreadcrumbStory: Story = {
  name: "Breadcrumb",
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <Breadcrumb
        label={bn ? "ব্রেডক্রাম্ব" : "Breadcrumb"}
        items={[
          { label: bn ? "হোম" : "Home", href: "#" },
          { label: bn ? "আইপি ক্যামেরা" : "IP Camera", href: "#" },
          { label: "Uniview IPC3612LB-AF28K-DL" },
        ]}
      />
    );
  },
};

/** Narrow the window below 768 px: one line of the parent pages, cut with an ellipsis. */
export const BreadcrumbCompactStory: Story = {
  name: "Breadcrumb (compact on phones)",
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <Breadcrumb
        compact="md"
        label={bn ? "ব্রেডক্রাম্ব" : "Breadcrumb"}
        items={[
          { label: bn ? "হোম" : "Home", href: "#" },
          { label: bn ? "সিসিটিভি ক্যামেরা" : "CCTV Camera", href: "#" },
          { label: bn ? "আইপি ক্যামেরা" : "IP Camera", href: "#" },
          { label: "Dahua" },
        ]}
      />
    );
  },
};

export const PaginationStory: Story = {
  name: "Pagination",
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    const labels = bn
      ? {
          label: "পৃষ্ঠা নির্বাচন",
          previousLabel: "আগের পৃষ্ঠা",
          nextLabel: "পরের পৃষ্ঠা",
          pageLabel: "পৃষ্ঠা",
        }
      : {
          label: "Pagination",
          previousLabel: "Previous page",
          nextLabel: "Next page",
          pageLabel: "Page",
        };
    return (
      <div className="grid gap-4">
        <Pagination page={1} totalPages={5} basePath="/c/ip-camera" {...labels} />
        <Pagination
          page={6}
          totalPages={12}
          basePath="/c/ip-camera"
          query="brand=dahua"
          {...labels}
        />
      </div>
    );
  },
};

export const TabsStory: Story = {
  name: "Tabs",
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    const items = [
      {
        id: "specs",
        label: bn ? "স্পেসিফিকেশন" : "Specifications",
        panel: <p className="text-body text-fg-secondary">Spec table…</p>,
      },
      {
        id: "desc",
        label: bn ? "বিবরণ" : "Description",
        panel: <p className="text-body text-fg-secondary">Description…</p>,
      },
      {
        id: "warranty",
        label: bn ? "ওয়ারেন্টি" : "Warranty",
        panel: <p className="text-body text-fg-secondary">2 years</p>,
      },
    ];
    return (
      <div className="grid gap-8">
        <Tabs label={bn ? "পণ্যের তথ্য" : "Product details"} items={items} />
        <Tabs label={bn ? "পণ্যের তথ্য" : "Product details"} items={items} variant="pill" />
        <Tabs label={bn ? "পণ্যের তথ্য" : "Product details"} items={items} variant="card" />
      </div>
    );
  },
};
