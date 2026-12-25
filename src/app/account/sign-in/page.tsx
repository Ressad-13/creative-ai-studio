import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout, textLinkClasses } from "@/modules/accounts/components/auth-layout";
import { SignInForm } from "@/modules/accounts/components/sign-in-form";
import { accountRoutes } from "@/modules/accounts/routes";

export const metadata: Metadata = { title: "Se connecter" };

export default function SignInPage() {
  return (
    <AuthLayout
      title="Se connecter"
      description="Content de te revoir. Connecte-toi pour retrouver tes projets et tes médias."
      footer={
        <>
          Nouveau ici ?{" "}
          <Link href={accountRoutes.signUp} className={textLinkClasses}>
            Créer un compte
          </Link>
        </>
      }
    >
      <SignInForm />
    </AuthLayout>
  );
}
