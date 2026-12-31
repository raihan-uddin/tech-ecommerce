/** Medusa's own texts that do not fit this shop; the rest stays as it is. */
export default {
  en: {
    translation: {
      products: {
        // The Inventory column of a product's variants says "–" instead of a number when the answer
        // holds no stock location: none has it, or the role may not view stock. i18next takes
        // `_zero` for a count of 0.
        variant: { tableItem_zero: "–" },
        import: {
          upload: {
            description:
              "Choose the CSV file and wait until you see how many products will be created and updated. The import starts as soon as you press Import.",
          },
          // Medusa's template cannot be replaced from here (issue 1994).
          template: {
            title: "Adding new products?",
            description:
              'Do not use the file below: it has price columns for euro and dollar only, and no sales channel. Close this window and press "Download our template" below the product list.',
          },
        },
      },
    },
  },
};
