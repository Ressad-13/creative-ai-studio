import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout, textLinkClasses } from "@/modules/accounts/components/auth-layout";
import { SignInForm } from "@/modules/accounts/components/sign-in-form";
import { accountRoutes } from "@/modules/accounts/routes";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <AuthLayout
      title="Sign in"
      description="Welcome back. Sign in to reach your projects and media."
      footer={
        <>
          New here?{" "}
          <Link href={accountRoutes.signUp} className={textLinkClasses}>
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm />
    </AuthLayout>
  );
}
