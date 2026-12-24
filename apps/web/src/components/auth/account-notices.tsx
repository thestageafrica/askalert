import { Button } from '@askalert/ui';

export function ExistingAccountNotice({ onSignIn, onResetPassword }: { onSignIn: () => void; onResetPassword: () => void }) {
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-danger/30 bg-danger/10 px-3 py-3">
      <p className="text-sm text-danger">An account with this email already exists. Sign in, or reset your password.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button className="min-h-11" onClick={onSignIn}>
          Sign in
        </Button>
        <Button variant="secondary" className="min-h-11" onClick={onResetPassword}>
          Reset password
        </Button>
      </div>
    </div>
  );
}

export function ResentNotice() {
  return (
    <p role="status" className="rounded-2xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-navy-900">
      We have sent a new confirmation link. Check your email, including spam.
    </p>
  );
}
