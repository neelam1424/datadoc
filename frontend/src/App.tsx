import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AnalyticsPage } from "./pages/Analytics";
import { DemoLabPage } from "./pages/DemoLab";
import { InvestigationsPage } from "./pages/Investigations";
import { OverviewPage } from "./pages/Overview";

/** Old page URLs now live inside the four main pages; keep their query strings working. */
function Redirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${to.includes("#") ? "" : search}`} replace />;
}

export function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/quality" element={<Redirect to="/" />} />
        <Route path="/investigations" element={<InvestigationsPage />} />
        <Route path="/demo-lab" element={<DemoLabPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/lineage" element={<Navigate to="/?tab=lineage" replace />} />
        <Route path="/anomalies" element={<Navigate to="/" replace />} />
        <Route path="/doctor" element={<Redirect to="/investigations" />} />
        <Route path="/reports" element={<Redirect to="/investigations" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
