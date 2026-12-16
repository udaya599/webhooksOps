
const dns = require("node:dns");

// Use Google's public DNS resolver for MongoDB Atlas SRV lookups.
dns.setServers(["8.8.8.8", "8.8.4.4"]);

// Load the application only after configuring DNS.
require("./server.js");
