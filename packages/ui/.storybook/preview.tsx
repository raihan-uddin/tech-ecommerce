import type { Preview } from "@storybook/react-vite";
import { useEffect } from "react";
import tokens from "@technova/tokens/tokens.json";
import "./storybook.css";

const themeIds = (tokens as { themes: { id: string; label: string }[] }).themes.map((t) => ({
  value: t.id,
  title: t.label,
}));

/** Theme switcher (#44): every theme from the token build, light/dark, EN/বাংলা. */
const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Theme",
      toolbar: { title: "Theme", icon: "paintbrush", items: themeIds, dynamicTitle: true },
    },
    appearance: {
      description: "Appearance",
      toolbar: {
        title: "Appearance",
        icon: "mirror",
        items: ["light", "dark"],
        dynamicTitle: true,
      },
    },
    locale: {
      description: "Language",
      toolbar: {
        title: "Language",
        icon: "globe",
        items: [
          { value: "en", title: "EN" },
          { value: "bn", title: "বাংলা" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: themeIds[0]?.value, appearance: "light", locale: "en" },
  parameters: {
    layout: "padded",
    viewport: {
      options: {
        mobile: { name: "Mobile 390", styles: { width: "390px", height: "844px" } },
        tablet: { name: "Tablet 834", styles: { width: "834px", height: "1112px" } },
        desktop: { name: "Desktop 1440", styles: { width: "1440px", height: "900px" } },
      },
    },
    a11y: { test: "error" },
  },
  decorators: [
    (Story, ctx) => {
      const { theme, appearance, locale } = ctx.globals as Record<string, string>;
      useEffect(() => {
        const html = document.documentElement;
        html.dataset.theme = theme;
        html.dataset.appearance = appearance;
        html.lang = locale ?? "en";
      }, [theme, appearance, locale]);
      return <Story />;
    },
  ],
};
export default preview;
