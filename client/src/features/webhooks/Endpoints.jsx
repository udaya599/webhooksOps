
import { useEffect, useState } from "react";
import api from "../../services/api";
import "./Endpoints.css";

function Endpoints() {
  const [endpoints, setEndpoints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState(null);

  const [form, setForm] = useState({
    url: "",
    eventTypes: "",
    requestTimeoutMs: 5000,
    signingSecret: "",
  });

  async function fetchEndpoints() {
    try {
      const response = await api.get("/endpoints");
      setEndpoints(response.data.endpoints);
      setError("");
    } catch {
      setError("Unable to load endpoints.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchEndpoints();
  }, []);

  function resetForm() {
    setEditingId(null);
    setForm({
      url: "",
      eventTypes: "",
      requestTimeoutMs: 5000,
      signingSecret: "",
    });
  }

  function handleChange(event) {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));
  }

  function handleEdit(endpoint) {
    setEditingId(endpoint._id);

    setForm({
      url: endpoint.url,
      eventTypes: endpoint.eventTypes?.join(", ") || "",
      requestTimeoutMs: endpoint.requestTimeoutMs || 5000,
      signingSecret: "",
    });

    setMessage("");
    setError("");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setMessage("");

    const payload = {
      url: form.url.trim(),
      eventTypes: form.eventTypes
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
      requestTimeoutMs: Number(form.requestTimeoutMs),
    };

    if (form.signingSecret.trim()) {
      payload.signingSecret = form.signingSecret;
    }

    try {
      if (editingId) {
        await api.patch(`/endpoints/${editingId}`, payload);
        setMessage("Endpoint updated successfully.");
      } else {
        if (!form.signingSecret) {
          setError("Signing secret is required.");
          return;
        }

        payload.signingSecret = form.signingSecret;

        await api.post("/endpoints", payload);
        setMessage("Endpoint created successfully.");
      }

      resetForm();
      await fetchEndpoints();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Unable to save endpoint."
      );
    }
  }

  async function handleToggle(endpoint) {
    setError("");
    setMessage("");

    try {
      const action = endpoint.enabled ? "disable" : "enable";

      await api.patch(
        `/endpoints/${endpoint._id}/${action}`
      );

      setMessage(`Endpoint ${action}d successfully.`);
      await fetchEndpoints();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Unable to update endpoint."
      );
    }
  }

  async function handleDelete(id) {
    const confirmed = window.confirm(
      "Are you sure you want to delete this endpoint?"
    );

    if (!confirmed) return;

    setError("");
    setMessage("");

    try {
      await api.delete(`/endpoints/${id}`);

      if (editingId === id) {
        resetForm();
      }

      setMessage("Endpoint deleted successfully.");
      await fetchEndpoints();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Unable to delete endpoint."
      );
    }
  }

  return (
    <section>
      <h2>Webhook Endpoints</h2>

      {message && <p>{message}</p>}
      {error && <p role="alert">{error}</p>}

      <form onSubmit={handleSubmit}>
        <h3>
          {editingId ? "Edit Endpoint" : "Create Endpoint"}
        </h3>

        <input
          name="url"
          type="url"
          placeholder="https://example.com/webhook"
          value={form.url}
          onChange={handleChange}
          required
        />

        <input
          name="eventTypes"
          placeholder="user.created, order.created"
          value={form.eventTypes}
          onChange={handleChange}
          required
        />

        <input
          name="requestTimeoutMs"
          type="number"
          min="1000"
          max="30000"
          value={form.requestTimeoutMs}
          onChange={handleChange}
          required
        />

        <input
          name="signingSecret"
          type="password"
          placeholder={
            editingId
              ? "Leave blank to keep existing secret"
              : "Signing secret (minimum 32 bytes)"
          }
          value={form.signingSecret}
          onChange={handleChange}
          minLength={32}
          required={!editingId}
        />

        <button type="submit">
          {editingId ? "Update Endpoint" : "Create Endpoint"}
        </button>

        {editingId && (
          <button type="button" onClick={resetForm}>
            Cancel
          </button>
        )}
      </form>

      <hr />

      <h3>Your Endpoints</h3>

      {loading ? (
        <p>Loading endpoints...</p>
      ) : endpoints.length === 0 ? (
        <p>No endpoints created yet.</p>
      ) : (
        endpoints.map((endpoint) => (
          <article key={endpoint._id}>
            <p>
              <strong>URL:</strong> {endpoint.url}
            </p>

            <p>
              <strong>Events:</strong>{" "}
              {endpoint.eventTypes?.join(", ")}
            </p>

            <p>
              <strong>Status:</strong>{" "}
              {endpoint.enabled ? "Active" : "Disabled"}
            </p>

            <button
              type="button"
              onClick={() => handleEdit(endpoint)}
            >
              Edit
            </button>

            <button
              type="button"
              onClick={() => handleToggle(endpoint)}
            >
              {endpoint.enabled ? "Disable" : "Enable"}
            </button>

            <button
              type="button"
              onClick={() => handleDelete(endpoint._id)}
            >
              Delete
            </button>
          </article>
        ))
      )}
    </section>
  );
}

export default Endpoints;
