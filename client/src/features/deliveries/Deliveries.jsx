
import { useEffect, useState } from "react";
import api from "../../services/api";
import "./Deliveries.css";
function Deliveries() {
  const [deliveries, setDeliveries] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [replayingId, setReplayingId] = useState(null);
  const [actionMessage, setActionMessage] = useState("");
  useEffect(() => {
    async function fetchDeliveries() {
      try {
        const response = await api.get("/deliveries");
        setDeliveries(response.data.deliveries || []);
        setCounts(response.data.counts || {});
      } catch (err) {
        setError("Unable to load deliveries.");
      } finally {
        setLoading(false);
      }
    }

    fetchDeliveries();
  }, []);
    async function handleReplay(deliveryId) {
    try {
      setReplayingId(deliveryId);
      setActionMessage("");

      const response = await api.post(
        `/deliveries/${deliveryId}/replay`
      );

      const updated = await api.get("/deliveries");

      setDeliveries(updated.data.deliveries || []);
      setCounts(updated.data.counts || {});

      setActionMessage(response.data.message);
    } catch (err) {
      setActionMessage(
        err.response?.data?.message || "Unable to replay delivery."
      );
    } finally {
      setReplayingId(null);
    }
  }
  if (loading) return <p>Loading deliveries...</p>;
  if (error) return <p className="form-error">{error}</p>;

  return (
    <section className="deliveries-section">
      <h2>Webhook Deliveries</h2>
       {actionMessage && (
  <p className="action-message">{actionMessage}</p>
)}
      <div className="stats-grid">
        {Object.entries(counts).map(([status, count]) => (
          <article className="stat-card" key={status}>
            <h3>{status.replace("_", " ")}</h3>
            <p>{count}</p>
          </article>
        ))}
      </div>

      {deliveries.length === 0 ? (
        <p>No deliveries found.</p>
      ) : (
        <div className="deliveries-list">
          {deliveries.map((delivery) => (
            <article className="delivery-card" key={delivery._id}>
              <h3>{delivery.event?.eventType || "Unknown event"}</h3>
              <p>Status: {delivery.status}</p>
              <p>Attempts: {delivery.attemptCount}</p>
              <p>Endpoint: {delivery.endpoint?.url}</p>
              <p>HTTP Response: {delivery.responseStatus || "N/A"}</p>
              <p>Error: {delivery.errorCode || "None"}</p>
              {["failed", "dead_letter"].includes(delivery.status) && (
  <button
    onClick={() => handleReplay(delivery._id)}
    disabled={replayingId === delivery._id}
  >
    {replayingId === delivery._id ? "Replaying..." : "Replay"}
  </button>
)}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default Deliveries;
