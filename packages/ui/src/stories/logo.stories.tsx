import type { Meta, StoryObj } from "@storybook/react-vite";
import { Logo, logoSetFrom, type LogoManifest, type LogoOption } from "../Logo.tsx";

const meta: Meta = { title: "Logo" };
export default meta;
type Story = StoryObj;

// Every client's logos.json and SVG files (no client names in this package).
const manifests = import.meta.glob<LogoManifest>("../../../../clients/*/brand/logos.json", {
  eager: true,
  import: "default",
});
const files = import.meta.glob<string>("../../../../clients/*/brand/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

function urlsFor(manifestPath: string, m: LogoManifest, option: LogoOption) {
  const dir = manifestPath.replace(/logos\.json$/, "");
  const set = logoSetFrom(m, "", option);
  return {
    light: { ...set.light, src: files[dir + set.light.src] ?? "" },
    dark: { ...set.dark!, src: files[dir + set.dark!.src] ?? "" },
  };
}

/** Options A-D of every client on light and dark surfaces (Figma 17:5188). */
export const ClientLogos: Story = {
  render: () => (
    <div className="grid gap-8">
      {Object.entries(manifests).map(([path, m]) => (
        <div key={path} className="grid gap-3">
          {(Object.keys(m.options) as LogoOption[]).map((opt) => {
            const set = urlsFor(path, m, opt);
            return (
              <div key={opt} className="flex flex-wrap items-center gap-4">
                <span className="w-40 text-caption text-fg-muted">
                  {opt} · {m.options[opt]?.label}
                </span>
                <div className="rounded-md bg-surface-card p-3">
                  <Logo logo={set} name="Store name" height={40} />
                </div>
                <div className="rounded-md bg-brand-primary-dark p-3">
                  <Logo logo={set} name="Store name" surface="dark" height={40} />
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  ),
};
