'use client';

import { AccountView } from '../app/account-view';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { useVendorNotificationsStore } from '../../lib/vendor/vendor-notifications-store';

/** The account page in vendor mode: the name, the photo and every link stay on the vendor side. */
export function VendorAccountView() {
  const { draft, saveNow } = useVendorStore();
  const { unreadCount } = useVendorNotificationsStore();
  return (
    <AccountView
      audience="vendor"
      profileName={draft.displayName.trim() || draft.businessName.trim() || null}
      onSaveProfileName={async (name) => ((await saveNow({ displayName: name })) ? {} : { error: 'Could not save your name. Try again.' })}
      unreadCount={unreadCount}
    />
  );
}
