import "./Sidebar.css";
function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <h2>WebhookOps</h2>
        <p>Delivery Management</p>
      </div>

      <nav className="sidebar-nav">
        <p className="sidebar-label">MAIN MENU</p>

        <a href="#overview" className="sidebar-link active">
          <span>▦</span>
          Overview
        </a>

        <a href="#endpoints" className="sidebar-link">
          <span>↗</span>
          Webhook Endpoints
        </a>

        <p className="sidebar-label">MONITORING</p>

        <a href="#events" className="sidebar-link">
  <span>◷</span>
  Events
</a>

       <a href="#deliveries" className="sidebar-link">
  <span>⇄</span>
  Deliveries
</a>

        <div className="sidebar-link coming-soon">
          <span>↻</span>
          Replay
          <small>Coming soon</small>
        </div>
      </nav>
    </aside>
  );
}

export default Sidebar;
