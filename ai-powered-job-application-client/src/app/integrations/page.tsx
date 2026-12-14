import Integrations from "../../components/integrations";

// This screen owns its sticky header (live connected count), so the page
// renders the component directly instead of wrapping it in <main>.
export default function IntegrationsPage() {
  return <Integrations />;
}
