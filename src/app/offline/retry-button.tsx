"use client";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export function RetryButton() {
  return (
    <Button onClick={() => window.location.reload()}>
      <Icon name="retry" size={18} />
      Try again
    </Button>
  );
}
