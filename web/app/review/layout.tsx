import type { ReactNode } from "react";
import { Screen } from "@/components/ui";

/** The reviewer's page keeps a wider column than the phone screens. */
export default function ReviewLayout({ children }: { children: ReactNode }) {
  return (
    <Screen wide>
      <div className="pt-8">{children}</div>
    </Screen>
  );
}
