'use client';

/** The parts every public page shares besides the header and footer: the floating WhatsApp button and the install pull-up. */
import { useWebsite } from '../../lib/website';
import { FloatingWhatsApp } from './floating-whatsapp';
import { InstallSheet } from './install-sheet';

export function SiteChrome() {
  const site = useWebsite();
  return (
    <>
      <FloatingWhatsApp site={site} />
      <InstallSheet enabled={site?.install_prompt === true} />
    </>
  );
}
