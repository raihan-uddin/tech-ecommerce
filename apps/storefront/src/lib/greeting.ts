export type GreetingPeriod = "morning" | "afternoon" | "evening";

/** Morning before 12:00, afternoon before 17:00, else evening. Shoppers are in Dhaka. */
export function greetingPeriod(date = new Date()): GreetingPeriod {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Dhaka",
      hour: "numeric",
      hourCycle: "h23",
    }).format(date),
  );
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}
