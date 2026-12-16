
import { useEffect, useState } from "react";
import api from "../../services/api";
import "./Events.css";
function Events() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function fetchEvents() {
      try {
        const response = await api.get("/events");
        setEvents(response.data.events);
      } catch (err) {
        setError(
          err.response?.data?.message ||
            "Unable to load events."
        );
      } finally {
        setLoading(false);
      }
    }

    fetchEvents();
  }, []);

  return (
    <section className="events-section">
      <h2>Webhook Events</h2>
      <p>Monitor events received by your webhook platform.</p>

      {loading ? (
        <p>Loading events...</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : events.length === 0 ? (
        <p>No events received yet.</p>
      ) : (
        <div className="events-list">
          {events.map((event) => (
            <article key={event._id} className="event-card">
              <h3>{event.eventType}</h3>

              <p>
                <strong>Idempotency Key:</strong>{" "}
                {event.idempotencyKey}
              </p>

              <p>
                <strong>Received:</strong>{" "}
                {new Date(event.createdAt).toLocaleString()}
              </p>

              <details>
                <summary>View Payload</summary>
                <pre>
                  {JSON.stringify(event.payload, null, 2)}
                </pre>
              </details>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default Events;
