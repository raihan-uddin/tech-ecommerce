/**
 * Texts of Medusa's own screens that we change. The Inventory column of a product's variants says
 * "–" instead of a number when the answer holds no stock location: none has it, or the role may
 * not view stock. i18next takes `_zero` for a count of 0.
 */
export default {
  en: { translation: { products: { variant: { tableItem_zero: "–" } } } },
};
