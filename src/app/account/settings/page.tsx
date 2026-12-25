import type { Metadata } from "next";
import { AccountView } from "@/modules/accounts/components/account-view";

export const metadata: Metadata = { title: "Ton compte" };

export default function AccountPage() {
  return <AccountView />;
}
