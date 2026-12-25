import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout, textLinkClasses } from "@/modules/accounts/components/auth-layout";
import { SignUpForm } from "@/modules/accounts/components/sign-up-form";
import { accountRoutes } from "@/modules/accounts/routes";

export const metadata: Metadata = { title: "Créer un compte" };

export default function SignUpPage() {
  return (
    <AuthLayout
      title="Créer un compte"
      description="Un seul compte pour tes projets et tes médias, sur tous tes appareils."
      footer={
        <>
          Already have an account?{" "}
          <Link href={accountRoutes.signIn} className={textLinkClasses}>
            Se connecter
          </Link>
        </>
      }
    >
      <SignUpForm />
    </AuthLayout>
  );
}
