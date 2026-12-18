import { SignIn } from '@clerk/react';

export default function SignInScreen() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 px-4 py-10">
      <div className="flex flex-col items-center text-center">
        <div className="relative">
          <div aria-hidden className="absolute -inset-4 rounded-full bg-loki opacity-25 blur-2xl" />
          <img src="/icon-192.png" alt="" className="relative size-16 rounded-2xl" />
        </div>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Second</h1>
        <p className="mt-1 text-muted">Your private Chief of Staff.</p>
      </div>
      <SignIn routing="hash" />
    </main>
  );
}