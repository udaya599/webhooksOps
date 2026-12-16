
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import api from "../services/api";
import Endpoints from "../features/webhooks/Endpoints";
import "./Dashboard.css";
import Sidebar from "../components/layout/Sidebar";
import "./Dashboard.css";
import Events from "../features/events/Events";
import Deliveries from "../features/deliveries/Deliveries";
function Dashboard() {
  const { user, logout } = useAuth();

  const [endpoints, setEndpoints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function fetchEndpoints() {
      try {
        const response = await api.get("/endpoints");
        setEndpoints(response.data.endpoints);
      } catch (err) {
        setError("Unable to load webhook endpoints.");
      } finally {
        setLoading(false);
      }
    }

    fetchEndpoints();
  }, []);

  const activeCount = endpoints.filter(
    (endpoint) => endpoint.enabled
  ).length;

  const disabledCount = endpoints.length - activeCount;

  return (
  <>
    <Sidebar />
    <main className="dashboard">
      <header className="dashboard-header">
        <div>
          <h1>WebhookOps</h1>
          <p>Intelligent Webhook Delivery and Recovery Platform</p>
        </div>

        <button onClick={logout}>Logout</button>
      </header>

      <section className="dashboard-welcome" id="overview">
        <h2>Dashboard</h2>
        <p>Welcome, {user?.email}</p>
      </section>

      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p>Loading dashboard...</p>
      ) : (
        <section className="stats-grid">
          <article className="stat-card">
            <h3>Total Endpoints</h3>
            <p>{endpoints.length}</p>
          </article>

          <article className="stat-card">
            <h3>Active Endpoints</h3>
            <p>{activeCount}</p>
          </article>

          <article className="stat-card">
            <h3>Disabled Endpoints</h3>
            <p>{disabledCount}</p>
          </article>
        </section>
      )}
      <div id ="endpoints">
      <Endpoints/>
      </div>
      <div id="events">
  <Events />
</div>
      <div id="deliveries">
        <Deliveries />
      </div>
    </main>
  </>
  );
}

export default Dashboard;
