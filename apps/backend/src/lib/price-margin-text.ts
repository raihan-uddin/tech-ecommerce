// What a price below the minimum margin is refused with (issue 2435). The admin imports this file to
// say it in both languages (admin/lib/sdk.ts), so no server code here.
export const belowMarginMessage = (names: string) =>
  `Not saved. Below cost plus your minimum margin: ${names}. Only the Owner can set such a price, with a reason: in the Price box on the product's page, or in the Margin card on the price list's page.`;
export const NEEDS_COST_VIEW =
  "Not saved. Your role cannot see cost prices, so it cannot set a new or lower price for a product that has one. Ask the Owner or a manager.";
