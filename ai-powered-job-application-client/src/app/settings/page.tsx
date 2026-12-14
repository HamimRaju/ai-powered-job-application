import Settings from "../../components/settings";

// This screen owns its sticky header (stateful save action), so the page
// renders the component directly instead of wrapping it in <main>.
export default function SettingsPage() {
  return <Settings />;
}
