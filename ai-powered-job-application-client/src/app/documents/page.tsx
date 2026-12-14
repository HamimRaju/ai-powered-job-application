import Documents from "../../components/documents";

// This screen owns its sticky header (stateful upload actions), so the
// page renders the component directly instead of wrapping it in <main>.
export default function DocumentsPage() {
  return <Documents />;
}
