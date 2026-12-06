import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout, textLinkClasses } from "@/modules/accounts/components/auth-layout";
import { SignUpForm } from "@/modules/accounts/components/sign-up-form";
import { accountRoutes } from "@/modules/accounts/routes";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <AuthLayout
      title="Create an account"
      description="One account for your projects and media on every device."
      footer={
        <>
          Already have an account?{" "}
          <Link href={accountRoutes.signIn} className={textLinkClasses}>
            Sign in
          </Link>
        </>
      }
    >
      <SignUpForm />
    </AuthLayout>
  );
}
