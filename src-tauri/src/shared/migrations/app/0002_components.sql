-- Files the app downloaded itself (weights, fonts), checked against resources/components.json.
CREATE TABLE components (
  name TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  installed_at INTEGER NOT NULL
);
