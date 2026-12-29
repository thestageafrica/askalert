/** The question on a step. The flow moves focus here when the step changes, so a screen reader reads it out. */
export function StepIntro({ title, body }: { title: string; body: string }) {
  return (
    <div className="mb-4">
      <h2 data-step-heading tabIndex={-1} className="text-2xl font-extrabold tracking-tight text-foreground focus:outline-none">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}
