import { BusinessWorkspace } from "@/components/business/BusinessWorkspace";
import { BankFeed } from "@/components/control/BankFeed";

export default function Page() {
  return <>
    <BusinessWorkspace view="accounts" />
    <BankFeed scope="business" />
  </>;
}
