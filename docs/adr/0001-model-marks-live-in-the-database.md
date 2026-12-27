# Model marks live in the database, not in marker files

A folder becomes a Model only when the user marks it. Inferring Models from folder layout was rejected: a `misc/` folder of unrelated STLs would become one Model, and a Model split into `supported/` and `unsupported/` would become two. The mark is stored in SQLite, keyed by folder path, not as a marker file inside the folder. This keeps the rule that the app writes nothing outside `.stl-wrangler/` except the user's own file operations.

## Consequences

When a Model folder is moved outside the app, nothing on disk says it was a Model. The Model is re-linked indirectly: its Parts re-link by content hash as usual, and when all of a Model's Parts reappear under one new folder, the Model's path moves to that folder. A Model whose Parts end up scattered stays Missing.
