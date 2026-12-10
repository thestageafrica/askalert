'use client';

import { AccountView } from '../app/account-view';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorNotificationsStore } from '../../lib/vendor/vendor-notifications-store';

/** Vendor-mode account/settings — name + deep links stay on vendor paths. */
export function VendorAccountView() {
  const { draft, updateDraft, requestSave } = useVendorStore();
  const { unreadCount } = useVendorNotificationsStore();
  const vendorName =
    draft.displayName.trim() ||
    draft.businessName.trim() ||
    '';

  return (
    <AccountView
      audience="vendor"
      profileName={vendorName || null}
      onSaveProfileName={async (name) => {
        updateDraft({ displayName: name });
        requestSave();
        return {};
      }}
      notificationsHref="/vendor/notifications/"
      planHref="/vendor/plan/"
      unreadCount={unreadCount}
    />
  );
}
