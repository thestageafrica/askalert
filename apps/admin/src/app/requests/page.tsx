import { VendorFilter } from '../../components/vendor-review/vendor-records';
import { RequestsView } from '../../components/requests/requests-view';

export default function RequestsPage() {
  return <VendorFilter kind="requests"><RequestsView /></VendorFilter>;
}
