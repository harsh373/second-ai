import { SignIn } from '@clerk/react';

export default function SignInScreen() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="text-center">
        <div className="flex items-center justify-center gap-2">
          <span className="size-3 rounded-full bg-loki" />
          <h1 className="text-2xl font-bold tracking-[0.3em]">SECOND</h1>
        </div>
        <p className="mt-2 text-sm text-muted">Your AI chief of staff.</p>
      </div>
      <SignIn routing="hash" />
    </main>
  );
}