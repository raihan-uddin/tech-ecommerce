import { Button } from "@technova/ui";

export function SignOut() {
  return (
    <form action="/api/session/logout" method="post">
      <Button type="submit" variant="secondary">
        Sign out
      </Button>
    </form>
  );
}
