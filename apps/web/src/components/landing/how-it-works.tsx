'use client';

import { Card, Section } from '@askalert/ui';
import { useAgentModes } from '../../lib/app/use-agent-modes';

const negotiationStep = {
  title: 'We ask around and negotiate, as much as you want',
  body: 'AskAlert reaches verified vendors, compares offers, and can push for a better deal.',
} as const;

const steps = [
  {
    step: '1',
    title: 'Tell us what you need',
    body: 'Send a short request on WhatsApp or in the browser. Keep it simple.',
  },
  {
    step: '2',
    title: 'We ask around',
    body: 'AskAlert reaches verified vendors and compares their offers.',
  },
  {
    step: '3',
    title: 'You pick and pay safely',
    body: 'Choose the option you like. Pay once, then choose how much goes to the vendor now and how much is released after you confirm completion.',
  },
] as const;

export function HowItWorks() {
  const autopilotOn = useAgentModes()?.autopilot === true;
  const shown = steps.map((item) => (autopilotOn && item.step === '2' ? { ...item, ...negotiationStep } : item));
  return (
    <Section
      id="how-it-works"
      eyebrow="Simple flow"
      title="How it works"
      description="Three clear steps. No long forms."
      className="scroll-mt-24"
    >
      <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {shown.map((item) => (
          <li key={item.step}>
            <Card className="h-full">
              <p className="mb-3 inline-flex size-10 items-center justify-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-900">
                {item.step}
              </p>
              <h3 className="text-lg font-bold text-foreground">{item.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{item.body}</p>
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  );
}
