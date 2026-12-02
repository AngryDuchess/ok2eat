import type { ReactNode } from "react";
import { Back, Screen } from "@/components/ui";

export default function ProfileLayout({ children }: { children: ReactNode }) {
  return (
    <Screen>
      <Back />
      {children}
    </Screen>
  );
}
